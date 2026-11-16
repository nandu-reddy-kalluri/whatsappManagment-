// ============================================================
// Central Agent Runtime — Unified Multi-Provider Client
//
// Dispatches model invocations across all 8 supported AI providers:
// 1. OpenAI (Official)
// 2. Anthropic (Messages API)
// 3. Google Gemini (Generative Language API)
// 4. DeepSeek (OpenAI-compatible)
// 5. Mistral AI (OpenAI-compatible)
// 6. Groq (Ultra-low latency LPU)
// 7. Together AI (Open-source Cloud)
// 8. Ollama (Self-hosted Local Inference)
//
// Key Guarantees:
// - Provider Credential Shielding: In-memory use only; scrubbed from errors.
// - Strict Header Authentication: Gemini keys only sent via x-goog-api-key header.
// - Standardized Error Normalization:
//     401/403 -> ProviderAuthenticationError
//     429     -> ProviderRateLimitError
//     5xx/net -> ProviderOutageError
// - Normalized Token Usage: { promptTokens, completionTokens, totalTokens }
// - Strict 15,000ms Default Timeout with AbortSignal support.
// ============================================================

import type { AiProviderKey } from '../types'
import type { AgentVersion, AgentToolConfig } from '../agents/types'
import { PROVIDER_REGISTRY } from '../providers/registry'
import {
  type ConversationTurnMessage,
  type StandardToolName,
  RuntimeError,
} from './types'
import {
  toOpenAiTools,
  toAnthropicTools,
  toGeminiTools,
} from './tools/schemas'

// ------------------------------------------------------------
// Domain Types & Contracts
// ------------------------------------------------------------

export interface ModelInvocationArgs {
  providerKey: AiProviderKey
  modelId: string
  apiKey: string
  baseUrl?: string
  systemPrompt: string
  messages: ConversationTurnMessage[]
  tools?: StandardToolName[]
  agentVersion?: AgentVersion
  temperature?: number
  maxTokens?: number
  timeoutMs?: number
  signal?: AbortSignal
  onToken?: (token: string) => void
}

export interface ModelInvocationResult {
  text: string
  toolCalls: { id: string; name: string; arguments: Record<string, unknown> }[]
  usage: { promptTokens: number; completionTokens: number; totalTokens: number }
  finishReason: 'stop' | 'tool_calls' | 'length' | 'content_filter' | 'timeout'
  latencyMs: number
}

// ------------------------------------------------------------
// Normalized Provider Errors
// ------------------------------------------------------------

export class ProviderAuthenticationError extends RuntimeError {
  providerKey: AiProviderKey
  constructor(providerKey: AiProviderKey, message?: string) {
    super(
      message ||
        `Authentication failed for provider "${providerKey}": invalid or expired credentials`,
      'provider_authentication_failed',
      401,
    )
    this.name = 'ProviderAuthenticationError'
    this.providerKey = providerKey
  }
}

export class ProviderRateLimitError extends RuntimeError {
  providerKey: AiProviderKey
  constructor(providerKey: AiProviderKey, message?: string) {
    super(
      message || `Rate limit exceeded for provider "${providerKey}"`,
      'provider_rate_limited',
      429,
    )
    this.name = 'ProviderRateLimitError'
    this.providerKey = providerKey
  }
}

export class ProviderOutageError extends RuntimeError {
  providerKey: AiProviderKey
  constructor(providerKey: AiProviderKey, message?: string, status = 502) {
    super(
      message || `Provider "${providerKey}" experienced a temporary outage or network failure`,
      'provider_outage',
      status,
    )
    this.name = 'ProviderOutageError'
    this.providerKey = providerKey
  }
}

// ------------------------------------------------------------
// Internal Helpers
// ------------------------------------------------------------

/**
 * Scrubs API keys, bearer tokens, and secrets from error strings to prevent leakage.
 */
function scrubSecrets(input: string): string {
  if (!input) return ''
  return input
    .replace(/sk-[a-zA-Z0-9_-]{10,}/g, '[REDACTED_API_KEY]')
    .replace(/sk-ant-[a-zA-Z0-9_-]{10,}/g, '[REDACTED_API_KEY]')
    .replace(/AIza[0-9A-Za-z-_]{20,}/g, '[REDACTED_API_KEY]')
    .replace(/gsk_[a-zA-Z0-9_-]{10,}/g, '[REDACTED_API_KEY]')
    .replace(/Bearer\s+[a-zA-Z0-9_\-.]{10,}/gi, 'Bearer [REDACTED_TOKEN]')
}

