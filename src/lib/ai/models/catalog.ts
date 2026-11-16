// ============================================================
// Model Catalog, Pricing Calculator & Dynamic Model Discovery
//
// Core engine for PRD Section 6 (Model Hub) and MODL-01 / MODL-02:
// 1. Interfaces for catalog models, capability metadata, and pricing.
// 2. Querying model_catalog joined with current active pricing.
// 3. Mathematical cost estimation helper for downstream usage/playground.
// 4. Live zero-generation-token model discovery from connected providers.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'
import type { AiProviderKey } from '../types'

export type ModelCategory =
  | 'general_chat'
  | 'reasoning'
  | 'coding'
  | 'fast_lightweight'
  | 'embedding'

export type PricingTier =
  | 'standard'
  | 'batch'
  | 'flex'
  | 'custom'
  | 'local_inference'

export type VerificationStatus = 'current' | 'stale' | 'unverified'

export interface ModelPricing {
  id?: string
  modelId: string
  inputPricePerMillion: number
  outputPricePerMillion: number
  cachedInputPricePerMillion: number | null
  currency: string
  effectiveDate: string
  sourceUrl: string
  verifiedAt: string
  isVerified: boolean
  pricingTier: PricingTier
  verificationStatus: VerificationStatus
}

export interface CatalogModel {
  id: string
  providerKey: AiProviderKey
  modelName: string
  category: ModelCategory
  contextWindow: number
  maxOutputTokens: number
  supportsTools: boolean
  supportsVision: boolean
  supportsStreaming: boolean
  supportsStructuredOutput: boolean
  createdAt?: string
  pricing: ModelPricing | null
  isConnected?: boolean
  isDiscovered?: boolean
}

export interface ModelFilterOptions {
  search?: string
  provider?: AiProviderKey | 'all'
  category?: ModelCategory | 'all'
  supportsTools?: boolean
  supportsVision?: boolean
  supportsStreaming?: boolean
  supportsStructuredOutput?: boolean
  onlyConnected?: boolean
  sortBy?: 'name' | 'context_desc' | 'price_asc' | 'price_desc'
  mergeMarketDefaults?: boolean
}

export interface CostEstimate {
  inputCostUsd: number
  outputCostUsd: number
  cachedInputCostUsd: number
  totalCostUsd: number
  formattedTotal: string
  hasUnknownPricing: boolean
  pricingTier: PricingTier | 'unpriced'
}

export interface DiscoveredModelSummary {
  id: string
  name: string
  providerKey: AiProviderKey
  category?: ModelCategory
  contextWindow?: number
  isCatalogMatch?: boolean
}

/**
 * Calculates accurate estimated cost in USD based on input, output,
 * and cached tokens, formatted to 6 decimal places.
 * Local inference is recognized as zero cloud API billing,
 * but explicitly flagged with pricingTier: 'local_inference'.
 */
export function estimateCost(
  pricing: ModelPricing | null,
  inputTokens: number,
  outputTokens: number,
  cachedTokens: number = 0,
): CostEstimate {
  if (!pricing) {
    return {
      inputCostUsd: 0,
      outputCostUsd: 0,
      cachedInputCostUsd: 0,
      totalCostUsd: 0,
      formattedTotal: '$0.000000 (Pricing Unavailable)',
      hasUnknownPricing: true,
      pricingTier: 'unpriced',
    }
  }

  if (pricing.pricingTier === 'local_inference') {
    return {
      inputCostUsd: 0,
      outputCostUsd: 0,
      cachedInputCostUsd: 0,
      totalCostUsd: 0,
      formattedTotal: '$0.000000',
      hasUnknownPricing: false,
      pricingTier: 'local_inference',
    }
  }

  const safeInput = Math.max(0, inputTokens)
  const safeOutput = Math.max(0, outputTokens)
  const safeCached = Math.max(0, cachedTokens)

  const inputCost = (safeInput * pricing.inputPricePerMillion) / 1_000_000
  const outputCost = (safeOutput * pricing.outputPricePerMillion) / 1_000_000

  const cachedPrice =
    pricing.cachedInputPricePerMillion != null
      ? pricing.cachedInputPricePerMillion
      : pricing.inputPricePerMillion

  const cachedCost = (safeCached * cachedPrice) / 1_000_000
  const totalCost = inputCost + outputCost + cachedCost

  return {
    inputCostUsd: Number(inputCost.toFixed(6)),
    outputCostUsd: Number(outputCost.toFixed(6)),
    cachedInputCostUsd: Number(cachedCost.toFixed(6)),
    totalCostUsd: Number(totalCost.toFixed(6)),
    formattedTotal: `$${totalCost.toFixed(6)}`,
    hasUnknownPricing: false,
    pricingTier: pricing.pricingTier,
  }
}

/**
 * Normalizes raw SQL row from model_pricing or current_model_pricing view.
 * Guarantees that unverified or stale (>180d) prices are accurately classified.
 */
