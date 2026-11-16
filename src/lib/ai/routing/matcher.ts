// ============================================================
// Smart Model Routing — Capability Matcher & Candidate Filter
//
// Filters all models from the Model Catalog based on:
// 1. Required capabilities: tools, vision, streaming, structured output (ROUT-02).
// 2. Context window capacity: prompt tokens + expected completion.
// 3. Tenant provider connectivity: active credentials in the account.
// 4. Provider reliability: circuit breaker state (ROUT-02).
// 5. Account policy constraints: allowed/disabled models and budget ceilings.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'
import type { AiProviderKey } from '../types'
import {
  listCatalogModels,
  estimateCost,
  type CatalogModel,
  type ModelCategory,
} from '../models/catalog'
import type {
  CandidateEvaluation,
  RoutingCapabilitiesRequired,
} from './types'

export interface MatchCandidatesInput {
  supabase: SupabaseClient
  accountId: string
  requiredCapabilities?: RoutingCapabilitiesRequired
  estimatedPromptTokens?: number
  expectedCompletionTokens?: number
  budgetLimitUsd?: number
  allowedModels?: string[] | null
  disabledModels?: string[] | null
  healthyProviders?: Set<AiProviderKey> | null
}

export interface MatchCandidatesResult {
  eligible: CandidateEvaluation[]
  disqualified: CandidateEvaluation[]
  connectedProviders: Set<AiProviderKey>
}

/**
 * Baseline quality tier mapping for catalog models (1 to 5).
 * 5 = Frontier reasoning / high capability
 * 4 = Advanced general chat & coding
 * 3 = Balanced, highly cost-effective workhorses
 * 2 = Fast lightweight models
 * 1 = Small local / specialized models
 */
export function getModelQualityTier(modelId: string, category: ModelCategory): number {
  const normalized = modelId.toLowerCase()

  if (
    normalized.includes('o1') ||
    normalized.includes('o3') ||
    normalized.includes('claude-3-5-sonnet') ||
    normalized.includes('claude-3.5-sonnet') ||
    normalized.includes('deepseek-r1') ||
    normalized.includes('gpt-4o') && !normalized.includes('mini')
  ) {
    return 5
  }

  if (
    normalized.includes('claude-3-opus') ||
    normalized.includes('gpt-4-turbo') ||
    normalized.includes('mistral-large') ||
    normalized.includes('gemini-1.5-pro') ||
    normalized.includes('gemini-2.0-pro') ||
    category === 'reasoning'
  ) {
    return 4
  }

  if (
    normalized.includes('gpt-4o-mini') ||
    normalized.includes('claude-3-5-haiku') ||
    normalized.includes('claude-3.5-haiku') ||
    normalized.includes('gemini-1.5-flash') ||
    normalized.includes('gemini-2.0-flash') ||
    normalized.includes('deepseek-v3') ||
    normalized.includes('llama-3.3-70b') ||
    normalized.includes('mixtral-8x7b') ||
    category === 'coding'
  ) {
    return 3
  }

  if (
    normalized.includes('llama-3.1-8b') ||
    normalized.includes('llama-3.2') ||
    normalized.includes('mistral-7b') ||
    category === 'fast_lightweight'
  ) {
    return 2
  }

  return 2
}

/**
 * Baseline expected latency (ms) for providers and model classes.
 */
export function getBaselineExpectedLatencyMs(providerKey: AiProviderKey, modelId: string): number {
  const normalized = modelId.toLowerCase()

  // Ultra-low latency LPU
  if (providerKey === 'groq') return 180

  // Lightweight frontier flashes
  if (
    normalized.includes('flash') ||
    normalized.includes('mini') ||
    normalized.includes('haiku') ||
    normalized.includes('8b')
  ) {
    return 320
  }

  // Heavy reasoning models
  if (normalized.includes('o1') || normalized.includes('deepseek-r1')) {
    return 2800
  }

  // Standard frontier general chat
  if (normalized.includes('gpt-4o') || normalized.includes('sonnet') || normalized.includes('pro')) {
    return 750
  }

  // Local Ollama
  if (providerKey === 'ollama') return 1100

  return 650
}

/**
 * Resolves connected providers for an account by inspecting enabled
 * providers and active credentials in the database.
 */
export async function resolveAccountConnectedProviders(
  supabase: SupabaseClient,
  accountId: string,
): Promise<Set<AiProviderKey>> {
  const connected = new Set<AiProviderKey>()

  // 1. Query enabled providers for this account
  const { data: providers, error: provErr } = await supabase
    .from('ai_providers')
    .select('id, provider_key, is_enabled')
    .eq('account_id', accountId)
    .eq('is_enabled', true)

  if (provErr || !providers) {
    console.warn('[matcher] Failed to query ai_providers for account:', provErr)
    return connected
  }

  const enabledMap = new Map<string, AiProviderKey>()
  for (const p of providers) {
    if (p.provider_key === 'ollama') {
      // Ollama is local inference: no external credentials required
      connected.add('ollama')
    } else {
      enabledMap.set(p.id, p.provider_key as AiProviderKey)
    }
  }

  if (enabledMap.size === 0) {
    return connected
  }

  // 2. Query active credentials for the enabled providers
  const { data: creds, error: credErr } = await supabase
    .from('ai_provider_credentials')
    .select('provider_id, status')
    .eq('account_id', accountId)
    .eq('status', 'active')
    .in('provider_id', Array.from(enabledMap.keys()))

  if (credErr || !creds) {
    console.warn('[matcher] Failed to query ai_provider_credentials:', credErr)
    return connected
  }

  for (const c of creds) {
    const provKey = enabledMap.get(c.provider_id)
    if (provKey) {
      connected.add(provKey)
    }
  }

  return connected
}

