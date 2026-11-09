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
import { PROVIDER_REGISTRY } from '../providers/registry'
import { validateProviderBaseUrl } from '../providers/registry'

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
 * Query model_catalog and active pricing from Supabase.
 */
export async function listCatalogModels(
  supabase: SupabaseClient,
  filters?: ModelFilterOptions,
  connectedProviderKeys?: Iterable<string>,
): Promise<CatalogModel[]> {
  const connectedSet = connectedProviderKeys ? new Set(connectedProviderKeys) : undefined

  // Retrieve all catalog models
  const { data: modelsData, error: modelsErr } = await supabase
    .from('model_catalog')
    .select('*')
    .order('model_name', { ascending: true })

  if (modelsErr) {
    console.error('[catalog] listCatalogModels error fetching models:', modelsErr)
    throw new Error('Failed to retrieve model catalog')
  }

  // Retrieve current active pricing from current_model_pricing view
  const { data: pricingData, error: pricingErr } = await supabase
    .from('current_model_pricing')
    .select('*')

  if (pricingErr) {
    console.warn('[catalog] warning fetching current_model_pricing, fallback to empty pricing:', pricingErr)
  }

  const pricingMap = new Map<string, ModelPricing>()
  if (pricingData && Array.isArray(pricingData)) {
    for (const p of pricingData) {
      const normalized = normalizePricingRow(p as Record<string, unknown>)
      pricingMap.set(normalized.modelId, normalized)
    }
  }

  const catalog: CatalogModel[] = (modelsData || []).map((m: Record<string, unknown>) => {
    const modelId = m.id as string
    const pricing = pricingMap.get(modelId) || null
    return normalizeCatalogRow(m, pricing, connectedSet)
  })

  return filterCatalogModels(catalog, filters)
}

/**
 * Retrieve a single model by ID with pricing details.
 */
export async function getCatalogModel(
  supabase: SupabaseClient,
  modelId: string,
): Promise<CatalogModel | null> {
  const { data: model, error: mErr } = await supabase
    .from('model_catalog')
    .select('*')
    .eq('id', modelId)
    .maybeSingle()

  if (mErr) {
    console.error('[catalog] getCatalogModel error:', mErr)
    throw new Error('Failed to retrieve model')
  }

  if (!model) return null

  const { data: pricing } = await supabase
    .from('current_model_pricing')
    .select('*')
    .eq('model_id', modelId)
    .maybeSingle()

  const normalizedPricing = pricing ? normalizePricingRow(pricing as Record<string, unknown>) : null
  return normalizeCatalogRow(model as Record<string, unknown>, normalizedPricing)
}

/**
 * Dynamic Model Discovery: Queries a provider's metadata endpoint without generating tokens.
 * Enforces 4-second timeout, SSRF prevention, and redirect blocking.
 */
