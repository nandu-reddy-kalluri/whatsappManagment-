/**
 * Flow runner.
 *
 * The single entry point `dispatchInboundToFlows` is called by the
 * WhatsApp webhook on every inbound message *for an account that has
 * opted into the Flows beta*. It decides whether the message belongs
 * to an active conversation flow (advance it) or matches the entry
 * trigger of an active flow (start a new run) — and reports back to
 * the webhook so the webhook knows whether to also fire automations.
 *
 * Architecture in a sentence: the runner walks the customer through
 * a DB-stored node graph, suspending only at nodes that need
 * customer input. Each tap or text reply wakes it back up.
 *
 * What lives here vs elsewhere:
 *   - Pure decision logic (which button matched, where to advance to,
 *     when to fallback) — here.
 *   - DB shape (table reads/writes) — here.
 *   - Meta API calls — `meta-send.ts` (engineSendInteractive*).
 *   - Policy resolution (reprompt vs handoff vs end) — `fallback.ts`.
 *   - Type definitions — `types.ts`.
 *
 * Concurrency model:
 *   - Idempotency on `meta_message_id`: the runner refuses to advance
 *     an active run twice for the same Meta message — protects against
 *     Meta's retries.
 *   - Optimistic UPDATE with `current_node_key` precondition: two
 *     simultaneous taps for the same run collide at the DB layer; the
 *     second is a no-op.
 *   - Partial unique index `idx_one_active_run_per_contact`: two
 *     simultaneous starts for the same contact collide; the second
 *     INSERT raises 23505 and the runner catches & exits.
 */

import { supabaseAdmin } from "./admin-client";
import {
  engineSendInteractiveButtons,
  engineSendInteractiveList,
  engineSendMedia,
  engineSendText,
} from "./meta-send";
import { decideFallback, resolveFallbackPolicy } from "./fallback";
import { addContactTagAndDispatch } from "@/lib/contacts/tag-events";
import { removeContactTag } from "@/lib/contacts/tag-write";
import { checkRunTimeout, markRunTimedOut, type RunTimeoutCheck } from "./timeout";
import { executeSafeHttpFetch } from "./safe-fetch";
import {
  type CollectInputNodeConfig,
  type ConditionNodeConfig,
  type DispatchInboundInput,
  type DispatchInboundResult,
  type FlowNodeRow,
  type FlowRow,
  type FlowRunRow,
  type ParsedInbound,
  type SendButtonsNodeConfig,
  type SendListNodeConfig,
  type SendMediaNodeConfig,
  type SendMessageNodeConfig,
  type SetTagNodeConfig,
  type StartNodeConfig,
  type KeywordTriggerConfig,
  type AiAgentNodeConfig,
  type HttpFetchNodeConfig,
  type WaitNodeConfig,
  type GroupNodeConfig,
  type ConditionBlockRule,
  AUTO_ADVANCING_NODE_TYPES,
  MAX_NODES_PER_ADVANCE,
} from "./types";

// ============================================================
// Pure helpers — extracted so engine.test.ts can exercise them
// without a Supabase / Meta mock.
// ============================================================

/**
 * Given a node + the customer's reply_id, return the next_node_key
 * to advance to, or `null` if no option matches.
 */
export function matchReplyId(
  node: { node_type: string; config: Record<string, unknown> },
  reply_id: string,
): string | null {
  if (node.node_type === "send_buttons") {
    const cfg = node.config as unknown as SendButtonsNodeConfig;
    const hit = cfg.buttons?.find((b) => b.reply_id === reply_id);
    return hit?.next_node_key ?? null;
  }
  if (node.node_type === "send_list") {
    const cfg = node.config as unknown as SendListNodeConfig;
    for (const section of cfg.sections ?? []) {
      const hit = section.rows?.find((r) => r.reply_id === reply_id);
      if (hit) return hit.next_node_key;
    }
    return null;
  }
  return null;
}

/**
 * Case-insensitive contains/exact match against a list of keywords.
 * Used by the trigger evaluator. Stable enough that the v3 builder
 * UI can preview matches by passing canned strings.
 */
export function matchesKeywordTrigger(
  text: string,
  cfg: KeywordTriggerConfig,
): boolean {
  if (!text || !cfg.keywords?.length) return false;
  const matchType = cfg.match_type ?? "contains";
  const haystack = cfg.case_sensitive ? text : text.toLowerCase();
  for (const raw of cfg.keywords) {
    if (!raw) continue;
    const needle = cfg.case_sensitive ? raw : raw.toLowerCase();
    if (matchType === "exact" ? haystack === needle : haystack.includes(needle)) {
      return true;
    }
  }
  return false;
}

/**
 * The strings an inbound message offers to a flow's *entry* trigger.
 *
 * Typed text offers itself. A button / list tap offers two: the visible
 * title — what the customer would have typed had the button not been
 * there — and the stable reply_id, because the automation engine's
 * `interactive_reply` trigger routes on the id, so an author moving a
 * menu into a flow reaches for the same value.
 *
 * Matching the id does mean a keyword that happens to be a substring of
 * an id can fire (ids are author-controlled slugs, defaulting to
 * `btn_1`). That is the same substring semantic keyword triggers
 * already have for typed text, and the alternative — ignoring the id —
 * silently breaks the author who keyed on it.
 */
export function entryTriggerTexts(message: ParsedInbound): string[] {
  if (message.kind === "text") return [message.text];
  return [...new Set([message.reply_title, message.reply_id])].filter(
    (v): v is string => Boolean(v && v.trim()),
  );
}

/** Nodes that advance to a next_node_key without waiting for input. */
export function isAutoAdvancing(node_type: string): boolean {
  return AUTO_ADVANCING_NODE_TYPES.has(node_type);
}

export type ActiveRunClosure =
  | { kind: "cancel"; reason: "flow_not_active" | "current_node_removed" }
  | { kind: "fail"; reason: "active_run_missing_current_node" }
  | { kind: "timeout"; check: RunTimeoutCheck };

export function closureForActiveRun(args: {
  run: Pick<FlowRunRow, "current_node_key" | "last_advanced_at">;
  flow: Pick<FlowRow, "status" | "fallback_policy"> | null;
  nodeKeys: ReadonlySet<string> | { has(key: string): boolean };
  now: Date;
}): ActiveRunClosure | null {
  if (!args.flow || args.flow.status !== "active") {
    return { kind: "cancel", reason: "flow_not_active" };
  }
  const check = checkRunTimeout(
    args.run.last_advanced_at,
    args.flow.fallback_policy,
    args.now,
  );
  if (check.timedOut) return { kind: "timeout", check };
  if (!args.run.current_node_key) {
    return { kind: "fail", reason: "active_run_missing_current_node" };
  }
  if (!args.nodeKeys.has(args.run.current_node_key)) {
    return { kind: "cancel", reason: "current_node_removed" };
  }
  return null;
}

/** Nodes that send a prompt and suspend awaiting a customer reply. */
export function isSuspending(node_type: string): boolean {
  return (
    node_type === "send_buttons" ||
    node_type === "send_list" ||
    node_type === "collect_input"
  );
}

/** Nodes that end the run. */
export function isTerminal(node_type: string): boolean {
  return node_type === "handoff" || node_type === "end";
}

/**
 * Evaluate a `condition` node's predicate against the current run
 * state. Exported pure for unit testing — the engine wraps it with a
 * DB lookup for `tag` / `contact_field` subjects.
 */
export function evaluateConditionPredicate(args: {
  operator: ConditionNodeConfig["operator"];
  /**
   * Resolved value of the subject. `undefined` means the subject is
   * absent (no var with that key / no such tag / contact field is
   * null). Pure function: caller does the DB lookup.
   */
  subjectValue: string | undefined;
  /** The configured comparison value, when applicable. */
  configValue: string | undefined;
}): boolean {
  switch (args.operator) {
    case "present":
      return args.subjectValue !== undefined && args.subjectValue !== "";
    case "absent":
      return args.subjectValue === undefined || args.subjectValue === "";
    case "equals":
      if (args.subjectValue === undefined) return false;
      return args.subjectValue === (args.configValue ?? "");
    case "contains":
      if (args.subjectValue === undefined) return false;
      return args.subjectValue.includes(args.configValue ?? "");
  }
}

// ============================================================
// DB I/O — wrapped in tiny helpers so the dispatch flow stays
// readable. Errors surface as thrown — the entry point catches.
// ============================================================

type AdminClient = ReturnType<typeof supabaseAdmin>;

async function loadActiveRunForContact(
  db: AdminClient,
  accountId: string,
  contactId: string,
): Promise<FlowRunRow | null> {
  // The partial unique index `idx_one_active_run_per_contact` was
  // rebuilt in migration 017 over `(account_id, contact_id)` — so
  // "two active runs for one contact in one account" is impossible
  // by design. But a future migration glitch or manual SQL could
  // create one, and .maybeSingle() throws on >1 row — which would
  // kill dispatch for that contact's webhook entirely. .limit(1) is
  // forgiving: pick the newest, let the cron sweep clean up the
  // stale one.
  const { data, error } = await db
    .from("flow_runs")
    .select("*")
    .eq("account_id", accountId)
    .eq("contact_id", contactId)
    .eq("status", "active")
    .order("last_advanced_at", { ascending: false });
  if (error) {
    console.error("[flows] loadActiveRunForContact error:", error.message);
    return null;
  }
  const rows = (data as FlowRunRow[] | null) ?? [];
  const now = Date.now();
  // Filter out runs that are currently suspended on a Wait node in the future.
  // Sleeping runs do not intercept inbound messages.
  const eligible = rows.find((r) => {
    if (!r.wake_at) return true;
    return new Date(r.wake_at).getTime() <= now;
  });
  return eligible ?? null;
}

async function loadFlow(
  db: AdminClient,
  flowId: string,
): Promise<FlowRow | null> {
  const { data, error } = await db
    .from("flows")
    .select("*")
    .eq("id", flowId)
    .maybeSingle();
  if (error) throw new Error(`loadFlow failed: ${error.message}`);
  return (data as FlowRow | null) ?? null;
}

/**
 * Load every node of a flow in one round trip and key them by
 * `node_key`. The advance loop is then in-memory — a 5-node
 * auto-advancing chain costs one SELECT, not five.
 */
async function loadAllNodes(
  db: AdminClient,
  flowId: string,
): Promise<Map<string, FlowNodeRow>> {
  const { data, error } = await db
    .from("flow_nodes")
    .select("*")
    .eq("flow_id", flowId);
  if (error) throw new Error(`loadAllNodes failed: ${error.message}`);
  const map = new Map<string, FlowNodeRow>();
  for (const row of (data ?? []) as FlowNodeRow[]) {
    map.set(row.node_key, row);
  }
  return map;
}

async function logEvent(
  db: AdminClient,
  flowRunId: string,
  event_type:
    | "started"
    | "node_entered"
    | "message_sent"
    | "reply_received"
    | "fallback_fired"
    | "handoff"
    | "timeout"
    | "error"
    | "completed",
  node_key: string | null,
  payload: Record<string, unknown> = {},
): Promise<void> {
  const { error } = await db.from("flow_run_events").insert({
    flow_run_id: flowRunId,
    event_type,
    node_key,
    payload,
  });
  if (error) {
    // Logging failure is non-fatal — surface but don't throw.
    console.error("[flows] logEvent error:", error.message);
  }
}

/**
 * Idempotency check — has a `reply_received` event with this Meta
 * message_id already been recorded for any of the contact's flow
 * runs? If yes, the inbound is a duplicate (Meta retry) and we
 * exit without re-advancing.
 *
 * Implementation note: scoped to runs belonging to this user/contact
 * so the lookup is cheap (the index on flow_run_events(flow_run_id,
 * event_type) plus the small set of runs per contact).
 */
async function isDuplicateInbound(
  db: AdminClient,
  accountId: string,
  contactId: string,
  metaMessageId: string,
): Promise<boolean> {
  // Fetch ALL run ids for this contact in this account (active +
  // historical). Bounded by how many flows the customer has been
  // through — small.
  const { data: runs } = await db
    .from("flow_runs")
    .select("id")
    .eq("account_id", accountId)
    .eq("contact_id", contactId);
  if (!runs?.length) return false;
  const runIds = runs.map((r) => (r as { id: string }).id);

  const { count } = await db
    .from("flow_run_events")
    .select("id", { count: "exact", head: true })
    .in("flow_run_id", runIds)
    .eq("event_type", "reply_received")
    .filter("payload->>meta_message_id", "eq", metaMessageId);
  return (count ?? 0) > 0;
}

