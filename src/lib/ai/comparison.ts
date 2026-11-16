// ============================================================
// AI Model Playground & Side-by-Side Comparison Engine
//
// Core execution engine for Phase 2, Plan 02-03 (MODL-03 & MODL-04):
// 1. Concurrent model invocation across multi-provider integrations.
// 2. High-precision wall-clock latency measurement (ms).
// 3. Normalized token usage reporting.
// 4. Real-time cost estimation linked to model catalog pricing.
// 5. Delta calculations for latency and pricing comparison.
// 6. Graceful partial-failure isolation (one model failing does not fail the other).
// 7. Zero plaintext key leakage to logs or client responses.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'
import type { AiProviderKey } from './types'
import { PROVIDER_REGISTRY, validateProviderBaseUrl } from './providers/registry'
import { decrypt } from '@/lib/whatsapp/encryption'
import { getCatalogModel, estimateCost, type CostEstimate } from './models/catalog'

export interface ComparisonParameters {
  temperature?: number
  maxTokens?: number
  systemPrompt?: string
  timeoutMs?: number
}

export interface ModelExecutionResult {
  modelId: string
  providerKey: AiProviderKey
  modelName: string
  text: string
  latencyMs: number
  usage: {
    promptTokens: number
    completionTokens: number
    totalTokens: number
  } | null
  estimatedCostUsd: number | null
  costEstimate: CostEstimate | null
  error?: {
    code: string
    message: string
    status: number
  }
}

export interface ComparisonDeltas {
  fasterModel?: 'A' | 'B'
  latencyDeltaMs?: number
  latencyPercent?: number
  cheaperModel?: 'A' | 'B'
  costDeltaUsd?: number
  costPercent?: number
}

export interface ComparisonResult {
  mode: 'single' | 'comparison'
  modelA: ModelExecutionResult
  modelB?: ModelExecutionResult
  deltas?: ComparisonDeltas
}

const DEFAULT_TIMEOUT_MS = 30000
const DEFAULT_TEMPERATURE = 0.7
const DEFAULT_MAX_TOKENS = 1024

/**
 * Execute a single prompt against a specified model ID.
 * Safely resolves account credentials, dispatches to provider API,
 * measures wall-clock execution latency, and computes cost.
 */
