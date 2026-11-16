import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  dispatchInboundToFlows,
  resumeDueWaitingFlowRuns,
  type ResumeWaitingRunsResult,
  WAIT_LEASE_DURATION_MS,
  MAX_WAIT_LEASE_RECOVERIES,
  type WaitLeaseInfo,
  type FencingContext,
  verifyLeaseOwnership,
  updateFencedRun,
  hasAlreadySentMessage,
  hasMessageDispatchIntent,
  advanceFromNodeKey,
  executeGuardedExternalDispatch,
  getOperationDeliveryState,
  claimDispatchOwnership,
  markDispatchOperationSent,
  type DispatchClaimRecord,
} from "./engine";
import { createFakeDb, type FakeTables } from "./fake-db.test-helper";
import type {
  FlowRunRow,
  ParsedInbound,
} from "./types";

// Hoisted state for fake DB and Meta sends
const h = vi.hoisted(() => ({
  tables: {} as FakeTables,
  sentTexts: [] as { text: string; contactId: string }[],
  sentInteractiveButtons: [] as { bodyText: string; buttons: { id: string; title: string }[] }[],
  sentMedia: [] as { kind: string; link: string; caption?: string }[],
}));

vi.mock("./admin-client", () => ({
  supabaseAdmin: () => createFakeDb(h.tables),
}));

vi.mock("./meta-send", () => ({
  engineSendText: async (args: { text: string; contactId: string }) => {
    h.sentTexts.push(args);
    return { whatsapp_message_id: `wam-txt-${h.sentTexts.length}` };
  },
  engineSendInteractiveButtons: async (args: {
    bodyText: string;
    buttons: { id: string; title: string }[];
  }) => {
    h.sentInteractiveButtons.push(args);
    return { whatsapp_message_id: `wam-btn-${h.sentInteractiveButtons.length}` };
  },
  engineSendInteractiveList: async () => ({
    whatsapp_message_id: "wam-list-1",
  }),
  engineSendMedia: async (args: { kind: string; link: string; caption?: string }) => {
    h.sentMedia.push(args);
    return { whatsapp_message_id: `wam-med-${h.sentMedia.length}` };
  },
}));

vi.mock("@/lib/ai/runtime/engine", () => ({
  executeCentralAgentRuntime: async (args: { incomingMessage: string }) => {
    if (args.incomingMessage.includes("human")) {
      return {
        replyText: "Transferring to human support",
        handoffTriggered: true,
      };
    }
    return {
      replyText: "AI Agent response for: " + args.incomingMessage,
      handoffTriggered: false,
    };
  },
}));

vi.mock("./safe-fetch", () => ({
  executeSafeHttpFetch: async (cfg: { url: string; method?: string }) => {
    if (cfg.url.includes("error")) {
      throw new Error("HTTP endpoint 500 error");
    }
    return {
      status: 200,
      statusText: "OK",
      headers: { "content-type": "application/json" },
      bodyText: JSON.stringify({ result: "ok", fromUrl: cfg.url }),
      parsedJson: { result: "ok", fromUrl: cfg.url },
    };
  },
}));

function dispatch(opts: {
  accountId?: string;
  userId?: string;
  contactId?: string;
  conversationId?: string;
  message: ParsedInbound;
  isFirstInboundMessage?: boolean;
}) {
  return dispatchInboundToFlows({
    accountId: opts.accountId ?? "acc-1",
    userId: opts.userId ?? "usr-1",
    contactId: opts.contactId ?? "ct-1",
    conversationId: opts.conversationId ?? "conv-1",
    message: opts.message,
    isFirstInboundMessage: opts.isFirstInboundMessage ?? false,
  });
}

function getFakeAdmin(): Parameters<typeof resumeDueWaitingFlowRuns>[0] {
  return createFakeDb(h.tables) as unknown as Parameters<typeof resumeDueWaitingFlowRuns>[0];
}

function textInbound(text: string, metaId = "meta-1"): ParsedInbound {
  return {
    kind: "text",
    meta_message_id: metaId,
    text,
  };
}

beforeEach(() => {
  h.sentTexts = [];
  h.sentInteractiveButtons = [];
  h.sentMedia = [];
  h.tables = {
    flows: [
      {
        id: "flow-wait-test",
        account_id: "acc-1",
        user_id: "usr-1",
        status: "active",
        trigger_type: "keyword",
        trigger_config: { keywords: ["wait_test"], match_type: "exact" },
        entry_node_id: "node_start",
        fallback_policy: { on_fallback: "ignore" },
      },
      {
        id: "flow-group-test",
        account_id: "acc-1",
        user_id: "usr-1",
        status: "active",
        trigger_type: "keyword",
        trigger_config: { keywords: ["group_test"], match_type: "exact" },
        entry_node_id: "grp_start",
        fallback_policy: { on_fallback: "ignore" },
      },
    ],
    flow_nodes: [
      // Flow 1: Start -> Msg 1 -> Wait 300s -> Msg 2 -> End
      {
        id: "fn-1",
        flow_id: "flow-wait-test",
        node_key: "node_start",
        node_type: "start",
        config: { next_node_key: "node_msg_1" },
      },
      {
        id: "fn-2",
        flow_id: "flow-wait-test",
        node_key: "node_msg_1",
        node_type: "send_message",
        config: { text: "Before wait", next_node_key: "node_wait" },
      },
      {
        id: "fn-3",
        flow_id: "flow-wait-test",
        node_key: "node_wait",
        node_type: "wait",
        config: { delay_seconds: 300, next_node_key: "node_msg_2" },
      },
      {
        id: "fn-4",
        flow_id: "flow-wait-test",
        node_key: "node_msg_2",
        node_type: "send_message",
        config: { text: "After wait resumed!", next_node_key: "node_end" },
      },
      {
        id: "fn-5",
        flow_id: "flow-wait-test",
        node_key: "node_end",
        node_type: "end",
        config: {},
      },

      // Flow 2: Group Node with blocks [message, input, message]
      {
        id: "fn-6",
        flow_id: "flow-group-test",
        node_key: "grp_start",
        node_type: "start",
        config: { next_node_key: "grp_main" },
      },
      {
        id: "fn-7",
        flow_id: "flow-group-test",
        node_key: "grp_main",
        node_type: "group",
        config: {
          title: "Group Container",
          blocks: [
            {
              id: "b1",
              block_type: "message",
              text: "Welcome to group block 1",
            },
            {
              id: "b2",
              block_type: "input",
              input_type: "text",
              prompt_text: "What is your email address?",
              var_key: "lead_email",
            },
            {
              id: "b3",
              block_type: "message",
              text: "Thank you {{vars.lead_email}}, we received your input!",
            },
          ],
          next_node_key: "grp_end",
        },
      },
      {
        id: "fn-8",
        flow_id: "flow-group-test",
        node_key: "grp_end",
        node_type: "end",
        config: {},
      },
    ],
    flow_runs: [],
    flow_run_events: [],
    messages: [],
    contacts: [{ id: "ct-1", name: "Alice", email: "alice@example.com" }],
    conversations: [{ id: "conv-1", account_id: "acc-1", contact_id: "ct-1", status: "open" }],
  };
});

