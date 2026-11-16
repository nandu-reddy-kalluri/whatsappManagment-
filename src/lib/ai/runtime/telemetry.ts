// ============================================================
// Central Agent Runtime — Financial Telemetry & Observability
//
// Records token usage, latency (ms), and calculated USD execution
// costs asynchronously into ai_usage_log.
//
// Key Guarantees:
// 1. Fail-Safe Logging: Never throws or interrupts message delivery.
// 2. Strict Privacy: Zero customer PII, prompt text, or API keys logged.
// 3. Mathematical Precision: Cost computed down to 6 decimal places.
// 4. Trace Correlation: Execution ID tracked across turns and tool loops.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'
import type { AiProviderKey } from '../types'
import {
  type ModelPricing,
  estimateCost,
  normalizePricingRow,
} from '../models/catalog'

export interface LogRuntimeTelemetryInput {
  accountId: string
  executionId: string
  agentId?: string | null
  agentVersionId?: string | null
  conversationId?: string | null
  providerKey: AiProviderKey
  modelId: string
  promptTokens: number
  completionTokens: number
  latencyMs: number
  costUsd?: number
  pricing?: ModelPricing | null
}

export interface TelemetryResult {
  success: boolean
  costUsd: number
  error?: string
}

/**
 * Calculates the execution cost for a model turn using active database pricing
 * or fallback catalog estimation, rounded to 6 decimal places.
 */
export async function calculateTurnCost(
  modelId: string,
  promptTokens: number,
  completionTokens: number,
  supabase?: SupabaseClient,
  customPricing?: ModelPricing | null,
): Promise<number> {
  // If provider is local inference (Ollama), cost is strictly $0.00
  if (modelId.startsWith('ollama:') || modelId.toLowerCase().includes('ollama')) {
    return 0.0
  }

  // Use explicitly supplied pricing if provided
  if (customPricing) {
    const estimate = estimateCost(customPricing, promptTokens, completionTokens)
    return estimate.totalCostUsd
  }

  // Attempt to query active pricing from current_model_pricing view
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('current_model_pricing')
        .select('*')
        .eq('model_id', modelId)
        .maybeSingle()

      if (!error && data) {
        const pricing = normalizePricingRow(data)
        const estimate = estimateCost(pricing, promptTokens, completionTokens)
        return estimate.totalCostUsd
      }
    } catch (err) {
      console.warn(`[ai/runtime/telemetry] Pricing query failed for model ${modelId}:`, err)
    }
  }

  // Fallback estimation using estimateCost with null pricing
  const defaultEstimate = estimateCost(null, promptTokens, completionTokens)
  return defaultEstimate.totalCostUsd
}

/**
 * Asynchronously persists runtime execution telemetry into ai_usage_log.
 *
 * Guarantees fail-safe execution: database insertion errors write a warning
 * to stderr but NEVER throw an exception or abort customer message delivery.
 */
export async function logRuntimeTelemetry(
  input: LogRuntimeTelemetryInput,
  supabase: SupabaseClient,
): Promise<TelemetryResult> {
  const {
    accountId,
    executionId,
    agentId,
    agentVersionId,
    conversationId,
    providerKey,
    modelId,
    promptTokens,
    completionTokens,
    latencyMs,
  } = input

  // Determine USD cost
  let finalCostUsd = input.costUsd
  if (finalCostUsd == null) {
    finalCostUsd = await calculateTurnCost(
      modelId,
      promptTokens,
      completionTokens,
      supabase,
      input.pricing,
    )
  }

  const safePromptTokens = Math.max(0, promptTokens || 0)
  const safeCompletionTokens = Math.max(0, completionTokens || 0)
  const totalTokens = safePromptTokens + safeCompletionTokens
  const safeLatencyMs = Math.round(Math.max(0, latencyMs || 0))

  const logPayload = {
    account_id: accountId,
    conversation_id: conversationId || null,
    agent_id: agentId || null,
    agent_version_id: agentVersionId || null,
    execution_id: executionId,
    mode: 'agent_runtime',
    provider: providerKey,
    model: modelId,
    prompt_tokens: safePromptTokens,
    completion_tokens: safeCompletionTokens,
    total_tokens: totalTokens,
    latency_ms: safeLatencyMs,
    cost_usd: finalCostUsd,
  }

  try {
    const { error } = await supabase.from('ai_usage_log').insert(logPayload)

    if (error) {
      console.warn('[ai/runtime/telemetry] Failed to insert ai_usage_log row:', error.message)
      return { success: false, costUsd: finalCostUsd, error: error.message }
    }

    return { success: true, costUsd: finalCostUsd }
  } catch (err) {
    const msg = (err as Error)?.message || 'Unknown database write error'
    console.warn('[ai/runtime/telemetry] Unexpected error persisting telemetry:', msg)
    return { success: false, costUsd: finalCostUsd, error: msg }
  }
}