export async function executeModelPrompt(
  supabase: SupabaseClient,
  accountId: string,
  modelId: string,
  prompt: string,
  params?: ComparisonParameters,
): Promise<ModelExecutionResult> {
  const catalogModel = await getCatalogModel(supabase, modelId)
  const providerKey = catalogModel?.providerKey || inferProviderFromModelId(modelId)
  const modelName = catalogModel?.modelName || modelId
  const timeoutMs = params?.timeoutMs || DEFAULT_TIMEOUT_MS
  const temperature = typeof params?.temperature === 'number' ? params.temperature : DEFAULT_TEMPERATURE
  const maxTokens = typeof params?.maxTokens === 'number' ? params.maxTokens : DEFAULT_MAX_TOKENS
  const systemPrompt = params?.systemPrompt?.trim() || ''

  // Look up provider configuration and decrypted credentials for caller account
  let apiKey: string | undefined
  let baseUrl: string | undefined

  if (providerKey !== 'ollama') {
    const { data: providerRecord } = await supabase
      .from('ai_providers')
      .select('id, base_url, is_enabled')
      .eq('account_id', accountId)
      .eq('provider_key', providerKey)
      .maybeSingle()

    if (!providerRecord || !providerRecord.is_enabled) {
      return {
        modelId,
        providerKey,
        modelName,
        text: '',
        latencyMs: 0,
        usage: null,
        estimatedCostUsd: null,
        costEstimate: null,
        error: {
          code: 'provider_disabled',
          message: `Provider ${providerKey} is not enabled for this account. Enable it in Settings > AI Providers.`,
          status: 400,
        },
      }
    }

    baseUrl = providerRecord.base_url || undefined

    const { data: credRecord } = await supabase
      .from('ai_provider_credentials')
      .select('encrypted_api_key')
      .eq('account_id', accountId)
      .eq('provider_id', providerRecord.id)
      .maybeSingle()

    if (!credRecord?.encrypted_api_key) {
      return {
        modelId,
        providerKey,
        modelName,
        text: '',
        latencyMs: 0,
        usage: null,
        estimatedCostUsd: null,
        costEstimate: null,
        error: {
          code: 'missing_credentials',
          message: `No credentials configured for ${providerKey}. Add an API key in Settings > AI Providers.`,
          status: 400,
        },
      }
    }

    try {
      apiKey = decrypt(credRecord.encrypted_api_key)
    } catch {
      return {
        modelId,
        providerKey,
        modelName,
        text: '',
        latencyMs: 0,
        usage: null,
        estimatedCostUsd: null,
        costEstimate: null,
        error: {
          code: 'decryption_error',
          message: `Failed to decrypt credentials for ${providerKey}. Re-enter the API key in Settings.`,
          status: 500,
        },
      }
    }
  } else {
    // Ollama: resolve custom base URL if configured
    const { data: providerRecord } = await supabase
      .from('ai_providers')
      .select('base_url, is_enabled')
      .eq('account_id', accountId)
      .eq('provider_key', 'ollama')
      .maybeSingle()

    if (providerRecord && !providerRecord.is_enabled) {
      return {
        modelId,
        providerKey: 'ollama',
        modelName,
        text: '',
        latencyMs: 0,
        usage: null,
        estimatedCostUsd: null,
        costEstimate: null,
        error: {
          code: 'provider_disabled',
          message: 'Ollama is disabled for this account.',
          status: 400,
        },
      }
    }
    baseUrl = providerRecord?.base_url || undefined
  }

  // Measure execution latency
  const startTime = performance.now()
  try {
    const rawResult = await callProviderModel({
      providerKey,
      modelId,
      apiKey,
      baseUrl,
      prompt,
      systemPrompt,
      temperature,
      maxTokens,
      timeoutMs,
    })

    const latencyMs = Math.max(1, Math.round(performance.now() - startTime))

    // Estimate cost using catalog pricing
    let costEstimate: CostEstimate | null = null
    let estimatedCostUsd: number | null = null

    if (catalogModel?.pricing && rawResult.usage) {
      costEstimate = estimateCost(
        catalogModel.pricing,
        rawResult.usage.promptTokens,
        rawResult.usage.completionTokens,
      )
      estimatedCostUsd = costEstimate.totalCostUsd
    } else if (providerKey === 'ollama') {
      costEstimate = {
        inputCostUsd: 0,
        outputCostUsd: 0,
        cachedInputCostUsd: 0,
        totalCostUsd: 0,
        formattedTotal: '$0.000000',
        hasUnknownPricing: false,
        pricingTier: 'local_inference',
      }
      estimatedCostUsd = 0
    }

    return {
      modelId,
      providerKey,
      modelName,
      text: rawResult.text,
      latencyMs,
      usage: rawResult.usage,
      estimatedCostUsd,
      costEstimate,
    }
  } catch (err: unknown) {
    const latencyMs = Math.max(1, Math.round(performance.now() - startTime))
    const e = err as { code?: string; message?: string; status?: number }

    return {
      modelId,
      providerKey,
      modelName,
      text: '',
      latencyMs,
      usage: null,
      estimatedCostUsd: null,
      costEstimate: null,
      error: {
        code: e.code || 'execution_error',
        message: e.message || 'Model execution failed',
        status: e.status || 500,
      },
    }
  }
}

/**
 * Execute model prompt(s) in Playground (single model) or Comparison (dual models) mode.
 * Invokes models concurrently via Promise.allSettled so a failure in one model
 * never cancels or corrupts the other model's response.
 */
