// ============================================================
// AI Agent Builder Types & Domain Interfaces
//
// Domain models and type definitions for Phase 3 (AI Agent Builder):
// - Multi-agent identities and categories.
// - Immutable version snapshots and generation configurations.
// - Tool definitions and capability configurations.
// - Pre-configured agent templates.
// - Pre-execution validation results.
// ============================================================

export type AgentCategory =
  | 'support'
  | 'sales'
  | 'booking'
  | 'lead_qualification'
  | 'custom'

export type AgentStatus = 'draft' | 'active' | 'archived'

export type AgentResponseLanguage = 'auto' | 'en' | 'te' | 'hi'

export type AgentMemoryType = 'none' | 'conversation' | 'session' | 'persistent'

export type AgentToolType = 'system' | 'knowledge' | 'crm' | 'webhook'

export interface AgentToolConfig {
  id: string
  name: string
  type: AgentToolType
  description: string
  enabled: boolean
  parametersSchema: Record<string, unknown>
  settings?: {
    collectionId?: string
    webhookUrl?: string
    timeoutMs?: number
    requireConfirmation?: boolean
  }
}

export interface AgentVersion {
  id: string
  accountId: string
  agentId: string
  versionNumber: number
  systemPrompt: string
  modelId: string
  temperature: number
  maxTokens: number
  responseLanguage: AgentResponseLanguage
  memoryType: AgentMemoryType
  toolsConfig: AgentToolConfig[]
  changeSummary: string | null
  createdBy: string | null
  createdAt: string
}

export interface Agent {
  id: string
  accountId: string
  name: string
  description: string | null
  avatarUrl: string | null
  category: AgentCategory
  status: AgentStatus
  currentVersionId: string | null
  createdBy: string | null
  createdAt: string
  updatedAt: string
}

export interface AgentWithVersion extends Agent {
  currentVersion: AgentVersion | null
  totalVersionsCount?: number
}

export interface CreateAgentInput {
  name: string
  description?: string | null
  avatarUrl?: string | null
  category?: AgentCategory
  status?: AgentStatus
  systemPrompt: string
  modelId: string
  temperature?: number
  maxTokens?: number
  responseLanguage?: AgentResponseLanguage
  memoryType?: AgentMemoryType
  toolsConfig?: AgentToolConfig[]
  changeSummary?: string | null
}

export interface UpdateAgentInput {
  // Metadata fields (do not trigger a version increment)
  name?: string
  description?: string | null
  avatarUrl?: string | null
  category?: AgentCategory
  status?: AgentStatus

  // Versioned execution fields (trigger a version increment if changed)
  systemPrompt?: string
  modelId?: string
  temperature?: number
  maxTokens?: number
  responseLanguage?: AgentResponseLanguage
  memoryType?: AgentMemoryType
  toolsConfig?: AgentToolConfig[]
  changeSummary?: string | null
}

export interface AgentFilterOptions {
  search?: string
  category?: AgentCategory | 'all'
  status?: AgentStatus | 'all'
  modelId?: string
  sortBy?: 'name' | 'updatedAt' | 'createdAt'
}

export interface AgentTemplate {
  id: string
  name: string
  description: string
  category: AgentCategory
  avatarUrl: string
  suggestedModelId: string
  systemPrompt: string
  temperature: number
  maxTokens: number
  responseLanguage: AgentResponseLanguage
  memoryType: AgentMemoryType
  defaultTools: AgentToolConfig[]
  tags: string[]
}

export interface AgentConfigValidationResult {
  valid: boolean
  errors: string[]
  warnings: string[]
}

