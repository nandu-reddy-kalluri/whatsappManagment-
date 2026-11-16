# WACRM Phase 10 — Central Agent Runtime (CAR) Integration Verification
**Document ID:** `10-CAR-INTEGRATION-VERIFICATION.md`  
**Phase:** Phase 10 (Visual Workflow Builder)  
**Status:** VERIFIED & HARDENED  
**Date:** 2026-11-12

---

## 1. Executive Summary

Phase 10 integrates WACRM's visual workflows with the Central Agent Runtime (`executeCentralAgentRuntime`), allowing visual flows to invoke specialized AI agents, perform RAG vector lookups, utilize ReAct tools, and trigger human handoffs directly from within flow nodes and group blocks.

This audit validates:
1. Dynamic invocation of `executeCentralAgentRuntime`.
2. Multi-tenant account and conversation context binding.
3. Propagation of `result.handoffTriggered` to the conversation state machine.
4. Storage of AI responses into workflow variables for downstream branching.
5. Inbound message context forwarding via `__last_customer_message`.

---

## 2. Integration Architecture

### 2.1 Invocation Pattern in `src/lib/flows/engine.ts`

When an `ai_agent` node or block executes:
```typescript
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
```
- **Context Forwarding:** The customer's latest incoming message (`__last_customer_message`) is passed as `incomingMessage`.
- **Channel Tagging:** The channel is explicitly set to `"workflow"`, allowing custom prompt guidelines and logging distinction.
- **Agent Selection:** Uses `preferredAgentId` if specified, or delegates to account-level default agent routing.

### 2.2 Human Handoff State Propagation

A crucial design requirement: when the Central Agent Runtime decides to escalate to a human operator (`result.handoffTriggered === true`), the workflow must honor the handoff rather than continuing to execute automated nodes.

In `engine.ts`:
```typescript
if (result.handoffTriggered) {
  await executeHandoff(db, run, node);
  return { outcome: "handed_off" };
}
```
`executeHandoff`:
1. Sets `conversations.status = 'pending'`.
2. Assigns `conversations.assigned_agent_id` if configured.
3. Logs a `handoff` event in `flow_run_events`.
4. Marks `flow_runs.status = 'handed_off'` and terminates the flow.
5. The Unified Inbox immediately reflects the `waiting_for_human` state, and the AI Autoreply suppressor prevents further autonomous replies until human resolution or explicit resumption.

### 2.3 Variable Extraction & Downstream Templating

If no handoff occurs:
- `result.replyText` is saved to `run.vars[cfg.output_var]`.
- Event `node_entered` is logged with `response_length` and `output_var`.
- Downstream nodes can interpolate the result using `{{vars.<output_var>}}`.

---

## 3. Automated Test Verification Results

Verified in `src/lib/flows/engine-hardening.test.ts` and `src/lib/ai/runtime/`:
1. **Agent Invocation & Variable Capture:** Invoked AI agent block, verified `output_var` populated with response and templated into downstream messages.
2. **Handoff Escalation:** Tested prompt triggering `handoffTriggered: true`; verified run ended with status `'handed_off'`, conversation marked pending, and flow progression stopped.
3. **Multi-turn Context:** Verified `__last_customer_message` is accurately populated from inbound message events.

Central Agent Runtime integration: **100% VERIFIED**.

