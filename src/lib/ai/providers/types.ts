// ============================================================
// Centralized AI Provider Architecture — Types & Contracts
// ============================================================

import type { AiProvider, ChatMessage, ProviderResult } from '../types'
import type { ModelPresetItem } from '../defaults'
import type { DiscoveredModelSummary } from '../models/catalog'

export interface ProviderGenerateArgs {
  apiKey: string
  model: string
  systemPrompt: string
  messages: ChatMessage[]
  timeoutMs: number
  baseUrl?: string | null
  temperature?: number
  maxTokens?: number
}

export interface AiProviderAdapter {
  readonly id: AiProvider
  readonly displayName: string
  readonly defaultBaseUrl: string
  readonly supportsCustomBaseUrl: boolean
  readonly requiresApiKey: boolean
  readonly defaultModelId: string
  readonly curatedPresets: ModelPresetItem[]

  // Authentication & Request Headers
  getHeaders(apiKey: string, extraHeaders?: Record<string, string>): Record<string, string>

  // Validation URL for zero-token ping
  getValidationUrl(baseUrl: string): string

  // Dynamic live model discovery
  discoverModels(apiKey?: string, baseUrl?: string | null): Promise<DiscoveredModelSummary[]>

  // Chat completion execution
  generateChatCompletion(args: ProviderGenerateArgs): Promise<ProviderResult>
}