export async function runModelComparison(
  supabase: SupabaseClient,
  accountId: string,
  prompt: string,
  modelAId: string,
  modelBId?: string,
  params?: ComparisonParameters,
): Promise<ComparisonResult> {
  const isComparisonMode = Boolean(modelBId && modelBId !== modelAId)

  if (!isComparisonMode) {
    const resultA = await executeModelPrompt(supabase, accountId, modelAId, prompt, params)
    return {
      mode: 'single',
      modelA: resultA,
    }
  }

  // Concurrent dual execution
  const [outcomeA, outcomeB] = await Promise.allSettled([
    executeModelPrompt(supabase, accountId, modelAId, prompt, params),
    executeModelPrompt(supabase, accountId, modelBId!, prompt, params),
  ])

  const modelA: ModelExecutionResult =
    outcomeA.status === 'fulfilled'
      ? outcomeA.value
      : {
          modelId: modelAId,
          providerKey: inferProviderFromModelId(modelAId),
          modelName: modelAId,
          text: '',
          latencyMs: 0,
          usage: null,
          estimatedCostUsd: null,
          costEstimate: null,
          error: { code: 'runtime_error', message: 'Fatal execution error for Model A', status: 500 },
        }

  const modelB: ModelExecutionResult =
    outcomeB.status === 'fulfilled'
      ? outcomeB.value
      : {
          modelId: modelBId!,
          providerKey: inferProviderFromModelId(modelBId!),
          modelName: modelBId!,
          text: '',
          latencyMs: 0,
          usage: null,
          estimatedCostUsd: null,
          costEstimate: null,
          error: { code: 'runtime_error', message: 'Fatal execution error for Model B', status: 500 },
        }

  // Compute comparative deltas when both models responded with text
  let deltas: ComparisonDeltas | undefined

  if (modelA.text && modelB.text) {
    const fasterModel = modelA.latencyMs <= modelB.latencyMs ? 'A' : 'B'
    const latencyDeltaMs = Math.abs(modelA.latencyMs - modelB.latencyMs)
    const maxLatency = Math.max(modelA.latencyMs, modelB.latencyMs)
    const latencyPercent = maxLatency > 0 ? Math.round((latencyDeltaMs / maxLatency) * 100) : 0

    let cheaperModel: 'A' | 'B' | undefined
    let costDeltaUsd: number | undefined
    let costPercent: number | undefined

    if (modelA.estimatedCostUsd != null && modelB.estimatedCostUsd != null) {
      cheaperModel = modelA.estimatedCostUsd <= modelB.estimatedCostUsd ? 'A' : 'B'
      costDeltaUsd = Number(Math.abs(modelA.estimatedCostUsd - modelB.estimatedCostUsd).toFixed(6))
      const maxCost = Math.max(modelA.estimatedCostUsd, modelB.estimatedCostUsd)
      costPercent = maxCost > 0 ? Math.round((costDeltaUsd / maxCost) * 100) : 0
    }

    deltas = {
      fasterModel,
      latencyDeltaMs,
      latencyPercent,
      cheaperModel,
      costDeltaUsd,
      costPercent,
    }
  }

  return {
    mode: 'comparison',
    modelA,
    modelB,
    deltas,
  }
}

interface RawProviderCallArgs {
  providerKey: AiProviderKey
  modelId: string
  apiKey?: string
  baseUrl?: string
  prompt: string
  systemPrompt?: string
  temperature: number
  maxTokens: number
  timeoutMs: number
}

interface RawProviderCallResult {
  text: string
  usage: {
    promptTokens: number
    completionTokens: number
    totalTokens: number
  } | null
}

/**
 * Low-level HTTP dispatch for each AI provider integration.
 * Enforces timeout, SSRF protection, and manual redirect handling.
 */