async function findEntryFlow(
  db: AdminClient,
  accountId: string,
  message: ParsedInbound,
  isFirstInbound: boolean,
): Promise<FlowRow | null> {
  // A tap used to be rejected outright here, on the reasoning that
  // interactive replies are responses to existing prompts. That holds
  // only while a prompt is outstanding — and this function runs solely
  // when the contact has NO active run, so there is nothing the tap
  // could be answering. What it actually blocked was issue #490: an
  // *automation* sends the buttons, the customer taps one, and the flow
  // whose keyword matches that button never starts. Retyping the label
  // by hand worked, which is the tell — same words, different envelope.
  const candidates = entryTriggerTexts(message);

  // Pull all active flows for this account. Active set is bounded
  // (the builder discourages double-trigger overlap; partial index
  // makes the lookup index-supported).
  const { data: flows, error } = await db
    .from("flows")
    .select("*")
    .eq("account_id", accountId)
    .eq("status", "active")
    .order("created_at", { ascending: true });
  if (error || !flows) return null;

  const typed = flows as FlowRow[];
  for (const flow of typed) {
    if (flow.trigger_type === "keyword") {
      const cfg = flow.trigger_config as KeywordTriggerConfig;
      if (candidates.some((text) => matchesKeywordTrigger(text, cfg))) {
        return flow;
      }
    } else if (flow.trigger_type === "first_inbound_message" && isFirstInbound) {
      // Also reachable by a tap now: a broadcast template with a
      // quick-reply button can genuinely be what prompts a contact's
      // first-ever inbound. The automations dispatcher has always
      // treated a tap that way (the webhook pushes
      // `first_inbound_message` regardless of envelope) — flows were
      // the inconsistent half.
      return flow;
    }
    // 'manual' triggers do not auto-start from inbound messages.
  }
  return null;
}

// ============================================================
// Node executors — each handles ONE node type. send_buttons and
// send_list also persist `last_prompt_message_id` so the inbox
// thread can quote the prompt the customer is replying to.
// ============================================================

async function sendButtonsAndSuspend(
  db: AdminClient,
  run: FlowRunRow,
  node: FlowNodeRow,
  fencing?: FencingContext,
  opSuffix = "main",
): Promise<{ outcome: "advanced" | "fenced"; node_key: string }> {
  const cfg = node.config as unknown as SendButtonsNodeConfig;
  const opId = `${run.id}:${node.node_key}:${opSuffix}`;

  const dispatchRes = await executeGuardedExternalDispatch(
    {
      db,
      run,
      nodeKey: node.node_key,
      operationId: opId,
      fencing,
      nodeType: "send_buttons",
    },
    () =>
      engineSendInteractiveButtons({
        accountId: run.account_id,
        userId: run.user_id,
        conversationId: run.conversation_id!,
        contactId: run.contact_id!,
        bodyText: interpolateVars(cfg.text, run.vars),
        headerText: interpolateOptionalVars(cfg.header_text, run.vars),
        footerText: interpolateOptionalVars(cfg.footer_text, run.vars),
        buttons: cfg.buttons.map((b) => ({
          id: b.reply_id,
          title: interpolateVars(b.title, run.vars),
        })),
      }),
  );

  if (dispatchRes.outcome === "fenced") {
    return { outcome: "fenced", node_key: node.node_key };
  }
  if (dispatchRes.outcome === "failed" || dispatchRes.outcome === "uncertain") {
    throw new Error(dispatchRes.error || "send_buttons_failed");
  }

  if (dispatchRes.outcome === "sent") {
    const { data: msg } = await db
      .from("messages")
      .select("id")
      .eq("message_id", dispatchRes.externalMessageId)
      .maybeSingle();
    await db
      .from("flow_runs")
      .update({
        last_prompt_message_id: (msg as { id: string } | null)?.id ?? null,
      })
      .eq("id", run.id);
  }

  return { outcome: "advanced", node_key: node.node_key };
}

async function sendListAndSuspend(
  db: AdminClient,
  run: FlowRunRow,
  node: FlowNodeRow,
  fencing?: FencingContext,
  opSuffix = "main",
): Promise<{ outcome: "advanced" | "fenced"; node_key: string }> {
  const cfg = node.config as unknown as SendListNodeConfig;
  const opId = `${run.id}:${node.node_key}:${opSuffix}`;

  const dispatchRes = await executeGuardedExternalDispatch(
    {
      db,
      run,
      nodeKey: node.node_key,
      operationId: opId,
      fencing,
      nodeType: "send_list",
    },
    () =>
      engineSendInteractiveList({
        accountId: run.account_id,
        userId: run.user_id,
        conversationId: run.conversation_id!,
        contactId: run.contact_id!,
        bodyText: interpolateVars(cfg.text, run.vars),
        buttonLabel: interpolateVars(cfg.button_label, run.vars),
        headerText: interpolateOptionalVars(cfg.header_text, run.vars),
        footerText: interpolateOptionalVars(cfg.footer_text, run.vars),
        sections: cfg.sections.map((s) => ({
          title: interpolateOptionalVars(s.title, run.vars),
          rows: s.rows.map((r) => ({
            id: r.reply_id,
            title: interpolateVars(r.title, run.vars),
            description: interpolateOptionalVars(r.description, run.vars),
          })),
        })),
      }),
  );

  if (dispatchRes.outcome === "fenced") {
    return { outcome: "fenced", node_key: node.node_key };
  }
  if (dispatchRes.outcome === "failed" || dispatchRes.outcome === "uncertain") {
    throw new Error(dispatchRes.error || "send_buttons_failed");
  }

  if (dispatchRes.outcome === "sent") {
    const { data: msg } = await db
      .from("messages")
      .select("id")
      .eq("message_id", dispatchRes.externalMessageId)
      .maybeSingle();
    await db
      .from("flow_runs")
      .update({
        last_prompt_message_id: (msg as { id: string } | null)?.id ?? null,
      })
      .eq("id", run.id);
  }

  return { outcome: "advanced", node_key: node.node_key };
}

async function executeHandoff(
  db: AdminClient,
  run: FlowRunRow,
  node: FlowNodeRow,
  fencing?: FencingContext,
): Promise<void> {
  const cfg = node.config as { assign_to?: string; note?: string };
  const convUpdate: Record<string, unknown> = {
    status: "pending",
    updated_at: new Date().toISOString(),
  };
  if (cfg.assign_to) convUpdate.assigned_agent_id = cfg.assign_to;
  if (run.conversation_id) {
    await db
      .from("conversations")
      .update(convUpdate)
      .eq("id", run.conversation_id);
  }
  await logEvent(db, run.id, "handoff", node.node_key, {
    note: cfg.note ?? null,
    assigned_to: cfg.assign_to ?? null,
  });
  await endRun(db, run.id, "handed_off", "handoff_node", fencing);
}

/**
 * Resolve a condition node's subject value from DB / run state, then
 * call the pure `evaluateConditionPredicate`. Splits out so the
 * predicate itself stays unit-testable without a Supabase mock.
 *
 * Subject sources:
 *   - `var` → `flow_runs.vars[subject_key]` (captured by collect_input
 *     or http_fetch in v2).
 *   - `tag` → present iff `contact_tags(contact_id, tag_id)` exists.
 *     `subject_key` IS the tag UUID; the SELECT returns 1 row or 0.
 *   - `contact_field` → one of name/email/phone/company on `contacts`.
 */
async function evaluateConditionNode(
  db: AdminClient,
  run: FlowRunRow,
  cfg: ConditionNodeConfig,
): Promise<boolean> {
  let subjectValue: string | undefined;
  if (cfg.subject === "var") {
    const v = run.vars[cfg.subject_key];
    subjectValue = typeof v === "string" ? v : v === undefined ? undefined : String(v);
  } else if (cfg.subject === "tag") {
    const { count } = await db
      .from("contact_tags")
      .select("contact_id", { count: "exact", head: true })
      .eq("contact_id", run.contact_id!)
      .eq("tag_id", cfg.subject_key);
    // For tags, "present" really is the only meaningful test — the
    // `present`/`absent` operators are the natural fit. equals/contains
    // against a tag UUID would still work mechanically (compare its
    // existence to the value).
    subjectValue = (count ?? 0) > 0 ? cfg.subject_key : undefined;
  } else {
    const ALLOWED = ["name", "email", "phone", "company"] as const;
    type AllowedField = (typeof ALLOWED)[number];
    if (!ALLOWED.includes(cfg.subject_key as AllowedField)) {
      throw new Error(`unsupported contact_field: ${cfg.subject_key}`);
    }
    const { data } = await db
      .from("contacts")
      .select(cfg.subject_key)
      .eq("id", run.contact_id!)
      .maybeSingle();
    const raw = (data as Record<string, unknown> | null)?.[cfg.subject_key];
    subjectValue = typeof raw === "string" && raw.length > 0 ? raw : undefined;
  }
  return evaluateConditionPredicate({
    operator: cfg.operator,
    subjectValue,
    configValue: cfg.value,
  });
}

async function evaluateBlockConditionRule(
  db: AdminClient,
  run: FlowRunRow,
  rule: ConditionBlockRule,
): Promise<boolean> {
  let subjectValue: string | undefined;
  if (rule.subject === "var") {
    const v = run.vars[rule.subject_key];
    subjectValue = typeof v === "string" ? v : v === undefined ? undefined : String(v);
  } else if (rule.subject === "tag") {
    const { count } = await db
      .from("contact_tags")
      .select("contact_id", { count: "exact", head: true })
      .eq("contact_id", run.contact_id!)
      .eq("tag_id", rule.subject_key);
    subjectValue = (count ?? 0) > 0 ? rule.subject_key : undefined;
  } else {
    const { data } = await db
      .from("contacts")
      .select(rule.subject_key)
      .eq("id", run.contact_id!)
      .maybeSingle();
    const raw = (data as Record<string, unknown> | null)?.[rule.subject_key];
    subjectValue = typeof raw === "string" && raw.length > 0 ? raw : undefined;
  }

  switch (rule.operator) {
    case "present":
      return subjectValue !== undefined && subjectValue !== "";
    case "absent":
      return subjectValue === undefined || subjectValue === "";
    case "equals":
      return subjectValue === (rule.value ?? "");
    case "not_equals":
      return subjectValue !== (rule.value ?? "");
    case "contains":
      return subjectValue !== undefined && subjectValue.includes(rule.value ?? "");
    case "greater_than":
      return Number(subjectValue ?? 0) > Number(rule.value ?? 0);
    case "less_than":
      return Number(subjectValue ?? 0) < Number(rule.value ?? 0);
    default:
      return false;
  }
}

/**
 * Tiny `{{vars.foo}}` interpolation. Used by send_message + collect_input
 * prompt text so a captured `name` can show up in the next prompt
 * ("Thanks {{vars.name}}, what's your email?"). Missing vars render as
 * empty string — the same behavior as the automations engine.
 */
function interpolateVars(template: string, vars: Record<string, unknown>): string {
  if (!template) return "";
  return template.replace(/\{\{\s*(?:vars\.|flow\.|ai\.)?([a-zA-Z0-9_]+)\s*\}\}/g, (_, key) => {
    const v = vars[key];
    return v === undefined || v === null ? "" : String(v);
  });
}

/**
 * `interpolateVars` for optional config fields (header_text, footer_text,
 * list section titles, row descriptions). An absent field stays absent
 * — `interpolateVars(undefined)` would return "" and meta-api treats
 * header/footer/description by truthiness, so "" is harmless there, but
 * keeping `undefined` means the payload we log and send matches what
 * the author configured rather than sprouting empty strings.
 */
function interpolateOptionalVars(
  template: string | undefined,
  vars: Record<string, unknown>,
): string | undefined {
  return template === undefined || template === null
    ? undefined
    : interpolateVars(template, vars);
}

export interface FencingContext {
  leaseToken: string;
  fencingToken: number;
  leaseExpiresAt?: string | number;
}

export type DeliveryState =
  | "pending"
  | "dispatching"
  | "sent"
  | "uncertain"
  | "failed_retryable"
  | "failed_terminal";

export interface DispatchClaimRecord {
  state: DeliveryState;
  owner_token?: string;
  fencing_token?: number;
  claimed_at: string;
  expires_at?: string;
  external_id?: string | null;
  error?: string | null;
}

export interface MessageIdempotencyQuery {
  runId: string;
  nodeKey: string;
  blockId?: string;
  blockIndex?: number;
  operationId?: string;
}

export interface GuardedDispatchOptions {
  db: AdminClient;
  run: FlowRunRow;
  nodeKey: string;
  operationId: string;
  fencing?: FencingContext;
  blockId?: string;
  blockIndex?: number;
  nodeType?: string;
  deliveryPolicy?: "at_least_once" | "at_most_once";
  onBeforeProviderCall?: () => Promise<void>;
}

export type GuardedDispatchResult =
  | { outcome: "sent"; externalMessageId?: string }
  | { outcome: "skipped_duplicate"; externalMessageId?: string }
  | { outcome: "fenced" }
  | { outcome: "uncertain"; error?: string }
  | { outcome: "failed"; error: string; terminal?: boolean };

