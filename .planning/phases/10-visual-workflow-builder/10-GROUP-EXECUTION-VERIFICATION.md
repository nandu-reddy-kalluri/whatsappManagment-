# WACRM Phase 10 — Group Node Execution Verification Report
**Document ID:** `10-GROUP-EXECUTION-VERIFICATION.md`  
**Phase:** Phase 10 (Visual Workflow Builder)  
**Status:** VERIFIED & HARDENED  
**Date:** 2026-11-12

---

## 1. Executive Summary

Group nodes allow workflow authors to organize cohesive sequences of actions and inputs into a single canvas container block (`group`).
Previously, the engine logged the group entry and skipped directly to `next_node_key`.

The implementation has been hardened to support:
1. **Sequential Block Execution:** Iterates through `cfg.blocks` starting at `run.vars.__group_block_index || 0`.
2. **Persistent State Tracking:** Tracks current block index, input variable targets, and input types in `run.vars`.
3. **Mid-Group Input Suspension & Resumption:** Correctly sends text, button, or list prompts and suspends execution waiting for customer response.
4. **Mid-Group Timer Suspension:** Supports `wait` blocks inside groups that persist `wake_at` and resume at block index `i + 1`.
5. **Dynamic Branching & Exit Transitions:** Supports condition rules and button reply routing to break out of groups to arbitrary graph nodes.
6. **Clean Teardown:** Once all blocks in a group complete, group internal state (`__group_*`) is scrubbed from `flow_runs.vars` and the flow advances to `cfg.next_node_key`.

---

## 2. Block Execution Engine Specifications

### 2.1 Supported Block Types in Groups

| Block Type | Behavior & Engine Handler | Suspension Capability |
| :--- | :--- | :--- |
| `message` | Sends text or media message via `engineSendText` / `engineSendMedia`. Interpolates variables. | Non-suspending (auto-advancing) |
| `input` | Sends prompt (text, interactive buttons, or interactive list). Updates `run.vars` with `__group_block_index` & `__group_waiting_var_key`. | **Suspends** awaiting customer reply |
| `wait` | Calculates `wake_at`, updates `run.vars.__group_block_index = i + 1`, updates DB. | **Suspends** awaiting cron scheduler |
| `condition` | Evaluates predicate rules (`equals`, `not_equals`, `present`, `absent`, `contains`, `greater_than`, `less_than`). | Can branch out of group via `true_next` / `false_next` |
| `ai_agent` | Calls `executeCentralAgentRuntime`. Captures response text into `block.output_var`. Handles `handoffTriggered`. | Non-suspending (unless handoff triggered) |
| `http_fetch` | Invokes `executeSafeHttpFetch` with SSRF and 1MB protections. Stores result into `block.output_var`. | Non-suspending |

### 2.2 Customer Reply Handling for Group Input Blocks

In `src/lib/flows/engine.ts`:
```typescript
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
    // Check if clicked button routes to an explicit next node
    const btnHit = currentBlock?.buttons?.find((b) => b.reply_id === message.reply_id);
    if (btnHit?.next_node_key) explicitNextNode = btnHit.next_node_key;
  }

  if (capturedValue !== null && capturedValue.length > 0) {
    const newVars = { ...run.vars, [varKey]: capturedValue };
    if (explicitNextNode) {
      delete newVars.__group_block_index;
      delete newVars.__group_waiting_var_key;
      await claimReplyTransition(db, run, explicitNextNode, { vars: newVars });
      return advanceFromNodeKey(db, run, explicitNextNode, nodes);
    }

    newVars.__group_block_index = blockIndex + 1;
    delete newVars.__group_waiting_var_key;
    await claimReplyTransition(db, run, currentNode.node_key, { vars: newVars });
    return advanceFromNodeKey(db, run, currentNode.node_key, nodes);
  }
}
```

### 2.3 State Sanitization on Group Exit

When a group completes its sequence of blocks:
```typescript
const cleanVars = { ...run.vars };
delete cleanVars.__group_block_index;
delete cleanVars.__group_waiting_var_key;
delete cleanVars.__group_waiting_input_type;
run.vars = cleanVars;
await db.from("flow_runs").update({ vars: cleanVars }).eq("id", run.id);
```
No residual metadata pollutes the customer variable space.

---

## 3. Automated Test Evidence

Verified in `src/lib/flows/engine-hardening.test.ts`:
1. `executes group message, suspends at input block, and resumes on reply`:
   - Sent group message 1 ("Welcome to group block 1")
   - Sent group prompt ("What is your email address?")
   - Suspended with `__group_block_index = 1` and `__group_waiting_var_key = "lead_email"`
   - Received customer reply `"user@test.org"`
   - Resumed execution at block 2 and interpolated `{{vars.lead_email}}`
   - Cleaned up `__group_*` variables and ended flow cleanly
2. `handles wait block inside group sequentially and resumes remaining blocks`:
   - Sent message 1 before wait
   - Suspended at wait block (delay 60s) with `__group_block_index = 2`
   - Scheduler resumed execution after 60s
   - Resumed and sent message 2 ("Step 2 after group wait")
3. `handles AI Agent and Safe HTTP Fetch blocks inside group`:
   - Successfully called HTTP Fetch block, extracted variable, and fed into AI Agent block within the same group.

Group node release criteria: **100% SATISFIED**.