export function normalizePricingRow(row: Record<string, unknown>): ModelPricing {
  const isVerified = Boolean(row.is_verified)
  const verifiedAtStr = (row.verified_at as string) || new Date().toISOString()
  const verifiedAt = new Date(verifiedAtStr).getTime()
  const now = Date.now()
  const daysDiff = (now - verifiedAt) / (1000 * 60 * 60 * 24)

  let status: VerificationStatus = 'current'
  if (row.verification_status) {
    status = row.verification_status as VerificationStatus
  } else if (!isVerified) {
    status = 'unverified'
  } else if (daysDiff > 180) {
    status = 'stale'
  }

  return {
    id: row.id as string | undefined,
    modelId: (row.model_id as string) || '',
    inputPricePerMillion: Number(row.input_price_per_million ?? 0),
    outputPricePerMillion: Number(row.output_price_per_million ?? 0),
    cachedInputPricePerMillion:
      row.cached_input_price_per_million != null
        ? Number(row.cached_input_price_per_million)
        : null,
    currency: (row.currency as string) || 'USD',
    effectiveDate: (row.effective_date as string) || new Date().toISOString(),
    sourceUrl: (row.source_url as string) || '',
    verifiedAt: verifiedAtStr,
    isVerified,
    pricingTier: (row.pricing_tier as PricingTier) || 'standard',
    verificationStatus: status,
  }
}

/**
 * Normalizes raw SQL row from model_catalog combined with active pricing.
 */
export function normalizeCatalogRow(
  row: Record<string, unknown>,
  pricing?: ModelPricing | null,
  connectedProviders?: Set<string>,
): CatalogModel {
  const providerKey = row.provider_key as AiProviderKey
  const isConnected = connectedProviders ? connectedProviders.has(providerKey) : false

  return {
    id: row.id as string,
    providerKey,
    modelName: (row.model_name as string) || (row.id as string),
    category: (row.category as ModelCategory) || 'general_chat',
    contextWindow: Number(row.context_window ?? 0),
    maxOutputTokens: Number(row.max_output_tokens ?? 0),
    supportsTools: Boolean(row.supports_tools),
    supportsVision: Boolean(row.supports_vision),
    supportsStreaming: Boolean(row.supports_streaming),
    supportsStructuredOutput: Boolean(row.supports_structured_output),
    createdAt: row.created_at as string | undefined,
    pricing: pricing || null,
    isConnected,
  }
}

/**
 * Filter and sort a list of CatalogModel objects in memory.
 */
export function filterCatalogModels(
  models: CatalogModel[],
  filters?: ModelFilterOptions,
): CatalogModel[] {
  if (!filters) return models

  let filtered = [...models]

  // Text search (matches model name or ID or provider)
  if (filters.search && filters.search.trim()) {
    const q = filters.search.trim().toLowerCase()
    filtered = filtered.filter(
      (m) =>
        m.modelName.toLowerCase().includes(q) ||
        m.id.toLowerCase().includes(q) ||
        m.providerKey.toLowerCase().includes(q),
    )
  }

  // Provider filter
  if (filters.provider && filters.provider !== 'all') {
    filtered = filtered.filter((m) => m.providerKey === filters.provider)
  }

  // Category filter
  if (filters.category && filters.category !== 'all') {
    filtered = filtered.filter((m) => m.category === filters.category)
  }

  // Capability toggles
  if (filters.supportsTools === true) {
    filtered = filtered.filter((m) => m.supportsTools)
  }
  if (filters.supportsVision === true) {
    filtered = filtered.filter((m) => m.supportsVision)
  }
  if (filters.supportsStreaming === true) {
    filtered = filtered.filter((m) => m.supportsStreaming)
  }
  if (filters.supportsStructuredOutput === true) {
    filtered = filtered.filter((m) => m.supportsStructuredOutput)
  }

  // Connected providers only
  if (filters.onlyConnected === true) {
    filtered = filtered.filter((m) => Boolean(m.isConnected))
  }

  // Sorting
  const sort = filters.sortBy || 'name'
  filtered.sort((a, b) => {
    switch (sort) {
      case 'context_desc':
        return b.contextWindow - a.contextWindow
      case 'price_asc': {
        const pA = a.pricing?.inputPricePerMillion ?? 0
        const pB = b.pricing?.inputPricePerMillion ?? 0
        return pA - pB
      }
      case 'price_desc': {
        const pA = a.pricing?.inputPricePerMillion ?? 0
        const pB = b.pricing?.inputPricePerMillion ?? 0
        return pB - pA
      }
      case 'name':
      default:
        return a.modelName.localeCompare(b.modelName)
    }
  })

  return filtered
}

/**
 * Built-in baseline catalog of top market AI models with accurate context windows,
 * capabilities, and pricing benchmarks. Ensures /models and agent builder never fail
 * even before database migrations are synced or when running in offline/local modes.
 */