export async function verifyLeaseOwnership(
  db: AdminClient,
  runId: string,
  fencing?: FencingContext,
): Promise<boolean> {
  if (!fencing) return true;

  if (fencing.leaseExpiresAt) {
    const expiryMs =
      typeof fencing.leaseExpiresAt === "number"
        ? fencing.leaseExpiresAt
        : new Date(fencing.leaseExpiresAt).getTime();
    if (Date.now() >= expiryMs) {
      return false;
    }
  }

  const { data, error } = await db
    .from("flow_runs")
    .select("transition_seq, vars, status")
    .eq("id", runId)
    .maybeSingle();

  if (error || !data) return false;
  const row = data as FlowRunRow;
  if (row.status !== "active") return false;
  if (row.transition_seq !== fencing.fencingToken) return false;

  const currentLease = (row.vars as Record<string, unknown>)?.__wait_lease as
    | WaitLeaseInfo
    | undefined;
  if (!currentLease || currentLease.token !== fencing.leaseToken) {
    return false;
  }

  return true;
}

export async function updateFencedRun(
  db: AdminClient,
  runId: string,
  update: Record<string, unknown>,
  fencing?: FencingContext,
): Promise<{ success: boolean; nextFencingToken?: number }> {
  let q = db
    .from("flow_runs")
    .update(update)
    .eq("id", runId)
    .eq("status", "active");

  if (fencing) {
    q = q.eq("transition_seq", fencing.fencingToken);
  }

  const { data, error } = await q.select("id, transition_seq");
  if (error || !Array.isArray(data) || data.length !== 1) {
    return { success: false };
  }

  const newSeq = (data[0] as { transition_seq: number }).transition_seq;
  if (fencing && typeof update.transition_seq === "number") {
    fencing.fencingToken = update.transition_seq as number;
  }
  return { success: true, nextFencingToken: newSeq };
}

export async function endRun(
  db: AdminClient,
  runId: string,
  status: "completed" | "handed_off" | "cancelled" | "failed",
  reason: string,
  fencing?: FencingContext,
): Promise<boolean> {
  const { data: current } = await db
    .from("flow_runs")
    .select("vars")
    .eq("id", runId)
    .maybeSingle();

  const cleanVars = { ...((current as { vars?: Record<string, unknown> } | null)?.vars ?? {}) };
  delete cleanVars.__wait_lease;

  const res = await updateFencedRun(
    db,
    runId,
    {
      status,
      ended_at: new Date().toISOString(),
      end_reason: reason,
      wake_at: null,
      vars: cleanVars,
    },
    fencing,
  );
  return res.success;
}

export async function hasAlreadySentMessage(
  db: AdminClient,
  queryOrRunId: string | MessageIdempotencyQuery,
  nodeKey?: string,
  blockId?: string,
  blockIndex?: number,
): Promise<boolean> {
  const query: MessageIdempotencyQuery =
    typeof queryOrRunId === "string"
      ? { runId: queryOrRunId, nodeKey: nodeKey!, blockId, blockIndex }
      : queryOrRunId;

  const { data, error } = await db
    .from("flow_run_events")
    .select("payload")
    .eq("flow_run_id", query.runId)
    .eq("event_type", "message_sent")
    .eq("node_key", query.nodeKey);

  if (error || !data || data.length === 0) return false;

  const targetOpId =
    query.operationId ??
    `${query.runId}:${query.nodeKey}:${
      query.blockId
        ? `blk_${query.blockId}`
        : query.blockIndex !== undefined
          ? `idx_${query.blockIndex}`
          : "main"
    }`;

  return data.some((e: Record<string, unknown>) => {
    if (!e.payload || typeof e.payload !== "object") return false;
    const p = e.payload as Record<string, unknown>;

    // 1. Direct operation_id match
    if (typeof p.operation_id === "string" && p.operation_id === targetOpId) {
      return true;
    }

    // 2. Group block match: if querying for a block, match by block_id or block_index
    if (query.blockId !== undefined && p.block_id !== undefined) {
      return p.block_id === query.blockId;
    }
    if (query.blockIndex !== undefined && typeof p.block_index === "number") {
      return p.block_index === query.blockIndex;
    }

    // 3. Main node match: if no blockId / blockIndex, ensure the payload does NOT belong to a group block!
    if (query.blockId === undefined && query.blockIndex === undefined) {
      return p.block_id === undefined && p.block_index === undefined;
    }

    return false;
  });
}

export async function hasMessageDispatchIntent(
  db: AdminClient,
  queryOrRunId: string | MessageIdempotencyQuery,
  nodeKey?: string,
  blockId?: string,
  blockIndex?: number,
): Promise<boolean> {
  const query: MessageIdempotencyQuery =
    typeof queryOrRunId === "string"
      ? { runId: queryOrRunId, nodeKey: nodeKey!, blockId, blockIndex }
      : queryOrRunId;

  const { data, error } = await db
    .from("flow_run_events")
    .select("payload")
    .eq("flow_run_id", query.runId)
    .eq("event_type", "node_entered")
    .eq("node_key", query.nodeKey);

  if (error || !data || data.length === 0) return false;

  const targetOpId =
    query.operationId ??
    `${query.runId}:${query.nodeKey}:${
      query.blockId
        ? `blk_${query.blockId}`
        : query.blockIndex !== undefined
          ? `idx_${query.blockIndex}`
          : "main"
    }`;

  return data.some((e: Record<string, unknown>) => {
    if (!e.payload || typeof e.payload !== "object") return false;
    const p = e.payload as Record<string, unknown>;
    if (p.message_dispatch_intent !== true) return false;
    if (typeof p.operation_id === "string" && p.operation_id === targetOpId) {
      return true;
    }
    if (query.blockId !== undefined && p.block_id !== undefined) {
      return p.block_id === query.blockId;
    }
    if (query.blockIndex !== undefined && typeof p.block_index === "number") {
      return p.block_index === query.blockIndex;
    }
    if (query.blockId === undefined && query.blockIndex === undefined) {
      return p.block_id === undefined && p.block_index === undefined;
    }
    return false;
  });
}

export async function getOperationDeliveryState(
  db: AdminClient,
  queryOrRunId: string | MessageIdempotencyQuery,
  nodeKey?: string,
  blockId?: string,
  blockIndex?: number,
): Promise<DeliveryState | null> {
  const query: MessageIdempotencyQuery =
    typeof queryOrRunId === "string"
      ? { runId: queryOrRunId, nodeKey: nodeKey!, blockId, blockIndex }
      : queryOrRunId;

  const targetOpId =
    query.operationId ??
    `${query.runId}:${query.nodeKey}:${
      query.blockId
        ? `blk_${query.blockId}`
        : query.blockIndex !== undefined
          ? `idx_${query.blockIndex}`
          : "main"
    }`;

  // 1. Check in flow_runs.vars.__dispatch_claims
  const { data: runData } = await db
    .from("flow_runs")
    .select("vars")
    .eq("id", query.runId)
    .maybeSingle();

  if (runData) {
    const vars = ((runData as FlowRunRow).vars ?? {}) as Record<string, unknown>;
    const claims = (vars.__dispatch_claims ?? {}) as Record<string, DispatchClaimRecord>;
    const claim = claims[targetOpId];
    if (claim && claim.state) {
      return claim.state;
    }
  }

  // 2. Check flow_run_events
  const { data, error } = await db
    .from("flow_run_events")
    .select("event_type, payload")
    .eq("flow_run_id", query.runId)
    .eq("node_key", query.nodeKey);

  if (error || !data || data.length === 0) return null;

  let latestState: DeliveryState | null = null;

  for (const row of data) {
    const p = (row.payload ?? {}) as Record<string, unknown>;
    const matchesOp =
      p.operation_id === targetOpId ||
      (query.blockId !== undefined && p.block_id === query.blockId) ||
      (query.blockIndex !== undefined && p.block_index === query.blockIndex) ||
      (query.blockId === undefined && query.blockIndex === undefined && p.block_id === undefined && p.block_index === undefined);

    if (!matchesOp) continue;

    if (row.event_type === "message_sent" || p.delivery_state === "sent") {
      return "sent";
    }
    if (p.delivery_state === "uncertain") {
      latestState = "uncertain";
    } else if (p.delivery_state === "failed_terminal") {
      latestState = "failed_terminal";
    } else if (p.delivery_state === "failed_retryable") {
      latestState = "failed_retryable";
    } else if (p.delivery_state === "dispatching" || p.message_dispatch_intent === true) {
      if (!latestState) latestState = "dispatching";
    }
  }

  return latestState;
}

export async function claimDispatchOwnership(
  db: AdminClient,
  run: FlowRunRow,
  operationId: string,
  fencing?: FencingContext,
): Promise<{ claimed: boolean; existingState?: DeliveryState; externalMessageId?: string }> {
  // 1. Check local fencing expiry
  if (fencing?.leaseExpiresAt) {
    const expiryMs =
      typeof fencing.leaseExpiresAt === "number"
        ? fencing.leaseExpiresAt
        : new Date(fencing.leaseExpiresAt).getTime();
    if (Date.now() >= expiryMs) {
      return { claimed: false, existingState: "failed_terminal" };
    }
  }

  // 2. Fetch current run row from DB to inspect transition_seq & existing claims
  const { data: currentRun, error: fetchErr } = await db
    .from("flow_runs")
    .select("status, transition_seq, vars")
    .eq("id", run.id)
    .maybeSingle();

  if (fetchErr || !currentRun) {
    return { claimed: false, existingState: "failed_terminal" };
  }

  const row = currentRun as FlowRunRow;
  if (row.status !== "active") {
    return { claimed: false, existingState: "failed_terminal" };
  }

  // Verify transition sequence against fencing token if present
  if (fencing && row.transition_seq !== fencing.fencingToken) {
    return { claimed: false, existingState: "failed_terminal" };
  }

  const vars = (row.vars ?? {}) as Record<string, unknown>;
  const claims = (vars.__dispatch_claims ?? {}) as Record<string, DispatchClaimRecord>;
  const existing = claims[operationId];

  if (existing) {
    if (existing.state === "sent") {
      return {
        claimed: false,
        existingState: "sent",
        externalMessageId: existing.external_id ?? undefined,
      };
    }
    if (existing.state === "uncertain") {
      return { claimed: false, existingState: "uncertain" };
    }
    if (existing.state === "dispatching") {
      // If claimed by another worker's lease token, respect in-flight claim!
      if (fencing?.leaseToken && existing.owner_token && existing.owner_token !== fencing.leaseToken) {
        return { claimed: false, existingState: "dispatching" };
      }
      // Same worker token: re-claiming / in-progress continuation
      return { claimed: true, existingState: "dispatching" };
    }
  }

  // 3. Atomically write the dispatch claim to vars.__dispatch_claims
  const nowIso = new Date().toISOString();
  const newClaim: DispatchClaimRecord = {
    state: "dispatching",
    owner_token: fencing?.leaseToken,
    fencing_token: fencing?.fencingToken,
    claimed_at: nowIso,
    expires_at: fencing?.leaseExpiresAt ? new Date(fencing.leaseExpiresAt).toISOString() : undefined,
  };

  const updatedClaims = { ...claims, [operationId]: newClaim };
  const updatedVars = { ...vars, __dispatch_claims: updatedClaims };

  const query = db
    .from("flow_runs")
    .update({ vars: updatedVars })
    .eq("id", run.id)
    .eq("status", "active");

  if (fencing) {
    query.eq("transition_seq", fencing.fencingToken);
  }

  const { error: updateErr } = await query;
  if (updateErr) {
    return { claimed: false };
  }

  run.vars = updatedVars;
  return { claimed: true };
}

export async function verifyDispatchOwnership(
  db: AdminClient,
  runId: string,
  operationId: string,
  fencing?: FencingContext,
): Promise<{ valid: boolean; reason?: string }> {
  // 1. Clock check right before socket invocation
  if (fencing?.leaseExpiresAt) {
    const expiryMs =
      typeof fencing.leaseExpiresAt === "number"
        ? fencing.leaseExpiresAt
        : new Date(fencing.leaseExpiresAt).getTime();
    if (Date.now() >= expiryMs) {
      return { valid: false, reason: "lease_expired_locally" };
    }
  }

  // 2. Query flow_runs for status, transition_seq, and dispatch claim
  const { data, error } = await db
    .from("flow_runs")
    .select("status, transition_seq, vars")
    .eq("id", runId)
    .maybeSingle();

  if (error || !data) {
    return { valid: false, reason: "run_fetch_failed" };
  }

  const row = data as FlowRunRow;
  if (row.status !== "active") {
    return { valid: false, reason: "run_not_active" };
  }

  if (fencing) {
    if (row.transition_seq !== fencing.fencingToken) {
      return { valid: false, reason: "stale_fencing_token" };
    }

    const vars = (row.vars ?? {}) as Record<string, unknown>;
    const claims = (vars.__dispatch_claims ?? {}) as Record<string, DispatchClaimRecord>;
    const claim = claims[operationId];

    if (claim) {
      if (claim.owner_token && fencing.leaseToken && claim.owner_token !== fencing.leaseToken) {
        return { valid: false, reason: "dispatch_claim_owned_by_another_worker" };
      }
      if (claim.state !== "dispatching") {
        return { valid: false, reason: `claim_state_is_${claim.state}` };
      }
    }
  }

  return { valid: true };
}

