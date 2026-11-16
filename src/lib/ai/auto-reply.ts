import type { SupabaseClient } from '@supabase/supabase-js'
import { supabaseAdmin } from './admin-client'
import { loadAiConfig } from './config'
import { buildConversationContext } from './context'
import { retrieveKnowledge } from './knowledge'
import { generateReply } from './generate'
import { buildSystemPrompt } from './defaults'
import { buildHandoffSummary } from './handoff'
import { logAiUsage } from './usage'
import { latestUserMessage } from './query'
import {
  engineSendText,
  loadAccountMetaCredentials,
} from '@/lib/flows/meta-send'
import { sendTypingIndicator } from '@/lib/whatsapp/meta-api'
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit'
import type { AiConfig } from './types'
import type { RuntimeExecutionInput, RuntimeExecutionResult } from './runtime/types'

export interface DispatchArgs {
  /** Tenancy key — drives config, contact, and whatsapp_config lookups. */
  accountId: string
  conversationId: string
  contactId: string
  /** The account's WhatsApp config owner, used for the outbound send's
   *  audit columns (mirrors how the flow runner passes it through). */
  configOwnerUserId: string
  /** Meta's wamid of the customer message we're replying to. When set,
   *  a typing indicator (which also marks it read) is shown while the
   *  reply is generated. Optional so older callers keep working. */
  inboundMessageId?: string
}

export interface ConversationRecord {
  assigned_agent_id: string | null
  ai_autoreply_disabled: boolean | null
  ai_reply_count: number | null
  active_agent_id?: string | null
  active_agent_version_id?: string | null
}

/**
 * AI auto-reply for a freshly-arrived inbound message.
 *
 * Invoked from the WhatsApp webhook's `after()` block, only when no
 * deterministic flow consumed the message (flows win). Mirrors the flow
 * runner's contract: it owns its try/catch and NEVER throws — a failing
 * or slow LLM call must not affect the webhook's 200 to Meta.
 *
 * Eligibility gates (any → silent no-op):
 *   - AI off / auto-reply disabled for the account
 *   - deterministic responders active on the account
 *   - a human agent is assigned (they own the thread)
 *   - auto-reply was disabled for this conversation (prior handoff)
 *   - the per-conversation reply cap is reached
 *   - there's nothing to reply to
 *
 * Dual-Path Routing:
 *   - Central Agent Runtime: when `use_central_agent_runtime` is enabled
 *     or conversation has an `active_agent_id` pinned.
 *   - Legacy Auto-Reply: fallback and default path when Central Runtime
 *     is off.
 *
 * The 24h WhatsApp session window is inherently open here — we're
 * reacting to a customer message that just landed — so no separate
 * window check is needed.
 */
export async function dispatchInboundToAiReply(
  args: DispatchArgs,
): Promise<void> {
  const {
    accountId,
    conversationId,
  } = args

  try {
    const db = supabaseAdmin()

    const config = await loadAiConfig(db, accountId)
    if (!config || !config.autoReplyEnabled) return

    // Deterministic, user-configured responders win over the LLM — the
    // caller already excludes messages a Flow consumed. Message-level
    // automations (`new_message_received` / `keyword_match`) are
    // dispatched independently for this same inbound and may send their
    // own reply, so if the account has any active one we stand down to
    // avoid double-texting the customer. (Relationship triggers like
    // `first_inbound_message` don't count — they're not per-message
    // auto-responders.)
    const { data: autoResponders } = await db
      .from('automations')
      .select('id')
      .eq('account_id', accountId)
      .eq('is_active', true)
      .in('trigger_type', ['new_message_received', 'keyword_match'])
      .limit(1)
    if (autoResponders && autoResponders.length > 0) return

    const { data: conv, error: convErr } = await db
      .from('conversations')
      .select(
        'assigned_agent_id, ai_autoreply_disabled, ai_reply_count, active_agent_id, active_agent_version_id',
      )
      .eq('id', conversationId)
      .maybeSingle()
    if (convErr || !conv) return
    if (conv.assigned_agent_id) return // a human owns this thread
    if (conv.ai_autoreply_disabled) return // handed off / turned off here
    // Cheap early-out; the authoritative cap check is the atomic claim
    // below (this read can race a concurrent inbound).
    if ((conv.ai_reply_count ?? 0) >= config.autoReplyMaxPerConversation) return

    const convRecord = conv as ConversationRecord

    // Check gating condition:
    // 1. config.useCentralAgentRuntime (if present on AiConfig)
    // 2. ai_configs.use_central_agent_runtime column from DB
    // 3. conv.active_agent_id pinned to the conversation
    let useCentralAgentRuntime = Boolean(
      (config as unknown as { useCentralAgentRuntime?: boolean; use_central_agent_runtime?: boolean })
        ?.useCentralAgentRuntime ??
      (config as unknown as { useCentralAgentRuntime?: boolean; use_central_agent_runtime?: boolean })
        ?.use_central_agent_runtime,
    )

    if (!useCentralAgentRuntime) {
      const { data: configFlag } = await db
        .from('ai_configs')
        .select('use_central_agent_runtime')
        .eq('account_id', accountId)
        .maybeSingle()
      if (configFlag?.use_central_agent_runtime) {
        useCentralAgentRuntime = true
      }
    }

    const isCentralRuntimeEnabled =
      Boolean(useCentralAgentRuntime) ||
      Boolean(convRecord.active_agent_id)

    if (isCentralRuntimeEnabled) {
      await dispatchCentralAgentReply(args, db, config, convRecord)
    } else {
      await dispatchLegacyAutoReply(args, db, config, convRecord)
    }
  } catch (err) {
    console.error('[ai auto-reply] dispatch failed:', err)
  }
}