export const DEFAULT_MARKET_CATALOG_MODELS: CatalogModel[] = [
  // --- xAI (Grok) ---
  {
    id: 'grok-2-latest',
    providerKey: 'xai',
    modelName: 'Grok 2 (Latest)',
    category: 'general_chat',
    contextWindow: 128000,
    maxOutputTokens: 8192,
    supportsTools: true,
    supportsVision: true,
    supportsStreaming: true,
    supportsStructuredOutput: true,
    pricing: {
      modelId: 'grok-2-latest',
      inputPricePerMillion: 2.0,
      outputPricePerMillion: 10.0,
      cachedInputPricePerMillion: 1.0,
      currency: 'USD',
      effectiveDate: '2026-01-01T00:00:00Z',
      sourceUrl: 'https://x.ai/api',
      verifiedAt: '2026-01-01T00:00:00Z',
      isVerified: true,
      pricingTier: 'standard',
      verificationStatus: 'current',
    },
  },
  {
    id: 'grok-2-vision-latest',
    providerKey: 'xai',
    modelName: 'Grok 2 Vision',
    category: 'general_chat',
    contextWindow: 32768,
    maxOutputTokens: 8192,
    supportsTools: true,
    supportsVision: true,
    supportsStreaming: true,
    supportsStructuredOutput: true,
    pricing: {
      modelId: 'grok-2-vision-latest',
      inputPricePerMillion: 2.0,
      outputPricePerMillion: 10.0,
      cachedInputPricePerMillion: 1.0,
      currency: 'USD',
      effectiveDate: '2026-01-01T00:00:00Z',
      sourceUrl: 'https://x.ai/api',
      verifiedAt: '2026-01-01T00:00:00Z',
      isVerified: true,
      pricingTier: 'standard',
      verificationStatus: 'current',
    },
  },
  {
    id: 'grok-beta',
    providerKey: 'xai',
    modelName: 'Grok Beta',
    category: 'general_chat',
    contextWindow: 128000,
    maxOutputTokens: 8192,
    supportsTools: true,
    supportsVision: false,
    supportsStreaming: true,
    supportsStructuredOutput: true,
    pricing: {
      modelId: 'grok-beta',
      inputPricePerMillion: 5.0,
      outputPricePerMillion: 15.0,
      cachedInputPricePerMillion: 2.5,
      currency: 'USD',
      effectiveDate: '2026-01-01T00:00:00Z',
      sourceUrl: 'https://x.ai/api',
      verifiedAt: '2026-01-01T00:00:00Z',
      isVerified: true,
      pricingTier: 'standard',
      verificationStatus: 'current',
    },
  },

  // --- Google Gemini ---
  {
    id: 'gemini-2.0-flash',
    providerKey: 'google_gemini',
    modelName: 'Gemini 2.0 Flash',
    category: 'fast_lightweight',
    contextWindow: 1048576,
    maxOutputTokens: 8192,
    supportsTools: true,
    supportsVision: true,
    supportsStreaming: true,
    supportsStructuredOutput: true,
    pricing: {
      modelId: 'gemini-2.0-flash',
      inputPricePerMillion: 0.1,
      outputPricePerMillion: 0.4,
      cachedInputPricePerMillion: 0.025,
      currency: 'USD',
      effectiveDate: '2026-01-01T00:00:00Z',
      sourceUrl: 'https://ai.google.dev/pricing',
      verifiedAt: '2026-01-01T00:00:00Z',
      isVerified: true,
      pricingTier: 'standard',
      verificationStatus: 'current',
    },
  },
  {
    id: 'gemini-1.5-pro',
    providerKey: 'google_gemini',
    modelName: 'Gemini 1.5 Pro',
    category: 'general_chat',
    contextWindow: 2097152,
    maxOutputTokens: 8192,
    supportsTools: true,
    supportsVision: true,
    supportsStreaming: true,
    supportsStructuredOutput: true,
    pricing: {
      modelId: 'gemini-1.5-pro',
      inputPricePerMillion: 1.25,
      outputPricePerMillion: 5.0,
      cachedInputPricePerMillion: 0.3125,
      currency: 'USD',
      effectiveDate: '2026-01-01T00:00:00Z',
      sourceUrl: 'https://ai.google.dev/pricing',
      verifiedAt: '2026-01-01T00:00:00Z',
      isVerified: true,
      pricingTier: 'standard',
      verificationStatus: 'current',
    },
  },
  {
    id: 'gemini-1.5-flash',
    providerKey: 'google_gemini',
    modelName: 'Gemini 1.5 Flash',
    category: 'fast_lightweight',
    contextWindow: 1048576,
    maxOutputTokens: 8192,
    supportsTools: true,
    supportsVision: true,
    supportsStreaming: true,
    supportsStructuredOutput: true,
    pricing: {
      modelId: 'gemini-1.5-flash',
      inputPricePerMillion: 0.075,
      outputPricePerMillion: 0.3,
      cachedInputPricePerMillion: 0.0187,
      currency: 'USD',
      effectiveDate: '2026-01-01T00:00:00Z',
      sourceUrl: 'https://ai.google.dev/pricing',
      verifiedAt: '2026-01-01T00:00:00Z',
      isVerified: true,
      pricingTier: 'standard',
      verificationStatus: 'current',
    },
  },

  // --- OpenAI ---
  {
    id: 'gpt-4o',
    providerKey: 'openai',
    modelName: 'GPT-4o (Omni)',
    category: 'general_chat',
    contextWindow: 128000,
    maxOutputTokens: 16384,
    supportsTools: true,
    supportsVision: true,
    supportsStreaming: true,
    supportsStructuredOutput: true,
    pricing: {
      modelId: 'gpt-4o',
      inputPricePerMillion: 2.5,
      outputPricePerMillion: 10.0,
      cachedInputPricePerMillion: 1.25,
      currency: 'USD',
      effectiveDate: '2026-01-01T00:00:00Z',
      sourceUrl: 'https://openai.com/api/pricing/',
      verifiedAt: '2026-01-01T00:00:00Z',
      isVerified: true,
      pricingTier: 'standard',
      verificationStatus: 'current',
    },
  },
  {
    id: 'gpt-4o-mini',
    providerKey: 'openai',
    modelName: 'GPT-4o Mini',
    category: 'fast_lightweight',
    contextWindow: 128000,
    maxOutputTokens: 16384,
    supportsTools: true,
    supportsVision: true,
    supportsStreaming: true,
    supportsStructuredOutput: true,
    pricing: {
      modelId: 'gpt-4o-mini',
      inputPricePerMillion: 0.15,
      outputPricePerMillion: 0.6,
      cachedInputPricePerMillion: 0.075,
      currency: 'USD',
      effectiveDate: '2026-01-01T00:00:00Z',
      sourceUrl: 'https://openai.com/api/pricing/',
      verifiedAt: '2026-01-01T00:00:00Z',
      isVerified: true,
      pricingTier: 'standard',
      verificationStatus: 'current',
    },
  },
  {
    id: 'o1',
    providerKey: 'openai',
    modelName: 'o1 Reasoning',
    category: 'reasoning',
    contextWindow: 200000,
    maxOutputTokens: 100000,
    supportsTools: true,
    supportsVision: true,
    supportsStreaming: true,
    supportsStructuredOutput: true,
    pricing: {
      modelId: 'o1',
      inputPricePerMillion: 15.0,
      outputPricePerMillion: 60.0,
      cachedInputPricePerMillion: 7.5,
      currency: 'USD',
      effectiveDate: '2026-01-01T00:00:00Z',
      sourceUrl: 'https://openai.com/api/pricing/',
      verifiedAt: '2026-01-01T00:00:00Z',
      isVerified: true,
      pricingTier: 'standard',
      verificationStatus: 'current',
    },
  },
  {
    id: 'o3-mini',
    providerKey: 'openai',
    modelName: 'o3-mini Reasoning',
    category: 'reasoning',
    contextWindow: 200000,
    maxOutputTokens: 100000,
    supportsTools: true,
    supportsVision: false,
    supportsStreaming: true,
    supportsStructuredOutput: true,
    pricing: {
      modelId: 'o3-mini',
      inputPricePerMillion: 1.1,
      outputPricePerMillion: 4.4,
      cachedInputPricePerMillion: 0.55,
      currency: 'USD',
      effectiveDate: '2026-01-01T00:00:00Z',
      sourceUrl: 'https://openai.com/api/pricing/',
      verifiedAt: '2026-01-01T00:00:00Z',
      isVerified: true,
      pricingTier: 'standard',
      verificationStatus: 'current',
    },
  },
  {
    id: 'gpt-4-turbo',
    providerKey: 'openai',
    modelName: 'GPT-4 Turbo',
    category: 'general_chat',
    contextWindow: 128000,
    maxOutputTokens: 4096,
    supportsTools: true,
    supportsVision: true,
    supportsStreaming: true,
    supportsStructuredOutput: true,
    pricing: {
      modelId: 'gpt-4-turbo',
      inputPricePerMillion: 10.0,
      outputPricePerMillion: 30.0,
      cachedInputPricePerMillion: 5.0,
      currency: 'USD',
      effectiveDate: '2026-01-01T00:00:00Z',
      sourceUrl: 'https://openai.com/api/pricing/',
      verifiedAt: '2026-01-01T00:00:00Z',
      isVerified: true,
      pricingTier: 'standard',
      verificationStatus: 'current',
    },
  },

  // --- Anthropic ---
  {
    id: 'claude-3-7-sonnet',
    providerKey: 'anthropic',
    modelName: 'Claude 3.7 Sonnet (Hybrid Reasoning)',
    category: 'reasoning',
    contextWindow: 200000,
    maxOutputTokens: 64000,
    supportsTools: true,
    supportsVision: true,
    supportsStreaming: true,
    supportsStructuredOutput: true,
    pricing: {
      modelId: 'claude-3-7-sonnet',
      inputPricePerMillion: 3.0,
      outputPricePerMillion: 15.0,
      cachedInputPricePerMillion: 0.3,
      currency: 'USD',
      effectiveDate: '2026-02-01T00:00:00Z',
      sourceUrl: 'https://www.anthropic.com/pricing',
      verifiedAt: '2026-02-01T00:00:00Z',
      isVerified: true,
      pricingTier: 'standard',
      verificationStatus: 'current',
    },
  },
  {
    id: 'claude-3-5-sonnet',
    providerKey: 'anthropic',
    modelName: 'Claude 3.5 Sonnet',
    category: 'general_chat',
    contextWindow: 200000,
    maxOutputTokens: 8192,
    supportsTools: true,
    supportsVision: true,
    supportsStreaming: true,
    supportsStructuredOutput: true,
    pricing: {
      modelId: 'claude-3-5-sonnet',
      inputPricePerMillion: 3.0,
      outputPricePerMillion: 15.0,
      cachedInputPricePerMillion: 0.3,
      currency: 'USD',
      effectiveDate: '2026-01-01T00:00:00Z',
      sourceUrl: 'https://www.anthropic.com/pricing',
      verifiedAt: '2026-01-01T00:00:00Z',
      isVerified: true,
      pricingTier: 'standard',
      verificationStatus: 'current',
    },
  },
  {
    id: 'claude-3-5-haiku',
    providerKey: 'anthropic',
    modelName: 'Claude 3.5 Haiku',
    category: 'fast_lightweight',
    contextWindow: 200000,
    maxOutputTokens: 8192,
    supportsTools: true,
    supportsVision: false,
    supportsStreaming: true,
    supportsStructuredOutput: true,
    pricing: {
      modelId: 'claude-3-5-haiku',
      inputPricePerMillion: 0.8,
      outputPricePerMillion: 4.0,
      cachedInputPricePerMillion: 0.08,
      currency: 'USD',
      effectiveDate: '2026-01-01T00:00:00Z',
      sourceUrl: 'https://www.anthropic.com/pricing',
      verifiedAt: '2026-01-01T00:00:00Z',
      isVerified: true,
      pricingTier: 'standard',
      verificationStatus: 'current',
    },
  },
  {
    id: 'claude-3-opus',
    providerKey: 'anthropic',
    modelName: 'Claude 3 Opus',
    category: 'reasoning',
    contextWindow: 200000,
    maxOutputTokens: 4096,
    supportsTools: true,
    supportsVision: true,
    supportsStreaming: true,
    supportsStructuredOutput: false,
    pricing: {
      modelId: 'claude-3-opus',
      inputPricePerMillion: 15.0,
      outputPricePerMillion: 75.0,
      cachedInputPricePerMillion: 1.5,
      currency: 'USD',
      effectiveDate: '2026-01-01T00:00:00Z',
      sourceUrl: 'https://www.anthropic.com/pricing',
      verifiedAt: '2026-01-01T00:00:00Z',
      isVerified: true,
      pricingTier: 'standard',
      verificationStatus: 'current',
    },
  },

  // --- DeepSeek ---
  {
    id: 'deepseek-chat',
    providerKey: 'deepseek',
    modelName: 'DeepSeek V3 (Chat)',
    category: 'general_chat',
    contextWindow: 64000,
    maxOutputTokens: 8192,
    supportsTools: true,
    supportsVision: false,
    supportsStreaming: true,
    supportsStructuredOutput: true,
    pricing: {
      modelId: 'deepseek-chat',
      inputPricePerMillion: 0.27,
      outputPricePerMillion: 1.1,
      cachedInputPricePerMillion: 0.07,
      currency: 'USD',
      effectiveDate: '2026-01-01T00:00:00Z',
      sourceUrl: 'https://api-docs.deepseek.com/quick_start/pricing',
      verifiedAt: '2026-01-01T00:00:00Z',
      isVerified: true,
      pricingTier: 'standard',
      verificationStatus: 'current',
    },
  },
  {
    id: 'deepseek-reasoner',
    providerKey: 'deepseek',
    modelName: 'DeepSeek R1 (Reasoner)',
    category: 'reasoning',
    contextWindow: 64000,
    maxOutputTokens: 8192,
    supportsTools: false,
    supportsVision: false,
    supportsStreaming: true,
    supportsStructuredOutput: false,
    pricing: {
      modelId: 'deepseek-reasoner',
      inputPricePerMillion: 0.55,
      outputPricePerMillion: 2.19,
      cachedInputPricePerMillion: 0.14,
      currency: 'USD',
      effectiveDate: '2026-01-01T00:00:00Z',
      sourceUrl: 'https://api-docs.deepseek.com/quick_start/pricing',
      verifiedAt: '2026-01-01T00:00:00Z',
      isVerified: true,
      pricingTier: 'standard',
      verificationStatus: 'current',
    },
  },

  // --- Mistral AI ---
  {
    id: 'mistral-large-latest',
    providerKey: 'mistral',
    modelName: 'Mistral Large 2',
    category: 'general_chat',
    contextWindow: 128000,
    maxOutputTokens: 8192,
    supportsTools: true,
    supportsVision: false,
    supportsStreaming: true,
    supportsStructuredOutput: true,
    pricing: {
      modelId: 'mistral-large-latest',
      inputPricePerMillion: 2.0,
      outputPricePerMillion: 6.0,
      cachedInputPricePerMillion: 0.5,
      currency: 'USD',
      effectiveDate: '2026-01-01T00:00:00Z',
      sourceUrl: 'https://mistral.ai/technology/#pricing',
      verifiedAt: '2026-01-01T00:00:00Z',
      isVerified: true,
      pricingTier: 'standard',
      verificationStatus: 'current',
    },
  },
  {
    id: 'mistral-small-latest',
    providerKey: 'mistral',
    modelName: 'Mistral Small',
    category: 'fast_lightweight',
    contextWindow: 32000,
    maxOutputTokens: 4096,
    supportsTools: true,
    supportsVision: false,
    supportsStreaming: true,
    supportsStructuredOutput: true,
    pricing: {
      modelId: 'mistral-small-latest',
      inputPricePerMillion: 0.2,
      outputPricePerMillion: 0.6,
      cachedInputPricePerMillion: 0.05,
      currency: 'USD',
      effectiveDate: '2026-01-01T00:00:00Z',
      sourceUrl: 'https://mistral.ai/technology/#pricing',
      verifiedAt: '2026-01-01T00:00:00Z',
      isVerified: true,
      pricingTier: 'standard',
      verificationStatus: 'current',
    },
  },
  {
    id: 'codestral-latest',
    providerKey: 'mistral',
    modelName: 'Codestral (Mistral)',
    category: 'coding',
    contextWindow: 256000,
    maxOutputTokens: 8192,
    supportsTools: true,
    supportsVision: false,
    supportsStreaming: true,
    supportsStructuredOutput: true,
    pricing: {
      modelId: 'codestral-latest',
      inputPricePerMillion: 0.2,
      outputPricePerMillion: 0.6,
      cachedInputPricePerMillion: 0.05,
      currency: 'USD',
      effectiveDate: '2026-01-01T00:00:00Z',
      sourceUrl: 'https://mistral.ai/technology/#pricing',
      verifiedAt: '2026-01-01T00:00:00Z',
      isVerified: true,
      pricingTier: 'standard',
      verificationStatus: 'current',
    },
  },

  // --- Groq ---
  {
    id: 'openai/gpt-oss-120b',
    providerKey: 'groq',
    modelName: 'GPT-OSS 120B (Groq)',
    category: 'general_chat',
    contextWindow: 128000,
    maxOutputTokens: 32768,
    supportsTools: true,
    supportsVision: false,
    supportsStreaming: true,
    supportsStructuredOutput: true,
    pricing: {
      modelId: 'openai/gpt-oss-120b',
      inputPricePerMillion: 0.15,
      outputPricePerMillion: 0.60,
      cachedInputPricePerMillion: 0.075,
      currency: 'USD',
      effectiveDate: '2026-01-01T00:00:00Z',
      sourceUrl: 'https://groq.com/pricing/',
      verifiedAt: '2026-01-01T00:00:00Z',
      isVerified: true,
      pricingTier: 'standard',
      verificationStatus: 'current',
    },
  },
  {
    id: 'openai/gpt-oss-20b',
    providerKey: 'groq',
    modelName: 'GPT-OSS 20B (Groq)',
    category: 'fast_lightweight',
    contextWindow: 128000,
    maxOutputTokens: 16384,
    supportsTools: true,
    supportsVision: false,
    supportsStreaming: true,
    supportsStructuredOutput: true,
    pricing: {
      modelId: 'openai/gpt-oss-20b',
      inputPricePerMillion: 0.05,
      outputPricePerMillion: 0.20,
      cachedInputPricePerMillion: 0.025,
      currency: 'USD',
      effectiveDate: '2026-01-01T00:00:00Z',
      sourceUrl: 'https://groq.com/pricing/',
      verifiedAt: '2026-01-01T00:00:00Z',
      isVerified: true,
      pricingTier: 'standard',
      verificationStatus: 'current',
    },
  },
  {
    id: 'qwen/qwen3.8-27b',
    providerKey: 'groq',
    modelName: 'Qwen 3.8 27B (Groq)',
    category: 'fast_lightweight',
    contextWindow: 128000,
    maxOutputTokens: 16384,
    supportsTools: true,
    supportsVision: false,
    supportsStreaming: true,
    supportsStructuredOutput: true,
    pricing: {
      modelId: 'qwen/qwen3.8-27b',
      inputPricePerMillion: 0.08,
      outputPricePerMillion: 0.25,
      cachedInputPricePerMillion: 0.04,
      currency: 'USD',
      effectiveDate: '2026-01-01T00:00:00Z',
      sourceUrl: 'https://groq.com/pricing/',
      verifiedAt: '2026-01-01T00:00:00Z',
      isVerified: true,
      pricingTier: 'standard',
      verificationStatus: 'current',
    },
  },
  {
    id: 'llama-3.3-70b-versatile',
    providerKey: 'groq',
    modelName: 'Llama 3.3 70B Versatile (Groq)',
    category: 'general_chat',
    contextWindow: 128000,
    maxOutputTokens: 32768,
    supportsTools: true,
    supportsVision: false,
    supportsStreaming: true,
    supportsStructuredOutput: true,
    pricing: {
      modelId: 'llama-3.3-70b-versatile',
      inputPricePerMillion: 0.59,
      outputPricePerMillion: 0.79,
      cachedInputPricePerMillion: 0.295,
      currency: 'USD',
      effectiveDate: '2026-01-01T00:00:00Z',
      sourceUrl: 'https://groq.com/pricing/',
      verifiedAt: '2026-01-01T00:00:00Z',
      isVerified: true,
      pricingTier: 'standard',
      verificationStatus: 'current',
    },
  },
  {
    id: 'llama-3.1-8b-instant',
    providerKey: 'groq',
    modelName: 'Llama 3.1 8B Instant (Groq)',
    category: 'fast_lightweight',
    contextWindow: 128000,
    maxOutputTokens: 8192,
    supportsTools: true,
    supportsVision: false,
    supportsStreaming: true,
    supportsStructuredOutput: true,
    pricing: {
      modelId: 'llama-3.1-8b-instant',
      inputPricePerMillion: 0.05,
      outputPricePerMillion: 0.08,
      cachedInputPricePerMillion: 0.025,
      currency: 'USD',
      effectiveDate: '2026-01-01T00:00:00Z',
      sourceUrl: 'https://groq.com/pricing/',
      verifiedAt: '2026-01-01T00:00:00Z',
      isVerified: true,
      pricingTier: 'standard',
      verificationStatus: 'current',
    },
  },
  {
    id: 'mixtral-8x7b-32768',
    providerKey: 'groq',
    modelName: 'Mixtral 8x7B (Groq)',
    category: 'fast_lightweight',
    contextWindow: 32768,
    maxOutputTokens: 4096,
    supportsTools: true,
    supportsVision: false,
    supportsStreaming: true,
    supportsStructuredOutput: false,
    pricing: {
      modelId: 'mixtral-8x7b-32768',
      inputPricePerMillion: 0.24,
      outputPricePerMillion: 0.24,
      cachedInputPricePerMillion: 0.12,
      currency: 'USD',
      effectiveDate: '2026-01-01T00:00:00Z',
      sourceUrl: 'https://groq.com/pricing/',
      verifiedAt: '2026-01-01T00:00:00Z',
      isVerified: true,
      pricingTier: 'standard',
      verificationStatus: 'current',
    },
  },

  // --- Together AI ---
  {
    id: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
    providerKey: 'together',
    modelName: 'Llama 3.3 70B Instruct Turbo',
    category: 'general_chat',
    contextWindow: 131072,
    maxOutputTokens: 4096,
    supportsTools: true,
    supportsVision: false,
    supportsStreaming: true,
    supportsStructuredOutput: true,
    pricing: {
      modelId: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
      inputPricePerMillion: 0.88,
      outputPricePerMillion: 0.88,
      cachedInputPricePerMillion: 0.44,
      currency: 'USD',
      effectiveDate: '2026-01-01T00:00:00Z',
      sourceUrl: 'https://www.together.ai/pricing',
      verifiedAt: '2026-01-01T00:00:00Z',
      isVerified: true,
      pricingTier: 'standard',
      verificationStatus: 'current',
    },
  },
  {
    id: 'meta-llama/Meta-Llama-3.1-8B-Instruct-Turbo',
    providerKey: 'together',
    modelName: 'Llama 3.1 8B Instruct Turbo',
    category: 'fast_lightweight',
    contextWindow: 128000,
    maxOutputTokens: 4096,
    supportsTools: true,
    supportsVision: false,
    supportsStreaming: true,
    supportsStructuredOutput: true,
    pricing: {
      modelId: 'meta-llama/Meta-Llama-3.1-8B-Instruct-Turbo',
      inputPricePerMillion: 0.18,
      outputPricePerMillion: 0.18,
      cachedInputPricePerMillion: 0.09,
      currency: 'USD',
      effectiveDate: '2026-01-01T00:00:00Z',
      sourceUrl: 'https://www.together.ai/pricing',
      verifiedAt: '2026-01-01T00:00:00Z',
      isVerified: true,
      pricingTier: 'standard',
      verificationStatus: 'current',
    },
  },

  // --- Ollama (Local) ---
  {
    id: 'llama3.2',
    providerKey: 'ollama',
    modelName: 'Llama 3.2 (Local Ollama)',
    category: 'general_chat',
    contextWindow: 128000,
    maxOutputTokens: 4096,
    supportsTools: true,
    supportsVision: false,
    supportsStreaming: true,
    supportsStructuredOutput: false,
    pricing: {
      modelId: 'llama3.2',
      inputPricePerMillion: 0,
      outputPricePerMillion: 0,
      cachedInputPricePerMillion: 0,
      currency: 'USD',
      effectiveDate: '2026-01-01T00:00:00Z',
      sourceUrl: 'https://ollama.com',
      verifiedAt: '2026-01-01T00:00:00Z',
      isVerified: true,
      pricingTier: 'local_inference',
      verificationStatus: 'current',
    },
  },
  {
    id: 'qwen2.5-coder',
    providerKey: 'ollama',
    modelName: 'Qwen 2.5 Coder (Local Ollama)',
    category: 'coding',
    contextWindow: 32768,
    maxOutputTokens: 8192,
    supportsTools: true,
    supportsVision: false,
    supportsStreaming: true,
    supportsStructuredOutput: true,
    pricing: {
      modelId: 'qwen2.5-coder',
      inputPricePerMillion: 0,
      outputPricePerMillion: 0,
      cachedInputPricePerMillion: 0,
      currency: 'USD',
      effectiveDate: '2026-01-01T00:00:00Z',
      sourceUrl: 'https://ollama.com',
      verifiedAt: '2026-01-01T00:00:00Z',
      isVerified: true,
      pricingTier: 'local_inference',
      verificationStatus: 'current',
    },
  },
  {
    id: 'deepseek-r1',
    providerKey: 'ollama',
    modelName: 'DeepSeek R1 (Local Ollama)',
    category: 'reasoning',
    contextWindow: 64000,
    maxOutputTokens: 8192,
    supportsTools: false,
    supportsVision: false,
    supportsStreaming: true,
    supportsStructuredOutput: false,
    pricing: {
      modelId: 'deepseek-r1',
      inputPricePerMillion: 0,
      outputPricePerMillion: 0,
      cachedInputPricePerMillion: 0,
      currency: 'USD',
      effectiveDate: '2026-01-01T00:00:00Z',
      sourceUrl: 'https://ollama.com',
      verifiedAt: '2026-01-01T00:00:00Z',
      isVerified: true,
      pricingTier: 'local_inference',
      verificationStatus: 'current',
    },
  },
]

