// ============================================================
// Central Agent Runtime — Agent & Version Resolver
//
// Resolves the executing agent, loads the immutable version snapshot,
// decrypts provider credentials in-memory using AES-256-GCM, and
// enforces strict account-level tenant isolation.
//
// Key Guarantees:
// 1. Strict Tenant Isolation: All queries enforce account_id filter.
// 2. Immutable Version Resolution: Loads exact snapshot from ai_agent_versions.
// 3. Credential Shielding: In-memory AES-256-GCM decrypt. Never logged or leaked.
// 4. Deterministic Resolution: Explicit ID -> Conversation Pin -> Active Default.
// 5. Safe Fallbacks: Gracefully resolves fallback model if connected.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'
import type { AiProviderKey } from '../types'
import type {
  AgentCategory,
  AgentStatus,
  AgentResponseLanguage,
  AgentMemoryType,
  AgentToolConfig,
} from '../agents/types'
import {
  type RuntimeExecutionInput,
  type ResolvedAgentContext,
  AgentNotFoundError,
  AgentInactiveError,
  ProviderCredentialsMissingError,
  RuntimeError,
} from './types'
import { decrypt } from '../../whatsapp/encryption'
import { routeModelSelection } from '../routing/router'
import { logRoutingDecision } from '../routing/logger'
import type { RoutingDecision, RoutingStrategy } from '../routing/types'
import { AI_PROVIDER_DEFAULT_MODEL } from '../defaults'
import { STANDARD_AGENT_TOOLS } from '../agents/templates'

/**
 * Extracts or infers the provider key from a model ID string.
 * Supports catalog model IDs (e.g. "openai:gpt-4o", "anthropic:claude-3-5-sonnet")
 * or provider prefixes.
 */
export function extractProviderKeyFromModelId(modelId: string): AiProviderKey {
  const normalized = modelId.toLowerCase().trim()

  if (
    normalized.startsWith('openai:') ||
    normalized.startsWith('gpt-') ||
    normalized.startsWith('o1-') ||
    normalized.startsWith('o3-') ||
    normalized.startsWith('chatgpt-')
  ) {
    return 'openai'
  }
  if (normalized.startsWith('anthropic:') || normalized.startsWith('claude-')) {
    return 'anthropic'
  }
  if (
    normalized.startsWith('google_gemini:') ||
    normalized.startsWith('gemini-') ||
    normalized.startsWith('gemini:')
  ) {
    return 'google_gemini'
  }
  if (normalized.startsWith('deepseek:') || normalized.startsWith('deepseek-')) {
    return 'deepseek'
  }
  if (normalized.startsWith('mistral:') || normalized.startsWith('mistral-') || normalized.startsWith('codestral')) {
    return 'mistral'
  }
  if (
    normalized.startsWith('groq:') ||
    normalized.startsWith('groq/') ||
    normalized.startsWith('llama-') ||
    normalized.startsWith('llama3') ||
    normalized.startsWith('mixtral-') ||
    normalized.startsWith('openai/gpt-oss') ||
    normalized.startsWith('qwen/qwen')
  ) {
    return 'groq'
  }
  if (
    normalized.startsWith('together:') ||
    normalized.startsWith('togethercomputer/') ||
    normalized.startsWith('meta-llama/')
  ) {
    return 'together'
  }
  if (normalized.startsWith('ollama:')) {
    return 'ollama'
  }
  if (normalized.startsWith('xai:') || normalized.startsWith('grok-') || normalized.startsWith('x.ai:')) {
    return 'xai'
  }
  if (normalized.startsWith('openai_compatible:') || normalized.startsWith('compatible:')) {
    return 'openai'
  }

  // Fallback to colon split if formatted as "provider:model"
  const prefix = normalized.split(':')[0]
  const validProviders: AiProviderKey[] = [
    'openai',
    'anthropic',
    'google_gemini',
    'xai',
    'deepseek',
    'mistral',
    'groq',
    'together',
    'ollama',
  ]

  if (validProviders.includes(prefix as AiProviderKey)) {
    return prefix as AiProviderKey
  }

  return 'openai'
}

/**
 * Resolves decrypted API key for a specified provider within an account.
 * Local Ollama returns empty string. Missing or invalid keys return null.
 */
