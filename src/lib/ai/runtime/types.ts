// ============================================================
// Central Agent Runtime Domain Types & Interfaces
//
// Core contracts governing the unified AI execution engine across
// WhatsApp, Telegram, Inbox, and Visual Workflows.
//
// Incorporates the 8 Mandatory Corrections:
// 1. Multi-layer security & adversarial defense
// 2. Predefined tool schemas, timeouts, idempotency, SSRF protection
// 3. Additive non-destructive schema telemetry
// 4. Decoupled Phase 5 knowledge search stub
// 5. WhatsApp backward compatibility & killswitch flag
// 6. Unified 8-provider registry & AES-256-GCM decryptor
// 7. Multi-tier memory with strict tenant isolation
// 8. Fail-safe asynchronous observability & cost tracking
// ============================================================

import type { AiProviderKey } from '../types'
import type { RoutingDecision } from '../routing/types'
import type {
  Agent,
  AgentVersion,
  AgentResponseLanguage,
  AgentMemoryType,
  AgentToolConfig,
} from '../agents/types'

export type RuntimeChannel =
  | 'whatsapp'
  | 'telegram'
  | 'baileys'
  | 'inbox'
  | 'workflow'
  | 'playground'
  | 'test'

export interface RuntimeExecutionInput {
  /** Tenancy key — strictly isolates all DB reads/writes. */
  accountId: string
  /** Conversation thread ID if invoked from an active chat. */
  conversationId?: string
  /** CRM Contact ID if message belongs to a known customer. */
  contactId?: string
  /** The incoming text message or prompt turn to evaluate. */
  incomingMessage: string
  /** The channel originating the execution. */
  channel: RuntimeChannel
  /** Audit user ID owning the channel connection (e.g. WhatsApp config owner). */
  configOwnerUserId?: string
  /** Explicit agent ID override if requested by caller or workflow node. */
  preferredAgentId?: string
  /** Explicit immutable version pin if required by conversation state. */
  pinnedVersionId?: string
  /** Optional execution correlation ID; generated if omitted. */
  executionId?: string
  /** Maximum number of tool calling recursion loops (default 5, max 5). */
  maxToolIterations?: number
  /** Maximum wall-clock budget for entire turn in milliseconds (default 25000ms). */
  executionTimeoutMs?: number
  /** Optional callback invoked for each generated token or text delta. */
  onToken?: (token: string) => void
  /** Arbitrary metadata passed through to tools or usage logs. */
  metadata?: Record<string, unknown>
}

export interface ResolvedAgentContext {
  agent: Agent
  version: AgentVersion
  providerKey: AiProviderKey
  decryptedApiKey: string
  modelId: string
  systemPrompt: string
  temperature: number
  maxTokens: number
  responseLanguage: AgentResponseLanguage
  memoryType: AgentMemoryType
  toolsConfig: AgentToolConfig[]
  fallbackApplied: boolean
  isSynthetic?: boolean
  originalModelId?: string
  routingDecision?: RoutingDecision
  fallbackChain?: string[]
}

// ------------------------------------------------------------
// Tool Execution & Predefined Schemas
// ------------------------------------------------------------

export type StandardToolName =
  | 'crm_contact_lookup'
  | 'crm_create_deal'
  | 'knowledge_search'
  | 'human_handoff'
  | 'custom_webhook'
  | 'check_slot_availability'
  | 'commit_booking_reservation'

export interface CrmContactLookupParams {
  phone?: string
  email?: string
}

export interface CrmCreateDealParams {
  title: string
  value?: number
  stageId?: string
  contactId?: string
  idempotencyKey?: string
}

export interface KnowledgeSearchParams {
  query: string
  topK?: number
}

export interface HumanHandoffParams {
  reason: string
  note?: string
}

export interface CustomWebhookParams {
  endpoint: string
  method?: 'GET' | 'POST'
  payload?: Record<string, unknown>
  idempotencyKey?: string
}

export interface CheckSlotAvailabilityParams {
  date: string
  resourceName?: string
  department?: string
}

export interface CommitBookingReservationParams {
  resourceName: string
  date: string
  startTime: string
  customerName: string
  customerPhone: string
  notes?: string
}

export interface ToolExecutionRequest {
  toolCallId: string
  toolName: string
  parameters: Record<string, unknown>
}

export interface ToolExecutionResult {
  toolCallId: string
  toolName: string
  success: boolean
  output: unknown
  error?: string
  latencyMs: number
  unavailable?: boolean
}