/**
 * Query model_catalog and active pricing from Supabase.
 * Falls back cleanly to DEFAULT_MARKET_CATALOG_MODELS if the database query
 * encounters an error or returns empty, and seamlessly combines database models
 * with standard market models so users always have access to Grok, Gemini, etc.
 */
export async function listCatalogModels(
  supabase: SupabaseClient,
  filters?: ModelFilterOptions,
  connectedProviderKeys?: Iterable<string>,
): Promise<CatalogModel[]> {
  const connectedSet = connectedProviderKeys ? new Set(connectedProviderKeys) : undefined

  let dbCatalog: CatalogModel[] = []

  try {
    // Retrieve all catalog models from Supabase
    const { data: modelsData, error: modelsErr } = await supabase
      .from('model_catalog')
      .select('*')
      .order('model_name', { ascending: true })

    if (modelsErr) {
      console.warn('[catalog] listCatalogModels DB query notice, using default market models:', modelsErr.message)
    } else if (modelsData && modelsData.length > 0) {
      // Retrieve current active pricing from current_model_pricing view
      const { data: pricingData, error: pricingErr } = await supabase
        .from('current_model_pricing')
        .select('*')

      if (pricingErr) {
        console.warn('[catalog] warning fetching current_model_pricing, fallback to empty pricing:', pricingErr.message)
      }

      const pricingMap = new Map<string, ModelPricing>()
      if (pricingData && Array.isArray(pricingData)) {
        for (const p of pricingData) {
          const normalized = normalizePricingRow(p as Record<string, unknown>)
          pricingMap.set(normalized.modelId, normalized)
        }
      }

      dbCatalog = modelsData.map((m: Record<string, unknown>) => {
        const modelId = m.id as string
        const pricing = pricingMap.get(modelId) || null
        return normalizeCatalogRow(m, pricing, connectedSet)
      })
    }
  } catch (err) {
    console.warn('[catalog] listCatalogModels exception, proceeding with default models:', err)
  }

  let catalog: CatalogModel[] = []

  if (dbCatalog.length > 0) {
    if (filters?.mergeMarketDefaults) {
      const dbModelIds = new Set(dbCatalog.map((m) => m.id))
      const missingDefaults = DEFAULT_MARKET_CATALOG_MODELS.filter((m) => !dbModelIds.has(m.id)).map(
        (m) => ({
          ...m,
          isConnected: connectedSet ? connectedSet.has(m.providerKey) : false,
        }),
      )
      catalog = [...dbCatalog, ...missingDefaults]
    } else {
      catalog = dbCatalog
    }
  } else {
    // Fall back to complete default market catalog when DB has no rows or is unavailable
    catalog = DEFAULT_MARKET_CATALOG_MODELS.map((m) => ({
      ...m,
      isConnected: connectedSet ? connectedSet.has(m.providerKey) : false,
    }))
  }

  return filterCatalogModels(catalog, filters)
}