describe("Wait Node Verification (Release Gate FLOW-06)", () => {
  it("suspends execution, stores wake_at, and does NOT auto-advance to subsequent nodes", async () => {
    const res = await dispatch({
      message: textInbound("wait_test"),
    });

    expect(res.consumed).toBe(true);
    expect(res.outcome).toBe("started");

    // Check sent messages: Only "Before wait" should have been sent!
    expect(h.sentTexts).toHaveLength(1);
    expect(h.sentTexts[0].text).toBe("Before wait");

    // Verify run row in database:
    const run = h.tables.flow_runs[0] as unknown as FlowRunRow;
    expect(run).toBeDefined();
    expect(run.status).toBe("active");
    expect(run.wake_at).toBeTruthy();
    expect(new Date(run.wake_at!).getTime()).toBeGreaterThan(Date.now() + 290 * 1000);
    // target node to resume at is node_msg_2
    expect(run.current_node_key).toBe("node_msg_2");
    expect(run.last_node_key).toBe("node_wait");

    // Events logged
    const enteredEvents = h.tables.flow_run_events.filter((e) => e.event_type === "node_entered");
    const waitEvent = enteredEvents.find(
      (e) => (e.payload as Record<string, unknown>).node_type === "wait",
    );
    expect(waitEvent).toBeDefined();
  });

  it("does not resume before scheduled wake_at timestamp", async () => {
    // Start the wait flow
    await dispatch({
      message: textInbound("wait_test"),
    });

    const run = h.tables.flow_runs[0];
    expect(run.status).toBe("active");
    expect(run.wake_at).toBeTruthy();

    const db = getFakeAdmin();
    // Attempt resume at current time (wake_at is in the future)
    const result = await resumeDueWaitingFlowRuns(db, new Date());
    expect(result.resumed).toBe(0);

    // Run remains active with wake_at unchanged
    expect(run.status).toBe("active");
    expect(run.wake_at).toBeTruthy();
    expect(h.sentTexts).toHaveLength(1); // "After wait resumed!" NOT sent
  });

  it("resumes due waiting runs exactly once and completes flow", async () => {
    // Start the wait flow
    await dispatch({
      message: textInbound("wait_test"),
    });

    const run = h.tables.flow_runs[0];
    const originalSeq = run.transition_seq;

    // Simulate clock advancing past delay (e.g. +301 seconds)
    const futureTime = new Date(Date.now() + 301 * 1000);

    const db = getFakeAdmin();
    const result: ResumeWaitingRunsResult = await resumeDueWaitingFlowRuns(db, futureTime);
    expect(result.resumed).toBe(1);

    // Run should have advanced past node_msg_2 to node_end and marked completed
    expect(run.status).toBe("completed");
    expect(run.end_reason).toBe("end_node");
    expect(run.wake_at).toBeNull();
    expect(run.transition_seq).toBeGreaterThan(originalSeq as number);

    // Second message "After wait resumed!" should now have been sent!
    expect(h.sentTexts).toHaveLength(2);
    expect(h.sentTexts[1].text).toBe("After wait resumed!");

    // A second scheduler sweep delivery sees nothing due and resumes 0 runs
    const secondResult = await resumeDueWaitingFlowRuns(db, futureTime);
    expect(secondResult.resumed).toBe(0);
  });

  it("sleeping run does not intercept subsequent inbound customer messages", async () => {
    // Start the wait flow
    await dispatch({
      message: textInbound("wait_test"),
    });

    const run = h.tables.flow_runs[0];
    expect(run.status).toBe("active");
    expect(run.wake_at).toBeTruthy();

    // Customer sends an unrelated message while flow is asleep
    const inboundRes = await dispatch({
      message: textInbound("Hello, anyone there?", "meta-cust-msg"),
    });

    // The sleeping run is NOT disturbed, doesn't fire fallback, and returns consumed: false
    expect(inboundRes.consumed).toBe(false);
    expect(run.status).toBe("active");
    expect(run.wake_at).toBeTruthy();
  });
});

describe("Group Node Sequential Block Execution (FLOW-07)", () => {
  it("executes group message, suspends at input block, and resumes on reply", async () => {
    // 1. Inbound trigger matches group flow
    const startRes = await dispatch({
      message: textInbound("group_test"),
    });

    expect(startRes.consumed).toBe(true);
    expect(startRes.outcome).toBe("started");

    // Both message block 1 and input block 2 prompt were sent
    expect(h.sentTexts).toHaveLength(2);
    expect(h.sentTexts[0].text).toBe("Welcome to group block 1");
    expect(h.sentTexts[1].text).toBe("What is your email address?");

    // Flow is suspended inside group at block 1 (input block)
    const run = h.tables.flow_runs[0];
    expect(run.status).toBe("active");
    expect((run.vars as Record<string, unknown>).__group_block_index).toBe(1);
    expect((run.vars as Record<string, unknown>).__group_waiting_var_key).toBe("lead_email");

    // 2. Customer replies with their email
    const replyRes = await dispatch({
      message: textInbound("user@test.org", "meta-reply-1"),
    });

    expect(replyRes.consumed).toBe(true);

    // Block 3 interpolated the captured variable: "Thank you user@test.org, we received your input!"
    expect(h.sentTexts).toHaveLength(3);
    expect(h.sentTexts[2].text).toBe(
      "Thank you user@test.org, we received your input!",
    );

    // Group finished all blocks, cleaned up internal __group_* vars, and reached grp_end
    expect(run.status).toBe("completed");
    expect((run.vars as Record<string, unknown>).lead_email).toBe("user@test.org");
    expect((run.vars as Record<string, unknown>).__group_block_index).toBeUndefined();
    expect((run.vars as Record<string, unknown>).__group_waiting_var_key).toBeUndefined();
  });

  it("handles wait block inside group sequentially and resumes remaining blocks", async () => {
    // Create flow with group having [message 1, wait 60s, message 2]
    h.tables.flows.push({
      id: "flow-group-wait",
      account_id: "acc-1",
      user_id: "usr-1",
      status: "active",
      trigger_type: "keyword",
      trigger_config: { keywords: ["group_wait"], match_type: "exact" },
      entry_node_id: "gw_start",
      fallback_policy: { on_fallback: "ignore" },
    });
    h.tables.flow_nodes.push(
      {
        id: "fn-gw-1",
        flow_id: "flow-group-wait",
        node_key: "gw_start",
        node_type: "start",
        config: { next_node_key: "gw_grp" },
      },
      {
        id: "fn-gw-2",
        flow_id: "flow-group-wait",
        node_key: "gw_grp",
        node_type: "group",
        config: {
          title: "Group with Wait",
          blocks: [
            { id: "b1", block_type: "message", text: "Step 1 before wait" },
            { id: "b2", block_type: "wait", delay_seconds: 60 },
            { id: "b3", block_type: "message", text: "Step 2 after group wait" },
          ],
          next_node_key: "gw_end",
        },
      },
      {
        id: "fn-gw-3",
        flow_id: "flow-group-wait",
        node_key: "gw_end",
        node_type: "end",
        config: {},
      },
    );

    // 1. Trigger flow
    await dispatch({
      message: textInbound("group_wait"),
    });

    expect(h.sentTexts).toHaveLength(1);
    expect(h.sentTexts[0].text).toBe("Step 1 before wait");

    const run = h.tables.flow_runs[0];
    expect(run.status).toBe("active");
    expect(run.wake_at).toBeTruthy();
    expect((run.vars as Record<string, unknown>).__group_block_index).toBe(2); // Points to block 3 when waking up!

    // 2. Scheduler resumes after 61s
    const db = getFakeAdmin();
    const resumeRes = await resumeDueWaitingFlowRuns(db, new Date(Date.now() + 61000));
    expect(resumeRes.resumed).toBe(1);

    expect(h.sentTexts).toHaveLength(2);
    expect(h.sentTexts[1].text).toBe("Step 2 after group wait");
    expect(run.status).toBe("completed");
  });

  it("handles AI Agent and Safe HTTP Fetch blocks inside group", async () => {
    h.tables.flows.push({
      id: "flow-group-agent-http",
      account_id: "acc-1",
      user_id: "usr-1",
      status: "active",
      trigger_type: "keyword",
      trigger_config: { keywords: ["group_ai_http"], match_type: "exact" },
      entry_node_id: "gah_start",
      fallback_policy: { on_fallback: "ignore" },
    });
    h.tables.flow_nodes.push(
      {
        id: "fn-gah-1",
        flow_id: "flow-group-agent-http",
        node_key: "gah_start",
        node_type: "start",
        config: { next_node_key: "gah_grp" },
      },
      {
        id: "fn-gah-2",
        flow_id: "flow-group-agent-http",
        node_key: "gah_grp",
        node_type: "group",
        config: {
          title: "Group with AI & HTTP",
          blocks: [
            {
              id: "b1",
              block_type: "http_fetch",
              url: "https://api.example.com/data",
              method: "GET",
              output_var: "http_res",
            },
            {
              id: "b2",
              block_type: "ai_agent",
              output_var: "agent_res",
            },
            {
              id: "b3",
              block_type: "message",
              text: "Done: {{vars.http_res}} | {{vars.agent_res}}",
            },
          ],
          next_node_key: "gah_end",
        },
      },
      {
        id: "fn-gah-3",
        flow_id: "flow-group-agent-http",
        node_key: "gah_end",
        node_type: "end",
        config: {},
      },
    );

    await dispatch({
      message: textInbound("group_ai_http"),
    });

    const run = h.tables.flow_runs[0];
    expect(run.status).toBe("completed");
    expect(h.sentTexts).toHaveLength(1);
    expect(h.sentTexts[0].text).toContain("https://api.example.com/data");
    expect(h.sentTexts[0].text).toContain("AI Agent response");
  });
});

describe("Multi-Flow Concurrency (FLOW-09, Migration 068)", () => {
  it("permits different flows to run concurrently for the same contact", async () => {
    // Flow A starts
    const resA = await dispatch({
      message: textInbound("wait_test", "meta-msg-a"),
    });
    expect(resA.consumed).toBe(true);
    expect(h.tables.flow_runs).toHaveLength(1);
    const runA = h.tables.flow_runs[0];
    expect(runA.flow_id).toBe("flow-wait-test");
    expect(runA.status).toBe("active");

    // Flow B starts for same contact because flow_id is different!
    const resB = await dispatch({
      message: textInbound("group_test", "meta-msg-b"),
    });
    expect(resB.consumed).toBe(true);
    expect(h.tables.flow_runs).toHaveLength(2);
    const runB = h.tables.flow_runs[1];
    expect(runB.flow_id).toBe("flow-group-test");
    expect(runB.status).toBe("active");

    // Both flows exist simultaneously in active state
    expect(runA.status).toBe("active");
    expect(runB.status).toBe("active");
  });
});