async function callProviderModel(args: RawProviderCallArgs): Promise<RawProviderCallResult> {
  const { providerKey, modelId, apiKey, baseUrl, prompt, systemPrompt, temperature, maxTokens, timeoutMs } = args
  const reg = PROVIDER_REGISTRY[providerKey]
  if (!reg) throw new Error(`Unsupported provider: ${providerKey}`)

  const effectiveBaseUrl = baseUrl?.trim() || reg.defaultBaseUrl
  if (!effectiveBaseUrl) {
    throw new Error(`No base URL configured for ${reg.displayName}`)
  }

  // SSRF guard
  const urlCheck = await validateProviderBaseUrl(providerKey, effectiveBaseUrl)
  if (!urlCheck.valid) {
    throw new Error(`SSRF blocked: ${urlCheck.error}`)
  }

  if (providerKey === 'google_gemini') {
    return callGeminiModel({
      baseUrl: effectiveBaseUrl,
      modelId,
      apiKey: apiKey || '',
      prompt,
      systemPrompt,
      temperature,
      maxTokens,
      timeoutMs,
    })
  }

  if (providerKey === 'anthropic') {
    return callAnthropicModel({
      baseUrl: effectiveBaseUrl,
      modelId,
      apiKey: apiKey || '',
      prompt,
      systemPrompt,
      temperature,
      maxTokens,
      timeoutMs,
    })
  }

  // OpenAI & OpenAI-compatible providers (DeepSeek, Mistral, Groq, Together, Ollama)
  return callOpenAiCompatibleModel({
    baseUrl: effectiveBaseUrl,
    modelId,
    apiKey,
    prompt,
    systemPrompt,
    temperature,
    maxTokens,
    timeoutMs,
  })
}

async function callGeminiModel(args: {
  baseUrl: string
  modelId: string
  apiKey: string
  prompt: string
  systemPrompt?: string
  temperature: number
  maxTokens: number
  timeoutMs: number
}): Promise<RawProviderCallResult> {
  const { baseUrl, modelId, apiKey, prompt, systemPrompt, temperature, maxTokens, timeoutMs } = args
  const cleanBase = baseUrl.replace(/\/+$/, '')
  const cleanModel = modelId.replace(/^models\//, '')
  const url = `${cleanBase}/models/${cleanModel}:generateContent`

  const contents: Record<string, unknown>[] = []
  contents.push({
    role: 'user',
    parts: [{ text: prompt }],
  })

  const body: Record<string, unknown> = {
    contents,
    generationConfig: {
      temperature,
      maxOutputTokens: maxTokens,
    },
  }

  if (systemPrompt) {
    body.system_instruction = {
      parts: [{ text: systemPrompt }],
    }
  }

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'x-goog-api-key': apiKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
    redirect: 'manual',
  })

  if (!res.ok) {
    const errData = (await res.json().catch(() => ({}))) as { error?: { message?: string } }
    const message = errData?.error?.message || `Google Gemini returned HTTP ${res.status}`
    const error = new Error(message) as Error & { code?: string; status?: number }
    error.status = res.status
    error.code = res.status === 400 || res.status === 403 ? 'invalid_key' : 'provider_error'
    throw error
  }

  const data = (await res.json().catch(() => null)) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[]
    usageMetadata?: {
      promptTokenCount?: number
      candidatesTokenCount?: number
      totalTokenCount?: number
    }
  } | null

  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || ''
  const usage = data?.usageMetadata
    ? {
        promptTokens: Number(data.usageMetadata.promptTokenCount || 0),
        completionTokens: Number(data.usageMetadata.candidatesTokenCount || 0),
        totalTokens: Number(data.usageMetadata.totalTokenCount || 0),
      }
    : null

  return { text, usage }
}

