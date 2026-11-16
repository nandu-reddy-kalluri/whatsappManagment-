// ============================================================
// Centralized AI Provider Architecture — Unified Service & Adapters
//
// Unifies all 8 providers:
// 1. OpenAI
// 2. Groq
// 3. Anthropic
// 4. Google Gemini
// 5. Mistral AI
// 6. DeepSeek
// 7. Together AI
// 8. Ollama
// + OpenAI-compatible
// ============================================================

import type { AiProvider, AiProviderKey } from '../types'
import type { DiscoveredModelSummary } from '../models/catalog'
import { generateOpenAi } from './openai'
import { generateAnthropic } from './anthropic'
import { generateOpenAiCompatible } from './openai-compatible'
import { generateGemini, discoverGeminiModels, GEMINI_CURATED_PRESETS } from './gemini'
import { generateOllama, discoverOllamaModels, OLLAMA_CURATED_PRESETS } from './ollama'
import {
  AI_PROVIDER_DEFAULT_MODEL,
  AI_PROVIDER_MODEL_PRESETS,
  type ModelPresetItem,
} from '../defaults'
import type { AiProviderAdapter } from './types'

export interface ProviderValidationResult {
  valid: boolean
  authFailed?: boolean
  error?: string
  latencyMs?: number
  detail?: string
}

/**
 * Standard OpenAI-compatible model discovery helper.
 */
