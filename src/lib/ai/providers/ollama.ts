// ============================================================
// Ollama Local / Self-Hosted Provider Adapter
//
// Supports local Ollama instances (default http://localhost:11434).
// Allows loopback addresses safely.
// Supports native /api/tags discovery and /api/chat completion.
// ============================================================

import { AiError, type ProviderResult } from '../types'
import { MAX_OUTPUT_TOKENS } from '../defaults'
import { normalizeUsage, toNetworkError } from './shared'
import type { DiscoveredModelSummary } from '../models/catalog'
import type { ProviderGenerateArgs } from './types'

const OLLAMA_DEFAULT_BASE_URL = 'http://localhost:11434'

export const OLLAMA_CURATED_PRESETS = [
  { id: 'llama3.2', label: 'Llama 3.2 (Local Ollama default)', category: 'fast' as const },
  { id: 'qwen2.5-coder', label: 'Qwen 2.5 Coder (Local code specialist)', category: 'coding' as const },
  { id: 'deepseek-r1', label: 'DeepSeek R1 (Local reasoning)', category: 'reasoning' as const },
  { id: 'mistral', label: 'Mistral 7B (Local general chat)', category: 'fast' as const },
]

function normalizeOllamaBaseUrl(baseUrl?: string | null): string {
  const raw = (baseUrl?.trim() || OLLAMA_DEFAULT_BASE_URL).replace(/\/+$/, '')
  // If user entered http://localhost:11434/api or /v1, strip subpath for base
  return raw.replace(/\/api$/, '').replace(/\/v1$/, '')
}

export async function discoverOllamaModels(
  _apiKey?: string,
  baseUrl?: string | null,
): Promise<DiscoveredModelSummary[]> {
  const cleanBase = normalizeOllamaBaseUrl(baseUrl)
  const endpoint = `${cleanBase}/api/tags`

  try {
    const res = await fetch(endpoint, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(4000),
      redirect: 'manual',
    })

    if (!res.ok) {
      return OLLAMA_CURATED_PRESETS.map((p) => ({
        id: p.id,
        name: p.label,
        providerKey: 'ollama',
      }))
    }

    const data = (await res.json().catch(() => null)) as {
      models?: Array<{
        name?: string
        model?: string
        size?: number
        details?: { parameter_size?: string; family?: string }
      }>
    } | null

    const list = Array.isArray(data?.models) ? data!.models : []
    if (list.length === 0) {
      return OLLAMA_CURATED_PRESETS.map((p) => ({
        id: p.id,
        name: p.label,
        providerKey: 'ollama',
      }))
    }

    return list.map((m) => {
      const rawName = m.model || (m.name ? m.name.replace(/:latest$/, '') : '') || m.name || ''
      const baseName = m.model || (m.name ? m.name.replace(/:latest$/, '') : '') || rawName
      const paramSize = m.details?.parameter_size ? ` (${m.details.parameter_size})` : ''
      return {
        id: m.model || (m.name ? m.name.replace(/:latest$/, '') : rawName),
        name: `${baseName}${paramSize}`,
        providerKey: 'ollama',
        category: 'fast_lightweight',
      }
    })
  } catch {
    return OLLAMA_CURATED_PRESETS.map((p) => ({
      id: p.id,
      name: p.label,
      providerKey: 'ollama',
    }))
  }
}

export async function generateOllama(args: ProviderGenerateArgs): Promise<ProviderResult> {
  const { model, systemPrompt, messages, timeoutMs, baseUrl, apiKey, maxTokens, temperature } = args
  const cleanBase = normalizeOllamaBaseUrl(baseUrl)
  const endpoint = `${cleanBase}/api/chat`

  const messagesPayload = [
    ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
    ...messages.map((m) => ({ role: m.role, content: m.content })),
  ]

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  }
  if (apiKey && apiKey.trim()) {
    headers.Authorization = `Bearer ${apiKey.trim()}`
  }

  let res: Response
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: model.trim(),
        messages: messagesPayload,
        stream: false,
        options: {
          temperature: temperature ?? 0.5,
          num_predict: maxTokens || MAX_OUTPUT_TOKENS,
        },
      }),
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'manual',
    })
  } catch (err) {
    throw toNetworkError(err)
  }

  if (!res.ok) {
    const status = res.status
    let errMessage = ''
    try {
      const b = await res.json()
      errMessage = b?.error || b?.message || ''
    } catch {
      // Non-JSON
    }

    if (status === 404) {
      throw new AiError(
        `Ollama model "${model}" was not found. Please run "ollama pull ${model}" on your Ollama server.`,
        { code: 'model_not_found', status: 404 },
      )
    }
    throw new AiError(`Ollama server error (${status}): ${errMessage || res.statusText}`, {
      code: 'provider_error',
      status: 502,
    })
  }

  const data = (await res.json().catch(() => null)) as {
    message?: { content?: string }
    prompt_eval_count?: number
    eval_count?: number
  } | null

  const text = data?.message?.content?.trim()
  if (!text) {
    throw new AiError('Ollama returned an empty response.', { code: 'empty_response' })
  }

  const usage = normalizeUsage({
    prompt: data?.prompt_eval_count,
    completion: data?.eval_count,
    total: (data?.prompt_eval_count || 0) + (data?.eval_count || 0),
  })

  return { text, usage }
}