export async function discoverProviderModels(
  providerKey: AiProviderKey,
  apiKey?: string,
  baseUrl?: string,
): Promise<DiscoveredModelSummary[]> {
  const reg = PROVIDER_REGISTRY[providerKey]
  if (!reg) throw new Error(`Unknown AI provider: ${providerKey}`)

  const effectiveBaseUrl = baseUrl?.trim() || reg.defaultBaseUrl
  if (!effectiveBaseUrl) {
    throw new Error(`No base URL configured for ${reg.displayName}`)
  }

  // SSRF guard
  const urlCheck = await validateProviderBaseUrl(providerKey, effectiveBaseUrl)
  if (!urlCheck.valid) {
    throw new Error(`SSRF blocked: ${urlCheck.error}`)
  }

  const validationUrl = reg.getValidationUrl(effectiveBaseUrl)
  const headers = reg.getHeaders(apiKey || '')

  const res = await fetch(validationUrl, {
    method: 'GET',
    headers: {
      ...headers,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(4000),
    redirect: 'manual',
  })

  if (!res.ok) {
    throw new Error(`Provider returned status ${res.status}`)
  }

  const data = (await res.json().catch(() => null)) as Record<string, unknown> | null
  if (!data) return []

  const discovered: DiscoveredModelSummary[] = []

  if (providerKey === 'ollama') {
    // Ollama format: { models: [{ name: "llama3.2:latest", model: "llama3.2", ... }] }
    const list = Array.isArray(data.models) ? data.models : []
    for (const item of list) {
      if (item && typeof item === 'object') {
        const rawName = (item as { name?: string }).name || ''
        const baseName = rawName.split(':')[0]
        discovered.push({
          id: baseName || rawName,
          name: rawName,
          providerKey: 'ollama',
          category: 'general_chat',
        })
      }
    }
  } else if (providerKey === 'google_gemini') {
    // Gemini format: { models: [{ name: "models/gemini-2.0-flash", displayName: "Gemini 2.0 Flash", inputTokenLimit: 1048576 }] }
    const list = Array.isArray(data.models) ? data.models : []
    for (const item of list) {
      if (item && typeof item === 'object') {
        const id = ((item as { name?: string }).name || '').replace(/^models\//, '')
        const name = (item as { displayName?: string }).displayName || id
        discovered.push({
          id,
          name,
          providerKey: 'google_gemini',
          contextWindow: (item as { inputTokenLimit?: number }).inputTokenLimit,
        })
      }
    }
  } else {
    // Standard OpenAI/compatible format: { data: [{ id: "gpt-4o", ... }] }
    const list = Array.isArray(data.data) ? data.data : []
    for (const item of list) {
      if (item && typeof item === 'object') {
        const id = (item as { id?: string }).id || ''
        if (id) {
          discovered.push({
            id,
            name: id,
            providerKey,
          })
        }
      }
    }
  }

  return discovered
}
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
import { PROVIDER_REGISTRY } from '../providers/registry'
import { validateProviderBaseUrl } from '../providers/registry'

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
 * Query model_catalog and active pricing from Supabase.
 */
export async function listCatalogModels(
  supabase: SupabaseClient,
  filters?: ModelFilterOptions,
  connectedProviderKeys?: Iterable<string>,
): Promise<CatalogModel[]> {
  const connectedSet = connectedProviderKeys ? new Set(connectedProviderKeys) : undefined

  // Retrieve all catalog models
  const { data: modelsData, error: modelsErr } = await supabase
    .from('model_catalog')
    .select('*')
    .order('model_name', { ascending: true })

  if (modelsErr) {
    console.error('[catalog] listCatalogModels error fetching models:', modelsErr)
    throw new Error('Failed to retrieve model catalog')
  }

  // Retrieve current active pricing from current_model_pricing view
  const { data: pricingData, error: pricingErr } = await supabase
    .from('current_model_pricing')
    .select('*')

  if (pricingErr) {
    console.warn('[catalog] warning fetching current_model_pricing, fallback to empty pricing:', pricingErr)
  }

  const pricingMap = new Map<string, ModelPricing>()
  if (pricingData && Array.isArray(pricingData)) {
    for (const p of pricingData) {
      const normalized = normalizePricingRow(p as Record<string, unknown>)
      pricingMap.set(normalized.modelId, normalized)
    }
  }

  const catalog: CatalogModel[] = (modelsData || []).map((m: Record<string, unknown>) => {
    const modelId = m.id as string
    const pricing = pricingMap.get(modelId) || null
    return normalizeCatalogRow(m, pricing, connectedSet)
  })

  return filterCatalogModels(catalog, filters)
}

/**
 * Retrieve a single model by ID with pricing details.
 */
export async function getCatalogModel(
  supabase: SupabaseClient,
  modelId: string,
): Promise<CatalogModel | null> {
  const { data: model, error: mErr } = await supabase
    .from('model_catalog')
    .select('*')
    .eq('id', modelId)
    .maybeSingle()

  if (mErr) {
    console.error('[catalog] getCatalogModel error:', mErr)
    throw new Error('Failed to retrieve model')
  }

  if (!model) return null

  const { data: pricing } = await supabase
    .from('current_model_pricing')
    .select('*')
    .eq('model_id', modelId)
    .maybeSingle()

  const normalizedPricing = pricing ? normalizePricingRow(pricing as Record<string, unknown>) : null
  return normalizeCatalogRow(model as Record<string, unknown>, normalizedPricing)
}

/**
 * Dynamic Model Discovery: Queries a provider's metadata endpoint without generating tokens.
 * Enforces 4-second timeout, SSRF prevention, and redirect blocking.
 */
export async function discoverProviderModels(
  providerKey: AiProviderKey,
  apiKey?: string,
  baseUrl?: string,
): Promise<DiscoveredModelSummary[]> {
  const reg = PROVIDER_REGISTRY[providerKey]
  if (!reg) throw new Error(`Unknown AI provider: ${providerKey}`)

  const effectiveBaseUrl = baseUrl?.trim() || reg.defaultBaseUrl
  if (!effectiveBaseUrl) {
    throw new Error(`No base URL configured for ${reg.displayName}`)
  }

  // SSRF guard
  const urlCheck = await validateProviderBaseUrl(providerKey, effectiveBaseUrl)
  if (!urlCheck.valid) {
    throw new Error(`SSRF blocked: ${urlCheck.error}`)
  }

  const validationUrl = reg.getValidationUrl(effectiveBaseUrl)
  const headers = reg.getHeaders(apiKey || '')

  const res = await fetch(validationUrl, {
    method: 'GET',
    headers: {
      ...headers,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(4000),
    redirect: 'manual',
  })

  if (!res.ok) {
    throw new Error(`Provider returned status ${res.status}`)
  }

  const data = (await res.json().catch(() => null)) as Record<string, unknown> | null
  if (!data) return []

  const discovered: DiscoveredModelSummary[] = []

  if (providerKey === 'ollama') {
    // Ollama format: { models: [{ name: "llama3.2:latest", model: "llama3.2", ... }] }
    const list = Array.isArray(data.models) ? data.models : []
    for (const item of list) {
      if (item && typeof item === 'object') {
        const rawName = (item as { name?: string }).name || ''
        const baseName = rawName.split(':')[0]
        discovered.push({
          id: baseName || rawName,
          name: rawName,
          providerKey: 'ollama',
          category: 'general_chat',
        })
      }
    }
  } else if (providerKey === 'google_gemini') {
    // Gemini format: { models: [{ name: "models/gemini-2.0-flash", displayName: "Gemini 2.0 Flash", inputTokenLimit: 1048576 }] }
    const list = Array.isArray(data.models) ? data.models : []
    for (const item of list) {
      if (item && typeof item === 'object') {
        const id = ((item as { name?: string }).name || '').replace(/^models\//, '')
        const name = (item as { displayName?: string }).displayName || id
        discovered.push({
          id,
          name,
          providerKey: 'google_gemini',
          contextWindow: (item as { inputTokenLimit?: number }).inputTokenLimit,
        })
      }
    }
  } else {
    // Standard OpenAI/compatible format: { data: [{ id: "gpt-4o", ... }] }
    const list = Array.isArray(data.data) ? data.data : []
    for (const item of list) {
      if (item && typeof item === 'object') {
        const id = (item as { id?: string }).id || ''
        if (id) {
          discovered.push({
            id,
            name: id,
            providerKey,
          })
        }
      }
    }
  }

  return discovered
}