export async function markDispatchOperationSent(
  db: AdminClient,
  run: FlowRunRow,
  operationId: string,
  externalId: string,
  fencing?: FencingContext,
): Promise<boolean> {
  const vars = (run.vars ?? {}) as Record<string, unknown>;
  const claims = ((vars.__dispatch_claims ?? {}) as Record<string, DispatchClaimRecord>);
  const currentClaim = claims[operationId];

  const updatedClaim: DispatchClaimRecord = {
    ...(currentClaim ?? {}),
    state: "sent",
    external_id: externalId,
    owner_token: fencing?.leaseToken ?? currentClaim?.owner_token,
    fencing_token: fencing?.fencingToken ?? currentClaim?.fencing_token,
    claimed_at: currentClaim?.claimed_at ?? new Date().toISOString(),
  };

  const updatedClaims = { ...claims, [operationId]: updatedClaim };
  const updatedVars = { ...vars, __dispatch_claims: updatedClaims };

  const query = db
    .from("flow_runs")
    .update({ vars: updatedVars })
    .eq("id", run.id);

  if (fencing) {
    query.eq("transition_seq", fencing.fencingToken);
  }

  const { error } = await query;
  if (!error) {
    run.vars = updatedVars;
    return true;
  }
  return false;
}

export async function markDispatchOperationState(
  db: AdminClient,
  run: FlowRunRow,
  operationId: string,
  state: DeliveryState,
  fencing?: FencingContext,
  errorMsg?: string,
): Promise<boolean> {
  const vars = (run.vars ?? {}) as Record<string, unknown>;
  const claims = ((vars.__dispatch_claims ?? {}) as Record<string, DispatchClaimRecord>);
  const currentClaim = claims[operationId];

  const updatedClaim: DispatchClaimRecord = {
    ...(currentClaim ?? {}),
    state,
    error: errorMsg ?? null,
    owner_token: fencing?.leaseToken ?? currentClaim?.owner_token,
    fencing_token: fencing?.fencingToken ?? currentClaim?.fencing_token,
    claimed_at: currentClaim?.claimed_at ?? new Date().toISOString(),
  };

  const updatedClaims = { ...claims, [operationId]: updatedClaim };
  const updatedVars = { ...vars, __dispatch_claims: updatedClaims };

  const query = db
    .from("flow_runs")
    .update({ vars: updatedVars })
    .eq("id", run.id);

  if (fencing) {
    query.eq("transition_seq", fencing.fencingToken);
  }

  const { error } = await query;
  if (!error) {
    run.vars = updatedVars;
    return true;
  }
  return false;
}

export async function executeGuardedExternalDispatch(
  options: GuardedDispatchOptions,
  sendFn: () => Promise<{ whatsapp_message_id?: string | null; message_id?: string | null }>,
): Promise<GuardedDispatchResult> {
  const { db, run, nodeKey, operationId, fencing, blockId, blockIndex, nodeType, onBeforeProviderCall } = options;

  // 1. Idempotency Check: Has this operation already been sent and confirmed?
  const alreadySent = await hasAlreadySentMessage(db, {
    runId: run.id,
    nodeKey,
    blockId,
    blockIndex,
    operationId,
  });
  if (alreadySent) {
    await logEvent(db, run.id, "node_entered", nodeKey, {
      recovery_skipped_duplicate_send: true,
      node_key: nodeKey,
      operation_id: operationId,
      block_id: blockId,
      block_index: blockIndex,
      delivery_state: "sent",
    });
    return { outcome: "skipped_duplicate" };
  }

  // 2. Pre-dispatch Lease & Clock Guard (Stale Worker Protection)
  if (fencing) {
    if (fencing.leaseExpiresAt) {
      const expiryMs =
        typeof fencing.leaseExpiresAt === "number"
          ? fencing.leaseExpiresAt
          : new Date(fencing.leaseExpiresAt).getTime();
      if (Date.now() >= expiryMs) {
        await logEvent(db, run.id, "error", nodeKey, {
          reason: "stale_worker_side_effect_prevented",
          detail: "Lease expired locally before external dispatch",
          operation_id: operationId,
          fencing_token: fencing.fencingToken,
        });
        return { outcome: "fenced" };
      }
    }

    const isOwner = await verifyLeaseOwnership(db, run.id, fencing);
    if (!isOwner) {
      await logEvent(db, run.id, "error", nodeKey, {
        reason: "stale_worker_side_effect_prevented",
        detail: "Lease ownership lost in database before external dispatch",
        operation_id: operationId,
        fencing_token: fencing.fencingToken,
      });
      return { outcome: "fenced" };
    }
  }

  // 3. Durable Operation Claim (prevents second worker from taking over an unresolved in-flight dispatch)
  const claimRes = await claimDispatchOwnership(db, run, operationId, fencing);
  if (!claimRes.claimed) {
    if (claimRes.existingState === "sent") {
      return { outcome: "skipped_duplicate", externalMessageId: claimRes.externalMessageId };
    }
    if (claimRes.existingState === "uncertain") {
      return { outcome: "uncertain", error: "operation_previously_marked_uncertain" };
    }
    // Another worker holds active dispatch claim or worker is fenced
    await logEvent(db, run.id, "error", nodeKey, {
      reason: "stale_worker_side_effect_prevented",
      detail: "Dispatch claim denied or owned by another worker",
      operation_id: operationId,
      fencing_token: fencing?.fencingToken,
    });
    return { outcome: "fenced" };
  }

  // 4. Record 'dispatching' state & pre-dispatch intent event
  await logEvent(db, run.id, "node_entered", nodeKey, {
    message_dispatch_intent: true,
    delivery_state: "dispatching",
    operation_id: operationId,
    block_id: blockId,
    block_index: blockIndex,
    fencing_token: fencing?.fencingToken,
  });

  // 5. Simulation Hook (e.g. artificial stall between claim and provider invocation)
  if (onBeforeProviderCall) {
    await onBeforeProviderCall();
  }

  // 6. Immediate Pre-Socket / Pre-Provider Invocation Verification
  const preCheck = await verifyDispatchOwnership(db, run.id, operationId, fencing);
  if (!preCheck.valid) {
    await logEvent(db, run.id, "error", nodeKey, {
      reason: "stale_worker_side_effect_prevented",
      detail: preCheck.reason || "Dispatch claim lost prior to provider invocation",
      operation_id: operationId,
      fencing_token: fencing?.fencingToken,
    });
    return { outcome: "fenced" };
  }

  // 7. Execute external send with uncertain / failure classification
  try {
    const res = await sendFn();
    const externalId = res.whatsapp_message_id || res.message_id || "confirmed";

    await markDispatchOperationSent(db, run, operationId, externalId, fencing);

    await logEvent(db, run.id, "message_sent", nodeKey, {
      node_type: nodeType,
      delivery_state: "sent",
      whatsapp_message_id: externalId,
      operation_id: operationId,
      block_id: blockId,
      block_index: blockIndex,
      fencing_token: fencing?.fencingToken,
    });

    return { outcome: "sent", externalMessageId: externalId };
  } catch (err: unknown) {
    if (fencing && !(await verifyLeaseOwnership(db, run.id, fencing))) {
      return { outcome: "fenced" };
    }

    const errorMsg = err instanceof Error ? err.message : String(err);
    const isTimeout =
      errorMsg.includes("timeout") ||
      errorMsg.includes("ETIMEDOUT") ||
      errorMsg.includes("ECONNRESET") ||
      errorMsg.includes("network error") ||
      errorMsg.includes("504") ||
      errorMsg.includes("502");

    if (isTimeout) {
      await markDispatchOperationState(db, run, operationId, "uncertain", fencing, errorMsg);
      await logEvent(db, run.id, "error", nodeKey, {
        delivery_state: "uncertain",
        reason: "ambiguous_provider_timeout",
        detail: errorMsg,
        operation_id: operationId,
        block_id: blockId,
        block_index: blockIndex,
        fencing_token: fencing?.fencingToken,
      });
      return { outcome: "uncertain", error: errorMsg };
    }

    const isTerminal =
      errorMsg.includes("not allowed") ||
      errorMsg.includes("invalid") ||
      errorMsg.includes("not found") ||
      errorMsg.includes("unauthorized") ||
      errorMsg.includes("400") ||
      errorMsg.includes("401") ||
      errorMsg.includes("403") ||
      errorMsg.includes("404");

    const state = isTerminal ? "failed_terminal" : "failed_retryable";
    await markDispatchOperationState(db, run, operationId, state, fencing, errorMsg);
    await logEvent(db, run.id, "error", nodeKey, {
      delivery_state: state,
      reason: isTerminal ? "send_failed_terminal" : "send_failed_retryable",
      detail: errorMsg,
      operation_id: operationId,
      block_id: blockId,
      block_index: blockIndex,
      fencing_token: fencing?.fencingToken,
    });

    return { outcome: "failed", error: errorMsg, terminal: isTerminal };
  }
}

// ============================================================
// The synchronous advance loop. Walks through auto-advance nodes
// until it hits one that suspends (send_buttons/send_list) or
// terminates (handoff/end). Each suspending node persists the
// new current_node_key before returning.
// ============================================================