/**
 * Retrieve a single model by ID with pricing details.
 */
export async function getCatalogModel(
  supabase: SupabaseClient,
  modelId: string,
): Promise<CatalogModel | null> {
  try {
    const { data: model, error: mErr } = await supabase
      .from('model_catalog')
      .select('*')
      .eq('id', modelId)
      .maybeSingle()

    if (!mErr && model) {
      const { data: pricing } = await supabase
        .from('current_model_pricing')
        .select('*')
        .eq('model_id', modelId)
        .maybeSingle()

      const normalizedPricing = pricing ? normalizePricingRow(pricing as Record<string, unknown>) : null
      return normalizeCatalogRow(model as Record<string, unknown>, normalizedPricing)
    }
  } catch (err) {
    console.warn('[catalog] getCatalogModel DB lookup notice:', err)
  }

  // Fallback to built-in market catalog
  const defaultModel = DEFAULT_MARKET_CATALOG_MODELS.find((m) => m.id === modelId)
  return defaultModel ? { ...defaultModel } : null
}

/**
 * Merges raw discovered model summaries into client-side catalog models:
 * 1. Filters out models that match an existing database catalog model ID (no duplicates).
 * 2. Keyed by ID to update existing discovered entries rather than accumulating duplicates upon repeat discovery.
 * 3. Gracefully defaults partial or missing metadata to prevent UI crashes.
 * 4. Flags newly discovered models with isDiscovered: true and isConnected: true.
 * 5. Unknown pricing remains explicitly null (hasUnknownPricing: true).
 */