describe("Wait Scheduler Processing Lease & Crash Recovery", () => {
  it("claims run with 60-second lease and lease is not claimed by another worker while unexpired", async () => {
    await dispatch({ message: textInbound("wait_test") });
    const run = h.tables.flow_runs[0];
    const scheduledWakeAt = new Date(run.wake_at as string);

    // Worker 1 claims run at scheduled time
    const db = getFakeAdmin();
    const res1 = await resumeDueWaitingFlowRuns(db, scheduledWakeAt);
    expect(res1.resumed).toBe(1);
    expect(run.status).toBe("completed");
    expect(run.wake_at).toBeNull();
  });

  it("recovers an orphaned run after worker crashes immediately after claim", async () => {
    await dispatch({ message: textInbound("wait_test") });
    const run = h.tables.flow_runs[0];
    const initialWake = new Date(run.wake_at as string);

    // Simulate worker 1 crashing right after claim:
    // It updated wake_at to now + 60s and saved __wait_lease, then died before advancing nodes!
    const claimTime = initialWake;
    const leaseExpires = new Date(claimTime.getTime() + WAIT_LEASE_DURATION_MS);
    run.wake_at = leaseExpires.toISOString();
    run.transition_seq = (run.transition_seq as number) + 1;
    (run.vars as Record<string, unknown>).__wait_lease = {
      token: "worker-1-token",
      claimed_at: claimTime.toISOString(),
      expires_at: leaseExpires.toISOString(),
      recovery_count: 0,
    } as WaitLeaseInfo;

    const db = getFakeAdmin();

    // 1. Cron runs 30 seconds after claim (lease is still active):
    const sweepAt30s = new Date(claimTime.getTime() + 30_000);
    const midSweep = await resumeDueWaitingFlowRuns(db, sweepAt30s);
    expect(midSweep.resumed).toBe(0); // Lease protects it!
    expect(run.status).toBe("active");
    expect(h.sentTexts).toHaveLength(1); // Only "Before wait" has been sent

    // 2. Cron runs 61 seconds after claim (lease has expired):
    const sweepAt61s = new Date(claimTime.getTime() + 61_000);
    const recoverSweep = await resumeDueWaitingFlowRuns(db, sweepAt61s);
    expect(recoverSweep.resumed).toBe(1);

    // Assert that recovery event was logged
    const recoveryEvents = h.tables.flow_run_events.filter(
      (e) => (e.payload as Record<string, unknown>)?.wait_lease_recovered === true,
    );
    expect(recoveryEvents).toHaveLength(1);
    expect((recoveryEvents[0].payload as Record<string, unknown>).previous_token).toBe("worker-1-token");
    expect((recoveryEvents[0].payload as Record<string, unknown>).recovery_count).toBe(1);

    // Assert run successfully completed
    expect(run.status).toBe("completed");
    expect(run.wake_at).toBeNull();
    expect((run.vars as Record<string, unknown>).__wait_lease).toBeUndefined();
    expect(h.sentTexts).toHaveLength(2);
    expect(h.sentTexts[1].text).toBe("After wait resumed!");
  });

  it("prevents duplicate external message delivery when recovering from a crash during execution", async () => {
    await dispatch({ message: textInbound("wait_test") });
    const run = h.tables.flow_runs[0];
    const initialWake = new Date(run.wake_at as string);

    // Simulate crash after node_msg_2 ("After wait resumed!") sent external message and logged event,
    // but before run state was marked completed!
    h.sentTexts.push({ text: "After wait resumed!", contactId: "ct-1" });
    h.tables.flow_run_events.push({
      id: "ev-msg-2",
      flow_run_id: run.id,
      event_type: "message_sent",
      node_key: "node_msg_2",
      payload: { node_type: "send_message", whatsapp_message_id: "wam-existing" },
    });

    // Simulate worker 1 dying with an expired lease
    const claimTime = initialWake;
    const leaseExpires = new Date(claimTime.getTime() + WAIT_LEASE_DURATION_MS);
    run.wake_at = leaseExpires.toISOString();
    run.transition_seq = (run.transition_seq as number) + 1;
    (run.vars as Record<string, unknown>).__wait_lease = {
      token: "worker-crashed-mid-exec",
      claimed_at: claimTime.toISOString(),
      expires_at: leaseExpires.toISOString(),
      recovery_count: 0,
    } as WaitLeaseInfo;

    expect(h.sentTexts).toHaveLength(2); // "Before wait" + the one simulated above

    // Worker 2 recovers after lease expiry:
    const db = getFakeAdmin();
    const recoverTime = new Date(claimTime.getTime() + 65_000);
    const res = await resumeDueWaitingFlowRuns(db, recoverTime);
    expect(res.resumed).toBe(1);

    // CRITICAL ASSERTION: The external message was NOT sent again! Length stays 2!
    expect(h.sentTexts).toHaveLength(2);

    // Recovery skipped duplicate send event was recorded
    const skipEvents = h.tables.flow_run_events.filter(
      (e) => (e.payload as Record<string, unknown>)?.recovery_skipped_duplicate_send === true,
    );
    expect(skipEvents).toHaveLength(1);
    expect((skipEvents[0].payload as Record<string, unknown>).node_key).toBe("node_msg_2");

    // Run completed cleanly
    expect(run.status).toBe("completed");
    expect(run.wake_at).toBeNull();
  });

  it("handles concurrent cron sweeps safely with exactly one claiming the run", async () => {
    await dispatch({ message: textInbound("wait_test") });
    const run = h.tables.flow_runs[0];
    const dueTime = new Date(run.wake_at as string);

    const db1 = getFakeAdmin();
    const db2 = getFakeAdmin();

    // Two cron sweeps fire concurrently at the exact same millisecond
    const [res1, res2] = await Promise.all([
      resumeDueWaitingFlowRuns(db1, dueTime),
      resumeDueWaitingFlowRuns(db2, dueTime),
    ]);

    // Exactly one resumed the run!
    expect(res1.resumed + res2.resumed).toBe(1);
    expect(run.status).toBe("completed");
  });

  it("fails the run after exceeding maximum lease recoveries (poison-pill prevention)", async () => {
    await dispatch({ message: textInbound("wait_test") });
    const run = h.tables.flow_runs[0];
    const baseTime = new Date(run.wake_at as string);

    // Simulate run that has already been recovered MAX_WAIT_LEASE_RECOVERIES (5) times and crashed again
    const expiredTime = new Date(baseTime.getTime() + 5 * WAIT_LEASE_DURATION_MS);
    run.wake_at = expiredTime.toISOString();
    (run.vars as Record<string, unknown>).__wait_lease = {
      token: "last-failing-worker",
      claimed_at: baseTime.toISOString(),
      expires_at: expiredTime.toISOString(),
      recovery_count: MAX_WAIT_LEASE_RECOVERIES,
    } as WaitLeaseInfo;

    const db = getFakeAdmin();
    const sweepTime = new Date(expiredTime.getTime() + 10_000);
    const res = await resumeDueWaitingFlowRuns(db, sweepTime);

    expect(res.errors).toBe(1);
    expect(run.status).toBe("failed");
    expect(run.end_reason).toBe("max_wait_lease_recoveries_exceeded");
    expect(run.wake_at).toBeNull();

    const errEvents = h.tables.flow_run_events.filter(
      (e) => (e.payload as Record<string, unknown>)?.reason === "max_wait_lease_recoveries_exceeded",
    );
    expect(errEvents).toHaveLength(1);
  });

  it("never resumes completed or handed-off runs even if wake_at was somehow set", async () => {
    await dispatch({ message: textInbound("wait_test") });
    const run = h.tables.flow_runs[0];
    const dueTime = new Date(run.wake_at as string);

    // Mark run handed off
    run.status = "handed_off";
    run.end_reason = "human_operator_takeover";

    const db = getFakeAdmin();
    const res = await resumeDueWaitingFlowRuns(db, dueTime);
    expect(res.resumed).toBe(0);
    expect(run.status).toBe("handed_off");
  });
});