export async function advanceFromNodeKey(
  db: AdminClient,
  run: FlowRunRow,
  startNodeKey: string,
  nodes: Map<string, FlowNodeRow>,
  fencing?: FencingContext,
): Promise<{ outcome: "advanced" | "completed" | "handed_off" | "fenced" }> {
  let currentKey: string | null = startNodeKey;
  for (let safety = 0; safety < MAX_NODES_PER_ADVANCE; safety += 1) {
    if (fencing && !(await verifyLeaseOwnership(db, run.id, fencing))) {
      await logEvent(db, run.id, "error", currentKey, {
        reason: "fenced_out_stale_worker",
        fencing_token: fencing.fencingToken,
        lease_token: fencing.leaseToken,
      });
      return { outcome: "fenced" };
    }

    if (!currentKey) {
      await logEvent(db, run.id, "error", null, {
        reason: "next_node_key was null mid-advance",
      });
      await endRun(db, run.id, "failed", "missing_next_node", fencing);
      return { outcome: "completed" };
    }
    const node: FlowNodeRow | null = nodes.get(currentKey) ?? null;
    if (!node) {
      await logEvent(db, run.id, "error", currentKey, {
        reason: "node_not_found",
      });
      await endRun(db, run.id, "failed", "node_not_found", fencing);
      return { outcome: "completed" };
    }
    await logEvent(db, run.id, "node_entered", node.node_key, {
      node_type: node.node_type,
    });

    if (node.node_type === "start") {
      currentKey = (node.config as unknown as StartNodeConfig).next_node_key;
      continue;
    }
    if (node.node_type === "send_message") {
      const cfg = node.config as unknown as SendMessageNodeConfig;
      const opId = `${run.id}:${node.node_key}:main`;
      const dispatchRes = await executeGuardedExternalDispatch(
        {
          db,
          run,
          nodeKey: node.node_key,
          operationId: opId,
          fencing,
          nodeType: "send_message",
        },
        () =>
          engineSendText({
            accountId: run.account_id,
            userId: run.user_id,
            conversationId: run.conversation_id!,
            contactId: run.contact_id!,
            text: interpolateVars(cfg.text, run.vars),
          }),
      );

      if (dispatchRes.outcome === "fenced") {
        return { outcome: "fenced" };
      }
      if (dispatchRes.outcome === "uncertain") {
        await endRun(db, run.id, "failed", "ambiguous_provider_timeout", fencing);
        return { outcome: "completed" };
      }
      if (dispatchRes.outcome === "failed") {
        await logEvent(db, run.id, "error", node.node_key, {
          reason: "send_text_failed",
          detail: dispatchRes.error,
        });
        await endRun(db, run.id, "failed", "send_text_failed", fencing);
        return { outcome: "completed" };
      }

      currentKey = cfg.next_node_key;
      continue;
    }
    if (node.node_type === "send_media") {
      const cfg = node.config as unknown as SendMediaNodeConfig;
      const opId = `${run.id}:${node.node_key}:main`;
      const dispatchRes = await executeGuardedExternalDispatch(
        {
          db,
          run,
          nodeKey: node.node_key,
          operationId: opId,
          fencing,
          nodeType: "send_media",
        },
        () =>
          engineSendMedia({
            accountId: run.account_id,
            userId: run.user_id,
            conversationId: run.conversation_id!,
            contactId: run.contact_id!,
            kind: cfg.media_type,
            link: cfg.media_url,
            caption: cfg.caption
              ? interpolateVars(cfg.caption, run.vars)
              : undefined,
            filename: cfg.filename,
          }),
      );

      if (dispatchRes.outcome === "fenced") {
        return { outcome: "fenced" };
      }
      if (dispatchRes.outcome === "uncertain") {
        await endRun(db, run.id, "failed", "ambiguous_provider_timeout", fencing);
        return { outcome: "completed" };
      }
      if (dispatchRes.outcome === "failed") {
        await logEvent(db, run.id, "error", node.node_key, {
          reason: "send_media_failed",
          detail: dispatchRes.error,
        });
        await endRun(db, run.id, "failed", "send_media_failed", fencing);
        return { outcome: "completed" };
      }

      currentKey = cfg.next_node_key;
      continue;
    }
    if (node.node_type === "collect_input") {
      // Send the prompt and suspend. Customer's next TEXT reply will
      // wake us up via handleReplyForActiveRun's collect_input branch.
      const cfg = node.config as unknown as CollectInputNodeConfig;
      const opId = `${run.id}:${node.node_key}:main`;
      const dispatchRes = await executeGuardedExternalDispatch(
        {
          db,
          run,
          nodeKey: node.node_key,
          operationId: opId,
          fencing,
          nodeType: "collect_input",
        },
        () =>
          engineSendText({
            accountId: run.account_id,
            userId: run.user_id,
            conversationId: run.conversation_id!,
            contactId: run.contact_id!,
            text: interpolateVars(cfg.prompt_text, run.vars),
          }),
      );

      if (dispatchRes.outcome === "fenced") {
        return { outcome: "fenced" };
      }
      if (dispatchRes.outcome === "uncertain") {
        await endRun(db, run.id, "failed", "ambiguous_provider_timeout", fencing);
        return { outcome: "completed" };
      }
      if (dispatchRes.outcome === "failed") {
        await logEvent(db, run.id, "error", node.node_key, {
          reason: "collect_input_prompt_failed",
          detail: dispatchRes.error,
        });
        await endRun(db, run.id, "failed", "collect_input_prompt_failed", fencing);
        return { outcome: "completed" };
      }

      if (dispatchRes.outcome === "sent") {
        const { data: msg } = await db
          .from("messages")
          .select("id")
          .eq("message_id", dispatchRes.externalMessageId)
          .maybeSingle();
        await db
          .from("flow_runs")
          .update({
            last_prompt_message_id: (msg as { id: string } | null)?.id ?? null,
          })
          .eq("id", run.id);
      }

      const advanced = await advanceCurrentNodeKey(
        db,
        run.id,
        run.current_node_key,
        node.node_key,
        fencing,
      );
      if (!advanced) {
        if (fencing && !(await verifyLeaseOwnership(db, run.id, fencing))) {
          return { outcome: "fenced" };
        }
        await logEvent(db, run.id, "error", node.node_key, {
          reason: "lost_race_during_advance",
        });
      }
      return { outcome: "advanced" };
    }
    if (node.node_type === "condition") {
      const cfg = node.config as unknown as ConditionNodeConfig;
      let branch: "true" | "false";
      try {
        branch = (await evaluateConditionNode(db, run, cfg))
          ? "true"
          : "false";
      } catch (err) {
        if (fencing && !(await verifyLeaseOwnership(db, run.id, fencing))) {
          return { outcome: "fenced" };
        }
        await logEvent(db, run.id, "error", node.node_key, {
          reason: "condition_evaluation_failed",
          detail: err instanceof Error ? err.message : String(err),
        });
        await endRun(db, run.id, "failed", "condition_evaluation_failed", fencing);
        return { outcome: "completed" };
      }
      currentKey =
        branch === "true" ? cfg.true_next : cfg.false_next;
      await logEvent(db, run.id, "node_entered", node.node_key, {
        condition_result: branch,
        advancing_to: currentKey,
      });
      continue;
    }
    if (node.node_type === "set_tag") {
      const cfg = node.config as unknown as SetTagNodeConfig;
      if (fencing && !(await verifyLeaseOwnership(db, run.id, fencing))) {
        return { outcome: "fenced" };
      }
      try {
        if (cfg.mode === "add") {
          await addContactTagAndDispatch({
            db,
            accountId: run.account_id,
            contactId: run.contact_id!,
            tagId: cfg.tag_id,
            context: {
              conversation_id: run.conversation_id ?? undefined,
              vars: run.vars,
            },
          });
        } else {
          await removeContactTag(db, {
            accountId: run.account_id,
            contactId: run.contact_id!,
            tagId: cfg.tag_id,
          });
        }
      } catch (err) {
        // Non-fatal — log + advance. A tag-write failure shouldn't
        // strand the customer mid-flow.
        await logEvent(db, run.id, "error", node.node_key, {
          reason: "set_tag_failed",
          detail: err instanceof Error ? err.message : String(err),
        });
      }
      currentKey = cfg.next_node_key;
      continue;
    }
    if (node.node_type === "send_buttons") {
      // Same failure contract as send_message / send_media /
      // collect_input above: log + fail the run. Previously an
      // exception here (Meta error, or meta-api's length validation —
      // now reachable via interpolation, see sendButtonsAndSuspend)
      // escaped to dispatchInboundToFlows' catch, which only
      // console.error'd and left the run active + stuck on the prior
      // node with nothing in flow_run_events.
      try {
        await sendButtonsAndSuspend(db, run, node, fencing);
      } catch (err) {
        if (fencing && !(await verifyLeaseOwnership(db, run.id, fencing))) {
          return { outcome: "fenced" };
        }
        await logEvent(db, run.id, "error", node.node_key, {
          reason: "send_buttons_failed",
          detail: err instanceof Error ? err.message : String(err),
        });
        await endRun(db, run.id, "failed", "send_buttons_failed", fencing);
        return { outcome: "completed" };
      }
      // Persist the new current_node_key via optimistic UPDATE.
      const advanced = await advanceCurrentNodeKey(
        db,
        run.id,
        run.current_node_key,
        node.node_key,
        fencing,
      );
      if (!advanced) {
        if (fencing && !(await verifyLeaseOwnership(db, run.id, fencing))) {
          return { outcome: "fenced" };
        }
        await logEvent(db, run.id, "error", node.node_key, {
          reason: "lost_race_during_advance",
        });
      }
      return { outcome: "advanced" };
    }
    if (node.node_type === "send_list") {
      try {
        await sendListAndSuspend(db, run, node, fencing);
      } catch (err) {
        if (fencing && !(await verifyLeaseOwnership(db, run.id, fencing))) {
          return { outcome: "fenced" };
        }
        await logEvent(db, run.id, "error", node.node_key, {
          reason: "send_list_failed",
          detail: err instanceof Error ? err.message : String(err),
        });
        await endRun(db, run.id, "failed", "send_list_failed", fencing);
        return { outcome: "completed" };
      }
      const advanced = await advanceCurrentNodeKey(
        db,
        run.id,
        run.current_node_key,
        node.node_key,
        fencing,
      );
      if (!advanced) {
        if (fencing && !(await verifyLeaseOwnership(db, run.id, fencing))) {
          return { outcome: "fenced" };
        }
        await logEvent(db, run.id, "error", node.node_key, {
          reason: "lost_race_during_advance",
        });
      }
      return { outcome: "advanced" };
    }
    if (node.node_type === "group") {
      const cfg = node.config as unknown as GroupNodeConfig;
      const blocks = cfg.blocks ?? [];
      const startIndex =
        typeof run.vars.__group_block_index === "number"
          ? (run.vars.__group_block_index as number)
          : 0;

      await logEvent(db, run.id, "node_entered", node.node_key, {
        node_type: "group",
        block_count: blocks.length,
        resuming_at_block: startIndex,
      });

      let nextBranchKey: string | null = null;
      let suspended = false;

      for (let i = startIndex; i < blocks.length; i += 1) {
        if (fencing && !(await verifyLeaseOwnership(db, run.id, fencing))) {
          return { outcome: "fenced" };
        }

        const block = blocks[i];
        if (!block) continue;

        if (block.block_type === "message") {
          const opId = `${run.id}:${node.node_key}:${block.id ? `blk_${block.id}` : `idx_${i}`}`;
          const dispatchRes = await executeGuardedExternalDispatch(
            {
              db,
              run,
              nodeKey: node.node_key,
              operationId: opId,
              fencing,
              blockId: block.id,
              blockIndex: i,
              nodeType: "group_message",
            },
            () =>
              block.media_url
                ? engineSendMedia({
                    accountId: run.account_id,
                    userId: run.user_id,
                    conversationId: run.conversation_id!,
                    contactId: run.contact_id!,
                    kind: block.media_type ?? "image",
                    link: block.media_url,
                    caption: block.text ? interpolateVars(block.text, run.vars) : undefined,
                  })
                : engineSendText({
                    accountId: run.account_id,
                    userId: run.user_id,
                    conversationId: run.conversation_id!,
                    contactId: run.contact_id!,
                    text: interpolateVars(block.text, run.vars),
                  }),
          );

          if (dispatchRes.outcome === "fenced") {
            return { outcome: "fenced" };
          }
          if (dispatchRes.outcome === "uncertain") {
            await endRun(db, run.id, "failed", "ambiguous_provider_timeout", fencing);
            return { outcome: "completed" };
          }
          if (dispatchRes.outcome === "failed") {
            await logEvent(db, run.id, "error", node.node_key, {
              reason: "group_message_block_failed",
              block_id: block.id,
              detail: dispatchRes.error,
            });
            await endRun(db, run.id, "failed", "group_message_block_failed", fencing);
            return { outcome: "completed" };
          }

          run.vars.__group_block_index = i + 1;
          const updateRes = await updateFencedRun(
            db,
            run.id,
            { vars: { ...run.vars } },
            fencing,
          );
          if (!updateRes.success) {
            return { outcome: "fenced" };
          }
          continue;
        }

        if (block.block_type === "input") {
          const opId = `${run.id}:${node.node_key}:blk_${block.id}`;
          const dispatchRes = await executeGuardedExternalDispatch(
            {
              db,
              run,
              nodeKey: node.node_key,
              operationId: opId,
              fencing,
              blockId: block.id,
              blockIndex: i,
              nodeType: "group_input",
            },
            async () => {
              if (block.input_type === "buttons" && block.buttons && block.buttons.length > 0) {
                return engineSendInteractiveButtons({
                  accountId: run.account_id,
                  userId: run.user_id,
                  conversationId: run.conversation_id!,
                  contactId: run.contact_id!,
                  bodyText: interpolateVars(block.prompt_text, run.vars),
                  buttons: block.buttons.map((b) => ({
                    id: b.reply_id,
                    title: interpolateVars(b.title, run.vars),
                  })),
                });
              } else if (block.input_type === "list" && block.sections && block.sections.length > 0) {
                return engineSendInteractiveList({
                  accountId: run.account_id,
                  userId: run.user_id,
                  conversationId: run.conversation_id!,
                  contactId: run.contact_id!,
                  bodyText: interpolateVars(block.prompt_text, run.vars),
                  buttonLabel: "Select",
                  sections: block.sections.map((s) => ({
                    title: s.title ? interpolateVars(s.title, run.vars) : undefined,
                    rows: s.rows.map((r) => ({
                      id: r.reply_id,
                      title: interpolateVars(r.title, run.vars),
                      description: r.description ? interpolateVars(r.description, run.vars) : undefined,
                    })),
                  })),
                });
              } else {
                return engineSendText({
                  accountId: run.account_id,
                  userId: run.user_id,
                  conversationId: run.conversation_id!,
                  contactId: run.contact_id!,
                  text: interpolateVars(block.prompt_text, run.vars),
                });
              }
            },
          );

          if (dispatchRes.outcome === "fenced") {
            return { outcome: "fenced" };
          }
          if (dispatchRes.outcome === "uncertain") {
            await endRun(db, run.id, "failed", "ambiguous_provider_timeout", fencing);
            return { outcome: "completed" };
          }
          if (dispatchRes.outcome === "failed") {
            await logEvent(db, run.id, "error", node.node_key, {
              reason: "group_input_block_failed",
              block_id: block.id,
              detail: dispatchRes.error,
            });
            await endRun(db, run.id, "failed", "group_input_block_failed", fencing);
            return { outcome: "completed" };
          }

          const nextSeq = (run.transition_seq ?? 0) + 1;
          const updatedVars: Record<string, unknown> = {
            ...run.vars,
            __group_block_index: i,
            __group_waiting_var_key: block.var_key,
            __group_waiting_input_type: block.input_type,
          };
          delete updatedVars.__wait_lease;

          const suspendRes = await updateFencedRun(
            db,
            run.id,
            {
              vars: updatedVars,
              current_node_key: node.node_key,
              last_node_key: node.node_key,
              transition_seq: nextSeq,
              wake_at: null,
              last_advanced_at: new Date().toISOString(),
            },
            fencing,
          );

          if (!suspendRes.success) {
            return { outcome: "fenced" };
          }

          run.vars = updatedVars;
          run.wake_at = null;
          run.transition_seq = nextSeq;
          run.current_node_key = node.node_key;
          suspended = true;
          return { outcome: "advanced" };
        }

        if (block.block_type === "wait") {
          const wakeAt = new Date(Date.now() + block.delay_seconds * 1000);
          const nextSeq = (run.transition_seq ?? 0) + 1;
          const updatedVars: Record<string, unknown> = {
            ...run.vars,
            __group_block_index: i + 1,
          };
          delete updatedVars.__group_waiting_var_key;
          delete updatedVars.__group_waiting_input_type;
          delete updatedVars.__wait_lease;

          const waitRes = await updateFencedRun(
            db,
            run.id,
            {
              wake_at: wakeAt.toISOString(),
              vars: updatedVars,
              current_node_key: node.node_key,
              last_node_key: node.node_key,
              transition_seq: nextSeq,
              last_advanced_at: new Date().toISOString(),
            },
            fencing,
          );

          if (!waitRes.success) {
            return { outcome: "fenced" };
          }

          run.wake_at = wakeAt.toISOString();
          run.vars = updatedVars;
          run.transition_seq = nextSeq;
          run.current_node_key = node.node_key;

          await logEvent(db, run.id, "node_entered", node.node_key, {
            block_id: block.id,
            block_type: "wait",
            delay_seconds: block.delay_seconds,
            wake_at: wakeAt.toISOString(),
          });

          suspended = true;
          return { outcome: "advanced" };
        }

        if (block.block_type === "condition") {
          let matched = false;
          if (block.rules && block.rules.length > 0) {
            const mode = block.match_mode || "all";
            const results: boolean[] = [];
            for (const r of block.rules) {
              const res = await evaluateBlockConditionRule(db, run, r);
              results.push(res);
            }
            matched = mode === "all" ? results.every(Boolean) : results.some(Boolean);
          }
          if (matched && block.true_next) {
            nextBranchKey = block.true_next;
            break;
          } else if (!matched && block.false_next) {
            nextBranchKey = block.false_next;
            break;
          }
          continue;
        }

        if (block.block_type === "ai_agent") {
          if (fencing && !(await verifyLeaseOwnership(db, run.id, fencing))) {
            return { outcome: "fenced" };
          }
          try {
            const { executeCentralAgentRuntime } = await import("@/lib/ai/runtime/engine");
            const lastMsg = run.vars.__last_customer_message as string | undefined;
            const result = await executeCentralAgentRuntime({
              accountId: run.account_id,
              conversationId: run.conversation_id ?? undefined,
              contactId: run.contact_id ?? undefined,
              incomingMessage: lastMsg ?? "",
              channel: "workflow",
              preferredAgentId: block.agent_id ?? undefined,
            });

            if (result.handoffTriggered) {
              await executeHandoff(db, run, node, fencing);
              return { outcome: "handed_off" };
            }

            if (block.output_var) {
              run.vars[block.output_var] = result.replyText ?? "";
            }
            const updateRes = await updateFencedRun(
              db,
              run.id,
              { vars: { ...run.vars } },
              fencing,
            );
            if (!updateRes.success) {
              return { outcome: "fenced" };
            }

            await logEvent(db, run.id, "node_entered", node.node_key, {
              block_id: block.id,
              block_type: "ai_agent",
              output_var: block.output_var,
              response_length: result.replyText?.length ?? 0,
            });

            if (block.next_node_key) {
              nextBranchKey = block.next_node_key;
              break;
            }
          } catch (err) {
            if (fencing && !(await verifyLeaseOwnership(db, run.id, fencing))) {
              return { outcome: "fenced" };
            }
            await logEvent(db, run.id, "error", node.node_key, {
              reason: "group_ai_agent_block_failed",
              block_id: block.id,
              detail: err instanceof Error ? err.message : String(err),
            });
            await endRun(db, run.id, "failed", "group_ai_agent_block_failed", fencing);
            return { outcome: "completed" };
          }
          continue;
        }

        if (block.block_type === "http_fetch") {
          if (fencing && !(await verifyLeaseOwnership(db, run.id, fencing))) {
            return { outcome: "fenced" };
          }
          try {
            const result = await executeSafeHttpFetch(
              {
                url: block.url,
                method: block.method,
                headers: block.headers,
                body: block.body,
              },
              run.vars,
            );
            if (block.output_var) {
              run.vars[block.output_var] =
                result.parsedJson !== undefined
                  ? typeof result.parsedJson === "object"
                    ? JSON.stringify(result.parsedJson)
                    : String(result.parsedJson)
                  : result.bodyText;
            }
            const updateRes = await updateFencedRun(
              db,
              run.id,
              { vars: { ...run.vars } },
              fencing,
            );
            if (!updateRes.success) {
              return { outcome: "fenced" };
            }

            await logEvent(db, run.id, "node_entered", node.node_key, {
              block_id: block.id,
              block_type: "http_fetch",
              status: result.status,
            });

            if (block.next_node_key) {
              nextBranchKey = block.next_node_key;
              break;
            }
          } catch (err) {
            if (fencing && !(await verifyLeaseOwnership(db, run.id, fencing))) {
              return { outcome: "fenced" };
            }
            await logEvent(db, run.id, "error", node.node_key, {
              reason: "group_http_fetch_block_failed",
              block_id: block.id,
              detail: err instanceof Error ? err.message : String(err),
            });
            await endRun(db, run.id, "failed", "group_http_fetch_block_failed", fencing);
            return { outcome: "completed" };
          }
          continue;
        }
      }

      if (suspended) {
        return { outcome: "advanced" };
      }

      // Group finished all blocks or branched out!
      const cleanVars = { ...run.vars };
      delete cleanVars.__group_block_index;
      delete cleanVars.__group_waiting_var_key;
      delete cleanVars.__group_waiting_input_type;
      run.vars = cleanVars;

      const groupEndRes = await updateFencedRun(
        db,
        run.id,
        { vars: cleanVars },
        fencing,
      );
      if (!groupEndRes.success) {
        return { outcome: "fenced" };
      }

      currentKey = nextBranchKey ?? cfg.next_node_key ?? null;
      continue;
    }
    if (node.node_type === "ai_agent") {
      const cfg = node.config as unknown as AiAgentNodeConfig;
      if (fencing && !(await verifyLeaseOwnership(db, run.id, fencing))) {
        return { outcome: "fenced" };
      }
      try {
        // Dynamically import to avoid circular dependency when the runtime
        // isn't needed by the rest of the flows module.
        const { executeCentralAgentRuntime } = await import("@/lib/ai/runtime/engine");
        const lastMsg = run.vars.__last_customer_message as string | undefined;
        const result = await executeCentralAgentRuntime({
          accountId: run.account_id,
          conversationId: run.conversation_id ?? undefined,
          contactId: run.contact_id ?? undefined,
          incomingMessage: lastMsg ?? "",
          channel: "workflow",
          preferredAgentId: cfg.agent_id ?? undefined,
        });

        if (result.handoffTriggered) {
          await executeHandoff(db, run, node, fencing);
          return { outcome: "handed_off" };
        }

        const newVars = {
          ...run.vars,
          [cfg.output_var]: result.replyText ?? "",
        };
        const updateRes = await updateFencedRun(
          db,
          run.id,
          { vars: newVars },
          fencing,
        );
        if (!updateRes.success) {
          return { outcome: "fenced" };
        }
        run.vars = newVars;
        await logEvent(db, run.id, "node_entered", node.node_key, {
          node_type: "ai_agent",
          output_var: cfg.output_var,
          response_length: result.replyText?.length ?? 0,
        });
      } catch (err) {
        if (fencing && !(await verifyLeaseOwnership(db, run.id, fencing))) {
          return { outcome: "fenced" };
        }
        await logEvent(db, run.id, "error", node.node_key, {
          reason: "ai_agent_failed",
          detail: err instanceof Error ? err.message : String(err),
        });
        await endRun(db, run.id, "failed", "ai_agent_failed", fencing);
        return { outcome: "completed" };
      }
      currentKey = cfg.next_node_key;
      continue;
    }
    if (node.node_type === "http_fetch") {
      const cfg = node.config as unknown as HttpFetchNodeConfig;
      if (fencing && !(await verifyLeaseOwnership(db, run.id, fencing))) {
        return { outcome: "fenced" };
      }
      try {
        const result = await executeSafeHttpFetch(
          {
            url: cfg.url,
            method: cfg.method,
            headers: cfg.headers,
            body: cfg.body,
          },
          run.vars,
        );
        if (cfg.output_var) {
          const storedValue =
            result.parsedJson !== undefined
              ? typeof result.parsedJson === "object"
                ? JSON.stringify(result.parsedJson)
                : String(result.parsedJson)
              : result.bodyText;
          const newVars = { ...run.vars, [cfg.output_var]: storedValue };
          const updateRes = await updateFencedRun(
            db,
            run.id,
            { vars: newVars },
            fencing,
          );
          if (!updateRes.success) {
            return { outcome: "fenced" };
          }
          run.vars = newVars;
        }
        await logEvent(db, run.id, "node_entered", node.node_key, {
          node_type: "http_fetch",
          status: result.status,
          response_length: result.bodyText?.length ?? 0,
        });
      } catch (err) {
        if (fencing && !(await verifyLeaseOwnership(db, run.id, fencing))) {
          return { outcome: "fenced" };
        }
        await logEvent(db, run.id, "error", node.node_key, {
          reason: "http_fetch_failed",
          detail: err instanceof Error ? err.message : String(err),
        });
        await endRun(db, run.id, "failed", "http_fetch_failed", fencing);
        return { outcome: "completed" };
      }
      currentKey = cfg.next_node_key;
      continue;
    }
    if (node.node_type === "wait") {
      const cfg = node.config as unknown as WaitNodeConfig;
      const wakeAt = new Date(Date.now() + cfg.delay_seconds * 1000);
      const nextSeq = (run.transition_seq ?? 0) + 1;
      const cleanVars = { ...run.vars };
      delete cleanVars.__wait_lease;

      const waitRes = await updateFencedRun(
        db,
        run.id,
        {
          wake_at: wakeAt.toISOString(),
          vars: cleanVars,
          current_node_key: cfg.next_node_key,
          last_node_key: node.node_key,
          transition_seq: nextSeq,
          last_advanced_at: new Date().toISOString(),
        },
        fencing,
      );

      if (!waitRes.success) {
        console.error("[flows] Failed to suspend wait node: fencing token mismatch");
        await logEvent(db, run.id, "error", node.node_key, {
          reason: "wait_suspension_failed",
          detail: "fencing_token_mismatch",
        });
        return { outcome: "fenced" };
      }

      run.wake_at = wakeAt.toISOString();
      run.vars = cleanVars;
      run.current_node_key = cfg.next_node_key;
      run.last_node_key = node.node_key;
      run.transition_seq = nextSeq;

      await logEvent(db, run.id, "node_entered", node.node_key, {
        node_type: "wait",
        delay_seconds: cfg.delay_seconds,
        wake_at: wakeAt.toISOString(),
        next_node_key: cfg.next_node_key,
      });

      // Wait node suspends execution. It does NOT auto-advance.
      // The scheduled cron sweeper (`resumeDueWaitingFlowRuns`) will resume
      // this run once `wake_at <= NOW()`.
      return { outcome: "advanced" };
    }
    if (node.node_type === "handoff") {
      await executeHandoff(db, run, node, fencing);
      return { outcome: "handed_off" };
    }
    if (node.node_type === "end") {
      await logEvent(db, run.id, "completed", node.node_key);
      const ended = await endRun(db, run.id, "completed", "end_node", fencing);
      if (!ended) return { outcome: "fenced" };
      return { outcome: "completed" };
    }
    // Unknown node type — shouldn't happen given the CHECK constraint.
    await logEvent(db, run.id, "error", node.node_key, {
      reason: `unknown_node_type:${node.node_type}`,
    });
    await endRun(db, run.id, "failed", "unknown_node_type", fencing);
    return { outcome: "completed" };
  }
  // Safety break — log + fail.
  await logEvent(db, run.id, "error", currentKey, {
    reason: "advance_loop_safety_break",
  });
  await endRun(db, run.id, "failed", "advance_loop_overflow", fencing);
  return { outcome: "completed" };
}