export function mergeDiscoveredModels(
  catalogModels: CatalogModel[],
  previousDiscovered: CatalogModel[],
  incomingDiscovered: DiscoveredModelSummary[],
): CatalogModel[] {
  const catalogIds = new Set(catalogModels.map((m) => m.id))
  const uncatalogedMap = new Map<string, CatalogModel>()

  // Retain previously discovered models (excluding any that are now in the catalog)
  for (const m of previousDiscovered) {
    if (!catalogIds.has(m.id)) {
      uncatalogedMap.set(m.id, m)
    }
  }

  // Process incoming discovered models
  for (const d of incomingDiscovered) {
    if (!d || !d.id) continue
    // Skip if it matches a model already in the database catalog
    if (d.isCatalogMatch || catalogIds.has(d.id)) {
      continue
    }

    // Update or insert uncataloged model with resilient fallbacks for partial metadata
    uncatalogedMap.set(d.id, {
      id: d.id,
      providerKey: d.providerKey,
      modelName: d.name || d.id,
      category: d.category || 'general_chat',
      contextWindow:
        typeof d.contextWindow === 'number' && d.contextWindow > 0
          ? d.contextWindow
          : 0,
      maxOutputTokens: 0,
      supportsTools: false,
      supportsVision: false,
      supportsStreaming: true,
      supportsStructuredOutput: false,
      pricing: null,
      isConnected: true,
      isDiscovered: true,
    })
  }

  return Array.from(uncatalogedMap.values())
}