async function callAnthropicModel(args: {
  baseUrl: string
  modelId: string
  apiKey: string
  prompt: string
  systemPrompt?: string
  temperature: number
  maxTokens: number
  timeoutMs: number
}): Promise<RawProviderCallResult> {
  const { baseUrl, modelId, apiKey, prompt, systemPrompt, temperature, maxTokens, timeoutMs } = args
  const cleanBase = baseUrl.replace(/\/+$/, '')
  const url = `${cleanBase}/messages`

  const body: Record<string, unknown> = {
    model: modelId,
    max_tokens: maxTokens,
    temperature,
    messages: [{ role: 'user', content: prompt }],
  }

  if (systemPrompt) {
    body.system = systemPrompt
  }

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
    redirect: 'manual',
  })

  if (!res.ok) {
    const errData = (await res.json().catch(() => ({}))) as { error?: { message?: string } }
    const message = errData?.error?.message || `Anthropic returned HTTP ${res.status}`
    const error = new Error(message) as Error & { code?: string; status?: number }
    error.status = res.status
    error.code = res.status === 401 || res.status === 403 ? 'invalid_key' : 'provider_error'
    throw error
  }

  const data = (await res.json().catch(() => null)) as {
    content?: { text?: string }[]
    usage?: { input_tokens?: number; output_tokens?: number }
  } | null

  const text = data?.content?.[0]?.text || ''
  const usage = data?.usage
    ? {
        promptTokens: Number(data.usage.input_tokens || 0),
        completionTokens: Number(data.usage.output_tokens || 0),
        totalTokens: Number((data.usage.input_tokens || 0) + (data.usage.output_tokens || 0)),
      }
    : null

  return { text, usage }
}

async function callOpenAiCompatibleModel(args: {
  baseUrl: string
  modelId: string
  apiKey?: string
  prompt: string
  systemPrompt?: string
  temperature: number
  maxTokens: number
  timeoutMs: number
}): Promise<RawProviderCallResult> {
  const { baseUrl, modelId, apiKey, prompt, systemPrompt, temperature, maxTokens, timeoutMs } = args
  const cleanBase = baseUrl.replace(/\/+$/, '')
  const url = `${cleanBase}/chat/completions`

  const messages: Record<string, string>[] = []
  if (systemPrompt) {
    messages.push({ role: 'system', content: systemPrompt })
  }
  messages.push({ role: 'user', content: prompt })

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  }
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`
  }

  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: modelId,
      messages,
      temperature,
      max_tokens: maxTokens,
    }),
    signal: AbortSignal.timeout(timeoutMs),
    redirect: 'manual',
  })

  if (!res.ok) {
    const errData = (await res.json().catch(() => ({}))) as { error?: { message?: string } }
    const message = errData?.error?.message || `Provider returned HTTP ${res.status}`
    const error = new Error(message) as Error & { code?: string; status?: number }
    error.status = res.status
    error.code = res.status === 401 || res.status === 403 ? 'invalid_key' : 'provider_error'
    throw error
  }

  const data = (await res.json().catch(() => null)) as {
    choices?: { message?: { content?: string } }[]
    usage?: {
      prompt_tokens?: number
      completion_tokens?: number
      total_tokens?: number
    }
  } | null

  const text = data?.choices?.[0]?.message?.content || ''
  const usage = data?.usage
    ? {
        promptTokens: Number(data.usage.prompt_tokens || 0),
        completionTokens: Number(data.usage.completion_tokens || 0),
        totalTokens: Number(
          data.usage.total_tokens ||
            (data.usage.prompt_tokens || 0) + (data.usage.completion_tokens || 0),
        ),
      }
    : null

  return { text, usage }
}

/**
 * Fallback helper to infer providerKey from model ID prefix/convention
 * if the model is not found in the database catalog.
 */
export function inferProviderFromModelId(modelId: string): AiProviderKey {
  const id = modelId.toLowerCase()
  if (id.startsWith('gpt-') || id.startsWith('o1') || id.startsWith('o3')) return 'openai'
  if (id.startsWith('claude-')) return 'anthropic'
  if (id.includes('gemini')) return 'google_gemini'
  if (id.includes('deepseek')) return 'deepseek'
  if (id.includes('mistral') || id.includes('codestral') || id.includes('mixtral')) return 'mistral'
  if (id.startsWith('llama-') && id.includes('versatile')) return 'groq'
  if (id.includes('meta-llama/')) return 'together'
  if (id.includes(':') || id.startsWith('llama3')) return 'ollama'
  return 'openai'
}