/**
 * Strips provider prefix from model ID if present (e.g. "openai:gpt-4o" -> "gpt-4o").
 */
function normalizeModelId(modelId: string, providerKey: AiProviderKey): string {
  const trimmed = modelId.trim()
  const prefix = `${providerKey}:`
  if (trimmed.toLowerCase().startsWith(prefix.toLowerCase())) {
    return trimmed.slice(prefix.length).trim()
  }
  return trimmed
}

/**
 * Resolves tool configurations from explicit tool names or agent version snapshot.
 */
function resolveToolConfigs(
  tools?: StandardToolName[],
  agentVersion?: AgentVersion,
): AgentToolConfig[] {
  if (agentVersion?.toolsConfig && agentVersion.toolsConfig.length > 0) {
    if (tools && tools.length > 0) {
      const allowed = new Set(tools)
      return agentVersion.toolsConfig.filter(
        (t) => t.enabled && allowed.has(t.id as StandardToolName),
      )
    }
    return agentVersion.toolsConfig.filter((t) => t.enabled)
  }

  if (tools && tools.length > 0) {
    return tools.map((name) => ({
      id: name,
      name,
      type: 'system',
      description: '',
      enabled: true,
      parametersSchema: {},
    }))
  }

  return []
}

// ------------------------------------------------------------
// Main Model Invocation Engine
// ------------------------------------------------------------

/**
 * Dispatches an AI turn invocation to the target provider adapter.
 * Handles request mapping, tool schema transformation, timeout enforcement,
 * and error/telemetry normalization.
 */
export async function invokeModelProvider(
  args: ModelInvocationArgs,
): Promise<ModelInvocationResult> {
  const { providerKey, apiKey } = args
  const providerDef = PROVIDER_REGISTRY[providerKey]

  if (!providerDef) {
    throw new RuntimeError(
      `Unsupported AI provider: "${providerKey}"`,
      'unsupported_provider',
      400,
    )
  }

  // Validate API key requirement
  if (providerDef.requiresKey && (!apiKey || !apiKey.trim())) {
    throw new ProviderAuthenticationError(
      providerKey,
      `API key is required for provider "${providerKey}"`,
    )
  }

  const effectiveBaseUrl = (args.baseUrl && args.baseUrl.trim()) || providerDef.defaultBaseUrl || ''
  if (!effectiveBaseUrl) {
    throw new RuntimeError(
      `Base URL is required for provider "${providerKey}"`,
      'missing_base_url',
      400,
    )
  }

  const timeoutMs = args.timeoutMs ?? 15000
  const controller = new AbortController()
  let timedOut = false

  const timer = setTimeout(() => {
    timedOut = true
    controller.abort(new DOMException(`Request timed out after ${timeoutMs}ms`, 'TimeoutError'))
  }, timeoutMs)

  if (args.signal) {
    if (args.signal.aborted) {
      clearTimeout(timer)
      controller.abort(args.signal.reason)
    } else {
      args.signal.addEventListener(
        'abort',
        () => {
          clearTimeout(timer)
          controller.abort(args.signal?.reason)
        },
        { once: true },
      )
    }
  }

  const startTime = Date.now()
  const toolConfigs = resolveToolConfigs(args.tools, args.agentVersion)

  try {
    switch (providerKey) {
      case 'anthropic':
        return await invokeAnthropic(
          args,
          effectiveBaseUrl,
          toolConfigs,
          controller.signal,
          startTime,
        )

      case 'google_gemini':
        return await invokeGoogleGemini(
          args,
          effectiveBaseUrl,
          toolConfigs,
          controller.signal,
          startTime,
        )

      case 'ollama':
        return await invokeOllama(
          args,
          effectiveBaseUrl,
          toolConfigs,
          controller.signal,
          startTime,
        )

      case 'openai':
      case 'deepseek':
      case 'mistral':
      case 'groq':
      case 'together':
      default:
        return await invokeOpenAiCompatible(
          args,
          effectiveBaseUrl,
          toolConfigs,
          controller.signal,
          startTime,
        )
    }
  } catch (err: unknown) {
    if (
      err instanceof ProviderAuthenticationError ||
      err instanceof ProviderRateLimitError ||
      err instanceof ProviderOutageError ||
      err instanceof RuntimeError
    ) {
      throw err
    }

    if (
      timedOut ||
      (err instanceof Error &&
        (err.name === 'TimeoutError' || (err.name === 'AbortError' && timedOut)))
    ) {
      throw new ProviderOutageError(
        providerKey,
        `Provider call timed out after ${timeoutMs}ms`,
        504,
      )
    }

    const message = scrubSecrets(err instanceof Error ? err.message : String(err))
    throw new ProviderOutageError(
      providerKey,
      `Provider network communication failure: ${message}`,
      502,
    )
  } finally {
    clearTimeout(timer)
  }
}