/**
 * Optimistic UPDATE — only advance current_node_key when it matches
 * the value we read at the top of dispatch. If another webhook beat
 * us, the row's pointer has already moved and our UPDATE returns
 * zero rows; we treat that as a no-op and let the other run continue.
 */
async function advanceCurrentNodeKey(
  db: AdminClient,
  runId: string,
  expectedOldKey: string | null,
  newKey: string,
  fencing?: FencingContext,
): Promise<boolean> {
  const updatePayload: Record<string, unknown> = {
    current_node_key: newKey,
    last_advanced_at: new Date().toISOString(),
    wake_at: null,
  };
  if (fencing) {
    updatePayload.transition_seq = fencing.fencingToken + 1;
  }
  let q = db
    .from("flow_runs")
    .update(updatePayload)
    .eq("id", runId)
    .eq("status", "active");
  if (expectedOldKey === null) {
    q = q.is("current_node_key", null);
  } else {
    q = q.eq("current_node_key", expectedOldKey);
  }
  if (fencing) {
    q = q.eq("transition_seq", fencing.fencingToken);
  }
  const { data, error } = await q.select("id, transition_seq");
  if (error) {
    console.error("[flows] advanceCurrentNodeKey error:", error.message);
    return false;
  }
  const ok = Array.isArray(data) && data.length > 0;
  if (ok && fencing) {
    fencing.fencingToken += 1;
  }
  return ok;
}