async function discoverOpenAiCompatibleModels(
  providerKey: AiProviderKey,
  endpointUrl: string,
  headers: Record<string, string>,
  curatedPresets: ModelPresetItem[],
  modelFilter?: (id: string) => boolean,
): Promise<DiscoveredModelSummary[]> {
  try {
    const res = await fetch(endpointUrl, {
      method: 'GET',
      headers: {
        ...headers,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(4000),
      redirect: 'manual',
    })

    if (!res.ok) {
      return curatedPresets.map((p) => ({
        id: p.id,
        name: p.label,
        providerKey,
        category: p.category === 'flagship' ? 'reasoning' : 'fast_lightweight',
      }))
    }

    const data = (await res.json().catch(() => null)) as {
      data?: Array<{ id?: string; name?: string; display_name?: string }>
      models?: Array<{ id?: string; name?: string; display_name?: string }>
    } | null

    const list = Array.isArray(data?.data) ? data!.data : Array.isArray(data?.models) ? data!.models : []
    const discovered: DiscoveredModelSummary[] = []

    for (const item of list) {
      if (item && typeof item === 'object') {
        const id = item.id || item.name || ''
        if (id && (!modelFilter || modelFilter(id))) {
          const name = item.display_name || item.name || id
          discovered.push({
            id,
            name,
            providerKey,
            category: id.includes('reason') || id.includes('r1') || id.includes('o1') ? 'reasoning' : 'fast_lightweight',
          })
        }
      }
    }

    if (discovered.length === 0) {
      return curatedPresets.map((p) => ({
        id: p.id,
        name: p.label,
        providerKey,
      }))
    }

    return discovered
  } catch {
    return curatedPresets.map((p) => ({
      id: p.id,
      name: p.label,
      providerKey,
    }))
  }
}

// ------------------------------------------------------------
// Adapter Implementations
// ------------------------------------------------------------

export const OPENAI_ADAPTER: AiProviderAdapter = {
  id: 'openai',
  displayName: 'OpenAI',
  defaultBaseUrl: 'https://api.openai.com/v1',
  supportsCustomBaseUrl: true,
  requiresApiKey: true,
  defaultModelId: 'gpt-4o',
  curatedPresets: AI_PROVIDER_MODEL_PRESETS.openai,
  getHeaders: (apiKey) => ({ Authorization: `Bearer ${apiKey.trim()}` }),
  getValidationUrl: (baseUrl) => `${baseUrl.replace(/\/+$/, '')}/models`,
  discoverModels: async (apiKey, baseUrl) => {
    if (!apiKey?.trim()) {
      return AI_PROVIDER_MODEL_PRESETS.openai.map((p) => ({
        id: p.id,
        name: p.label,
        providerKey: 'openai',
      }))
    }
    const cleanBase = (baseUrl?.trim() || OPENAI_ADAPTER.defaultBaseUrl).replace(/\/+$/, '')
    return discoverOpenAiCompatibleModels(
      'openai',
      `${cleanBase}/models`,
      OPENAI_ADAPTER.getHeaders(apiKey),
      AI_PROVIDER_MODEL_PRESETS.openai,
      (id) =>
        (id.startsWith('gpt-') ||
          id.startsWith('o1') ||
          id.startsWith('o3') ||
          id.startsWith('chatgpt') ||
          id.startsWith('ft:')) &&
        !id.includes('instruct') &&
        !id.includes('realtime'),
    )
  },
  generateChatCompletion: async (args) => generateOpenAi(args),
}

export const GROQ_ADAPTER: AiProviderAdapter = {
  id: 'groq',
  displayName: 'Groq',
  defaultBaseUrl: 'https://api.groq.com/openai/v1',
  supportsCustomBaseUrl: false,
  requiresApiKey: true,
  defaultModelId: AI_PROVIDER_DEFAULT_MODEL.groq || 'openai/gpt-oss-120b',
  curatedPresets: AI_PROVIDER_MODEL_PRESETS.groq,
  getHeaders: (apiKey) => ({ Authorization: `Bearer ${apiKey.trim()}` }),
  getValidationUrl: (baseUrl) => `${baseUrl.replace(/\/+$/, '')}/models`,
  discoverModels: async (apiKey, baseUrl) => {
    if (!apiKey?.trim()) {
      return AI_PROVIDER_MODEL_PRESETS.groq.map((p) => ({
        id: p.id,
        name: p.label,
        providerKey: 'groq',
      }))
    }
    const cleanBase = (baseUrl?.trim() || GROQ_ADAPTER.defaultBaseUrl).replace(/\/+$/, '')
    return discoverOpenAiCompatibleModels(
      'groq',
      `${cleanBase}/models`,
      GROQ_ADAPTER.getHeaders(apiKey),
      AI_PROVIDER_MODEL_PRESETS.groq,
      (id) => !id.includes('whisper') && !id.includes('guard'),
    )
  },
  generateChatCompletion: async (args) => {
    return generateOpenAiCompatible({
      ...args,
      baseUrl: args.baseUrl || GROQ_ADAPTER.defaultBaseUrl,
    })
  },
}

export const ANTHROPIC_ADAPTER: AiProviderAdapter = {
  id: 'anthropic',
  displayName: 'Anthropic',
  defaultBaseUrl: 'https://api.anthropic.com/v1',
  supportsCustomBaseUrl: false,
  requiresApiKey: true,
  defaultModelId: 'claude-3-5-sonnet-latest',
  curatedPresets: AI_PROVIDER_MODEL_PRESETS.anthropic,
  getHeaders: (apiKey) => ({
    'x-api-key': apiKey.trim(),
    'anthropic-version': '2023-06-01',
  }),
  getValidationUrl: (baseUrl) => `${baseUrl.replace(/\/+$/, '')}/models`,
  discoverModels: async (apiKey, baseUrl) => {
    if (!apiKey?.trim()) {
      return AI_PROVIDER_MODEL_PRESETS.anthropic.map((p) => ({
        id: p.id,
        name: p.label,
        providerKey: 'anthropic',
      }))
    }
    const cleanBase = (baseUrl?.trim() || ANTHROPIC_ADAPTER.defaultBaseUrl).replace(/\/+$/, '')
    return discoverOpenAiCompatibleModels(
      'anthropic',
      `${cleanBase}/models`,
      ANTHROPIC_ADAPTER.getHeaders(apiKey),
      AI_PROVIDER_MODEL_PRESETS.anthropic,
    )
  },
  generateChatCompletion: async (args) => generateAnthropic(args),
}

export const GEMINI_ADAPTER: AiProviderAdapter = {
  id: 'google_gemini',
  displayName: 'Google Gemini',
  defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
  supportsCustomBaseUrl: false,
  requiresApiKey: true,
  defaultModelId: 'gemini-2.0-flash',
  curatedPresets: GEMINI_CURATED_PRESETS,
  getHeaders: (apiKey) => ({ 'x-goog-api-key': apiKey.trim() }),
  getValidationUrl: (baseUrl) => `${baseUrl.replace(/\/+$/, '')}/models`,
  discoverModels: async (apiKey, baseUrl) => discoverGeminiModels(apiKey, baseUrl),
  generateChatCompletion: async (args) => generateGemini(args),
}

export const MISTRAL_ADAPTER: AiProviderAdapter = {
  id: 'mistral',
  displayName: 'Mistral AI',
  defaultBaseUrl: 'https://api.mistral.ai/v1',
  supportsCustomBaseUrl: false,
  requiresApiKey: true,
  defaultModelId: 'mistral-large-latest',
  curatedPresets: AI_PROVIDER_MODEL_PRESETS.mistral,
  getHeaders: (apiKey) => ({ Authorization: `Bearer ${apiKey.trim()}` }),
  getValidationUrl: (baseUrl) => `${baseUrl.replace(/\/+$/, '')}/models`,
  discoverModels: async (apiKey, baseUrl) => {
    if (!apiKey?.trim()) {
      return AI_PROVIDER_MODEL_PRESETS.mistral.map((p) => ({
        id: p.id,
        name: p.label,
        providerKey: 'mistral',
      }))
    }
    const cleanBase = (baseUrl?.trim() || MISTRAL_ADAPTER.defaultBaseUrl).replace(/\/+$/, '')
    return discoverOpenAiCompatibleModels(
      'mistral',
      `${cleanBase}/models`,
      MISTRAL_ADAPTER.getHeaders(apiKey),
      AI_PROVIDER_MODEL_PRESETS.mistral,
      (id) => !id.includes('embed'),
    )
  },
  generateChatCompletion: async (args) => {
    return generateOpenAiCompatible({
      ...args,
      baseUrl: args.baseUrl || MISTRAL_ADAPTER.defaultBaseUrl,
    })
  },
}

export const DEEPSEEK_ADAPTER: AiProviderAdapter = {
  id: 'deepseek',
  displayName: 'DeepSeek',
  defaultBaseUrl: 'https://api.deepseek.com',
  supportsCustomBaseUrl: false,
  requiresApiKey: true,
  defaultModelId: 'deepseek-chat',
  curatedPresets: AI_PROVIDER_MODEL_PRESETS.deepseek,
  getHeaders: (apiKey) => ({ Authorization: `Bearer ${apiKey.trim()}` }),
  getValidationUrl: (baseUrl) => `${baseUrl.replace(/\/+$/, '')}/models`,
  discoverModels: async (apiKey, baseUrl) => {
    if (!apiKey?.trim()) {
      return AI_PROVIDER_MODEL_PRESETS.deepseek.map((p) => ({
        id: p.id,
        name: p.label,
        providerKey: 'deepseek',
      }))
    }
    const cleanBase = (baseUrl?.trim() || DEEPSEEK_ADAPTER.defaultBaseUrl).replace(/\/+$/, '')
    return discoverOpenAiCompatibleModels(
      'deepseek',
      `${cleanBase}/models`,
      DEEPSEEK_ADAPTER.getHeaders(apiKey),
      AI_PROVIDER_MODEL_PRESETS.deepseek,
    )
  },
  generateChatCompletion: async (args) => {
    return generateOpenAiCompatible({
      ...args,
      baseUrl: args.baseUrl || DEEPSEEK_ADAPTER.defaultBaseUrl,
    })
  },
}

export const TOGETHER_ADAPTER: AiProviderAdapter = {
  id: 'together',
  displayName: 'Together AI',
  defaultBaseUrl: 'https://api.together.xyz/v1',
  supportsCustomBaseUrl: false,
  requiresApiKey: true,
  defaultModelId: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
  curatedPresets: AI_PROVIDER_MODEL_PRESETS.together,
  getHeaders: (apiKey) => ({ Authorization: `Bearer ${apiKey.trim()}` }),
  getValidationUrl: (baseUrl) => `${baseUrl.replace(/\/+$/, '')}/models`,
  discoverModels: async (apiKey, baseUrl) => {
    if (!apiKey?.trim()) {
      return AI_PROVIDER_MODEL_PRESETS.together.map((p) => ({
        id: p.id,
        name: p.label,
        providerKey: 'together',
      }))
    }
    const cleanBase = (baseUrl?.trim() || TOGETHER_ADAPTER.defaultBaseUrl).replace(/\/+$/, '')
    return discoverOpenAiCompatibleModels(
      'together',
      `${cleanBase}/models`,
      TOGETHER_ADAPTER.getHeaders(apiKey),
      AI_PROVIDER_MODEL_PRESETS.together,
    )
  },
  generateChatCompletion: async (args) => {
    return generateOpenAiCompatible({
      ...args,
      baseUrl: args.baseUrl || TOGETHER_ADAPTER.defaultBaseUrl,
    })
  },
}

export const XAI_ADAPTER: AiProviderAdapter = {
  id: 'xai',
  displayName: 'xAI (Grok)',
  defaultBaseUrl: 'https://api.x.ai/v1',
  supportsCustomBaseUrl: false,
  requiresApiKey: true,
  defaultModelId: AI_PROVIDER_DEFAULT_MODEL.xai || 'grok-2',
  curatedPresets: AI_PROVIDER_MODEL_PRESETS.xai || [],
  getHeaders: (apiKey) => ({ Authorization: `Bearer ${apiKey.trim()}` }),
  getValidationUrl: (baseUrl) => `${baseUrl.replace(/\/+$/, '')}/models`,
  discoverModels: async (apiKey, baseUrl) => {
    if (!apiKey?.trim()) {
      return (AI_PROVIDER_MODEL_PRESETS.xai || []).map((p) => ({
        id: p.id,
        name: p.label,
        providerKey: 'xai',
      }))
    }
    const cleanBase = (baseUrl?.trim() || XAI_ADAPTER.defaultBaseUrl).replace(/\/+$/, '')
    return discoverOpenAiCompatibleModels(
      'xai',
      `${cleanBase}/models`,
      XAI_ADAPTER.getHeaders(apiKey),
      AI_PROVIDER_MODEL_PRESETS.xai || [],
    )
  },
  generateChatCompletion: async (args) => {
    return generateOpenAiCompatible({
      ...args,
      baseUrl: args.baseUrl || XAI_ADAPTER.defaultBaseUrl,
    })
  },
}

export const OLLAMA_ADAPTER: AiProviderAdapter = {
  id: 'ollama',
  displayName: 'Ollama (Local / Self-hosted)',
  defaultBaseUrl: 'http://localhost:11434',
  supportsCustomBaseUrl: true,
  requiresApiKey: false,
  defaultModelId: 'llama3.2',
  curatedPresets: OLLAMA_CURATED_PRESETS,
  getHeaders: (apiKey): Record<string, string> =>
    apiKey?.trim() ? { Authorization: `Bearer ${apiKey.trim()}` } : {},
  getValidationUrl: (baseUrl) => `${baseUrl.replace(/\/+$/, '').replace(/\/api$/, '')}/api/tags`,
  discoverModels: async (_apiKey, baseUrl) => discoverOllamaModels(_apiKey, baseUrl),
  generateChatCompletion: async (args) => generateOllama(args),
}

export const OPENAI_COMPATIBLE_ADAPTER: AiProviderAdapter = {
  id: 'openai_compatible',
  displayName: 'OpenAI-Compatible API',
  defaultBaseUrl: '',
  supportsCustomBaseUrl: true,
  requiresApiKey: true,
  defaultModelId: '',
  curatedPresets: [],
  getHeaders: (apiKey) => ({ Authorization: `Bearer ${apiKey.trim()}` }),
  getValidationUrl: (baseUrl) => `${baseUrl.replace(/\/+$/, '')}/models`,
  discoverModels: async (apiKey, baseUrl) => {
    if (!baseUrl?.trim()) return []
    return discoverOpenAiCompatibleModels(
      'openai_compatible' as unknown as AiProviderKey,
      `${baseUrl.replace(/\/+$/, '')}/models`,
      apiKey ? OPENAI_COMPATIBLE_ADAPTER.getHeaders(apiKey) : {},
      [],
    )
  },
  generateChatCompletion: async (args) => generateOpenAiCompatible(args),
}

export const ADAPTER_REGISTRY: Record<AiProvider, AiProviderAdapter> = {
  openai: OPENAI_ADAPTER,
  groq: GROQ_ADAPTER,
  anthropic: ANTHROPIC_ADAPTER,
  google_gemini: GEMINI_ADAPTER,
  xai: XAI_ADAPTER,
  mistral: MISTRAL_ADAPTER,
  deepseek: DEEPSEEK_ADAPTER,
  together: TOGETHER_ADAPTER,
  ollama: OLLAMA_ADAPTER,
  openai_compatible: OPENAI_COMPATIBLE_ADAPTER,
}

export function getProviderAdapter(provider: AiProvider): AiProviderAdapter {
  const adapter = ADAPTER_REGISTRY[provider]
  if (!adapter) {
    throw new Error(`Unsupported AI provider: ${provider}`)
  }
  return adapter
}