/**
 * Dynamically resolves the central agent runtime engine module.
 *
 * Keeps compilation independent of engine module generation order and
 * guarantees graceful failure with zero-downtime fallback to legacy auto-reply.
 */
async function loadCentralAgentRuntime(): Promise<
  (input: RuntimeExecutionInput) => Promise<RuntimeExecutionResult>
> {
  const engineModulePath = '@/lib/ai/runtime/engine'
  const engineModule = (await import(
    /* webpackIgnore: true */ engineModulePath
  )) as {
    executeCentralAgentRuntime?: (
      input: RuntimeExecutionInput,
    ) => Promise<RuntimeExecutionResult>
  }
  if (typeof engineModule?.executeCentralAgentRuntime !== 'function') {
    throw new Error(
      'executeCentralAgentRuntime is not available in @/lib/ai/runtime/engine',
    )
  }
  return engineModule.executeCentralAgentRuntime
}

/**
 * Central Agent Runtime path for WhatsApp auto-reply.
 *
 * Coordinates execution via the unified multi-provider runtime engine,
 * supporting multi-tier memory, sandboxed tool loops, and prompt guardrails.
 *
 * If the central runtime throws an unexpected error, safely falls back to
 * legacy auto-reply so no inbound messages are dropped.
 */
export async function dispatchCentralAgentReply(
  args: DispatchArgs,
  db: SupabaseClient,
  config: AiConfig,
  conv: ConversationRecord,
): Promise<void> {
  const {
    accountId,
    conversationId,
    contactId,
    configOwnerUserId,
    inboundMessageId,
  } = args

  const messages = await buildConversationContext(db, conversationId)
  if (messages.length === 0) return

  const acctLimit = checkRateLimit(
    `ai-autoreply:${accountId}`,
    RATE_LIMITS.aiAutoReplyAccount,
  )
  if (!acctLimit.success) {
    console.warn(
      `[ai auto-reply] account ${accountId} hit the per-account rate limit — skipping this inbound.`,
    )
    return
  }

  if (inboundMessageId) {
    await showTypingIndicator(db, accountId, inboundMessageId)
  }

  const latestText = latestUserMessage(messages)

  let result: RuntimeExecutionResult
  try {
    const executeCentralAgentRuntime = await loadCentralAgentRuntime()
    result = await executeCentralAgentRuntime({
      accountId,
      conversationId,
      contactId,
      incomingMessage: latestText,
      channel: 'whatsapp',
      configOwnerUserId,
      preferredAgentId: conv.active_agent_id || undefined,
      pinnedVersionId: conv.active_agent_version_id || undefined,
    })
  } catch (err) {
    console.error(
      '[ai auto-reply] Central Agent Runtime error, falling back to legacy auto-reply:',
      err,
    )
    await dispatchLegacyAutoReply(args, db, config, conv)
    return
  }

  if (result.handoffTriggered || !result.replyText) {
    const summary = result.handoffReason || 'Handoff requested'
    await db
      .from('conversations')
      .update({ ai_autoreply_disabled: true, ai_handoff_summary: summary })
      .eq('id', conversationId)

    if (config.handoffAgentId) {
      await db
        .from('conversations')
        .update({ assigned_agent_id: config.handoffAgentId })
        .eq('id', conversationId)
        .is('assigned_agent_id', null)
    }
    return
  }

  if (
    inboundMessageId &&
    (await hasNewerInbound(db, conversationId, inboundMessageId))
  ) {
    return
  }

  const { data: claimed, error: claimErr } = await db.rpc(
    'claim_ai_reply_slot',
    {
      conversation_id: conversationId,
      max_replies: config.autoReplyMaxPerConversation,
    },
  )
  if (claimErr) {
    console.error('[ai auto-reply] claim_ai_reply_slot failed:', claimErr)
    return
  }
  if (claimed !== true) return

  // Authoritative Outbound Path: Official WhatsApp Cloud Dispatcher
  // Handles markdown syntax normalization, 4096-char chunking, and typing indicator.
  // Note: We MUST NOT blindly retry through legacy engineSendText if dispatch fails,
  // because partial chunk deliveries or in-flight network timeouts would duplicate customer messages!
  try {
    const { data: contact } = await db
      .from('contacts')
      .select('phone, wa_user_id')
      .eq('id', contactId)
      .eq('account_id', accountId)
      .maybeSingle()

    const target = contact?.phone || contact?.wa_user_id
    if (!target) {
      console.error(
        `[ai auto-reply] Contact ${contactId} missing both phone and wa_user_id; cannot dispatch outbound.`,
      )
      return
    }

    const { phoneNumberId, accessToken } = await loadAccountMetaCredentials(db, accountId)
    const { dispatchWhatsAppOutbound } = await import('@/lib/whatsapp/cloud/dispatcher')
    const sendResult = await dispatchWhatsAppOutbound(
      {
        recipientPhone: target,
        replyText: result.replyText,
        inboundMessageId,
        configOwnerUserId,
      },
      {
        phoneNumberId,
        accessToken,
      },
    )

    await db.from('messages').insert({
      conversation_id: conversationId,
      sender_type: 'bot',
      content_type: 'text',
      content_text: result.replyText,
      message_id: sendResult.messageId,
      status: 'sent',
      ai_generated: true,
    })

    await db
      .from('conversations')
      .update({
        last_message_text: result.replyText,
        last_message_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', conversationId)
      .eq('account_id', accountId)
  } catch (dispatcherErr) {
    // Fail explicitly and log full diagnostic context. Do NOT retry through legacy sender!
    console.error(
      '[ai auto-reply] Outbound dispatch failed. Aborting retry to prevent duplicate customer messages:',
      dispatcherErr,
    )
  }
}

/**
 * Legacy auto-reply implementation.
 *
 * Preserved 100% intact for zero-downtime rollback and fallback support.
 */
export async function dispatchLegacyAutoReply(
  args: DispatchArgs,
  db: SupabaseClient,
  config: AiConfig,
  conv: ConversationRecord,
): Promise<void> {
  const {
    accountId,
    conversationId,
    contactId,
    configOwnerUserId,
    inboundMessageId,
  } = args

  const messages = await buildConversationContext(db, conversationId)
  if (messages.length === 0) return

  // Account-wide throttle on the shared BYO key. The per-conversation
  // cap bounds one thread; this bounds a burst across many threads (a
  // marketing blast landing 200 replies at once) so we never run the
  // owner's key past the provider's rate limit. Over the limit → skip
  // the auto-reply; the inbound still sits in the inbox for a human.
  const acctLimit = checkRateLimit(
    `ai-autoreply:${accountId}`,
    RATE_LIMITS.aiAutoReplyAccount,
  )
  if (!acctLimit.success) {
    console.warn(
      `[ai auto-reply] account ${accountId} hit the per-account rate limit — skipping this inbound.`,
    )
    return
  }

  // Every gate has passed — we're committed to attempting a reply, so
  // show the customer "typing…" (and mark their message read) while the
  // retrieval + LLM round trips run. Meta clears the indicator after
  // 25 s or when our reply lands, whichever is first, so there's
  // nothing to undo on the handoff / no-text path. Strictly
  // best-effort: a failed indicator must never cost us the reply.
  if (inboundMessageId) {
    await showTypingIndicator(db, accountId, inboundMessageId)
  }

  // Ground the reply in the account's knowledge base (best-effort).
  const knowledge = await retrieveKnowledge(
    db,
    accountId,
    config,
    latestUserMessage(messages),
  )

  const systemPrompt = buildSystemPrompt({
    userPrompt: config.systemPrompt,
    mode: 'auto_reply',
    knowledge,
  })

  const { text, handoff, usage } = await generateReply({
    config,
    systemPrompt,
    messages,
  })

  // Record token spend on the account's BYO key. Fire-and-forget so it
  // never adds latency to the customer-facing send: `logAiUsage`
  // swallows its own errors, so the floating promise can't reject.
  // Logged regardless of handoff — the provider call happened either
  // way.
  void logAiUsage(db, {
    accountId,
    conversationId,
    mode: 'auto_reply',
    provider: config.provider,
    model: config.model,
    usage,
  })

  if (handoff || !text) {
    // The model can't (or shouldn't) answer — stop auto-replying on
    // this thread and hand it to a human. We (a) pause the bot here
    // (sticky until re-enabled), (b) route the conversation to the
    // configured handoff agent — null leaves it in the shared queue —
    // and (c) leave a short internal note so whoever picks it up has
    // context. Assigning fires the `on_conversation_assigned` trigger,
    // which notifies the agent.
    const summary = buildHandoffSummary({
      messages,
      replyCount: conv.ai_reply_count ?? 0,
    })
    await db
      .from('conversations')
      .update({ ai_autoreply_disabled: true, ai_handoff_summary: summary })
      .eq('id', conversationId)
    // Only set the assignee when a target is configured AND the thread
    // isn't already owned — never stomp an existing human assignment.
    if (config.handoffAgentId) {
      await db
        .from('conversations')
        .update({ assigned_agent_id: config.handoffAgentId })
        .eq('id', conversationId)
        .is('assigned_agent_id', null)
    }
    return
  }

  if (
    inboundMessageId &&
    (await hasNewerInbound(db, conversationId, inboundMessageId))
  ) {
    return
  }

  // Atomically claim a reply slot: the cap check + increment happen in
  // one UPDATE, so concurrent inbounds can never overshoot the cap. If
  // another inbound just took the last slot, `claimed` is false and we
  // skip the send. (We consume a slot slightly before the send lands —
  // fail-safe: under-reply rather than over-reply.)
  const { data: claimed, error: claimErr } = await db.rpc(
    'claim_ai_reply_slot',
    {
      conversation_id: conversationId,
      max_replies: config.autoReplyMaxPerConversation,
    },
  )
  if (claimErr) {
    // A real error here (vs. losing the cap race) is almost always a
    // deploy issue — e.g. `claim_ai_reply_slot` not EXECUTE-able by the
    // service role, or the migration not applied. Log it loudly: a
    // silent return makes "auto-reply never fires" undiagnosable.
    console.error('[ai auto-reply] claim_ai_reply_slot failed:', claimErr)
    return
  }
  if (claimed !== true) return

  await engineSendText({
    accountId,
    userId: configOwnerUserId,
    conversationId,
    contactId,
    text,
    aiGenerated: true,
  })
}

async function hasNewerInbound(
  db: SupabaseClient,
  conversationId: string,
  inboundMessageId: string,
): Promise<boolean> {
  const { data, error } = await db
    .from('messages')
    .select('message_id')
    .eq('conversation_id', conversationId)
    .eq('sender_type', 'customer')
    .order('created_at', { ascending: false })
    .limit(1)
  if (error || !data || data.length === 0) return false
  return data[0].message_id !== inboundMessageId
}

/**
 * Best-effort "typing…" for the inbound we're about to answer. Swallows
 * every failure (no WhatsApp config, bad token, Meta 4xx) with a warning
 * — the indicator is cosmetic, the reply is not.
 */
async function showTypingIndicator(
  db: SupabaseClient,
  accountId: string,
  inboundMessageId: string,
): Promise<void> {
  try {
    const { phoneNumberId, accessToken } = await loadAccountMetaCredentials(
      db,
      accountId,
    )
    await sendTypingIndicator({
      phoneNumberId,
      accessToken,
      messageId: inboundMessageId,
    })
  } catch (err) {
    console.warn('[ai auto-reply] typing indicator failed (continuing):', err)
  }
}
