// ============================================================
// Smart Model Routing — Core Router Engine
//
// Orchestrates:
// 1. Account routing policy lookup & fallback defaults.
// 2. Deterministic zero-eval task classification (ROUT-01).
// 3. Capability & connectivity matching (ROUT-02).
// 4. Provider health & circuit-breaker status checks (ROUT-02).
// 5. Multi-criteria normalization and scoring.
// 6. Ordered multi-provider fallback chain construction.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'
import type { AiProviderKey } from '../types'
import type {
  CandidateEvaluation,
  RouteModelSelectionInput,
  RoutingDecision,
  RoutingPolicyConfig,
  RoutingStrategy,
} from './types'
import { classifyTask } from './classifier'
import { matchEligibleCandidates } from './matcher'
import { evaluateAndRankCandidates } from './evaluator'
import { getHealthyProviders } from './health'
import { BudgetExceededError } from '../runtime/types'

export const DEFAULT_ROUTING_POLICY: Omit<RoutingPolicyConfig, 'accountId'> = {
  defaultStrategy: 'balanced',
  budgetLimitUsdPerTurn: 0.10,
  monthlyBudgetUsd: 100.0,
  fallbackEnabled: true,
  allowedModels: null,
  disabledModels: null,
  preferredProviders: null,
}

/**
 * Loads the tenant's AI routing policy configuration.
 * Returns default configuration if no custom policy exists.
 */
export async function getAccountRoutingPolicy(
  supabase: SupabaseClient,
  accountId: string,
): Promise<RoutingPolicyConfig> {
  try {
    const { data, error } = await supabase
      .from('ai_routing_policies')
      .select('*')
      .eq('account_id', accountId)
      .maybeSingle()

    if (error || !data) {
      return {
        ...DEFAULT_ROUTING_POLICY,
        accountId,
      }
    }

    return {
      id: data.id,
      accountId: data.account_id,
      defaultStrategy: data.default_strategy || 'balanced',
      budgetLimitUsdPerTurn: Number(data.budget_limit_usd_per_turn) || 0.10,
      monthlyBudgetUsd: Number(data.monthly_budget_usd) || 100.0,
      fallbackEnabled: data.fallback_enabled ?? true,
      allowedModels: data.allowed_models || null,
      disabledModels: data.disabled_models || null,
      preferredProviders: data.preferred_providers || null,
      createdAt: data.created_at,
      updatedAt: data.updated_at,
    }
  } catch {
    return {
      ...DEFAULT_ROUTING_POLICY,
      accountId,
    }
  }
}

/**
 * Selects an optimal AI model based on task complexity, provider health,
 * model capabilities, and tenant routing strategy.
 */