// ------------------------------------------------------------
// Conversational Memory Contracts
// ------------------------------------------------------------

export interface ConversationTurnMessage {
  role: 'user' | 'assistant' | 'system' | 'tool'
  content: string
  name?: string
  toolCallId?: string
  toolCalls?: { id: string; name: string; arguments: Record<string, unknown> }[]
  createdAt?: string
}

export interface MemoryContext {
  type: AgentMemoryType
  messages: ConversationTurnMessage[]
  contactNotes?: string
  contactAttributes?: Record<string, unknown>
  truncated: boolean
}

// ------------------------------------------------------------
// Safety & Prompt Injection Guardrails
// ------------------------------------------------------------

export interface SecurityScanResult {
  isSafe: boolean
  threatDetected?: 'injection_attempt' | 'delimiter_spoof' | 'secret_leakage' | 'forbidden_command'
  sanitizedInput: string
  riskScore: number // 0.0 to 1.0
  flags: string[]
}

// ------------------------------------------------------------
// Telemetry & Runtime Output
// ------------------------------------------------------------

export interface RuntimeExecutionResult {
  executionId: string
  replyText: string
  agentId: string
  agentVersionId: string
  versionNumber: number
  modelId: string
  providerKey: AiProviderKey
  latencyMs: number
  promptTokens: number
  completionTokens: number
  totalTokens: number
  costUsd: number
  toolCallsExecuted: ToolExecutionResult[]
  handoffTriggered: boolean
  handoffReason?: string
  fallbackApplied: boolean
}

// ------------------------------------------------------------
// Runtime Typed Errors
// ------------------------------------------------------------

export class RuntimeError extends Error {
  code: string
  status: number

  constructor(message: string, code: string, status = 500) {
    super(message)
    this.name = 'RuntimeError'
    this.code = code
    this.status = status
  }
}

export class AgentNotFoundError extends RuntimeError {
  constructor(message = 'No suitable AI agent could be resolved for this account') {
    super(message, 'agent_not_found', 404)
    this.name = 'AgentNotFoundError'
  }
}

export class AgentInactiveError extends RuntimeError {
  constructor(agentName: string) {
    super(`Agent "${agentName}" is currently inactive or draft`, 'agent_inactive', 400)
    this.name = 'AgentInactiveError'
  }
}

export class ProviderCredentialsMissingError extends RuntimeError {
  constructor(providerKey: string) {
    super(
      `Provider credentials for "${providerKey}" are missing or unconfigured`,
      'provider_credentials_missing',
      412
    )
    this.name = 'ProviderCredentialsMissingError'
  }
}

export class ToolExecutionError extends RuntimeError {
  toolName: string
  constructor(toolName: string, reason: string) {
    super(`Tool "${toolName}" execution failed: ${reason}`, 'tool_execution_failed', 500)
    this.name = 'ToolExecutionError'
    this.toolName = toolName
  }
}

export class ToolPermissionDeniedError extends RuntimeError {
  toolName: string
  constructor(toolName: string) {
    super(`Tool "${toolName}" is not enabled in this agent version configuration`, 'tool_permission_denied', 403)
    this.name = 'ToolPermissionDeniedError'
    this.toolName = toolName
  }
}

export class SSRFAttemptBlockedError extends RuntimeError {
  url: string
  constructor(url: string, reason: string) {
    super(`SSRF validation blocked request to "${url}": ${reason}`, 'ssrf_blocked', 400)
    this.name = 'SSRFAttemptBlockedError'
    this.url = url
  }
}

export class StreamingInterruptedError extends RuntimeError {
  tokensEmitted: number
  constructor(
    message = 'Streaming output interrupted after partial tokens were emitted; aborted to prevent text splicing',
    tokensEmitted = 0,
  ) {
    super(message, 'streaming_interrupted', 500)
    this.name = 'StreamingInterruptedError'
    this.tokensEmitted = tokensEmitted
  }
}

export class BudgetExceededError extends RuntimeError {
  currentSpend?: number
  monthlyBudget?: number
  limitType: 'turn' | 'monthly'
  constructor(
    message = 'AI budget exceeded',
    limitType: 'turn' | 'monthly' = 'monthly',
    currentSpend?: number,
    monthlyBudget?: number,
  ) {
    super(message, 'budget_exceeded', 402)
    this.name = 'BudgetExceededError'
    this.limitType = limitType
    this.currentSpend = currentSpend
    this.monthlyBudget = monthlyBudget
  }
}