async function claimReplyTransition(
  db: AdminClient,
  run: FlowRunRow,
  nextNodeKey: string,
  extra: Record<string, unknown> = {},
): Promise<boolean> {
  const fromKey = run.current_node_key;
  if (fromKey === null) return false;
  const nextSeq = (run.transition_seq ?? 0) + 1;
  const { data, error } = await db
    .from("flow_runs")
    .update({
      ...extra,
      current_node_key: nextNodeKey,
      transition_seq: nextSeq,
      reprompt_count: 0,
      last_advanced_at: new Date().toISOString(),
    })
    .eq("id", run.id)
    .eq("status", "active")
    .eq("current_node_key", fromKey)
    .eq("transition_seq", run.transition_seq ?? 0)
    .select("id");
  if (error) {
    console.error("[flows] claimReplyTransition error:", error.message);
    return false;
  }
  if (!Array.isArray(data) || data.length !== 1) return false;
  run.current_node_key = nextNodeKey;
  run.transition_seq = nextSeq;
  run.reprompt_count = 0;
  return true;
}

async function closeActiveRun(
  db: AdminClient,
  run: FlowRunRow,
  closure: ActiveRunClosure,
  now: Date,
): Promise<void> {
  if (closure.kind === "timeout") {
    await markRunTimedOut(db, run.id, closure.check, "timed_out_on_reply", now);
    return;
  }
  await endRun(
    db,
    run.id,
    closure.kind === "cancel" ? "cancelled" : "failed",
    closure.reason,
  );
}

// ============================================================
// Public entry point — the webhook calls this on every inbound.
// ============================================================

export async function dispatchInboundToFlows(
  input: DispatchInboundInput & { isFirstInboundMessage: boolean },
): Promise<DispatchInboundResult> {
  const db = supabaseAdmin();
  let ownedRunId: string | null = null;
  try {
    const activeRun = await loadActiveRunForContact(
      db,
      input.accountId,
      input.contactId,
    );

    // Idempotency — only matters if there's already a run for this
    // contact. For new runs, the partial unique index catches duplicate
    // starts at INSERT time.
    if (activeRun) {
      ownedRunId = activeRun.id;
      const dupe = await isDuplicateInbound(
        db,
        input.accountId,
        input.contactId,
        input.message.meta_message_id,
      );
      if (dupe) {
        return {
          consumed: true,
          flow_run_id: activeRun.id,
          outcome: "duplicate_inbound_ignored",
        };
      }
      // One SELECT for the whole flow's nodes — advance loop is now
      // in-memory. See loadAllNodes.
      const [runFlow, nodes] = await Promise.all([
        loadFlow(db, activeRun.flow_id),
        loadAllNodes(db, activeRun.flow_id),
      ]);
      const now = new Date();
      const closure = closureForActiveRun({
        run: activeRun,
        flow: runFlow,
        nodeKeys: nodes,
        now,
      });
      if (!closure) {
        return handleReplyForActiveRun(
          db,
          activeRun,
          runFlow!,
          input.message,
          nodes,
        );
      }
      await closeActiveRun(db, activeRun, closure, now);
      ownedRunId = null;
    }

    // No active run → look for a flow whose entry trigger matches.
    const flow = await findEntryFlow(
      db,
      input.accountId,
      input.message,
      input.isFirstInboundMessage,
    );
    if (!flow || !flow.entry_node_id) {
      return { consumed: false, outcome: "no_match" };
    }
    const nodes = await loadAllNodes(db, flow.id);
    return startNewRun(db, flow, input, nodes);
  } catch (err) {
    console.error(
      "[flows] dispatchInboundToFlows threw:",
      err instanceof Error ? err.message : err,
    );
    if (ownedRunId) {
      return { consumed: true, flow_run_id: ownedRunId, outcome: "run_error" };
    }
    return { consumed: false, outcome: "no_match" };
  }
}

async function handleReplyForActiveRun(
  db: AdminClient,
  run: FlowRunRow,
  flow: FlowRow,
  message: ParsedInbound,
  nodes: Map<string, FlowNodeRow>,
): Promise<DispatchInboundResult> {
  // Note: we intentionally do NOT persist the raw customer text. A
  // `collect_input` prompt that asks "what's your card number?" would
  // otherwise leave the PAN sitting in flow_run_events.payload forever,
  // visible to anyone with access to the runs viewer or the events
  // table. Length is enough for "did they actually reply?" debugging;
  // for the captured value itself, the `node_entered` event already
  // records `captured_key` + `captured_length` after the var is stored.
  await logEvent(db, run.id, "reply_received", run.current_node_key, {
    meta_message_id: message.meta_message_id,
    reply_kind: message.kind,
    reply_id: message.kind === "interactive_reply" ? message.reply_id : null,
    text_length: message.kind === "text" ? message.text.length : null,
  });

  if (message.kind === "text") {
    run.vars.__last_customer_message = message.text;
  }

  const currentNode = nodes.get(run.current_node_key!)!;

  // Handle replies suspended inside a Group node input block
  if (
    currentNode.node_type === "group" &&
    typeof run.vars.__group_waiting_var_key === "string"
  ) {
    const varKey = run.vars.__group_waiting_var_key;
    const cfg = currentNode.config as unknown as GroupNodeConfig;
    const blockIndex = (run.vars.__group_block_index as number) || 0;
    const currentBlock = cfg.blocks?.[blockIndex];

    let capturedValue: string | null = null;
    let explicitNextNode: string | undefined = undefined;

    if (message.kind === "text") {
      capturedValue = message.text.trim();
    } else if (message.kind === "interactive_reply") {
      capturedValue = message.reply_id;
      if (currentBlock && currentBlock.block_type === "input") {
        const btnHit = currentBlock.buttons?.find((b) => b.reply_id === message.reply_id);
        if (btnHit?.next_node_key) {
          explicitNextNode = btnHit.next_node_key;
        } else if (currentBlock.sections) {
          for (const sec of currentBlock.sections) {
            const rowHit = sec.rows?.find((r) => r.reply_id === message.reply_id);
            if (rowHit?.next_node_key) {
              explicitNextNode = rowHit.next_node_key;
              break;
            }
          }
        }
      }
    }

    if (capturedValue !== null && capturedValue.length > 0) {
      const newVars = {
        ...run.vars,
        [varKey]: capturedValue,
      };

      if (explicitNextNode) {
        delete newVars.__group_block_index;
        delete newVars.__group_waiting_var_key;
        delete newVars.__group_waiting_input_type;
        if (!(await claimReplyTransition(db, run, explicitNextNode, { vars: newVars }))) {
          return lostReplyRace(db, run, currentNode.node_key);
        }
        run.vars = newVars;
        const outcome = await advanceFromNodeKey(db, run, explicitNextNode, nodes);
        return {
          consumed: true,
          flow_run_id: run.id,
          outcome: outcome.outcome === "fenced" ? "duplicate_inbound_ignored" : outcome.outcome,
        };
      }

      newVars.__group_block_index = blockIndex + 1;
      delete newVars.__group_waiting_var_key;
      delete newVars.__group_waiting_input_type;

      if (!(await claimReplyTransition(db, run, currentNode.node_key, { vars: newVars }))) {
        return lostReplyRace(db, run, currentNode.node_key);
      }
      run.vars = newVars;
      await logEvent(db, run.id, "node_entered", currentNode.node_key, {
        group_reply_captured: true,
        var_key: varKey,
        resuming_block_index: blockIndex + 1,
      });

      const outcome = await advanceFromNodeKey(db, run, currentNode.node_key, nodes);
      return {
        consumed: true,
        flow_run_id: run.id,
        outcome: outcome.outcome === "fenced" ? "duplicate_inbound_ignored" : outcome.outcome,
      };
    }
  }

  // Two ways a reply can advance:
  //   1. Interactive button/list tap on a send_buttons/send_list node.
  //   2. Text reply on a collect_input node — capture into vars.
  //
  // Everything else falls through to the fallback policy below.
  let matched: string | null = null;
  if (
    message.kind === "interactive_reply" &&
    (currentNode.node_type === "send_buttons" ||
      currentNode.node_type === "send_list")
  ) {
    matched = matchReplyId(currentNode, message.reply_id);
  } else if (
    message.kind === "text" &&
    currentNode.node_type === "collect_input"
  ) {
    const cfg = currentNode.config as unknown as CollectInputNodeConfig;
    const captured = message.text.trim();
    if (captured.length > 0 && cfg.var_key && cfg.next_node_key) {
      const newVars = { ...run.vars, [cfg.var_key]: captured };
      if (!(await claimReplyTransition(db, run, cfg.next_node_key, { vars: newVars }))) {
        return lostReplyRace(db, run, currentNode.node_key);
      }
      run.vars = newVars;
      await logEvent(db, run.id, "node_entered", currentNode.node_key, {
        captured_key: cfg.var_key,
        captured_length: captured.length,
      });
      const outcome = await advanceFromNodeKey(db, run, cfg.next_node_key, nodes);
      return {
        consumed: true,
        flow_run_id: run.id,
        outcome: outcome.outcome === "fenced" ? "duplicate_inbound_ignored" : outcome.outcome,
      };
    }
  }

  if (matched) {
    if (!(await claimReplyTransition(db, run, matched))) {
      return lostReplyRace(db, run, currentNode.node_key);
    }
    const outcome = await advanceFromNodeKey(db, run, matched, nodes);
    return {
      consumed: true,
      flow_run_id: run.id,
      outcome: outcome.outcome === "fenced" ? "duplicate_inbound_ignored" : outcome.outcome,
    };
  }

  // No match → fallback. Apply the policy.
  const policy = resolveFallbackPolicy(flow.fallback_policy);
  const newReprompts = run.reprompt_count + 1;
  const action = decideFallback({ policy, reprompt_count: newReprompts });
  if (action.type === "ignore") {
    await logEvent(db, run.id, "fallback_fired", run.current_node_key, {
      action: action.type,
      reprompt_count: newReprompts,
    });
    // Don't consume — let automations have a shot at it.
    return { consumed: false, flow_run_id: run.id, outcome: "no_match" };
  }

  const fallbackClaim: Record<string, unknown> =
    action.type === "reprompt"
      ? { reprompt_count: newReprompts }
      : {
          reprompt_count: newReprompts,
          status: action.type === "handoff" ? "handed_off" : "completed",
          ended_at: new Date().toISOString(),
          end_reason:
            action.type === "handoff"
              ? "fallback_exhausted"
              : "fallback_exhausted_end",
        };
  if (!(await claimFallbackTransition(db, run, fallbackClaim))) {
    return lostReplyRace(db, run, currentNode.node_key);
  }
  await logEvent(db, run.id, "fallback_fired", currentNode.node_key, {
    action: action.type,
    reprompt_count: newReprompts,
  });
  if (action.type === "reprompt") {
    // Re-send the same prompt. Same node, no current_node_key change.
    // The interactive helpers interpolate run.vars themselves, so a
    // reprompt renders the same text the original prompt did. A send
    // failure here is logged but does not end the run — the customer
    // still has the original prompt on screen and can retry.
    try {
      const repromptSuffix = `reprompt_${newReprompts}`;
      if (currentNode.node_type === "send_buttons") {
        await sendButtonsAndSuspend(db, run, currentNode, undefined, repromptSuffix);
      } else if (currentNode.node_type === "send_list") {
        await sendListAndSuspend(db, run, currentNode, undefined, repromptSuffix);
      } else if (currentNode.node_type === "collect_input") {
        // Customer typed something we couldn't accept (empty after trim,
        // or var_key missing — rare). Re-send the prompt so they try again.
        const cfg = currentNode.config as unknown as CollectInputNodeConfig;
        await engineSendText({
          accountId: run.account_id,
          userId: run.user_id,
          conversationId: run.conversation_id!,
          contactId: run.contact_id!,
          text: interpolateVars(cfg.prompt_text, run.vars),
        });
      }
    } catch (err) {
      await logEvent(db, run.id, "error", currentNode.node_key, {
        reason: "reprompt_send_failed",
        detail: err instanceof Error ? err.message : String(err),
      });
    }
    return { consumed: true, flow_run_id: run.id, outcome: "fallback_fired" };
  }
  if (action.type === "handoff") {
    if (run.conversation_id) {
      await db
        .from("conversations")
        .update({ status: "pending", updated_at: new Date().toISOString() })
        .eq("id", run.conversation_id);
    }
    await logEvent(db, run.id, "handoff", run.current_node_key, {
      reason: "fallback_exhausted",
    });
    return { consumed: true, flow_run_id: run.id, outcome: "handed_off" };
  }
  return { consumed: true, flow_run_id: run.id, outcome: "completed" };
}

