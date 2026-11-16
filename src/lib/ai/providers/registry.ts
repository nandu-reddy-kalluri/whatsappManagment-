import type { AiProviderKey, ProviderMetadata } from '../types'
import { isDeliverableUrl } from '@/lib/webhooks/ssrf'

export interface ProviderValidationResult {
  valid: boolean
  authFailed?: boolean
  error?: string
  latencyMs?: number
  detail?: string
}

export interface ProviderConfigDefinition extends ProviderMetadata {
  getValidationUrl: (baseUrl: string) => string
  getHeaders: (apiKey: string) => Record<string, string>
}

const DEFAULT_TIMEOUT_MS = 4000

export const PROVIDER_REGISTRY: Record<AiProviderKey, ProviderConfigDefinition> = {
  openai: {
    key: 'openai',
    displayName: 'OpenAI',
    defaultBaseUrl: 'https://api.openai.com/v1',
    requiresKey: true,
    supportsCustomBaseUrl: true,
    description: 'GPT-4o, o1, o3-mini models via OpenAI official API',
    getValidationUrl: (baseUrl) => `${baseUrl.replace(/\/+$/, '')}/models`,
    getHeaders: (apiKey) => ({
      Authorization: `Bearer ${apiKey}`,
    }),
  },
  anthropic: {
    key: 'anthropic',
    displayName: 'Anthropic',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    requiresKey: true,
    supportsCustomBaseUrl: false,
    description: 'Claude 3.5 Sonnet, Claude 3.5 Haiku, Claude 3 Opus via Anthropic API',
    getValidationUrl: (baseUrl) => `${baseUrl.replace(/\/+$/, '')}/models`,
    getHeaders: (apiKey) => ({
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    }),
  },
  google_gemini: {
    key: 'google_gemini',
    displayName: 'Google Gemini',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    requiresKey: true,
    supportsCustomBaseUrl: false,
    description: 'Gemini 2.0 Flash, Gemini 1.5 Pro via Google Generative Language API',
    getValidationUrl: (baseUrl) => `${baseUrl.replace(/\/+$/, '')}/models`,
    // STRICT SECURITY: Must authenticate via x-goog-api-key header only.
    // NEVER pass key in URL or query parameter.
    getHeaders: (apiKey) => ({
      'x-goog-api-key': apiKey,
    }),
  },
  xai: {
    key: 'xai',
    displayName: 'xAI (Grok)',
    defaultBaseUrl: 'https://api.x.ai/v1',
    requiresKey: true,
    supportsCustomBaseUrl: false,
    description: 'Grok 2, Grok 2 Vision, Grok Beta models via xAI official API',
    getValidationUrl: (baseUrl) => `${baseUrl.replace(/\/+$/, '')}/models`,
    getHeaders: (apiKey) => ({
      Authorization: `Bearer ${apiKey}`,
    }),
  },
  deepseek: {
    key: 'deepseek',
    displayName: 'DeepSeek',
    defaultBaseUrl: 'https://api.deepseek.com',
    requiresKey: true,
    supportsCustomBaseUrl: false,
    description: 'DeepSeek V3, DeepSeek R1 via DeepSeek OpenAI-compatible API',
    getValidationUrl: (baseUrl) => `${baseUrl.replace(/\/+$/, '')}/models`,
    getHeaders: (apiKey) => ({
      Authorization: `Bearer ${apiKey}`,
    }),
  },
  mistral: {
    key: 'mistral',
    displayName: 'Mistral AI',
    defaultBaseUrl: 'https://api.mistral.ai/v1',
    requiresKey: true,
    supportsCustomBaseUrl: false,
    description: 'Mistral Large 2, Mistral Small via Mistral API',
    getValidationUrl: (baseUrl) => `${baseUrl.replace(/\/+$/, '')}/models`,
    getHeaders: (apiKey) => ({
      Authorization: `Bearer ${apiKey}`,
    }),
  },
  groq: {
    key: 'groq',
    displayName: 'Groq',
    defaultBaseUrl: 'https://api.groq.com/openai/v1',
    requiresKey: true,
    supportsCustomBaseUrl: false,
    description: 'Llama 3.3 70B, Mixtral 8x7B at ultra-low latency via Groq LPU',
    getValidationUrl: (baseUrl) => `${baseUrl.replace(/\/+$/, '')}/models`,
    getHeaders: (apiKey) => ({
      Authorization: `Bearer ${apiKey}`,
    }),
  },
  together: {
    key: 'together',
    displayName: 'Together AI',
    defaultBaseUrl: 'https://api.together.xyz/v1',
    requiresKey: true,
    supportsCustomBaseUrl: false,
    description: 'Open-source models hosted on Together AI Cloud',
    getValidationUrl: (baseUrl) => `${baseUrl.replace(/\/+$/, '')}/models`,
    getHeaders: (apiKey) => ({
      Authorization: `Bearer ${apiKey}`,
    }),
  },
  ollama: {
    key: 'ollama',
    displayName: 'Ollama (Local)',
    defaultBaseUrl: 'http://localhost:11434/api',
    requiresKey: false,
    supportsCustomBaseUrl: true,
    description: 'Self-hosted local models running via Ollama daemon',
    getValidationUrl: (baseUrl) => `${baseUrl.replace(/\/+$/, '')}/tags`,
    getHeaders: () => ({}),
  },
}