export async function resolveProviderApiKey(
  supabase: SupabaseClient,
  accountId: string,
  providerKey: AiProviderKey,
): Promise<string | null> {
  if (providerKey === 'ollama') {
    return ''
  }

  const { data: providerRecord } = await supabase
    .from('ai_providers')
    .select('id, provider_key, is_enabled')
    .eq('account_id', accountId)
    .eq('provider_key', providerKey)
    .eq('is_enabled', true)
    .maybeSingle()

  if (providerRecord?.id) {
    const { data: cred } = await supabase
      .from('ai_provider_credentials')
      .select('encrypted_api_key, status')
      .eq('provider_id', providerRecord.id)
      .eq('account_id', accountId)
      .eq('status', 'active')
      .maybeSingle()

    if (cred?.encrypted_api_key) {
      try {
        return decrypt(cred.encrypted_api_key)
      } catch {
        // Fall through to ai_configs check
      }
    }
  }

  // Fallback: check ai_configs table if account configured this provider there
  const { data: aiConfig } = await supabase
    .from('ai_configs')
    .select('provider, api_key')
    .eq('account_id', accountId)
    .eq('provider', providerKey)
    .maybeSingle()

  if (aiConfig?.api_key) {
    try {
      return decrypt(aiConfig.api_key)
    } catch {
      return null
    }
  }

  return null
}

/**
 * Resolves an executing agent, its immutable snapshot version, and the
 * in-memory decrypted provider credentials for a given execution input.
 */
