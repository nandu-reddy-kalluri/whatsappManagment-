// ============================================================
// Smart Model Routing — Asynchronous Decision Logger (ROUT-03)
//
// Records explainable routing traces into `ai_routing_decisions`
// for operator transparency, cost tracking, and auditability.
//
// Key Guarantees:
// 1. Strictly non-blocking and fail-safe: failures are logged as
//    warnings and never throw into or abort the conversation turn.
// 2. Strict tenant isolation: compound account_id scoping.
// 3. Zero credential or prompt leakage: records only model IDs,
//    task categories, scores, and mathematical rationale.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'
import type { RoutingDecision } from './types'

export interface LogRoutingDecisionMetadata {
  accountId: string
  executionId?: string
  conversationId?: string
  agentId?: string
  fallbackTriggered?: boolean
  actualCostUsd?: number
  actualLatencyMs?: number
}

/**
 * Persists an explainable routing decision record asynchronously.
 */
export async function logRoutingDecision(
  supabase: SupabaseClient,
  decision: RoutingDecision,
  metadata: LogRoutingDecisionMetadata,
): Promise<void> {
  const { accountId } = metadata
  if (!accountId || !supabase || typeof supabase.from !== 'function') {
    return
  }

  try {
    const row = {
      account_id: accountId,
      execution_id: metadata.executionId || decision.executionId || null,
      conversation_id: metadata.conversationId || null,
      agent_id: metadata.agentId || null,
      strategy: decision.strategy,
      task_type: decision.taskType,
      selected_model_id: decision.selectedModelId,
      selected_provider: decision.selectedProvider,
      candidates_evaluated: decision.candidatesEvaluated,
      decision_reason: decision.decisionReason,
      estimated_cost_usd: decision.estimatedCostUsd,
      actual_cost_usd: metadata.actualCostUsd ?? null,
      latency_ms: metadata.actualLatencyMs ?? decision.estimatedLatencyMs ?? null,
      fallback_triggered: metadata.fallbackTriggered ?? false,
      fallback_chain: decision.fallbackChain,
      created_at: new Date().toISOString(),
    }

    const { error } = await supabase.from('ai_routing_decisions').insert(row)

    if (error) {
      console.warn(
        `[ai/routing/logger] Failed to persist routing decision for account ${accountId}: ${error.message}`,
      )
    }
  } catch (err) {
    console.warn(
      `[ai/routing/logger] Unexpected error persisting routing decision:`,
      err,
    )
  }
}