/**
 * Masks an API key for safe display, preserving the prefix and last 4 characters.
 * Example: "sk-proj-1234567890abcdef" -> "sk-...cdef"
 * Never leaks the middle secret tokens.
 */
export function maskApiKey(key: string): string {
  const trimmed = key.trim()
  if (!trimmed) return ''
  if (trimmed.length <= 8) return '••••••••'

  if (trimmed.startsWith('sk-')) {
    return `sk-...${trimmed.slice(-4)}`
  }

  const prefix = trimmed.slice(0, 3)
  const suffix = trimmed.slice(-4)
  return `${prefix}...${suffix}`
}

function getOperatorAllowedPrivateHosts(): string[] {
  return (process.env.AI_PROVIDER_ALLOWED_PRIVATE_HOSTS ?? '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean)
}

/**
 * Validates a base URL against SSRF and protocol requirements.
 */
export async function validateProviderBaseUrl(
  providerKey: AiProviderKey,
  rawBaseUrl: string,
): Promise<{ valid: boolean; error?: string }> {
  const trimmed = rawBaseUrl.trim()
  if (!trimmed) {
    return { valid: false, error: 'Base URL cannot be empty' }
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return { valid: false, error: 'Malformed base URL' }
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { valid: false, error: 'Base URL must use http: or https: scheme' }
  }

  if (parsed.username || parsed.password) {
    return { valid: false, error: 'Credentials in base URL are prohibited' }
  }

  if (parsed.search || parsed.hash) {
    return { valid: false, error: 'Query parameters and fragments in base URL are prohibited' }
  }

  const host = parsed.hostname.toLowerCase()
  const operatorHosts = getOperatorAllowedPrivateHosts()

  if (providerKey === 'ollama') {
    // Ollama is intended for local daemon or private container setups.
    // Allow loopback (localhost, 127.0.0.1, ::1) or operator-specified hosts.
    const isLoopback = host === 'localhost' || host === '127.0.0.1' || host === '::1'
    const isOperatorAllowed = operatorHosts.includes(host)

    if (isLoopback || isOperatorAllowed) {
      return { valid: true }
    }

    // For any non-loopback host, verify it's deliverable and not cloud metadata
    const isDeliverable = await isDeliverableUrl(trimmed, {
      allowPrivateHosts: operatorHosts,
    })
    if (!isDeliverable) {
      return {
        valid: false,
        error:
          'Base URL points to an unapproved private network or reserved cloud metadata destination (SSRF protection).',
      }
    }
    return { valid: true }
  }

  // For external SaaS providers (OpenAI, Anthropic, Gemini, Groq, etc.):
  // HTTPS is strictly required.
  if (parsed.protocol !== 'https:' && process.env.NODE_ENV !== 'test') {
    return { valid: false, error: 'HTTPS is required for external AI provider base URLs' }
  }

  // SSRF guard: ensure destination is publicly deliverable and not internal metadata
  const isDeliverable = await isDeliverableUrl(trimmed, {
    allowPrivateHosts: operatorHosts,
  })

  if (!isDeliverable) {
    return {
      valid: false,
      error:
        'Base URL points to a private network or reserved cloud metadata destination (SSRF protection)',
    }
  }

  return { valid: true }
}

/**
 * Validates provider credentials using a zero-generation-token metadata ping (GET /models or /tags).
 * Bounded by a 4000ms timeout.
 * Distinguishes authentication failures (401/403) from network/timeout/outage errors.
 */
export async function validateProviderCredentials(
  providerKey: AiProviderKey,
  apiKey: string,
  baseUrl?: string | null,
): Promise<ProviderValidationResult> {
  const providerDef = PROVIDER_REGISTRY[providerKey]
  if (!providerDef) {
    return { valid: false, authFailed: false, error: `Unsupported provider: ${providerKey}` }
  }

  const trimmedKey = apiKey.trim()
  if (providerDef.requiresKey && !trimmedKey) {
    return { valid: false, authFailed: true, error: 'API key is required' }
  }

  const effectiveBaseUrl = (baseUrl && baseUrl.trim()) || providerDef.defaultBaseUrl
  if (!effectiveBaseUrl) {
    return { valid: false, authFailed: false, error: 'Base URL is required' }
  }

  // SSRF and Destination Validation
  const urlCheck = await validateProviderBaseUrl(providerKey, effectiveBaseUrl)
  if (!urlCheck.valid) {
    return { valid: false, authFailed: false, error: urlCheck.error }
  }

  const validationUrl = providerDef.getValidationUrl(effectiveBaseUrl)
  const headers = providerDef.getHeaders(trimmedKey)

  const startTime = Date.now()
  try {
    const signal = AbortSignal.timeout(DEFAULT_TIMEOUT_MS)
    const response = await fetch(validationUrl, {
      method: 'GET',
      headers,
      signal,
      redirect: 'manual', // Prohibit redirect following to prevent 3xx SSRF bounce
    })

    const latencyMs = Date.now() - startTime

    if (response.status >= 300 && response.status < 400) {
      return {
        valid: false,
        authFailed: false,
        latencyMs,
        error: 'Redirects are prohibited during provider validation for security (SSRF prevention)',
      }
    }

    if (response.ok) {
      return { valid: true, latencyMs }
    }

    // Genuine authentication failure: only HTTP 401 or 403 indicate bad credentials
    if (response.status === 401 || response.status === 403) {
      return {
        valid: false,
        authFailed: true,
        latencyMs,
        error: `Authentication failed (${response.status}): Invalid API key or unauthorized access`,
      }
    }

    // Rate limits (429) or Provider Outages / Server Errors (5xx) are NOT credential invalidations
    if (response.status === 429) {
      return {
        valid: false,
        authFailed: false,
        latencyMs,
        error: 'Provider rate limit exceeded (HTTP 429). The credentials may be valid; please retry shortly.',
      }
    }

    if (response.status >= 500) {
      return {
        valid: false,
        authFailed: false,
        latencyMs,
        error: `Provider service temporary error (${response.status}). Credentials were not marked invalid.`,
      }
    }

    return {
      valid: false,
      authFailed: false,
      latencyMs,
      error: `Provider verification failed with HTTP status ${response.status}`,
    }
  } catch (err: unknown) {
    const latencyMs = Date.now() - startTime
    if (err instanceof Error) {
      if (err.name === 'TimeoutError' || err.message?.includes('timeout')) {
        return {
          valid: false,
          authFailed: false,
          latencyMs,
          error: `Connection verification timed out (${DEFAULT_TIMEOUT_MS}ms limit). Provider may be slow or unreachable.`,
        }
      }
      return {
        valid: false,
        authFailed: false,
        latencyMs,
        error: `Connection failed: ${err.message}`,
      }
    }
    return {
      valid: false,
      authFailed: false,
      latencyMs,
      error: 'Connection verification failed with an unknown error',
    }
  }
}