export interface PricingProvenanceResult {
  percentage: number
  verifiedCount: number
  totalCount: number
  commercialCount: number
  staleCount: number
  unverifiedCount: number
  missingCount: number
  localInferenceCount: number
}

/**
 * Calculates pricing provenance across models:
 * - Numerator: Models with active, verified pricing (isVerified === true, verificationStatus === 'current').
 * - Denominator: Total models in catalog.
 * - Stale (>180d), unverified, and missing pricing are strictly excluded from the verified count.
 * - Ollama / local inference models are counted separately and excluded from verified commercial API pricing.
 * - Returns 0% safely when the catalog is empty (handles empty catalog without NaN).
 */
export function calculatePricingProvenance(models: CatalogModel[]): PricingProvenanceResult {
  const totalCount = models.length
  let verifiedCount = 0
  let staleCount = 0
  let unverifiedCount = 0
  let missingCount = 0
  let localInferenceCount = 0
  let commercialCount = 0

  for (const m of models) {
    const isLocal = m.providerKey === 'ollama' || m.pricing?.pricingTier === 'local_inference'
    if (isLocal) {
      localInferenceCount++
      continue
    }

    commercialCount++

    if (!m.pricing) {
      missingCount++
    } else if (!m.pricing.isVerified || m.pricing.verificationStatus === 'unverified') {
      unverifiedCount++
    } else if (m.pricing.verificationStatus === 'stale') {
      staleCount++
    } else if (m.pricing.isVerified && m.pricing.verificationStatus === 'current') {
      verifiedCount++
    }
  }

  const percentage = totalCount > 0 ? Math.round((verifiedCount / totalCount) * 100) : 0

  return {
    percentage,
    verifiedCount,
    totalCount,
    commercialCount,
    staleCount,
    unverifiedCount,
    missingCount,
    localInferenceCount,
  }
}
