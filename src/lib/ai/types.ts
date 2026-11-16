// ============================================================
// Shared types for the AI reply assistant and Multi-Provider Hub.
//
// Provider-agnostic surface so the inbox draft route, auto-reply bot,
// Model Catalog, and Model Playground can execute models across
// 8 distinct providers without hardcoding provider logic.
// ============================================================

export type AiProviderKey =
  | 'openai'
  | 'anthropic'
  | 'google_gemini'
  | 'xai'
  | 'deepseek'
  | 'mistral'
  | 'groq'
  | 'together'
  | 'ollama'

export type AiProvider = AiProviderKey | 'openai_compatible'

export type ProviderCredentialStatus = 'active' | 'revoked' | 'invalid'

export interface ProviderConnection {
  id: string
  accountId: string
  providerKey: AiProviderKey
  displayName: string
  baseUrl: string | null
  isEnabled: boolean
  isDefault: boolean
  keyHint?: string
  status?: ProviderCredentialStatus
  lastValidatedAt?: string | null
  createdAt?: string
  updatedAt?: string
}

export interface ProviderMetadata {
  key: AiProviderKey
  displayName: string
  defaultBaseUrl: string | null
  requiresKey: boolean
  supportsCustomBaseUrl: boolean
  description: string
}

/**
 * Account AI setup, decrypted and ready to use. Produced by
 * `loadAiConfig` — `apiKey` is the plaintext BYO provider key
 * (stored AES-256-GCM-encrypted at rest).
 */
export interface AiConfig {
  provider: AiProvider
  model: string
  /** Base URL for OpenAI-compatible providers; null for native providers. */
  baseUrl: string | null
  apiKey: string
  systemPrompt: string | null
  isActive: boolean
  autoReplyEnabled: boolean
  autoReplyMaxPerConversation: number
  /** Where auto-reply hands a conversation off when the model bails: an
   *  agent's `auth.users.id`, or null to leave it unassigned (drop into
   *  the shared queue). */
  handoffAgentId: string | null
  /** Optional OpenAI-compatible key for embeddings. When set, the
   *  knowledge base is embedded and semantic retrieval turns on; when
   *  null, retrieval falls back to lexical full-text search. */
  embeddingsApiKey: string | null
}

/** A single conversation turn in the shape all providers accept. */
export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
}

/**
 * Token counts for one provider call, normalized across providers.
 * Null when the provider didn't return usage. Logged to `ai_usage_log`.
 */
export interface AiUsage {
  promptTokens: number
  completionTokens: number
  totalTokens: number
}

/** Raw text + usage a provider adapter returns before handoff parsing. */
export interface ProviderResult {
  text: string
  usage: AiUsage | null
}

/** Outcome of a generation call. */
export interface GenerateResult {
  /** The reply text, with any handoff sentinel stripped. */
  text: string
  /** True when the model asked to hand off to a human (auto-reply mode). */
  handoff: boolean
  /** Provider token usage for this call, or null when unavailable. */
  usage: AiUsage | null
}

/**
 * Typed error for every AI failure mode. `status` maps cleanly to an
 * HTTP response in the draft route; `code` lets the UI/tests branch
 * (invalid_key vs rate_limited vs timeout, etc.).
 */
export class AiError extends Error {
  readonly code: string
  readonly status: number
  constructor(message: string, opts: { code?: string; status?: number } = {}) {
    super(message)
    this.name = 'AiError'
    this.code = opts.code ?? 'ai_error'
    this.status = opts.status ?? 502
  }
}