export async function resolveAgentExecution(
  input: RuntimeExecutionInput,
  supabase: SupabaseClient,
): Promise<ResolvedAgentContext> {
  const { accountId, preferredAgentId, conversationId, pinnedVersionId } = input

  if (!accountId) {
    throw new RuntimeError('accountId is required for runtime execution', 'account_id_missing', 400)
  }

  // ------------------------------------------------------------
  // 1. Resolve Agent Master Record (Tenant-Isolated)
  // ------------------------------------------------------------
  let agentRow: Record<string, unknown> | null = null
  let conversationPinnedVersionId: string | null = null

  // Priority 1: Preferred agent ID requested by caller / workflow
  if (preferredAgentId) {
    const { data, error } = await supabase
      .from('ai_agents')
      .select('*')
      .eq('id', preferredAgentId)
      .eq('account_id', accountId)
      .maybeSingle()

    if (error) {
      throw new RuntimeError(`Failed to query preferred agent: ${error.message}`, 'agent_query_error', 500)
    }
    if (!data) {
      throw new AgentNotFoundError(`Preferred agent "${preferredAgentId}" not found for this account`)
    }
    agentRow = data
  }

  // Priority 2: Conversation pinned agent
  if (!agentRow && conversationId) {
    const { data: conv, error: convErr } = await supabase
      .from('conversations')
      .select('id, account_id, active_agent_id, active_agent_version_id')
      .eq('id', conversationId)
      .eq('account_id', accountId)
      .maybeSingle()

    if (convErr) {
      throw new RuntimeError(`Failed to query conversation: ${convErr.message}`, 'conversation_query_error', 500)
    }

    if (conv?.active_agent_id) {
      conversationPinnedVersionId = conv.active_agent_version_id || null

      const { data: convAgent, error: agentErr } = await supabase
        .from('ai_agents')
        .select('*')
        .eq('id', conv.active_agent_id)
        .eq('account_id', accountId)
        .maybeSingle()

      if (agentErr) {
        throw new RuntimeError(`Failed to query conversation agent: ${agentErr.message}`, 'agent_query_error', 500)
      }
      if (convAgent) {
        agentRow = convAgent
      }
    }
  }

  // Priority 3: Default active agent in account
  if (!agentRow) {
    const { data: defaultAgent, error: defErr } = await supabase
      .from('ai_agents')
      .select('*')
      .eq('account_id', accountId)
      .eq('status', 'active')
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle()

    if (defErr) {
      throw new RuntimeError(`Failed to query default agent: ${defErr.message}`, 'agent_query_error', 500)
    }
    agentRow = defaultAgent
  }

  if (!agentRow) {
    // If no explicit agent exists in ai_agents, fall back to active tenant configuration in ai_configs
    const { data: aiConfig } = await supabase
      .from('ai_configs')
      .select('*')
      .eq('account_id', accountId)
      .eq('is_active', true)
      .maybeSingle()

    if (aiConfig) {
      const providerKey = (aiConfig.provider as AiProviderKey) || 'groq'
      const modelId =
        aiConfig.model ||
        AI_PROVIDER_DEFAULT_MODEL[providerKey] ||
        'openai/gpt-oss-120b'
      let decryptedKey = ''
      try {
        decryptedKey = decrypt(aiConfig.api_key)
      } catch {
        const credKey = await resolveProviderApiKey(supabase, accountId, providerKey)
        if (credKey) decryptedKey = credKey
      }

      if (!decryptedKey) {
        throw new ProviderCredentialsMissingError(providerKey)
      }

      const syntheticAgentId = aiConfig.id
      return {
        agent: {
          id: syntheticAgentId,
          accountId,
          name: 'AI Assistant',
          description: 'Primary tenant AI assistant configured in Settings',
          avatarUrl: 'bot',
          category: 'support',
          status: 'active',
          currentVersionId: syntheticAgentId,
          createdBy: aiConfig.created_by || accountId,
          createdAt: aiConfig.created_at || new Date().toISOString(),
          updatedAt: aiConfig.updated_at || new Date().toISOString(),
        },
        version: {
          id: syntheticAgentId,
          accountId,
          agentId: syntheticAgentId,
          versionNumber: 1,
          systemPrompt:
            aiConfig.system_prompt ||
            'You are a helpful and polite customer support AI assistant.',
          modelId,
          temperature: 0.7,
          maxTokens: 1024,
          responseLanguage: 'auto',
          memoryType: 'conversation',
          toolsConfig: [
            STANDARD_AGENT_TOOLS[0], // crm_contact_lookup
            STANDARD_AGENT_TOOLS[2], // knowledge_search
            STANDARD_AGENT_TOOLS[3], // human_handoff
          ],
          changeSummary: 'Auto-resolved from active ai_configs',
          createdBy: aiConfig.created_by || accountId,
          createdAt: aiConfig.created_at || new Date().toISOString(),
        },
        providerKey,
        modelId,
        decryptedApiKey: decryptedKey,
        systemPrompt:
          aiConfig.system_prompt ||
          'You are a helpful and polite customer support AI assistant.',
        temperature: 0.7,
        maxTokens: 1024,
        responseLanguage: 'auto',
        memoryType: 'conversation',
        toolsConfig: [
          STANDARD_AGENT_TOOLS[0],
          STANDARD_AGENT_TOOLS[2],
          STANDARD_AGENT_TOOLS[3],
        ],
        fallbackChain: [],
        fallbackApplied: false,
        isSynthetic: true,
      }
    }

    throw new AgentNotFoundError('No active AI agent or configuration could be resolved for this account')
  }

  if (agentRow.status !== 'active') {
    throw new AgentInactiveError(String(agentRow.name || 'AI Agent'))
  }

  // ------------------------------------------------------------
  // 2. Resolve Immutable Version Snapshot (Tenant-Isolated)
  // ------------------------------------------------------------
  const targetVersionId =
    pinnedVersionId || conversationPinnedVersionId || agentRow.current_version_id

  if (!targetVersionId) {
    throw new RuntimeError(
      `Agent "${agentRow.name}" does not have an active or assigned version`,
      'agent_version_missing',
      400,
    )
  }

  const { data: versionRow, error: versionErr } = await supabase
    .from('ai_agent_versions')
    .select('*')
    .eq('id', targetVersionId)
    .eq('agent_id', agentRow.id)
    .eq('account_id', accountId)
    .maybeSingle()

  if (versionErr) {
    throw new RuntimeError(`Failed to query agent version: ${versionErr.message}`, 'agent_version_query_error', 500)
  }

  if (!versionRow) {
    throw new RuntimeError(
      `Immutable version snapshot "${targetVersionId}" not found for agent "${agentRow.name}"`,
      'agent_version_not_found',
      404,
    )
  }

  // ------------------------------------------------------------
  // 3. Resolve Model, Smart Routing, & In-Memory Credential Decryption
  // ------------------------------------------------------------
  const originalModelId = String(versionRow.model_id)
  let providerKey = extractProviderKeyFromModelId(originalModelId)
  let decryptedApiKey = ''
  let fallbackApplied = false
  let resolvedModelId = originalModelId
  let routingDecision: RoutingDecision | undefined
  let fallbackChain: string[] = []

  const isAutoRouting =
    originalModelId === 'auto' ||
    originalModelId === 'smart' ||
    Boolean(input.metadata?.routingPolicy) ||
    Boolean(input.metadata?.routingStrategy)

  const toolsConfig = (versionRow.tools_config as AgentToolConfig[]) || []
  const hasTools = toolsConfig.some((t) => t.enabled)

  if (isAutoRouting) {
    const decision = await routeModelSelection(supabase, {
      accountId,
      incomingMessage: input.incomingMessage,
      requiredCapabilities: {
        supportsTools: hasTools,
      },
      strategyOverride: input.metadata?.routingStrategy as RoutingStrategy | undefined,
      executionId: input.executionId,
      conversationId: input.conversationId,
      agentId: String(agentRow.id),
    })

    routingDecision = decision
    fallbackChain = decision.fallbackChain
    resolvedModelId = decision.selectedModelId
    providerKey = decision.selectedProvider
  } else {
    // Explicit model pinned — generate fallback chain and log decision
    try {
      const decision = await routeModelSelection(supabase, {
        accountId,
        incomingMessage: input.incomingMessage,
        pinnedModelId: originalModelId,
        strategyOverride: 'explicit',
        executionId: input.executionId,
        conversationId: input.conversationId,
        agentId: String(agentRow.id),
      })
      routingDecision = decision
      fallbackChain = decision.fallbackChain
    } catch {
      // Non-blocking fallback generation
    }
  }

  // Resolve API key for chosen provider
  const apiKey = await resolveProviderApiKey(supabase, accountId, providerKey)
  if (apiKey !== null) {
    decryptedApiKey = apiKey
  } else {
    // If primary provider credentials missing, check fallback chain
    let resolvedFallback = false
    for (const fbModel of fallbackChain) {
      const fbProvider = extractProviderKeyFromModelId(fbModel)
      const fbKey = await resolveProviderApiKey(supabase, accountId, fbProvider)
      if (fbKey !== null) {
        decryptedApiKey = fbKey
        providerKey = fbProvider
        resolvedModelId = fbModel
        fallbackApplied = true
        resolvedFallback = true
        break
      }
    }

    if (!resolvedFallback) {
      // Check for default provider fallback
      const { data: defaultProvider } = await supabase
        .from('ai_providers')
        .select('id, provider_key, is_enabled')
        .eq('account_id', accountId)
        .eq('is_enabled', true)
        .eq('is_default', true)
        .maybeSingle()

      if (defaultProvider?.id && defaultProvider.provider_key !== providerKey) {
        const defKey = await resolveProviderApiKey(
          supabase,
          accountId,
          defaultProvider.provider_key as AiProviderKey,
        )
        if (defKey !== null) {
          decryptedApiKey = defKey
          providerKey = defaultProvider.provider_key as AiProviderKey
          fallbackApplied = true

          // Resolve valid model for fallback provider: check tenant's ai_configs first, then defaults
          const { data: aiCfg } = await supabase
            .from('ai_configs')
            .select('provider, model')
            .eq('account_id', accountId)
            .eq('is_active', true)
            .maybeSingle()

          const targetModel =
            (aiCfg?.provider === providerKey && aiCfg?.model ? aiCfg.model : null) ||
            AI_PROVIDER_DEFAULT_MODEL[providerKey] ||
            'openai/gpt-oss-120b'

          resolvedModelId = targetModel
        } else {
          throw new ProviderCredentialsMissingError(providerKey)
        }
      } else {
        throw new ProviderCredentialsMissingError(providerKey)
      }
    }
  }

  // Fire-and-forget decision log for operator transparency (ROUT-03)
  if (routingDecision) {
    logRoutingDecision(supabase, routingDecision, {
      accountId,
      executionId: input.executionId,
      conversationId: input.conversationId,
      agentId: String(agentRow.id),
      fallbackTriggered: fallbackApplied,
    }).catch((err) => {
      console.warn('[resolver] Failed to log routing decision:', err)
    })
  }

  // ------------------------------------------------------------
  // 4. Return Normalized Context
  // ------------------------------------------------------------
  return {
    agent: {
      id: String(agentRow.id),
      accountId: String(agentRow.account_id),
      name: String(agentRow.name),
      description: agentRow.description ? String(agentRow.description) : null,
      avatarUrl: agentRow.avatar_url ? String(agentRow.avatar_url) : null,
      category: agentRow.category as AgentCategory,
      status: agentRow.status as AgentStatus,
      currentVersionId: agentRow.current_version_id ? String(agentRow.current_version_id) : null,
      createdBy: agentRow.created_by ? String(agentRow.created_by) : null,
      createdAt: String(agentRow.created_at),
      updatedAt: String(agentRow.updated_at),
    },
    version: {
      id: String(versionRow.id),
      accountId: String(versionRow.account_id),
      agentId: String(versionRow.agent_id),
      versionNumber: Number(versionRow.version_number),
      systemPrompt: String(versionRow.system_prompt),
      modelId: String(versionRow.model_id),
      temperature: Number(versionRow.temperature),
      maxTokens: Number(versionRow.max_tokens),
      responseLanguage: versionRow.response_language as AgentResponseLanguage,
      memoryType: versionRow.memory_type as AgentMemoryType,
      toolsConfig: (versionRow.tools_config as AgentToolConfig[]) || [],
      changeSummary: versionRow.change_summary ? String(versionRow.change_summary) : null,
      createdBy: versionRow.created_by ? String(versionRow.created_by) : null,
      createdAt: String(versionRow.created_at),
    },
    providerKey,
    decryptedApiKey,
    modelId: resolvedModelId,
    systemPrompt: String(versionRow.system_prompt),
    temperature: Number(versionRow.temperature),
    maxTokens: Number(versionRow.max_tokens),
    responseLanguage: versionRow.response_language as AgentResponseLanguage,
    memoryType: versionRow.memory_type as AgentMemoryType,
    toolsConfig: (versionRow.tools_config as AgentToolConfig[]) || [],
    fallbackApplied,
    originalModelId: fallbackApplied ? originalModelId : undefined,
    routingDecision,
    fallbackChain,
  }
}
