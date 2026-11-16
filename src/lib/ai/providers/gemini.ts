// ============================================================
// Google Gemini Provider Adapter
//
// Supports official Google Generative Language API (v1beta).
// Strictly authenticates via x-goog-api-key header (never in URL).
// Supports live model discovery and chat generation.
// ============================================================

import { AiError, type ProviderResult, type ChatMessage } from '../types'
import { MAX_OUTPUT_TOKENS } from '../defaults'
import { normalizeUsage, toNetworkError } from './shared'
import type { DiscoveredModelSummary } from '../models/catalog'
import type { ProviderGenerateArgs } from './types'

const GEMINI_DEFAULT_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta'

export const GEMINI_CURATED_PRESETS = [
  { id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash (Next-gen fast multimodal)', category: 'fast' as const },
  { id: 'gemini-1.5-pro', label: 'Gemini 1.5 Pro (2M token context window)', category: 'flagship' as const },
  { id: 'gemini-1.5-flash', label: 'Gemini 1.5 Flash (Lightweight & versatile)', category: 'fast' as const },
  { id: 'gemini-2.0-flash-lite', label: 'Gemini 2.0 Flash Lite (Cost-efficient)', category: 'fast' as const },
]

function normalizeMessagesForGemini(messages: ChatMessage[]): Array<{ role: 'user' | 'model'; parts: [{ text: string }] }> {
  const contents: Array<{ role: 'user' | 'model'; parts: [{ text: string }] }> = []
  for (const m of messages) {
    const role = m.role === 'assistant' ? 'model' : 'user'
    const last = contents[contents.length - 1]
    if (last && last.role === role) {
      last.parts[0].text += `\n\n${m.content}`
    } else {
      contents.push({ role, parts: [{ text: m.content }] })
    }
  }
  if (contents.length === 0 || contents[0].role !== 'user') {
    contents.unshift({ role: 'user', parts: [{ text: 'Hello' }] })
  }
  return contents
}

export async function discoverGeminiModels(
  apiKey?: string,
  baseUrl?: string | null,
): Promise<DiscoveredModelSummary[]> {
  if (!apiKey?.trim()) {
    return GEMINI_CURATED_PRESETS.map((p) => ({
      id: p.id,
      name: p.label,
      providerKey: 'google_gemini',
      category: p.category === 'flagship' ? 'reasoning' : 'fast_lightweight',
    }))
  }

  const cleanBase = (baseUrl?.trim() || GEMINI_DEFAULT_BASE_URL).replace(/\/+$/, '')
  const endpoint = `${cleanBase}/models`

  try {
    const res = await fetch(endpoint, {
      method: 'GET',
      headers: {
        'x-goog-api-key': apiKey.trim(),
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(4000),
      redirect: 'manual',
    })

    if (!res.ok) {
      return GEMINI_CURATED_PRESETS.map((p) => ({
        id: p.id,
        name: p.label,
        providerKey: 'google_gemini',
        category: p.category === 'flagship' ? 'reasoning' : 'fast_lightweight',
      }))
    }

    const data = (await res.json().catch(() => null)) as {
      models?: Array<{
        name?: string
        displayName?: string
        supportedGenerationMethods?: string[]
        inputTokenLimit?: number
        outputTokenLimit?: number
      }>
    } | null

    const list = Array.isArray(data?.models) ? data!.models : []
    const chatModels = list.filter((m) => {
      if (m.name?.includes('embedding') || m.name?.includes('aqa')) return false
      if (!m.supportedGenerationMethods || m.supportedGenerationMethods.length === 0) return true
      return m.supportedGenerationMethods.includes('generateContent')
    })

    if (chatModels.length === 0) {
      return GEMINI_CURATED_PRESETS.map((p) => ({
        id: p.id,
        name: p.label,
        providerKey: 'google_gemini',
      }))
    }

    return chatModels.map((m) => {
      const rawId = (m.name || '').replace(/^models\//, '')
      return {
        id: rawId,
        name: m.displayName || rawId,
        providerKey: 'google_gemini',
        contextWindow: m.inputTokenLimit,
        maxOutputTokens: m.outputTokenLimit,
        category: rawId.includes('pro') ? 'reasoning' : 'fast_lightweight',
      }
    })
  } catch {
    return GEMINI_CURATED_PRESETS.map((p) => ({
      id: p.id,
      name: p.label,
      providerKey: 'google_gemini',
    }))
  }
}

export async function generateGemini(args: ProviderGenerateArgs): Promise<ProviderResult> {
  const { apiKey, model, systemPrompt, messages, timeoutMs, baseUrl, maxTokens, temperature } = args
  const cleanBase = (baseUrl?.trim() || GEMINI_DEFAULT_BASE_URL).replace(/\/+$/, '')
  const formattedModel = model.trim().replace(/^models\//, '')
  const endpoint = `${cleanBase}/models/${formattedModel}:generateContent`

  const contents = normalizeMessagesForGemini(messages)
  const body: Record<string, unknown> = {
    contents,
    generationConfig: {
      maxOutputTokens: maxTokens || MAX_OUTPUT_TOKENS,
      temperature: temperature ?? 0.5,
    },
  }

  if (systemPrompt && systemPrompt.trim()) {
    body.system_instruction = {
      parts: [{ text: systemPrompt.trim() }],
    }
  }

  let res: Response
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey.trim(),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'manual',
    })
  } catch (err) {
    throw toNetworkError(err)
  }

  if (!res.ok) {
    let errMessage = ''
    try {
      const errBody = await res.json()
      errMessage = errBody?.error?.message || errBody?.error?.status || ''
    } catch {
      // Non-JSON error
    }

    const status = res.status
    if (status === 400 && errMessage.toLowerCase().includes('api_key')) {
      throw new AiError(`Google Gemini invalid API key: ${errMessage}`, { code: 'invalid_key', status: 401 })
    }
    if (status === 401 || status === 403) {
      throw new AiError(`Google Gemini authentication failed: ${errMessage || 'Invalid API key'}`, { code: 'invalid_key', status: 401 })
    }
    if (status === 404) {
      throw new AiError(`Google Gemini model "${formattedModel}" does not exist or is not available.`, { code: 'model_not_found', status: 404 })
    }
    if (status === 429) {
      throw new AiError(`Google Gemini rate limit reached: ${errMessage}`, { code: 'rate_limited', status: 429 })
    }
    throw new AiError(`Google Gemini API error (${status}): ${errMessage || res.statusText}`, { code: 'provider_error', status: 502 })
  }

  const data = (await res.json().catch(() => null)) as {
    candidates?: Array<{
      content?: {
        parts?: Array<{ text?: string }>
      }
    }>
    usageMetadata?: {
      promptTokenCount?: number
      candidatesTokenCount?: number
      totalTokenCount?: number
    }
  } | null

  const text = (data?.candidates?.[0]?.content?.parts || [])
    .map((p) => p.text || '')
    .join('')
    .trim()

  if (!text) {
    throw new AiError('Google Gemini returned an empty response.', { code: 'empty_response' })
  }

  const usage = normalizeUsage({
    prompt: data?.usageMetadata?.promptTokenCount,
    completion: data?.usageMetadata?.candidatesTokenCount,
    total: data?.usageMetadata?.totalTokenCount,
  })

  return { text, usage }
}