export async function routeModelSelection(
  supabase: SupabaseClient,
  input: RouteModelSelectionInput,
): Promise<RoutingDecision> {
  const { accountId, incomingMessage, strategyOverride, pinnedModelId } = input

  // 1. Load tenant policy
  const policy = await getAccountRoutingPolicy(supabase, accountId)

  // 2. Determine effective strategy
  const isExplicitPin = Boolean(pinnedModelId && pinnedModelId !== 'auto')
  const effectiveStrategy: RoutingStrategy = isExplicitPin
    ? 'explicit'
    : (strategyOverride || policy.defaultStrategy || 'balanced')

  // 3. Classify incoming task
  const classification = classifyTask(incomingMessage)

  // 4. Retrieve healthy providers (accounting for tripped circuit breakers)
  const healthyProviders = await getHealthyProviders(supabase, accountId)

  // 5. Match and filter eligible models
  const budgetLimitUsd = input.budgetLimitUsd || policy.budgetLimitUsdPerTurn
  const matchResult = await matchEligibleCandidates({
    supabase,
    accountId,
    requiredCapabilities: input.requiredCapabilities,
    estimatedPromptTokens: input.promptTokensEstimated,
    expectedCompletionTokens: input.expectedCompletionTokens,
    budgetLimitUsd,
    allowedModels: policy.allowedModels,
    disabledModels: policy.disabledModels,
    healthyProviders,
  })

  // 6. Score and rank candidates
  const evaluated = evaluateAndRankCandidates({
    candidates: matchResult.eligible,
    strategy: effectiveStrategy,
    taskType: classification.taskType,
    pinnedModelId: isExplicitPin ? pinnedModelId : undefined,
  })

  const topCandidate = evaluated.topCandidate

  // 7. Construct multi-provider diverse fallback chain (ROUT-02)
  const fallbackChain: string[] = []
  if (policy.fallbackEnabled) {
    const selectedProvider = topCandidate?.providerKey
    const otherCandidates = evaluated.rankedCandidates.filter(
      (c) => c.modelId !== topCandidate?.modelId,
    )

    // First add top model from alternative healthy providers to protect against provider outage
    const seenProviders = new Set<AiProviderKey>()
    if (selectedProvider) {
      seenProviders.add(selectedProvider)
    }

    for (const cand of otherCandidates) {
      if (!seenProviders.has(cand.providerKey)) {
        fallbackChain.push(cand.modelId)
        seenProviders.add(cand.providerKey)
      }
    }

    // Then add any remaining eligible models
    for (const cand of otherCandidates) {
      if (!fallbackChain.includes(cand.modelId)) {
        fallbackChain.push(cand.modelId)
      }
    }
  }

  // Combine all evaluated candidates (eligible ranked + disqualified with reasons)
  const allEvaluations: CandidateEvaluation[] = [
    ...evaluated.rankedCandidates,
    ...matchResult.disqualified,
  ]

  // Enforce budget restrictions on explicit pinned model selection
  const pinnedBudgetDisqualified =
    isExplicitPin &&
    pinnedModelId &&
    matchResult.disqualified.find(
      (d) =>
        d.modelId.toLowerCase() === pinnedModelId.toLowerCase() &&
        d.rejectionReason?.includes('exceeds_budget'),
    )

  let decisionReason = evaluated.decisionReason
  let selectedModelId = topCandidate?.modelId
  const selectedProvider = topCandidate?.providerKey || 'openai'
  const estimatedCostUsd = topCandidate?.estimatedCostUsd || 0
  const estimatedLatencyMs = topCandidate?.estimatedLatencyMs || 500

  if (pinnedBudgetDisqualified) {
    if (topCandidate) {
      decisionReason = `Explicitly pinned model "${pinnedModelId}" exceeds per-turn budget ($${budgetLimitUsd.toFixed(4)}). Routed to eligible within-budget model "${topCandidate.modelName}" (${topCandidate.modelId}).`
    } else {
      decisionReason = `Explicitly pinned model "${pinnedModelId}" exceeds per-turn budget ($${budgetLimitUsd.toFixed(4)}) and no eligible models are within budget.`
      throw new BudgetExceededError(
        `Pinned model "${pinnedModelId}" exceeds per-turn budget limit ($${budgetLimitUsd.toFixed(4)})`,
        'turn',
        pinnedBudgetDisqualified.estimatedCostUsd,
        budgetLimitUsd,
      )
    }
  }

  // Default fallback if no eligible model was discovered
  if (!selectedModelId) {
    if (!pinnedBudgetDisqualified && pinnedModelId) {
      selectedModelId = pinnedModelId
    } else {
      selectedModelId = 'openai:gpt-4o-mini'
    }
  }

  return {
    selectedModelId,
    selectedProvider,
    strategy: effectiveStrategy,
    taskType: classification.taskType,
    decisionReason,
    estimatedCostUsd,
    estimatedLatencyMs,
    candidatesEvaluated: allEvaluations,
    fallbackChain: fallbackChain.slice(0, 5), // Up to 5 fallbacks
    budgetLimitUsd,
    executionId: input.executionId,
  }
}