async function claimFallbackTransition(
  db: AdminClient,
  run: FlowRunRow,
  update: Record<string, unknown>,
): Promise<boolean> {
  const fromKey = run.current_node_key;
  if (fromKey === null) return false;
  const nextSeq = (run.transition_seq ?? 0) + 1;
  const { data, error } = await db
    .from("flow_runs")
    .update({ ...update, transition_seq: nextSeq })
    .eq("id", run.id)
    .eq("status", "active")
    .eq("current_node_key", fromKey)
    .eq("transition_seq", run.transition_seq ?? 0)
    .select("id");
  if (error) {
    console.error("[flows] claimFallbackTransition error:", error.message);
    return false;
  }
  if (!Array.isArray(data) || data.length !== 1) return false;
  run.transition_seq = nextSeq;
  run.reprompt_count = update.reprompt_count as number;
  return true;
}

async function lostReplyRace(
  db: AdminClient,
  run: FlowRunRow,
  nodeKey: string,
): Promise<DispatchInboundResult> {
  await logEvent(db, run.id, "error", nodeKey, {
    reason: "lost_race_during_reply",
  });
  return {
    consumed: true,
    flow_run_id: run.id,
    outcome: "duplicate_inbound_ignored",
  };
}

async function startNewRun(
  db: AdminClient,
  flow: FlowRow,
  input: DispatchInboundInput,
  nodes: Map<string, FlowNodeRow>,
): Promise<DispatchInboundResult> {
  // INSERT — partial unique index `idx_one_active_run_per_contact`
  // catches concurrent inserts with 23505. We catch and return as
  // consumed:true (the parallel webhook handles it).
  const { data: inserted, error: insErr } = await db
    .from("flow_runs")
    .insert({
      flow_id: flow.id,
      // Tenancy: NOT NULL post-017. The partial unique index
      // `idx_one_active_run_per_contact` is over (account_id,
      // contact_id) WHERE status='active', so two accounts sharing
      // a contact phone number each run their own flows independently.
      account_id: flow.account_id,
      // Audit: preserves the flow's author on the run row for log
      // attribution.
      user_id: flow.user_id,
      contact_id: input.contactId,
      conversation_id: input.conversationId,
      status: "active",
      current_node_key: flow.entry_node_id,
    })
    .select("*")
    .maybeSingle();
  if (insErr) {
    // 23505 = unique_violation → another webhook is starting the run.
    const msg = insErr.message ?? "";
    if (msg.includes("23505") || msg.includes("duplicate key")) {
      return { consumed: true, outcome: "duplicate_inbound_ignored" };
    }
    console.error("[flows] startNewRun insert error:", insErr.message);
    return { consumed: false, outcome: "no_match" };
  }
  const run = inserted as FlowRunRow;
  await logEvent(db, run.id, "started", flow.entry_node_id, {
    flow_id: flow.id,
    trigger_type: flow.trigger_type,
    meta_message_id: input.message.meta_message_id,
  });
  // Bump the flow's execution counter — used by the builder UI to
  // surface "X runs since activation" on the flow card.
  //
  // Atomic RPC (migration 012) rather than read-modify-write: two
  // concurrent webhooks starting runs for different contacts on the
  // same flow would otherwise both read N and both write N+1, losing
  // a count. Mirrors the automations engine's use of
  // `increment_automation_execution_count` (migration 007).
  const { error: incErr } = await db.rpc("increment_flow_execution_count", {
    p_flow_id: flow.id,
  });
  if (incErr) {
    // Non-fatal — the run itself succeeded; only the counter is off.
    console.error("[flows] execution_count rpc error:", incErr.message);
  }

  // Run the advance loop starting from the entry node.
  const outcome = await advanceFromNodeKey(db, run, flow.entry_node_id!, nodes);
  return {
    consumed: true,
    flow_run_id: run.id,
    outcome:
      outcome.outcome === "advanced"
        ? "started"
        : outcome.outcome === "fenced"
          ? "duplicate_inbound_ignored"
          : outcome.outcome,
  };
}

export const WAIT_LEASE_DURATION_MS = 60_000;
export const MAX_WAIT_LEASE_RECOVERIES = 5;

export interface WaitLeaseInfo {
  token: string;
  claimed_at: string;
  expires_at: string;
  recovery_count: number;
}

export interface ResumeWaitingRunsResult {
  resumed: number;
  errors: number;
}

/**
 * Sweeps and resumes flow runs suspended at a Wait node whose scheduled
 * `wake_at` timestamp is due (<= now).
 *
 * Guarantees:
 * 1. Durable processing lease: Claims run with a 60-second lease window.
 *    If the worker crashes mid-execution, another worker recovers the lease after expiry.
 * 2. Exactly-once external send: Idempotency checks on flow_run_events prevent
 *    duplicate external message delivery during crash recovery.
 * 3. Poison-pill protection: Caps repeated recovery failures at MAX_WAIT_LEASE_RECOVERIES (5).
 * 4. Concurrency safety: Atomic UPDATE on transition_seq + wake_at <= now prevents
 *    concurrent worker execution.
 * 5. State cleanup: Clears wake_at and removes lease token upon successful completion
 *    or input suspension.
 */
export async function resumeDueWaitingFlowRuns(
  db: AdminClient,
  now: Date = new Date(),
  limit: number = 100,
): Promise<ResumeWaitingRunsResult> {
  const nowIso = now.toISOString();

  const { data: dueRuns, error: fetchErr } = await db
    .from("flow_runs")
    .select("*")
    .eq("status", "active")
    .not("wake_at", "is", null)
    .lte("wake_at", nowIso)
    .order("wake_at", { ascending: true })
    .limit(limit);

  if (fetchErr) {
    console.error("[flows] resumeDueWaitingFlowRuns fetch error:", fetchErr.message);
    return { resumed: 0, errors: 1 };
  }

  const rows = (dueRuns as FlowRunRow[] | null) ?? [];
  let resumed = 0;
  let errors = 0;

  for (const run of rows) {
    const existingLease = run.vars.__wait_lease as WaitLeaseInfo | undefined;
    let recoveryCount = 0;

    if (existingLease) {
      recoveryCount = (existingLease.recovery_count ?? 0) + 1;
      if (recoveryCount > MAX_WAIT_LEASE_RECOVERIES) {
        await logEvent(db, run.id, "error", run.current_node_key, {
          reason: "max_wait_lease_recoveries_exceeded",
          recovery_count: recoveryCount,
          last_lease: existingLease,
        });
        await endRun(db, run.id, "failed", "max_wait_lease_recoveries_exceeded");
        errors += 1;
        continue;
      }

      await logEvent(db, run.id, "node_entered", run.current_node_key, {
        wait_lease_recovered: true,
        previous_token: existingLease.token,
        recovery_count: recoveryCount,
        recovered_at: nowIso,
      });
    }

    const leaseToken = `lease_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    const leaseExpiresAt = new Date(now.getTime() + WAIT_LEASE_DURATION_MS);
    const nextSeq = (run.transition_seq ?? 0) + 1;

    const newLease: WaitLeaseInfo = {
      token: leaseToken,
      claimed_at: nowIso,
      expires_at: leaseExpiresAt.toISOString(),
      recovery_count: recoveryCount,
    };

    const updatedVars: Record<string, unknown> = {
      ...run.vars,
      __wait_lease: newLease,
    };

    // Reconcile in-flight dispatch claims left behind by prior worker:
    // Recovery rule: prevent a second worker from taking over an unresolved in-flight dispatch!
    // Any operation left in 'dispatching' by a previous worker is transitioned to 'uncertain'.
    const currentClaims = { ...((updatedVars.__dispatch_claims ?? {}) as Record<string, DispatchClaimRecord>) };
    let claimsModified = false;
    for (const [opKey, claim] of Object.entries(currentClaims)) {
      if (claim.state === "dispatching" && claim.owner_token !== leaseToken) {
        currentClaims[opKey] = {
          ...claim,
          state: "uncertain",
          error: "recovered_unresolved_in_flight_dispatch",
        };
        claimsModified = true;
        await logEvent(db, run.id, "error", run.current_node_key, {
          reason: "unresolved_in_flight_dispatch_marked_uncertain",
          operation_id: opKey,
          previous_owner: claim.owner_token,
          fencing_token: nextSeq,
        });
      }
    }
    if (claimsModified) {
      updatedVars.__dispatch_claims = currentClaims;
    }

    // Atomically claim the run with the lease
    const { data: claimed, error: claimErr } = await db
      .from("flow_runs")
      .update({
        wake_at: leaseExpiresAt.toISOString(),
        vars: updatedVars,
        transition_seq: nextSeq,
        last_advanced_at: new Date().toISOString(),
      })
      .eq("id", run.id)
      .eq("status", "active")
      .eq("transition_seq", run.transition_seq ?? 0)
      .lte("wake_at", nowIso)
      .select("id");

    if (claimErr || !claimed || claimed.length !== 1) {
      continue;
    }

    run.wake_at = leaseExpiresAt.toISOString();
    run.vars = updatedVars;
    run.transition_seq = nextSeq;

    const fencingContext: FencingContext = {
      leaseToken,
      fencingToken: nextSeq,
      leaseExpiresAt: leaseExpiresAt.toISOString(),
    };

    try {
      await logEvent(db, run.id, "node_entered", run.current_node_key, {
        resumed_from_wait: true,
        lease_token: leaseToken,
        resumed_at: new Date().toISOString(),
      });

      const nodes = await loadAllNodes(db, run.flow_id);
      if (!run.current_node_key) {
        await endRun(db, run.id, "completed", "wait_resumed_no_next_node", fencingContext);
        resumed += 1;
        continue;
      }

      const advanceRes = await advanceFromNodeKey(
        db,
        run,
        run.current_node_key,
        nodes,
        fencingContext,
      );

      if (advanceRes.outcome === "fenced") {
        continue;
      }

      // Clean up the lease if run is active and didn't reschedule another wait
      const { data: postRun } = await db
        .from("flow_runs")
        .select("status, wake_at, vars, transition_seq")
        .eq("id", run.id)
        .maybeSingle();

      if (
        postRun &&
        (postRun as FlowRunRow).transition_seq === fencingContext.fencingToken &&
        ((postRun as FlowRunRow).vars as Record<string, unknown> | undefined)?.__wait_lease &&
        ((postRun as FlowRunRow).vars as { __wait_lease?: { token?: string } }).__wait_lease?.token === leaseToken
      ) {
        const cleanVars = { ...((postRun as FlowRunRow).vars as Record<string, unknown>) };
        delete cleanVars.__wait_lease;
        run.vars = cleanVars;
        await db
          .from("flow_runs")
          .update({
            wake_at: (postRun as FlowRunRow).status === "active" ? null : (postRun as FlowRunRow).wake_at,
            vars: cleanVars,
          })
          .eq("id", run.id);
      }

      resumed += 1;
    } catch (err) {
      console.error(`[flows] Error resuming flow run ${run.id}:`, err);
      errors += 1;
      try {
        await db
          .from("flow_runs")
          .update({
            wake_at: new Date(Date.now() + 60000).toISOString(),
          })
          .eq("id", run.id)
          .eq("status", "active");
      } catch (retryErr) {
        console.error(`[flows] Failed to set retry wake_at for ${run.id}:`, retryErr);
      }
    }
  }

  return { resumed, errors };
}
