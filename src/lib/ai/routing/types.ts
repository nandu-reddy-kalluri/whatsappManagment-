// ============================================================
// Smart Model Routing — Core Domain Types & Contracts
//
// Defines domain models for:
// - Routing strategies (ROUT-01: Lowest Cost, Fastest Response, Quality, Balanced, Task Specific)
// - Task classification categories
// - Capability requirements and filtering constraints (ROUT-02)
// - Structured candidate evaluations and operator explanations (ROUT-03)
// ============================================================

import type { AiProviderKey } from '../types'
import type { ModelCategory, PricingTier } from '../models/catalog'

export type RoutingStrategy =
  | 'lowest_cost'
  | 'fastest_response'
  | 'quality_preferred'
  | 'balanced'
  | 'task_specific'
  | 'explicit'

export type RoutingTaskType =
  | 'general_chat'
  | 'coding'
  | 'reasoning'
  | 'fast_reply'
  | 'multimodal'
  | 'data_extraction'

export interface RoutingCapabilitiesRequired {
  supportsTools?: boolean
  supportsVision?: boolean
  supportsStreaming?: boolean
  supportsStructuredOutput?: boolean
  minContextWindow?: number
}

export interface CandidateEvaluation {
  modelId: string
  modelName: string
  providerKey: AiProviderKey
  category: ModelCategory
  isConnected: boolean
  isHealthy: boolean
  satisfiesCapabilities: boolean
  estimatedCostUsd: number
  estimatedLatencyMs: number
  qualityTier: number // 1 to 5 (5 = frontier reasoning)
  costScore: number // Normalized 0-1
  latencyScore: number // Normalized 0-1
  qualityScore: number // Normalized 0-1
  totalScore: number // Final weighted score
  rejectionReason?: string
  pricingTier?: PricingTier | 'unpriced'
}

export interface RoutingDecision {
  selectedModelId: string
  selectedProvider: AiProviderKey
  strategy: RoutingStrategy
  taskType: RoutingTaskType
  decisionReason: string
  estimatedCostUsd: number
  estimatedLatencyMs: number
  candidatesEvaluated: CandidateEvaluation[]
  fallbackChain: string[]
  budgetLimitUsd?: number
  executionId?: string
}

export interface RoutingPolicyConfig {
  id?: string
  accountId: string
  defaultStrategy: RoutingStrategy
  budgetLimitUsdPerTurn: number
  monthlyBudgetUsd: number
  fallbackEnabled: boolean
  allowedModels?: string[] | null
  disabledModels?: string[] | null
  preferredProviders?: AiProviderKey[] | null
  createdAt?: string
  updatedAt?: string
}

export interface RouteModelSelectionInput {
  accountId: string
  incomingMessage?: string
  requiredCapabilities?: RoutingCapabilitiesRequired
  strategyOverride?: RoutingStrategy
  pinnedModelId?: string
  promptTokensEstimated?: number
  expectedCompletionTokens?: number
  budgetLimitUsd?: number
  executionId?: string
  conversationId?: string
  agentId?: string
}

export interface ProviderHealthRecord {
  providerKey: AiProviderKey
  status: 'healthy' | 'degraded' | 'unhealthy'
  consecutiveFailures: number
  totalFailures: number
  totalSuccesses: number
  lastFailureReason?: string | null
  lastFailureAt?: string | null
  lastSuccessAt?: string | null
  circuitOpenUntil?: string | null
  avgLatencyMs: number
}