/**
 * Evaluates all catalog models against capability requirements, connection status,
 * provider health, and budget ceilings.
 */
export async function matchEligibleCandidates(
  input: MatchCandidatesInput,
): Promise<MatchCandidatesResult> {
  const {
    supabase,
    accountId,
    requiredCapabilities = {},
    estimatedPromptTokens = 500,
    expectedCompletionTokens = 300,
    budgetLimitUsd,
    allowedModels,
    disabledModels,
    healthyProviders,
  } = input

  const totalTokens = estimatedPromptTokens + expectedCompletionTokens

  // 1. Resolve connected providers in account
  const connectedProviders = await resolveAccountConnectedProviders(supabase, accountId)

  // 2. Fetch full catalog with active pricing
  const allModels: CatalogModel[] = await listCatalogModels(supabase)

  const eligible: CandidateEvaluation[] = []
  const disqualified: CandidateEvaluation[] = []

  for (const model of allModels) {
    const isConnected = connectedProviders.has(model.providerKey)
    const isHealthy = healthyProviders ? healthyProviders.has(model.providerKey) : true
    const qualityTier = getModelQualityTier(model.id, model.category)
    const estimatedLatencyMs = getBaselineExpectedLatencyMs(model.providerKey, model.id)

    // Calculate estimated cost in USD
    let estimatedCostUsd = 0.0
    if (model.providerKey === 'ollama' || model.pricing?.pricingTier === 'local_inference') {
      estimatedCostUsd = 0.0
    } else if (model.pricing) {
      const estimate = estimateCost(model.pricing, estimatedPromptTokens, expectedCompletionTokens)
      estimatedCostUsd = estimate.totalCostUsd
    } else {
      // Default baseline estimation if pricing missing ($2.00 / $6.00 per M)
      estimatedCostUsd = (estimatedPromptTokens * 0.000002) + (expectedCompletionTokens * 0.000006)
    }

    let rejectionReason: string | undefined

    // Check connectivity
    if (!isConnected) {
      rejectionReason = `provider_${model.providerKey}_not_connected`
    }
    // Check circuit breaker health
    else if (!isHealthy) {
      rejectionReason = `provider_${model.providerKey}_circuit_open`
    }
    // Check required tools capability
    else if (requiredCapabilities.supportsTools && !model.supportsTools) {
      rejectionReason = 'missing_tools_capability'
    }
    // Check required vision capability
    else if (requiredCapabilities.supportsVision && !model.supportsVision) {
      rejectionReason = 'missing_vision_capability'
    }
    // Check required streaming capability
    else if (requiredCapabilities.supportsStreaming && !model.supportsStreaming) {
      rejectionReason = 'missing_streaming_capability'
    }
    // Check required structured output capability
    else if (requiredCapabilities.supportsStructuredOutput && !model.supportsStructuredOutput) {
      rejectionReason = 'missing_structured_output_capability'
    }
    // Check context window minimum requirement
    else if (requiredCapabilities.minContextWindow && model.contextWindow < requiredCapabilities.minContextWindow) {
      rejectionReason = `context_window_${model.contextWindow}_below_required_${requiredCapabilities.minContextWindow}`
    }
    // Check context window fits prompt + completion
    else if (model.contextWindow < totalTokens) {
      rejectionReason = `context_window_too_small_for_estimated_tokens_${totalTokens}`
    }
    // Check allowed models list
    else if (allowedModels && allowedModels.length > 0 && !allowedModels.includes(model.id)) {
      rejectionReason = 'model_not_in_account_allowed_list'
    }
    // Check disabled models list
    else if (disabledModels && disabledModels.includes(model.id)) {
      rejectionReason = 'model_disabled_by_account_policy'
    }
    // Check budget limit per turn
    else if (budgetLimitUsd !== undefined && budgetLimitUsd > 0 && estimatedCostUsd > budgetLimitUsd) {
      rejectionReason = `cost_${estimatedCostUsd.toFixed(5)}_exceeds_budget_${budgetLimitUsd.toFixed(4)}`
    }

    const evaluation: CandidateEvaluation = {
      modelId: model.id,
      modelName: model.modelName,
      providerKey: model.providerKey,
      category: model.category,
      isConnected,
      isHealthy,
      satisfiesCapabilities: !rejectionReason,
      estimatedCostUsd,
      estimatedLatencyMs,
      qualityTier,
      costScore: 0,
      latencyScore: 0,
      qualityScore: 0,
      totalScore: 0,
      pricingTier: model.pricing?.pricingTier || (model.providerKey === 'ollama' ? 'local_inference' : 'unpriced'),
      rejectionReason,
    }

    if (!rejectionReason) {
      eligible.push(evaluation)
    } else {
      disqualified.push(evaluation)
    }
  }

  return {
    eligible,
    disqualified,
    connectedProviders,
  }
}