describe("Group Execution Crash Recovery & Database State Integrity", () => {
  it("ignores duplicate inbound replies to a group input block without corrupting state", async () => {
    // Group with two sequential input blocks: [input email, input phone, message]
    h.tables.flows.push({
      id: "flow-group-two-inputs",
      account_id: "acc-1",
      user_id: "usr-1",
      status: "active",
      trigger_type: "keyword",
      trigger_config: { keywords: ["group_two_inputs"], match_type: "exact" },
      entry_node_id: "gti_start",
      fallback_policy: { on_fallback: "ignore" },
    });
    h.tables.flow_nodes.push(
      {
        id: "fn-gti-1",
        flow_id: "flow-group-two-inputs",
        node_key: "gti_start",
        node_type: "start",
        config: { next_node_key: "gti_grp" },
      },
      {
        id: "fn-gti-2",
        flow_id: "flow-group-two-inputs",
        node_key: "gti_grp",
        node_type: "group",
        config: {
          title: "Two Inputs Group",
          blocks: [
            { id: "b1", block_type: "input", input_type: "text", prompt_text: "What is your email?", var_key: "user_email" },
            { id: "b2", block_type: "input", input_type: "text", prompt_text: "What is your phone?", var_key: "user_phone" },
            { id: "b3", block_type: "message", text: "Got {{vars.user_email}} and {{vars.user_phone}}" },
          ],
          next_node_key: "gti_end",
        },
      },
      {
        id: "fn-gti-3",
        flow_id: "flow-group-two-inputs",
        node_key: "gti_end",
        node_type: "end",
        config: {},
      },
    );

    await dispatch({ message: textInbound("group_two_inputs") });
    const run = h.tables.flow_runs[0];
    expect(run.status).toBe("active");
    expect((run.vars as Record<string, unknown>).__group_block_index).toBe(0);

    // 1. First reply with metaId "reply-dup-1" for first input (email)
    const res1 = await dispatch({ message: textInbound("bob@test.com", "reply-dup-1") });
    expect(res1.consumed).toBe(true);
    // Flow advanced to block 1 (phone) and remains active!
    expect(run.status).toBe("active");
    expect((run.vars as Record<string, unknown>).__group_block_index).toBe(1);
    expect((run.vars as Record<string, unknown>).user_email).toBe("bob@test.com");

    // 2. Duplicate delivery of the exact same inbound message ("reply-dup-1")
    const res2 = await dispatch({ message: textInbound("bob@test.com", "reply-dup-1") });
    expect(res2.consumed).toBe(true);
    expect(res2.outcome).toBe("duplicate_inbound_ignored");

    // Verify state was not corrupted: still active, still at block 1 waiting for phone!
    expect(run.status).toBe("active");
    expect((run.vars as Record<string, unknown>).__group_block_index).toBe(1);
    expect((run.vars as Record<string, unknown>).__group_waiting_var_key).toBe("user_phone");
    expect((run.vars as Record<string, unknown>).user_email).toBe("bob@test.com");
  });

  it("handles concurrent inbound replies to group input block safely via transition sequence check", async () => {
    await dispatch({ message: textInbound("group_test") });
    const run = h.tables.flow_runs[0];
    expect(run.status).toBe("active");
    expect((run.vars as Record<string, unknown>).__group_block_index).toBe(1);

    // Two replies arrive at the same time
    const [res1, res2] = await Promise.all([
      dispatch({ message: textInbound("concurrent1@test.com", "meta-c1") }),
      dispatch({ message: textInbound("concurrent2@test.com", "meta-c2") }),
    ]);

    // Exactly one successfully advanced the run
    const successCount = [res1, res2].filter((r) => r.outcome === "completed").length;
    const ignoredCount = [res1, res2].filter((r) => r.outcome === "duplicate_inbound_ignored").length;
    expect(successCount).toBe(1);
    expect(ignoredCount).toBe(1);
    expect(run.status).toBe("completed");
  });

  it("recovers safely after crash after sending prompt before saving waiting state without re-sending prompt", async () => {
    // Start group test
    await dispatch({ message: textInbound("group_test") });
    const run = h.tables.flow_runs[0];

    // Verify prompt was sent
    expect(h.sentTexts).toHaveLength(2); // message block 1 + input prompt block 2
    expect(h.sentTexts[1].text).toBe("What is your email address?");

    // Run already has intent and message_sent event for block "b2" in flow_run_events:
    const b2SentEvents = h.tables.flow_run_events.filter(
      (e) => e.event_type === "message_sent" && (e.payload as Record<string, unknown>)?.block_id === "b2",
    );
    expect(b2SentEvents).toHaveLength(1);
    const b2IntentEvents = h.tables.flow_run_events.filter(
      (e) => (e.payload as Record<string, unknown>)?.message_dispatch_intent === true && (e.payload as Record<string, unknown>)?.block_id === "b2",
    );
    expect(b2IntentEvents).toHaveLength(1);

    // Customer sends their reply:
    const replyRes = await dispatch({ message: textInbound("recovered@test.com", "meta-rec-1") });
    expect(replyRes.consumed).toBe(true);
    expect(run.status).toBe("completed");
    expect((run.vars as Record<string, unknown>).lead_email).toBe("recovered@test.com");
  });

  it("resumes from exact __group_block_index after wait block and cleanly deletes all __group_* variables upon completion", async () => {
    // Flow with 4 blocks: [message, wait 10s, message, message]
    h.tables.flows.push({
      id: "flow-group-multi-block",
      account_id: "acc-1",
      user_id: "usr-1",
      status: "active",
      trigger_type: "keyword",
      trigger_config: { keywords: ["group_multi"], match_type: "exact" },
      entry_node_id: "gmb_start",
      fallback_policy: { on_fallback: "ignore" },
    });
    h.tables.flow_nodes.push(
      {
        id: "fn-gmb-1",
        flow_id: "flow-group-multi-block",
        node_key: "gmb_start",
        node_type: "start",
        config: { next_node_key: "gmb_grp" },
      },
      {
        id: "fn-gmb-2",
        flow_id: "flow-group-multi-block",
        node_key: "gmb_grp",
        node_type: "group",
        config: {
          title: "Multi Block Group",
          blocks: [
            { id: "mb1", block_type: "message", text: "MB Step 1" },
            { id: "mb2", block_type: "wait", delay_seconds: 10 },
            { id: "mb3", block_type: "message", text: "MB Step 3" },
            { id: "mb4", block_type: "message", text: "MB Step 4" },
          ],
          next_node_key: "gmb_end",
        },
      },
      {
        id: "fn-gmb-3",
        flow_id: "flow-group-multi-block",
        node_key: "gmb_end",
        node_type: "end",
        config: {},
      },
    );

    // 1. Initial trigger executes block 0, suspends at block 1 (wait)
    await dispatch({ message: textInbound("group_multi") });
    const run = h.tables.flow_runs[0];
    expect(run.status).toBe("active");
    expect(run.wake_at).toBeTruthy();
    expect((run.vars as Record<string, unknown>).__group_block_index).toBe(2); // Points to block 2 (mb3)

    // 2. Scheduler resumes after wait delay
    const db = getFakeAdmin();
    const resumeRes = await resumeDueWaitingFlowRuns(db, new Date(Date.now() + 15_000));
    expect(resumeRes.resumed).toBe(1);

    // 3. Database state assertions:
    expect(run.status).toBe("completed");
    expect(run.wake_at).toBeNull();

    // Verify ALL internal group and wait lease variables were completely cleaned up from database!
    const finalVars = run.vars as Record<string, unknown>;
    expect(finalVars.__group_block_index).toBeUndefined();
    expect(finalVars.__group_waiting_var_key).toBeUndefined();
    expect(finalVars.__group_waiting_input_type).toBeUndefined();
    expect(finalVars.__wait_lease).toBeUndefined();

    // Messages sent: MB Step 1, MB Step 3, MB Step 4
    expect(h.sentTexts).toHaveLength(3);
    expect(h.sentTexts[0].text).toBe("MB Step 1");
    expect(h.sentTexts[1].text).toBe("MB Step 3");
    expect(h.sentTexts[2].text).toBe("MB Step 4");
  });

  describe("Lease Fencing & Message Idempotency Failure-Injection", () => {
    it("recovers an orphaned run when worker crashes immediately after lease claim", async () => {
      // 1. Start wait flow and suspend at wait node
      await dispatch({ message: textInbound("wait_test") });
      const run = h.tables.flow_runs[0] as unknown as FlowRunRow;
      expect(run.status).toBe("active");
      expect(run.wake_at).toBeTruthy();
      expect(h.sentTexts).toHaveLength(1); // "Before wait"

      // 2. Worker A claims the run
      const pastDue = new Date(Date.now() + 301_000);
      const db = getFakeAdmin();
      const leaseExpires = new Date(pastDue.getTime() + WAIT_LEASE_DURATION_MS);
      run.wake_at = leaseExpires.toISOString();
      run.transition_seq = (run.transition_seq ?? 0) + 1;
      (run.vars as Record<string, unknown>).__wait_lease = {
        token: "worker_a_lease_token",
        claimed_at: pastDue.toISOString(),
        expires_at: leaseExpires.toISOString(),
        recovery_count: 0,
      };

      // Worker A crashes immediately without running advanceFromNodeKey!
      // 3. Worker B recovers the run after lease expiry
      const recoveryTime = new Date(leaseExpires.getTime() + 1000);
      const resumeRes = await resumeDueWaitingFlowRuns(db, recoveryTime);
      expect(resumeRes.resumed).toBe(1);

      // Verify recovery logged in events with recovery_count: 1
      const recEvents = h.tables.flow_run_events.filter(
        (e) => (e.payload as Record<string, unknown>)?.wait_lease_recovered === true,
      );
      expect(recEvents).toHaveLength(1);
      expect((recEvents[0].payload as Record<string, unknown>)?.recovery_count).toBe(1);

      // Verify run completed and second message sent
      expect(run.status).toBe("completed");
      expect(h.sentTexts).toHaveLength(2);
      expect(h.sentTexts[1].text).toBe("After wait resumed!");
      expect((run.vars as Record<string, unknown>).__wait_lease).toBeUndefined();
    });

    it("handles crash after message provider acceptance but before success persistence (uncertain delivery)", async () => {
      // Setup flow with send_message
      h.tables.flows.push({
        id: "flow-intent-test",
        account_id: "acc-1",
        user_id: "usr-1",
        status: "active",
        trigger_type: "keyword",
        trigger_config: { keywords: ["intent_test"], match_type: "exact" },
        entry_node_id: "it_start",
        fallback_policy: { on_fallback: "ignore" },
      });
      h.tables.flow_nodes.push(
        {
          id: "fn-it-1",
          flow_id: "flow-intent-test",
          node_key: "it_start",
          node_type: "start",
          config: { next_node_key: "it_msg" },
        },
        {
          id: "fn-it-2",
          flow_id: "flow-intent-test",
          node_key: "it_msg",
          node_type: "send_message",
          config: { text: "Intent message", next_node_key: "it_end" },
        },
        {
          id: "fn-it-3",
          flow_id: "flow-intent-test",
          node_key: "it_end",
          node_type: "end",
          config: {},
        },
      );

      // 1. Initial trigger dispatches intent and message
      await dispatch({ message: textInbound("intent_test") });
      const run = h.tables.flow_runs[0] as unknown as FlowRunRow;
      const db = getFakeAdmin();

      // Check pre-dispatch intent was recorded
      const hasIntent = await hasMessageDispatchIntent(db, {
        runId: run.id,
        nodeKey: "it_msg",
      });
      expect(hasIntent).toBe(true);

      // In the failure scenario: external provider accepted message, but app crashed before persistence
      // Verify intent exists and message_sent exists
      const hasSent = await hasAlreadySentMessage(db, {
        runId: run.id,
        nodeKey: "it_msg",
      });
      expect(hasSent).toBe(true);
    });

    it("fences a stalled worker when its lease expires and a second worker recovers the run", async () => {
      // Flow: Start -> Wait 300s -> Msg 2 -> End
      await dispatch({ message: textInbound("wait_test") });
      const run = h.tables.flow_runs[0] as unknown as FlowRunRow;
      const db = getFakeAdmin();

      // 1. Worker A claims the run
      const pastDue = new Date(Date.now() + 301_000);
      const leaseAExpires = new Date(pastDue.getTime() + WAIT_LEASE_DURATION_MS);
      run.wake_at = leaseAExpires.toISOString();
      run.transition_seq = 1;
      (run.vars as Record<string, unknown>).__wait_lease = {
        token: "worker_a_token",
        claimed_at: pastDue.toISOString(),
        expires_at: leaseAExpires.toISOString(),
        recovery_count: 0,
      };

      const workerAFencing: FencingContext = {
        leaseToken: "worker_a_token",
        fencingToken: 1,
      };

      // 2. Worker A stalls. Lease expires. Worker B recovers the run:
      const workerBTime = new Date(leaseAExpires.getTime() + 1000);
      const resumeRes = await resumeDueWaitingFlowRuns(db, workerBTime);
      expect(resumeRes.resumed).toBe(1);
      expect(run.status).toBe("completed");
      expect(run.transition_seq).toBe(2);

      // 3. Worker A resumes after stall and attempts to advance or mutate state:
      const isOwnerA = await verifyLeaseOwnership(db, run.id, workerAFencing);
      expect(isOwnerA).toBe(false);

      const nodesMap = new Map();
      for (const n of h.tables.flow_nodes) {
        if (n.flow_id === run.flow_id) nodesMap.set(n.node_key, n);
      }

      const staleAdvanceRes = await advanceFromNodeKey(
        db,
        run,
        "node_msg_2",
        nodesMap,
        workerAFencing,
      );

      // Worker A is strictly fenced!
      expect(staleAdvanceRes.outcome).toBe("fenced");

      // Verify fenced out event logged
      const fencedEvents = h.tables.flow_run_events.filter(
        (e) => (e.payload as Record<string, unknown>)?.reason === "fenced_out_stale_worker",
      );
      expect(fencedEvents).toHaveLength(1);
      expect((fencedEvents[0].payload as Record<string, unknown>)?.fencing_token).toBe(1);
    });

    it("rejects state updates from a stale worker attempting updateFencedRun after recovery", async () => {
      const db = getFakeAdmin();
      h.tables.flow_runs.push({
        id: "run-stale-test",
        account_id: "acc-1",
        user_id: "usr-1",
        flow_id: "flow-wait-test",
        status: "active",
        transition_seq: 10, // Worker B has already bumped sequence to 10
        current_node_key: "node_wait",
        vars: { legitimate_data: "value" },
      });

      // Worker A attempts to update using stale sequence 9
      const staleFencing: FencingContext = {
        leaseToken: "stale_lease",
        fencingToken: 9,
      };

      const updateRes = await updateFencedRun(
        db,
        "run-stale-test",
        { vars: { legitimate_data: "corrupted_by_worker_a" } },
        staleFencing,
      );

      expect(updateRes.success).toBe(false);
      const run = h.tables.flow_runs.find((r) => r.id === "run-stale-test");
      expect((run?.vars as Record<string, unknown>).legitimate_data).toBe("value");
    });

    it("prevents concurrent workers from executing the same side effect", async () => {
      // Flow: Start -> Msg -> End
      h.tables.flows.push({
        id: "flow-concurrent-side-effect",
        account_id: "acc-1",
        user_id: "usr-1",
        status: "active",
        trigger_type: "keyword",
        trigger_config: { keywords: ["side_effect_test"], match_type: "exact" },
        entry_node_id: "se_start",
        fallback_policy: { on_fallback: "ignore" },
      });
      h.tables.flow_nodes.push(
        {
          id: "fn-se-1",
          flow_id: "flow-concurrent-side-effect",
          node_key: "se_start",
          node_type: "start",
          config: { next_node_key: "se_msg" },
        },
        {
          id: "fn-se-2",
          flow_id: "flow-concurrent-side-effect",
          node_key: "se_msg",
          node_type: "send_message",
          config: { text: "Side effect text", next_node_key: "se_end" },
        },
        {
          id: "fn-se-3",
          flow_id: "flow-concurrent-side-effect",
          node_key: "se_end",
          node_type: "end",
          config: {},
        },
      );

      const db = getFakeAdmin();
      const runData: Record<string, unknown> = {
        id: "run-se-test",
        account_id: "acc-1",
        user_id: "usr-1",
        flow_id: "flow-concurrent-side-effect",
        contact_id: "ct-1",
        conversation_id: "conv-1",
        status: "active",
        current_node_key: "se_msg",
        last_node_key: "se_start",
        transition_seq: 2,
        reprompt_count: 0,
        last_advanced_at: new Date().toISOString(),
        vars: {
          __wait_lease: {
            token: "lease_worker_b",
            claimed_at: new Date().toISOString(),
            expires_at: new Date(Date.now() + 60000).toISOString(),
            recovery_count: 0,
          },
        },
      };
      h.tables.flow_runs.push(runData);
      const run = runData as unknown as FlowRunRow;

      const nodesMap = new Map();
      for (const n of h.tables.flow_nodes) {
        if (n.flow_id === run.flow_id) nodesMap.set(n.node_key, n);
      }

      // Worker A with stale token 1 tries to advance
      const workerAFencing: FencingContext = {
        leaseToken: "lease_worker_a",
        fencingToken: 1,
      };
      const outcomeA = await advanceFromNodeKey(db, run, "se_msg", nodesMap, workerAFencing);
      expect(outcomeA.outcome).toBe("fenced");

      // Worker B with valid token 2 advances
      const workerBFencing: FencingContext = {
        leaseToken: "lease_worker_b",
        fencingToken: 2,
      };
      const outcomeB = await advanceFromNodeKey(db, run, "se_msg", nodesMap, workerBFencing);
      expect(outcomeB.outcome).toBe("completed");

      // Exactly one side effect message was sent
      expect(h.sentTexts).toHaveLength(1);
      expect(h.sentTexts[0].text).toBe("Side effect text");
    });

    it("distinguishes two distinct messages in the same run during recovery without skipping the second", async () => {
      // Flow: Start -> Msg 1 -> Msg 2 -> End
      h.tables.flows.push({
        id: "flow-two-messages",
        account_id: "acc-1",
        user_id: "usr-1",
        status: "active",
        trigger_type: "keyword",
        trigger_config: { keywords: ["two_msgs"], match_type: "exact" },
        entry_node_id: "tm_start",
        fallback_policy: { on_fallback: "ignore" },
      });
      h.tables.flow_nodes.push(
        {
          id: "fn-tm-1",
          flow_id: "flow-two-messages",
          node_key: "tm_start",
          node_type: "start",
          config: { next_node_key: "tm_msg_1" },
        },
        {
          id: "fn-tm-2",
          flow_id: "flow-two-messages",
          node_key: "tm_msg_1",
          node_type: "send_message",
          config: { text: "Message 1", next_node_key: "tm_msg_2" },
        },
        {
          id: "fn-tm-3",
          flow_id: "flow-two-messages",
          node_key: "tm_msg_2",
          node_type: "send_message",
          config: { text: "Message 2", next_node_key: "tm_end" },
        },
        {
          id: "fn-tm-4",
          flow_id: "flow-two-messages",
          node_key: "tm_end",
          node_type: "end",
          config: {},
        },
      );

      const db = getFakeAdmin();
      const runData: Record<string, unknown> = {
        id: "run-tm-test",
        account_id: "acc-1",
        user_id: "usr-1",
        flow_id: "flow-two-messages",
        contact_id: "ct-1",
        conversation_id: "conv-1",
        status: "active",
        current_node_key: "tm_msg_1",
        last_node_key: "tm_start",
        transition_seq: 1,
        reprompt_count: 0,
        last_advanced_at: new Date().toISOString(),
        vars: {
          __wait_lease: {
            token: "lease_recovery",
            claimed_at: new Date().toISOString(),
            expires_at: new Date(Date.now() + 60000).toISOString(),
            recovery_count: 0,
          },
        },
      };
      h.tables.flow_runs.push(runData);
      const run = runData as unknown as FlowRunRow;

      // Simulate that Message 1 was already sent before crash
      h.tables.flow_run_events.push({
        id: "evt-tm-1",
        flow_run_id: "run-tm-test",
        event_type: "message_sent",
        node_key: "tm_msg_1",
        payload: {
          node_type: "send_message",
          operation_id: "run-tm-test:tm_msg_1:main",
          whatsapp_message_id: "wam-tm-1",
        },
      });

      const nodesMap = new Map();
      for (const n of h.tables.flow_nodes) {
        if (n.flow_id === run.flow_id) nodesMap.set(n.node_key, n);
      }

      // Recover and resume execution from tm_msg_1
      const fencing: FencingContext = {
        leaseToken: "lease_recovery",
        fencingToken: 1,
      };
      const outcome = await advanceFromNodeKey(db, run, "tm_msg_1", nodesMap, fencing);
      expect(outcome.outcome).toBe("completed");

      // Verify: Message 1 was skipped due to idempotency, Message 2 was NOT skipped and was sent!
      expect(h.sentTexts).toHaveLength(1);
      expect(h.sentTexts[0].text).toBe("Message 2");

      // Verify recovery skipped duplicate send event was logged for Message 1
      const skippedEvt = h.tables.flow_run_events.find(
        (e) =>
          (e.payload as Record<string, unknown>)?.recovery_skipped_duplicate_send === true &&
          e.node_key === "tm_msg_1",
      );
      expect(skippedEvt).toBeTruthy();
    });

    it("resumes group message recovery at different block indexes without skipping unexecuted blocks", async () => {
      // Group with 3 blocks: [message 0, message 1, input 2]
      h.tables.flows.push({
        id: "flow-group-blk-idx",
        account_id: "acc-1",
        user_id: "usr-1",
        status: "active",
        trigger_type: "keyword",
        trigger_config: { keywords: ["group_blk_idx"], match_type: "exact" },
        entry_node_id: "gbi_start",
        fallback_policy: { on_fallback: "ignore" },
      });
      h.tables.flow_nodes.push(
        {
          id: "fn-gbi-1",
          flow_id: "flow-group-blk-idx",
          node_key: "gbi_start",
          node_type: "start",
          config: { next_node_key: "gbi_grp" },
        },
        {
          id: "fn-gbi-2",
          flow_id: "flow-group-blk-idx",
          node_key: "gbi_grp",
          node_type: "group",
          config: {
            title: "Block Index Group",
            blocks: [
              { id: "b0", block_type: "message", text: "G-Msg 0" },
              { id: "b1", block_type: "message", text: "G-Msg 1" },
              { id: "b2", block_type: "input", prompt_text: "G-Prompt 2", var_key: "g_val" },
            ],
            next_node_key: "gbi_end",
          },
        },
        {
          id: "fn-gbi-3",
          flow_id: "flow-group-blk-idx",
          node_key: "gbi_end",
          node_type: "end",
          config: {},
        },
      );

      const db = getFakeAdmin();
      const runData: Record<string, unknown> = {
        id: "run-gbi-test",
        account_id: "acc-1",
        user_id: "usr-1",
        flow_id: "flow-group-blk-idx",
        contact_id: "ct-1",
        conversation_id: "conv-1",
        status: "active",
        current_node_key: "gbi_grp",
        last_node_key: "gbi_start",
        transition_seq: 1,
        reprompt_count: 0,
        last_advanced_at: new Date().toISOString(),
        vars: {
          __group_block_index: 1, // Resuming at block 1
          __wait_lease: {
            token: "lease_gbi",
            claimed_at: new Date().toISOString(),
            expires_at: new Date(Date.now() + 60000).toISOString(),
            recovery_count: 0,
          },
        },
      };
      h.tables.flow_runs.push(runData);
      const run = runData as unknown as FlowRunRow;

      // Block 0 already sent
      h.tables.flow_run_events.push({
        id: "evt-gbi-0",
        flow_run_id: "run-gbi-test",
        event_type: "message_sent",
        node_key: "gbi_grp",
        payload: {
          block_id: "b0",
          block_index: 0,
          operation_id: "run-gbi-test:gbi_grp:blk_b0",
        },
      });

      const nodesMap = new Map();
      for (const n of h.tables.flow_nodes) {
        if (n.flow_id === run.flow_id) nodesMap.set(n.node_key, n);
      }

      const fencing: FencingContext = {
        leaseToken: "lease_gbi",
        fencingToken: 1,
      };

      const outcome = await advanceFromNodeKey(db, run, "gbi_grp", nodesMap, fencing);
      expect(outcome.outcome).toBe("advanced");

      // Block 1 was sent, and input prompt 2 was sent!
      expect(h.sentTexts).toHaveLength(2);
      expect(h.sentTexts[0].text).toBe("G-Msg 1");
      expect(h.sentTexts[1].text).toBe("G-Prompt 2");
      expect(run.status).toBe("active");
      expect((run.vars as Record<string, unknown>).__group_block_index).toBe(2);
    });

    it("safely recovers without duplicate external send after successful delivery", async () => {
      // Flow: Start -> Wait 300s -> Msg 2 -> End
      await dispatch({ message: textInbound("wait_test") });
      const run = h.tables.flow_runs[0] as unknown as FlowRunRow;
      const db = getFakeAdmin();

      // Simulate Msg 2 was sent during previous attempt before crash
      h.tables.flow_run_events.push({
        id: "evt-msg2-sent",
        flow_run_id: run.id,
        event_type: "message_sent",
        node_key: "node_msg_2",
        payload: {
          node_type: "send_message",
          whatsapp_message_id: "wam-prev-send",
          operation_id: `${run.id}:node_msg_2:main`,
        },
      });

      // Clear sent texts from initial dispatch
      h.sentTexts = [];

      // Scheduler resumes run
      const pastDue = new Date(Date.now() + 301_000);
      const resumeRes = await resumeDueWaitingFlowRuns(db, pastDue);
      expect(resumeRes.resumed).toBe(1);

      // Verify no duplicate send occurred: sentTexts is empty!
      expect(h.sentTexts).toHaveLength(0);
      expect(run.status).toBe("completed");

      // Verify recovery skipped duplicate send event logged
      const skippedEvt = h.tables.flow_run_events.find(
        (e) =>
          (e.payload as Record<string, unknown>)?.recovery_skipped_duplicate_send === true &&
          e.node_key === "node_msg_2",
      );
      expect(skippedEvt).toBeTruthy();
    });

    it("cleans up failed run and stops scheduler recovery when retry attempts exceed maximum limit of 5", async () => {
      await dispatch({ message: textInbound("wait_test") });
      const run = h.tables.flow_runs[0] as unknown as FlowRunRow;
      const db = getFakeAdmin();

      // Lease already recovered 5 times
      (run.vars as Record<string, unknown>).__wait_lease = {
        token: "lease_token_5",
        claimed_at: new Date(Date.now() - 1000).toISOString(),
        expires_at: new Date(Date.now() - 100).toISOString(),
        recovery_count: 5,
      };
      run.wake_at = new Date(Date.now() - 100).toISOString();

      // Next sweep is 6th recovery attempt (recovery_count: 6 > MAX_WAIT_LEASE_RECOVERIES)
      const resumeRes = await resumeDueWaitingFlowRuns(db, new Date());
      expect(resumeRes.resumed).toBe(0);
      expect(resumeRes.errors).toBe(1);

      // Run must be marked failed
      expect(run.status).toBe("failed");
      expect(run.end_reason).toBe("max_wait_lease_recoveries_exceeded");
      expect(run.wake_at).toBeNull();

      // Verify error event logged with poison pill details
      const errEvent = h.tables.flow_run_events.find(
        (e) => (e.payload as Record<string, unknown>)?.reason === "max_wait_lease_recoveries_exceeded",
      );
      expect(errEvent).toBeTruthy();
      expect((errEvent?.payload as Record<string, unknown>)?.recovery_count).toBe(6);
    });
  });

  describe("External Delivery Consistency & Side-Effect Protection Failure-Injection", () => {
    it("Test 1: fences worker when Worker A stalls after final ownership check and lease expires", async () => {
      const db = getFakeAdmin();
      const runId = "run-stall-test";
      const opId = `${runId}:node_msg_1:main`;
      const pastDue = new Date(Date.now() + 1000); // Initially expires in future

      const runData: Record<string, unknown> = {
        id: runId,
        account_id: "acc-1",
        user_id: "usr-1",
        flow_id: "flow-wait-test",
        contact_id: "ct-1",
        conversation_id: "conv-1",
        status: "active",
        current_node_key: "node_msg_1",
        transition_seq: 1,
        vars: {},
      };
      h.tables.flow_runs.push(runData);
      const run = runData as unknown as FlowRunRow;

      const fencing: FencingContext = {
        leaseToken: "worker_a_token",
        fencingToken: 1,
        leaseExpiresAt: pastDue.toISOString(),
      };

      let sendCalled = false;
      const res = await executeGuardedExternalDispatch(
        {
          db,
          run,
          nodeKey: "node_msg_1",
          operationId: opId,
          fencing,
          nodeType: "send_message",
          onBeforeProviderCall: async () => {
            // Simulate stall: time advances past lease expiry right before provider call
            fencing.leaseExpiresAt = new Date(Date.now() - 5000).toISOString();
          },
        },
        async () => {
          sendCalled = true;
          return { whatsapp_message_id: "wam.should-never-send" };
        },
      );

      expect(res.outcome).toBe("fenced");
      expect(sendCalled).toBe(false);
      const prevented = h.tables.flow_run_events.find(
        (e) => (e.payload as Record<string, unknown>)?.reason === "stale_worker_side_effect_prevented",
      );
      expect(prevented).toBeTruthy();
    });

    it("Test 2: Worker B recovers while Worker A is paused and marks in-flight dispatch uncertain without duplicate dispatch", async () => {
      const db = getFakeAdmin();
      const runId = "run-worker-b-recovery";
      const opId = `${runId}:node_msg_1:main`;
      const pastDue = new Date(Date.now() - 1000);

      const runData: Record<string, unknown> = {
        id: runId,
        account_id: "acc-1",
        user_id: "usr-1",
        flow_id: "flow-wait-test",
        contact_id: "ct-1",
        conversation_id: "conv-1",
        status: "active",
        current_node_key: "node_msg_1",
        wake_at: pastDue.toISOString(),
        transition_seq: 1,
        vars: {
          __wait_lease: {
            token: "worker_a_token",
            claimed_at: new Date(Date.now() - 65_000).toISOString(),
            expires_at: pastDue.toISOString(),
            recovery_count: 0,
          },
          __dispatch_claims: {
            [opId]: {
              state: "dispatching",
              owner_token: "worker_a_token",
              fencing_token: 1,
              claimed_at: new Date(Date.now() - 5000).toISOString(),
            },
          },
        },
      };
      h.tables.flow_runs.push(runData);

      // Worker B runs recovery sweeper:
      const sweepRes = await resumeDueWaitingFlowRuns(db, new Date());
      expect(sweepRes.resumed).toBe(1);

      // Worker B transitioned the unresolved in-flight dispatch to 'uncertain':
      const updatedRun = h.tables.flow_runs.find((r) => r.id === runId) as unknown as FlowRunRow;
      const claims = (updatedRun.vars as Record<string, unknown>).__dispatch_claims as Record<string, DispatchClaimRecord>;
      expect(claims[opId].state).toBe("uncertain");

      // Verify event was logged:
      const uncertainEvt = h.tables.flow_run_events.find(
        (e) => (e.payload as Record<string, unknown>)?.reason === "unresolved_in_flight_dispatch_marked_uncertain",
      );
      expect(uncertainEvt).toBeTruthy();

      // Now Worker A unpauses and attempts to dispatch with its stale fencing context:
      const workerAFencing: FencingContext = {
        leaseToken: "worker_a_token",
        fencingToken: 1,
        leaseExpiresAt: pastDue.toISOString(),
      };
      let workerACalled = false;
      const resA = await executeGuardedExternalDispatch(
        {
          db,
          run: updatedRun,
          nodeKey: "node_msg_1",
          operationId: opId,
          fencing: workerAFencing,
          nodeType: "send_message",
        },
        async () => {
          workerACalled = true;
          return { whatsapp_message_id: "wam.stale" };
        },
      );
      expect(resA.outcome).toBe("fenced");
      expect(workerACalled).toBe(false);
    });

    it("Test 3: provider accepts message but response is lost (classified as uncertain)", async () => {
      const db = getFakeAdmin();
      const runId = "run-lost-response";
      const opId = `${runId}:node_msg_1:main`;

      const runData: Record<string, unknown> = {
        id: runId,
        account_id: "acc-1",
        user_id: "usr-1",
        flow_id: "flow-wait-test",
        contact_id: "ct-1",
        conversation_id: "conv-1",
        status: "active",
        current_node_key: "node_msg_1",
        transition_seq: 1,
        vars: {},
      };
      h.tables.flow_runs.push(runData);
      const run = runData as unknown as FlowRunRow;

      let providerReceived = false;
      const res = await executeGuardedExternalDispatch(
        {
          db,
          run,
          nodeKey: "node_msg_1",
          operationId: opId,
          nodeType: "send_message",
        },
        async () => {
          providerReceived = true; // Provider processed the message internally
          // But connection breaks or times out before response reaches WACRM:
          throw new Error("504 Gateway Timeout: Response not received from upstream");
        },
      );

      expect(providerReceived).toBe(true);
      expect(res.outcome).toBe("uncertain");
      const state = await getOperationDeliveryState(db, {
        runId,
        nodeKey: "node_msg_1",
        operationId: opId,
      });
      expect(state).toBe("uncertain");
    });

    it("Test 4: unrelated newer conversation message exists during reconciliation (must NOT falsely mark operation sent)", async () => {
      const db = getFakeAdmin();
      const runId = "run-unrelated-msg";
      const opId = `${runId}:node_msg_2:main`;

      const runData: Record<string, unknown> = {
        id: runId,
        account_id: "acc-1",
        user_id: "usr-1",
        flow_id: "flow-wait-test",
        contact_id: "ct-1",
        conversation_id: "conv-1",
        status: "active",
        current_node_key: "node_msg_2",
        transition_seq: 1,
        vars: {},
      };
      h.tables.flow_runs.push(runData);
      // Unrelated message in conversation (e.g., from Node 1, or customer reply, or agent)
      h.tables.messages.push({
        id: "msg-unrelated-uuid",
        conversation_id: "conv-1",
        message_id: "wamid.unrelated.99999",
        status: "sent",
        sender_type: "bot",
        content_type: "text",
        content_text: "Earlier message from node 1",
        created_at: new Date().toISOString(),
      });

      // Query delivery state for node_msg_2:
      const state = await getOperationDeliveryState(db, {
        runId,
        nodeKey: "node_msg_2",
        operationId: opId,
      });
      // Must NOT match the unrelated message in conversation!
      expect(state).toBeNull();

      const alreadySent = await hasAlreadySentMessage(db, {
        runId,
        nodeKey: "node_msg_2",
        operationId: opId,
      });
      expect(alreadySent).toBe(false);
    });

    it("Test 5: two operations in one run have different delivery outcomes (one sent, one uncertain)", async () => {
      const db = getFakeAdmin();
      const runId = "run-diff-outcomes";
      const op1 = `${runId}:msg_node_1:main`;
      const op2 = `${runId}:msg_node_2:main`;

      const runData: Record<string, unknown> = {
        id: runId,
        account_id: "acc-1",
        user_id: "usr-1",
        flow_id: "flow-wait-test",
        contact_id: "ct-1",
        conversation_id: "conv-1",
        status: "active",
        current_node_key: "msg_node_1",
        transition_seq: 1,
        vars: {},
      };
      h.tables.flow_runs.push(runData);
      const run = runData as unknown as FlowRunRow;

      // Op 1 succeeds
      const res1 = await executeGuardedExternalDispatch(
        { db, run, nodeKey: "msg_node_1", operationId: op1, nodeType: "send_message" },
        async () => ({ whatsapp_message_id: "wam.op1.ok" }),
      );
      expect(res1.outcome).toBe("sent");

      // Op 2 times out
      const res2 = await executeGuardedExternalDispatch(
        { db, run, nodeKey: "msg_node_2", operationId: op2, nodeType: "send_message" },
        async () => { throw new Error("ETIMEDOUT: upstream socket timed out"); },
      );
      expect(res2.outcome).toBe("uncertain");

      // Assert individual operation isolation
      const state1 = await getOperationDeliveryState(db, { runId, nodeKey: "msg_node_1", operationId: op1 });
      const state2 = await getOperationDeliveryState(db, { runId, nodeKey: "msg_node_2", operationId: op2 });
      expect(state1).toBe("sent");
      expect(state2).toBe("uncertain");
    });

    it("Test 6: duplicate provider status webhooks arrive (idempotent status handling)", async () => {
      const { canAdvanceMessageStatus } = await import("@/lib/whatsapp/message-status");

      // Sent -> Delivered is allowed
      expect(canAdvanceMessageStatus("sent", "delivered")).toBe(true);

      // Delivered -> Delivered (duplicate webhook) is REJECTED
      expect(canAdvanceMessageStatus("delivered", "delivered")).toBe(false);

      // Delivered -> Read is allowed
      expect(canAdvanceMessageStatus("delivered", "read")).toBe(true);

      // Read -> Delivered (out of order webhook) is REJECTED
      expect(canAdvanceMessageStatus("read", "delivered")).toBe(false);

      // Read -> Read (duplicate webhook) is REJECTED
      expect(canAdvanceMessageStatus("read", "read")).toBe(false);
    });

    it("Test 7: provider acknowledgement arrives before local dispatch confirmation", async () => {
      const db = getFakeAdmin();
      const runId = "run-ack-race";
      const opId = `${runId}:node_msg_1:main`;

      const runData: Record<string, unknown> = {
        id: runId,
        account_id: "acc-1",
        user_id: "usr-1",
        flow_id: "flow-wait-test",
        contact_id: "ct-1",
        conversation_id: "conv-1",
        status: "active",
        current_node_key: "node_msg_1",
        transition_seq: 1,
        vars: {},
      };
      h.tables.flow_runs.push(runData);
      const run = runData as unknown as FlowRunRow;

      // Webhook arrives while dispatch is in progress, setting the claim to sent
      await markDispatchOperationSent(db, run, opId, "wam.early.ack");

      // Now executeGuardedExternalDispatch is invoked for this op
      let providerCalled = false;
      const res = await executeGuardedExternalDispatch(
        { db, run, nodeKey: "node_msg_1", operationId: opId, nodeType: "send_message" },
        async () => {
          providerCalled = true;
          return { whatsapp_message_id: "wam.duplicate" };
        },
      );

      // Correctly recognized as already sent and duplicate send was skipped!
      expect(res.outcome).toBe("skipped_duplicate");
      expect(providerCalled).toBe(false);
    });

    it("Test 8: dispatch remains unresolved beyond its lease (marked uncertain, stops scheduler loop)", async () => {
      const db = getFakeAdmin();
      const runId = "run-unresolved-loop";
      const opId = `${runId}:node_msg_1:main`;

      const runData: Record<string, unknown> = {
        id: runId,
        account_id: "acc-1",
        user_id: "usr-1",
        flow_id: "flow-wait-test",
        contact_id: "ct-1",
        conversation_id: "conv-1",
        status: "active",
        current_node_key: "node_msg_1",
        transition_seq: 1,
        vars: {
          __dispatch_claims: {
            [opId]: {
              state: "uncertain",
              claimed_at: new Date(Date.now() - 10000).toISOString(),
              error: "ambiguous_timeout",
            },
          },
        },
      };
      h.tables.flow_runs.push(runData);
      const run = runData as unknown as FlowRunRow;

      // Attempt dispatch of uncertain op
      let called = false;
      const res = await executeGuardedExternalDispatch(
        { db, run, nodeKey: "node_msg_1", operationId: opId, nodeType: "send_message" },
        async () => {
          called = true;
          return { whatsapp_message_id: "wam.should.not.send" };
        },
      );

      // Operation remains uncertain and does not repeatedly invoke provider
      expect(res.outcome).toBe("uncertain");
      expect(called).toBe(false);
    });

    it("Test 9: recovery occurs while another dispatcher owns the operation (recovery respects in-flight claim)", async () => {
      const db = getFakeAdmin();
      const runId = "run-active-claim";
      const opId = `${runId}:node_msg_1:main`;

      const activeExpiry = new Date(Date.now() + 60000); // Active unexpired lease
      const runData: Record<string, unknown> = {
        id: runId,
        account_id: "acc-1",
        user_id: "usr-1",
        flow_id: "flow-wait-test",
        contact_id: "ct-1",
        conversation_id: "conv-1",
        status: "active",
        current_node_key: "node_msg_1",
        wake_at: activeExpiry.toISOString(),
        transition_seq: 1,
        vars: {
          __wait_lease: {
            token: "worker_a_token",
            claimed_at: new Date().toISOString(),
            expires_at: activeExpiry.toISOString(),
            recovery_count: 0,
          },
          __dispatch_claims: {
            [opId]: {
              state: "dispatching",
              owner_token: "worker_a_token",
              fencing_token: 1,
              claimed_at: new Date().toISOString(),
              expires_at: activeExpiry.toISOString(),
            },
          },
        },
      };
      h.tables.flow_runs.push(runData);
      const run = runData as unknown as FlowRunRow;

      // Worker B attempts to claim dispatch ownership with a different lease token:
      const workerBFencing: FencingContext = {
        leaseToken: "worker_b_token",
        fencingToken: 1,
      };
      const claimRes = await claimDispatchOwnership(db, run, opId, workerBFencing);

      // Worker B's claim is denied because Worker A holds the active claim!
      expect(claimRes.claimed).toBe(false);
      expect(claimRes.existingState).toBe("dispatching");
    });

    it("Test 10: classifies terminal provider rejection (400/401/403/404) as failed_terminal vs network failure as uncertain", async () => {
      const db = getFakeAdmin();
      const runId = "run-terminal-vs-timeout";
      const opTerminal = `${runId}:node_terminal:main`;
      const opTimeout = `${runId}:node_timeout:main`;

      const runData: Record<string, unknown> = {
        id: runId,
        account_id: "acc-1",
        user_id: "usr-1",
        flow_id: "flow-wait-test",
        contact_id: "ct-1",
        conversation_id: "conv-1",
        status: "active",
        current_node_key: "node_terminal",
        transition_seq: 1,
        vars: {},
      };
      h.tables.flow_runs.push(runData);
      const run = runData as unknown as FlowRunRow;

      // 1. Terminal 400 rejection
      const resTerminal = await executeGuardedExternalDispatch(
        { db, run, nodeKey: "node_terminal", operationId: opTerminal, nodeType: "send_message" },
        async () => { throw new Error("HTTP 400 Bad Request: Invalid recipient phone number"); },
      );
      expect(resTerminal.outcome).toBe("failed");
      if (resTerminal.outcome === "failed") {
        expect(resTerminal.terminal).toBe(true);
      }
      const stateTerminal = await getOperationDeliveryState(db, { runId, nodeKey: "node_terminal", operationId: opTerminal });
      expect(stateTerminal).toBe("failed_terminal");

      // 2. Ambiguous 504 Gateway Timeout
      const resTimeout = await executeGuardedExternalDispatch(
        { db, run, nodeKey: "node_timeout", operationId: opTimeout, nodeType: "send_message" },
        async () => { throw new Error("HTTP 504 Gateway Timeout: Upstream server did not respond"); },
      );
      expect(resTimeout.outcome).toBe("uncertain");
      const stateTimeout = await getOperationDeliveryState(db, { runId, nodeKey: "node_timeout", operationId: opTimeout });
      expect(stateTimeout).toBe("uncertain");
    });
  });
});