// ------------------------------------------------------------
// Adapter 1: OpenAI & OpenAI-Compatible
// (OpenAI, DeepSeek, Mistral, Groq, Together)
// ------------------------------------------------------------

async function invokeOpenAiCompatible(
  args: ModelInvocationArgs,
  baseUrl: string,
  toolConfigs: AgentToolConfig[],
  signal: AbortSignal,
  startTime: number,
): Promise<ModelInvocationResult> {
  const cleanBase = baseUrl.replace(/\/+$/, '')
  const endpoint = cleanBase.endsWith('/chat/completions')
    ? cleanBase
    : `${cleanBase}/chat/completions`

  const model = normalizeModelId(args.modelId, args.providerKey)
  const openAiTools = toOpenAiTools(toolConfigs)

  const messagesPayload: Record<string, unknown>[] = [
    { role: 'system', content: args.systemPrompt },
    ...args.messages.map((m) => {
      if (m.role === 'tool') {
        return {
          role: 'tool',
          tool_call_id: m.toolCallId || 'call_default',
          content: m.content,
        }
      }
      if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
        return {
          role: 'assistant',
          content: m.content || null,
          tool_calls: m.toolCalls.map((tc) => ({
            id: tc.id,
            type: 'function',
            function: {
              name: tc.name,
              arguments:
                typeof tc.arguments === 'string'
                  ? tc.arguments
                  : JSON.stringify(tc.arguments || {}),
            },
          })),
        }
      }
      return {
        role: m.role,
        content: m.content,
      }
    }),
  ]

  const body: Record<string, unknown> = {
    model,
    messages: messagesPayload,
  }

  if (args.temperature !== undefined) body.temperature = args.temperature
  if (args.maxTokens !== undefined) body.max_tokens = args.maxTokens
  if (openAiTools.length > 0) {
    body.tools = openAiTools
  }

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${args.apiKey.trim()}`,
    },
    body: JSON.stringify(body),
    signal,
  })

  if (!response.ok) {
    await handleFailedResponse(response, args.providerKey)
  }

  const data = (await response.json()) as {
    choices?: {
      message?: {
        content?: string | null
        tool_calls?: Array<{
          id?: string
          function?: { name?: string; arguments?: string | Record<string, unknown> }
        }>
      }
      finish_reason?: string
    }[]
    usage?: {
      prompt_tokens?: number
      completion_tokens?: number
      total_tokens?: number
    }
  }

  const choice = data.choices?.[0]
  const text = choice?.message?.content || ''

  const toolCalls = (choice?.message?.tool_calls || []).map((tc, idx) => {
    let callArgs: Record<string, unknown> = {}
    if (typeof tc.function?.arguments === 'string') {
      try {
        callArgs = JSON.parse(tc.function.arguments)
      } catch {
        callArgs = { raw: tc.function.arguments }
      }
    } else if (
      typeof tc.function?.arguments === 'object' &&
      tc.function?.arguments !== null
    ) {
      callArgs = tc.function.arguments
    }

    return {
      id: tc.id || `call_${idx}_${Date.now()}`,
      name: tc.function?.name || '',
      arguments: callArgs,
    }
  })

  let finishReason: ModelInvocationResult['finishReason'] = 'stop'
  if (toolCalls.length > 0) {
    finishReason = 'tool_calls'
  } else {
    const rawReason = choice?.finish_reason
    if (rawReason === 'tool_calls' || rawReason === 'function_call') {
      finishReason = 'tool_calls'
    } else if (rawReason === 'length') {
      finishReason = 'length'
    } else if (rawReason === 'content_filter') {
      finishReason = 'content_filter'
    } else if (rawReason === 'timeout') {
      finishReason = 'timeout'
    } else {
      finishReason = 'stop'
    }
  }

  const promptTokens = data.usage?.prompt_tokens ?? 0
  const completionTokens = data.usage?.completion_tokens ?? 0
  const totalTokens = data.usage?.total_tokens ?? promptTokens + completionTokens

  return {
    text,
    toolCalls,
    usage: {
      promptTokens,
      completionTokens,
      totalTokens,
    },
    finishReason,
    latencyMs: Date.now() - startTime,
  }
}

// ------------------------------------------------------------
// Adapter 2: Ollama (Local Daemon)
// ------------------------------------------------------------

async function invokeOllama(
  args: ModelInvocationArgs,
  baseUrl: string,
  toolConfigs: AgentToolConfig[],
  signal: AbortSignal,
  startTime: number,
): Promise<ModelInvocationResult> {
  const cleanBase = baseUrl.replace(/\/+$/, '')
  const endpoint = cleanBase.endsWith('/chat') ? cleanBase : `${cleanBase}/chat`

  const model = normalizeModelId(args.modelId, 'ollama')
  const openAiTools = toOpenAiTools(toolConfigs)

  const messagesPayload = [
    { role: 'system', content: args.systemPrompt },
    ...args.messages.map((m) => ({
      role: m.role,
      content: m.content,
    })),
  ]

  const options: Record<string, unknown> = {}
  if (args.temperature !== undefined) options.temperature = args.temperature
  if (args.maxTokens !== undefined) options.num_predict = args.maxTokens

  const body: Record<string, unknown> = {
    model,
    messages: messagesPayload,
    stream: false,
    options,
  }

  if (openAiTools.length > 0) {
    body.tools = openAiTools
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  }
  if (args.apiKey && args.apiKey.trim()) {
    headers.Authorization = `Bearer ${args.apiKey.trim()}`
  }

  const response = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal,
  })

  if (!response.ok) {
    await handleFailedResponse(response, 'ollama')
  }

  const data = (await response.json()) as {
    message?: {
      content?: string
      tool_calls?: Array<{
        id?: string
        function?: { name?: string; arguments?: string | Record<string, unknown> }
      }>
    }
    choices?: {
      message?: {
        content?: string
        tool_calls?: Array<{
          id?: string
          function?: { name?: string; arguments?: string | Record<string, unknown> }
        }>
      }
      finish_reason?: string
    }[]
    done_reason?: string
    prompt_eval_count?: number
    eval_count?: number
    usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number }
  }

  const msg = data.message || data.choices?.[0]?.message
  const text = msg?.content || ''

  const toolCalls = (msg?.tool_calls || []).map((tc, idx) => {
    let callArgs: Record<string, unknown> = {}
    if (typeof tc.function?.arguments === 'string') {
      try {
        callArgs = JSON.parse(tc.function.arguments)
      } catch {
        callArgs = { raw: tc.function.arguments }
      }
    } else if (
      typeof tc.function?.arguments === 'object' &&
      tc.function?.arguments !== null
    ) {
      callArgs = tc.function.arguments
    }

    return {
      id: tc.id || `call_ollama_${idx}_${Date.now()}`,
      name: tc.function?.name || '',
      arguments: callArgs,
    }
  })

  let finishReason: ModelInvocationResult['finishReason'] = 'stop'
  if (toolCalls.length > 0) {
    finishReason = 'tool_calls'
  } else {
    const rawReason = data.done_reason || data.choices?.[0]?.finish_reason
    if (rawReason === 'length') {
      finishReason = 'length'
    } else if (rawReason === 'content_filter') {
      finishReason = 'content_filter'
    } else if (rawReason === 'timeout') {
      finishReason = 'timeout'
    } else {
      finishReason = 'stop'
    }
  }

  const promptTokens = data.prompt_eval_count ?? data.usage?.prompt_tokens ?? 0
  const completionTokens = data.eval_count ?? data.usage?.completion_tokens ?? 0
  const totalTokens = promptTokens + completionTokens

  return {
    text,
    toolCalls,
    usage: {
      promptTokens,
      completionTokens,
      totalTokens,
    },
    finishReason,
    latencyMs: Date.now() - startTime,
  }
}

// ------------------------------------------------------------
// Adapter 3: Anthropic (Messages API)
// ------------------------------------------------------------

async function invokeAnthropic(
  args: ModelInvocationArgs,
  baseUrl: string,
  toolConfigs: AgentToolConfig[],
  signal: AbortSignal,
  startTime: number,
): Promise<ModelInvocationResult> {
  const cleanBase = baseUrl.replace(/\/+$/, '')
  const endpoint = cleanBase.endsWith('/messages') ? cleanBase : `${cleanBase}/messages`

  const model = normalizeModelId(args.modelId, 'anthropic')
  const anthropicTools = toAnthropicTools(toolConfigs)

  let effectiveSystemPrompt = args.systemPrompt
  const rawTurns: { role: 'user' | 'assistant'; content: string }[] = []

  for (const m of args.messages) {
    if (m.role === 'system') {
      effectiveSystemPrompt += `\n\n${m.content}`
    } else if (m.role === 'tool') {
      rawTurns.push({
        role: 'user',
        content: `[Tool Result: ${m.content}]`,
      })
    } else {
      rawTurns.push({
        role: m.role,
        content: m.content,
      })
    }
  }

  // Merge consecutive turns with identical roles (Anthropic requires strict alternation)
  const merged: { role: 'user' | 'assistant'; content: string }[] = []
  for (const turn of rawTurns) {
    const last = merged[merged.length - 1]
    if (last && last.role === turn.role) {
      last.content = `${last.content}\n\n${turn.content}`
    } else {
      merged.push({ role: turn.role, content: turn.content })
    }
  }

  // Anthropic requires the first turn to be 'user'
  while (merged.length > 0 && merged[0].role === 'assistant') {
    merged.shift()
  }

  if (merged.length === 0) {
    merged.push({ role: 'user', content: '(conversation started)' })
  }

  const body: Record<string, unknown> = {
    model,
    system: effectiveSystemPrompt,
    messages: merged,
    max_tokens: args.maxTokens ?? 2048,
  }

  if (args.temperature !== undefined) body.temperature = args.temperature
  if (anthropicTools.length > 0) {
    body.tools = anthropicTools
  }

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': args.apiKey.trim(),
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify(body),
    signal,
  })

  if (!response.ok) {
    await handleFailedResponse(response, 'anthropic')
  }

  const data = (await response.json()) as {
    content?: Array<{
      type?: string
      text?: string
      id?: string
      name?: string
      input?: Record<string, unknown>
    }>
    stop_reason?: string
    usage?: { input_tokens?: number; output_tokens?: number }
  }

  const textBlocks = (data.content || []).filter((b) => b.type === 'text')
  const text = textBlocks.map((b) => b.text || '').join('\n')

  const toolBlocks = (data.content || []).filter((b) => b.type === 'tool_use')
  const toolCalls = toolBlocks.map((b, idx) => ({
    id: b.id || `call_anthropic_${idx}_${Date.now()}`,
    name: b.name || '',
    arguments: typeof b.input === 'object' && b.input !== null ? b.input : {},
  }))

  let finishReason: ModelInvocationResult['finishReason'] = 'stop'
  if (toolCalls.length > 0 || data.stop_reason === 'tool_use') {
    finishReason = 'tool_calls'
  } else if (data.stop_reason === 'max_tokens') {
    finishReason = 'length'
  } else if (data.stop_reason === 'stop_sequence' || data.stop_reason === 'end_turn') {
    finishReason = 'stop'
  } else if (data.stop_reason === 'timeout') {
    finishReason = 'timeout'
  } else {
    finishReason = 'stop'
  }

  const promptTokens = data.usage?.input_tokens ?? 0
  const completionTokens = data.usage?.output_tokens ?? 0
  const totalTokens = promptTokens + completionTokens

  return {
    text,
    toolCalls,
    usage: {
      promptTokens,
      completionTokens,
      totalTokens,
    },
    finishReason,
    latencyMs: Date.now() - startTime,
  }
}

// ------------------------------------------------------------
// Adapter 4: Google Gemini (Generative Language API)
// ------------------------------------------------------------

async function invokeGoogleGemini(
  args: ModelInvocationArgs,
  baseUrl: string,
  toolConfigs: AgentToolConfig[],
  signal: AbortSignal,
  startTime: number,
): Promise<ModelInvocationResult> {
  const model = normalizeModelId(args.modelId, 'google_gemini')
  const formattedModel = model.startsWith('models/') ? model : `models/${model}`
  const cleanBase = baseUrl.replace(/\/+$/, '')
  const endpoint = `${cleanBase}/${formattedModel}:generateContent`

  const geminiTools = toGeminiTools(toolConfigs)

  let effectiveSystemPrompt = args.systemPrompt
  const rawContents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = []

  for (const m of args.messages) {
    if (m.role === 'system') {
      effectiveSystemPrompt += `\n\n${m.content}`
    } else if (m.role === 'assistant') {
      rawContents.push({ role: 'model', parts: [{ text: m.content }] })
    } else if (m.role === 'tool') {
      rawContents.push({ role: 'user', parts: [{ text: `[Tool Result]: ${m.content}` }] })
    } else {
      rawContents.push({ role: 'user', parts: [{ text: m.content }] })
    }
  }

  // Merge consecutive turns with identical roles
  const mergedContents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = []
  for (const c of rawContents) {
    const last = mergedContents[mergedContents.length - 1]
    if (last && last.role === c.role) {
      last.parts.push(...c.parts)
    } else {
      mergedContents.push({ role: c.role, parts: [...c.parts] })
    }
  }

  // Ensure first turn is user
  while (mergedContents.length > 0 && mergedContents[0].role === 'model') {
    mergedContents.shift()
  }

  if (mergedContents.length === 0) {
    mergedContents.push({ role: 'user', parts: [{ text: '(conversation started)' }] })
  }

  const generationConfig: Record<string, unknown> = {}
  if (args.temperature !== undefined) generationConfig.temperature = args.temperature
  if (args.maxTokens !== undefined) generationConfig.maxOutputTokens = args.maxTokens

  const body: Record<string, unknown> = {
    systemInstruction: {
      parts: [{ text: effectiveSystemPrompt }],
    },
    contents: mergedContents,
    generationConfig,
  }

  if (geminiTools.length > 0) {
    body.tools = geminiTools
  }

  // STRICT SECURITY: Header authentication only; NEVER pass key in URL parameters
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': args.apiKey.trim(),
    },
    body: JSON.stringify(body),
    signal,
  })

  if (!response.ok) {
    await handleFailedResponse(response, 'google_gemini')
  }

  const data = (await response.json()) as {
    candidates?: Array<{
      content?: {
        parts?: Array<{
          text?: string
          functionCall?: { name?: string; args?: Record<string, unknown> }
        }>
        role?: string
      }
      finishReason?: string
    }>
    usageMetadata?: {
      promptTokenCount?: number
      candidatesTokenCount?: number
      totalTokenCount?: number
    }
  }

  const candidate = data.candidates?.[0]
  const parts = candidate?.content?.parts || []

  const textParts = parts.filter((p) => Boolean(p.text))
  const text = textParts.map((p) => p.text || '').join('\n')

  const functionCallParts = parts.filter((p) => Boolean(p.functionCall))
  const toolCalls = functionCallParts.map((p, idx) => ({
    id: `call_gemini_${idx}_${Date.now()}`,
    name: p.functionCall?.name || '',
    arguments:
      typeof p.functionCall?.args === 'object' && p.functionCall?.args !== null
        ? p.functionCall.args
        : {},
  }))

  let finishReason: ModelInvocationResult['finishReason'] = 'stop'
  if (toolCalls.length > 0) {
    finishReason = 'tool_calls'
  } else {
    const rawReason = candidate?.finishReason
    if (rawReason === 'MAX_TOKENS') {
      finishReason = 'length'
    } else if (rawReason === 'SAFETY' || rawReason === 'RECITATION') {
      finishReason = 'content_filter'
    } else if (rawReason === 'TIMEOUT') {
      finishReason = 'timeout'
    } else {
      finishReason = 'stop'
    }
  }

  const promptTokens = data.usageMetadata?.promptTokenCount ?? 0
  const completionTokens = data.usageMetadata?.candidatesTokenCount ?? 0
  const totalTokens = data.usageMetadata?.totalTokenCount ?? promptTokens + completionTokens

  return {
    text,
    toolCalls,
    usage: {
      promptTokens,
      completionTokens,
      totalTokens,
    },
    finishReason,
    latencyMs: Date.now() - startTime,
  }
}

// ------------------------------------------------------------
// Error Response Normalizer
// ------------------------------------------------------------

/**
 * Extracts and maps HTTP error status codes to typed runtime errors.
 */
async function handleFailedResponse(
  response: Response,
  providerKey: AiProviderKey,
): Promise<never> {
  let errorDetail = ''
  try {
    const json = (await response.json()) as { error?: { message?: string } | string }
    errorDetail =
      typeof json?.error === 'string'
        ? json.error
        : json?.error?.message || JSON.stringify(json)
  } catch {
    try {
      errorDetail = await response.text()
    } catch {
      errorDetail = response.statusText
    }
  }

  const safeDetail = scrubSecrets(errorDetail || response.statusText)
  const message = `Provider "${providerKey}" request failed (${response.status}): ${safeDetail}`

  if (response.status === 401 || response.status === 403) {
    throw new ProviderAuthenticationError(providerKey, message)
  }

  if (response.status === 429) {
    throw new ProviderRateLimitError(providerKey, message)
  }

  throw new ProviderOutageError(
    providerKey,
    message,
    response.status >= 500 ? response.status : 502,
  )
}
