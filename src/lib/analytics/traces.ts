// ============================================================
// WACRM Phase 12: AI Execution Tracing & Latency Waterfall
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'
import type { ExecutionTraceItem } from './types'

export interface GetExecutionTracesOptions {
  limit?: number
  offset?: number
  agentId?: string
  conversationId?: string
}

export async function getExecutionTraces(
  supabase: SupabaseClient,
  accountId: string,
  options: GetExecutionTracesOptions = {},
): Promise<ExecutionTraceItem[]> {
  const { limit = 50, offset = 0, agentId, conversationId } = options

  let query = supabase
    .from('ai_usage_log')
    .select('id, execution_id, conversation_id, agent_id, provider, model, latency_ms, cost_usd, prompt_tokens, completion_tokens, created_at')
    .eq('account_id', accountId)
    .order('created_at', { ascending: false })
    .range(offset, offset + limit - 1)

  if (agentId) {
    query = query.eq('agent_id', agentId)
  }
  if (conversationId) {
    query = query.eq('conversation_id', conversationId)
  }

  const { data: usageRows, error } = await query

  if (error || !usageRows) {
    return []
  }

  // 1. Fetch agent names
  const agentIds = Array.from(new Set(usageRows.map((r) => r.agent_id).filter(Boolean)))
  const agentNameMap = new Map<string, string>()

  if (agentIds.length > 0) {
    try {
      const { data: agentRows } = await supabase
        .from('ai_agents')
        .select('id, name')
        .eq('account_id', accountId)
        .in('id', agentIds)

      if (agentRows) {
        for (const a of agentRows) {
          agentNameMap.set(a.id, a.name)
        }
      }
    } catch {
      // Non-blocking
    }
  }

  // 2. Fetch routing decisions for these executions
  const execIds = Array.from(new Set(usageRows.map((r) => r.execution_id).filter(Boolean)))
  const decisionMap = new Map<string, { strategy?: string; taskType?: string; fallbackTriggered?: boolean }>()

  if (execIds.length > 0) {
    try {
      const { data: decisions } = await supabase
        .from('ai_routing_decisions')
        .select('execution_id, strategy, task_type, fallback_triggered')
        .eq('account_id', accountId)
        .in('execution_id', execIds)

      if (decisions) {
        for (const d of decisions) {
          decisionMap.set(d.execution_id, {
            strategy: d.strategy,
            taskType: d.task_type,
            fallbackTriggered: d.fallback_triggered,
          })
        }
      }
    } catch {
      // Non-blocking
    }
  }

  return usageRows.map((r) => {
    const decision = r.execution_id ? decisionMap.get(r.execution_id) : undefined

    return {
      executionId: r.execution_id || r.id,
      conversationId: r.conversation_id || undefined,
      agentId: r.agent_id || undefined,
      agentName: r.agent_id ? agentNameMap.get(r.agent_id) || `Agent ${r.agent_id.slice(0, 6)}` : undefined,
      modelId: r.model,
      providerKey: r.provider,
      latencyMs: Number(r.latency_ms) || 0,
      costUsd: Number(Number(r.cost_usd || 0).toFixed(6)),
      promptTokens: Number(r.prompt_tokens) || 0,
      completionTokens: Number(r.completion_tokens) || 0,
      routingStrategy: decision?.strategy,
      taskType: decision?.taskType,
      fallbackApplied: Boolean(decision?.fallbackTriggered),
      createdAt: r.created_at,
    }
  })
}

