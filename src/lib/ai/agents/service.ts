// ============================================================
// AI Agent Builder Service Layer
//
// Core service operations for Phase 3 (AI Agent Builder):
// - Multi-agent CRUD with strict account isolation.
// - Immutable version management (system prompt, model, parameters, tools).
// - Version bumping when execution fields change; in-place update for metadata.
// - Agent duplication and archival.
// - Pre-execution configuration validation.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'
import type {
  Agent,
  AgentVersion,
  AgentWithVersion,
  AgentFilterOptions,
  CreateAgentInput,
  UpdateAgentInput,
  AgentConfigValidationResult,
} from './types'

/**
 * Validates agent configuration fields against operational constraints.
 */
export function validateAgentConfig(
  input: Partial<CreateAgentInput>,
): AgentConfigValidationResult {
  const errors: string[] = []
  const warnings: string[] = []

  // Name validation
  if (!input.name || typeof input.name !== 'string' || !input.name.trim()) {
    errors.push('Agent name is required')
  } else if (input.name.trim().length > 100) {
    errors.push('Agent name must not exceed 100 characters')
  }

  // Description validation
  if (input.description && input.description.length > 500) {
    errors.push('Agent description must not exceed 500 characters')
  }

  // System Prompt validation
  if (
    input.systemPrompt === undefined ||
    typeof input.systemPrompt !== 'string' ||
    !input.systemPrompt.trim()
  ) {
    errors.push('System prompt is required')
  } else if (input.systemPrompt.length > 10000) {
    errors.push('System prompt must not exceed 10,000 characters')
  }

  // Model ID validation
  if (!input.modelId || typeof input.modelId !== 'string' || !input.modelId.trim()) {
    errors.push('Model selection is required')
  }

  // Temperature validation
  if (input.temperature !== undefined) {
    if (typeof input.temperature !== 'number' || isNaN(input.temperature)) {
      errors.push('Temperature must be a valid number')
    } else if (input.temperature < 0 || input.temperature > 2) {
      errors.push('Temperature must be between 0.0 and 2.0')
    }
  }

  // Max Tokens validation
  if (input.maxTokens !== undefined) {
    if (typeof input.maxTokens !== 'number' || isNaN(input.maxTokens)) {
      errors.push('Max output tokens must be a valid integer')
    } else if (input.maxTokens < 64 || input.maxTokens > 8192) {
      errors.push('Max output tokens must be between 64 and 8,192')
    }
  }

  // Category validation
  const validCategories = ['support', 'sales', 'booking', 'lead_qualification', 'custom']
  if (input.category && !validCategories.includes(input.category)) {
    errors.push(`Invalid category: ${input.category}`)
  }

  // Status validation
  const validStatuses = ['draft', 'active', 'archived']
  if (input.status && !validStatuses.includes(input.status)) {
    errors.push(`Invalid status: ${input.status}`)
  }

  // Language validation
  const validLanguages = ['auto', 'en', 'te', 'hi']
  if (input.responseLanguage && !validLanguages.includes(input.responseLanguage)) {
    errors.push(`Invalid response language: ${input.responseLanguage}`)
  }

  // Memory validation
  const validMemory = ['none', 'conversation', 'session', 'persistent']
  if (input.memoryType && !validMemory.includes(input.memoryType)) {
    errors.push(`Invalid memory type: ${input.memoryType}`)
  }

  // Check for common prompt issues
  if (input.systemPrompt && input.systemPrompt.length < 20) {
    warnings.push('System prompt is very brief; detailed instructions improve agent reliability')
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  }
}

/**
 * List all agents belonging to the caller's account, attaching current version details.
 */
export async function listAgents(
  supabase: SupabaseClient,
  accountId: string,
  options?: AgentFilterOptions,
): Promise<{ agents: AgentWithVersion[]; total: number }> {
  let query = supabase
    .from('ai_agents')
    .select('*', { count: 'exact' })
    .eq('account_id', accountId)

  // Status filter
  if (options?.status && options.status !== 'all') {
    query = query.eq('status', options.status)
  }

  // Category filter
  if (options?.category && options.category !== 'all') {
    query = query.eq('category', options.category)
  }

  // Text search
  if (options?.search?.trim()) {
    const term = `%${options.search.trim()}%`
    query = query.or(`name.ilike.${term},description.ilike.${term}`)
  }

  // Sorting
  if (options?.sortBy === 'name') {
    query = query.order('name', { ascending: true })
  } else if (options?.sortBy === 'createdAt') {
    query = query.order('created_at', { ascending: false })
  } else {
    query = query.order('updated_at', { ascending: false })
  }

  const { data: agentRows, error: aErr, count } = await query

  if (aErr) {
    throw new Error(`Failed to list agents: ${aErr.message}`)
  }

  if (!agentRows || agentRows.length === 0) {
    return { agents: [], total: 0 }
  }

  // Fetch current versions for all returned agents
  const versionIds = agentRows
    .map((a: { current_version_id: string | null }) => a.current_version_id)
    .filter((id): id is string => Boolean(id))

  let versionMap = new Map<string, AgentVersion>()

  if (versionIds.length > 0) {
    const { data: versionRows, error: vErr } = await supabase
      .from('ai_agent_versions')
      .select('*')
      .eq('account_id', accountId)
      .in('id', versionIds)

    if (vErr) {
      console.warn('[listAgents] failed to fetch current versions:', vErr)
    } else if (versionRows) {
      versionMap = new Map(
        versionRows.map((v: Record<string, unknown>) => [
          v.id as string,
          mapVersionRow(v),
        ]),
      )
    }
  }

  const agents: AgentWithVersion[] = agentRows.map((row: Record<string, unknown>) => {
    const agent = mapAgentRow(row)
    const currentVersion = agent.currentVersionId ? versionMap.get(agent.currentVersionId) || null : null
    return {
      ...agent,
      currentVersion,
    }
  })

  return {
    agents,
    total: count ?? agents.length,
  }
}

/**
 * Get single agent by ID, including its current version and version history.
 */
export async function getAgent(
  supabase: SupabaseClient,
  accountId: string,
  agentId: string,
): Promise<{ agent: AgentWithVersion; versions: AgentVersion[] } | null> {
  const { data: agentRow, error: aErr } = await supabase
    .from('ai_agents')
    .select('*')
    .eq('id', agentId)
    .eq('account_id', accountId)
    .maybeSingle()

  if (aErr || !agentRow) {
    return null
  }

  const agent = mapAgentRow(agentRow)

  // Fetch all versions for this agent
  const { data: versionRows, error: vErr } = await supabase
    .from('ai_agent_versions')
    .select('*')
    .eq('agent_id', agentId)
    .eq('account_id', accountId)
    .order('version_number', { ascending: false })

  if (vErr) {
    console.warn('[getAgent] failed to fetch version history:', vErr)
  }

  const versions: AgentVersion[] = (versionRows || []).map(mapVersionRow)
  const currentVersion = versions.find((v) => v.id === agent.currentVersionId) || versions[0] || null

  return {
    agent: {
      ...agent,
      currentVersion,
      totalVersionsCount: versions.length,
    },
    versions,
  }
}

/**
 * Atomically creates a new AI Agent and its initial immutable Version 1.
 *
 * Uses the atomic database RPC function `create_ai_agent_with_version` when
 * available, ensuring all three steps (insert master agent, insert version 1,
 * update current_version_id) execute within a single PostgreSQL transaction.
 * Falls back to client-side sequential insertion with explicit rollback if
 * running in environments where the RPC is not defined.
 */
export async function createAgent(
  supabase: SupabaseClient,
  accountId: string,
  userId: string | null,
  input: CreateAgentInput,
): Promise<AgentWithVersion> {
  const validation = validateAgentConfig(input)
  if (!validation.valid) {
    throw new Error(`Validation error: ${validation.errors.join(', ')}`)
  }

  // 1. Attempt atomic database transaction via RPC
  try {
    if (typeof supabase.rpc === 'function') {
      const { data: rpcResult, error: rpcErr } = await supabase.rpc(
        'create_ai_agent_with_version',
        {
          p_account_id: accountId,
          p_name: input.name.trim(),
          p_description: input.description?.trim() || null,
          p_avatar_url: input.avatarUrl || null,
          p_category: input.category || 'custom',
          p_status: input.status || 'draft',
          p_system_prompt: input.systemPrompt.trim(),
          p_model_id: input.modelId.trim(),
          p_temperature: input.temperature ?? 0.7,
          p_max_tokens: input.maxTokens ?? 1024,
          p_response_language: input.responseLanguage || 'auto',
          p_memory_type: input.memoryType || 'conversation',
          p_tools_config: input.toolsConfig || [],
          p_change_summary: input.changeSummary?.trim() || 'Initial version',
          p_created_by: userId,
        },
      )

      if (!rpcErr && rpcResult && typeof rpcResult === 'object') {
        const res = rpcResult as Record<string, unknown>
        return {
          ...mapAgentRow(res),
          currentVersion: res.current_version
            ? mapVersionRow(res.current_version as Record<string, unknown>)
            : null,
          totalVersionsCount: 1,
        }
      }
    }
  } catch {
    // Fallback to sequential insertion with rollback below
  }

  // 2. Fallback: Sequential insertion with cleanup rollback
  const { data: agentRow, error: aErr } = await supabase
    .from('ai_agents')
    .insert({
      account_id: accountId,
      name: input.name.trim(),
      description: input.description?.trim() || null,
      avatar_url: input.avatarUrl || null,
      category: input.category || 'custom',
      status: input.status || 'draft',
      created_by: userId,
    })
    .select('*')
    .single()

  if (aErr || !agentRow) {
    throw new Error(`Failed to create agent record: ${aErr?.message || 'Unknown database error'}`)
  }

  const agent = mapAgentRow(agentRow)

  const { data: versionRow, error: vErr } = await supabase
    .from('ai_agent_versions')
    .insert({
      account_id: accountId,
      agent_id: agent.id,
      version_number: 1,
      system_prompt: input.systemPrompt.trim(),
      model_id: input.modelId.trim(),
      temperature: input.temperature ?? 0.7,
      max_tokens: input.maxTokens ?? 1024,
      response_language: input.responseLanguage || 'auto',
      memory_type: input.memoryType || 'conversation',
      tools_config: input.toolsConfig || [],
      change_summary: input.changeSummary?.trim() || 'Initial version',
      created_by: userId,
    })
    .select('*')
    .single()

  if (vErr || !versionRow) {
    await supabase.from('ai_agents').delete().eq('id', agent.id).eq('account_id', accountId)
    throw new Error(`Failed to create agent initial version: ${vErr?.message || 'Database error'}`)
  }

  const version = mapVersionRow(versionRow)

  const { data: updatedAgentRow, error: uErr } = await supabase
    .from('ai_agents')
    .update({ current_version_id: version.id })
    .eq('id', agent.id)
    .eq('account_id', accountId)
    .select('*')
    .single()

  if (uErr || !updatedAgentRow) {
    console.error('[createAgent] failed to set current_version_id:', uErr)
  }

  return {
    ...mapAgentRow(updatedAgentRow || agentRow),
    currentVersion: version,
    totalVersionsCount: 1,
  }
}

/**
 * Updates an agent.
 *
 * Immutability & Version Bumping Logic:
 * - If execution parameters (systemPrompt, modelId, temperature, maxTokens,
 *   responseLanguage, memoryType, toolsConfig) have changed, a new immutable
 *   AgentVersion is created with version_number = current + 1.
 * - If only metadata (name, description, avatarUrl, category, status) changed,
 *   the master agent row is updated in-place without generating a version row.
 */
export async function updateAgent(
  supabase: SupabaseClient,
  accountId: string,
  userId: string | null,
  agentId: string,
  input: UpdateAgentInput,
): Promise<AgentWithVersion> {
  const existing = await getAgent(supabase, accountId, agentId)
  if (!existing) {
    throw new Error('Agent not found')
  }

  const currentV = existing.agent.currentVersion

  // Determine if execution fields changed
  const hasExecutionChanges =
    Boolean(input.systemPrompt && input.systemPrompt.trim() !== currentV?.systemPrompt) ||
    Boolean(input.modelId && input.modelId.trim() !== currentV?.modelId) ||
    (input.temperature !== undefined && input.temperature !== currentV?.temperature) ||
    (input.maxTokens !== undefined && input.maxTokens !== currentV?.maxTokens) ||
    Boolean(input.responseLanguage && input.responseLanguage !== currentV?.responseLanguage) ||
    Boolean(input.memoryType && input.memoryType !== currentV?.memoryType) ||
    (input.toolsConfig !== undefined &&
      JSON.stringify(input.toolsConfig) !== JSON.stringify(currentV?.toolsConfig))

  let newVersionId = existing.agent.currentVersionId

  if (hasExecutionChanges) {
    // Find next version number
    const maxVersion = existing.versions.reduce((max, v) => Math.max(max, v.versionNumber), 0)
    const nextVersionNumber = maxVersion + 1

    const newSystemPrompt = (input.systemPrompt ?? currentV?.systemPrompt ?? '').trim()
    const newModelId = (input.modelId ?? currentV?.modelId ?? '').trim()

    const validation = validateAgentConfig({
      name: input.name ?? existing.agent.name,
      systemPrompt: newSystemPrompt,
      modelId: newModelId,
      temperature: input.temperature ?? currentV?.temperature,
      maxTokens: input.maxTokens ?? currentV?.maxTokens,
      category: input.category ?? existing.agent.category,
      status: input.status ?? existing.agent.status,
      responseLanguage: input.responseLanguage ?? currentV?.responseLanguage,
      memoryType: input.memoryType ?? currentV?.memoryType,
    })

    if (!validation.valid) {
      throw new Error(`Validation error: ${validation.errors.join(', ')}`)
    }

    // Insert new immutable version
    const { data: vRow, error: vErr } = await supabase
      .from('ai_agent_versions')
      .insert({
        account_id: accountId,
        agent_id: agentId,
        version_number: nextVersionNumber,
        system_prompt: newSystemPrompt,
        model_id: newModelId,
        temperature: input.temperature ?? currentV?.temperature ?? 0.7,
        max_tokens: input.maxTokens ?? currentV?.maxTokens ?? 1024,
        response_language: input.responseLanguage ?? currentV?.responseLanguage ?? 'auto',
        memory_type: input.memoryType ?? currentV?.memoryType ?? 'conversation',
        tools_config: input.toolsConfig ?? currentV?.toolsConfig ?? [],
        change_summary: input.changeSummary?.trim() || `Version ${nextVersionNumber} update`,
        created_by: userId,
      })
      .select('*')
      .single()

    if (vErr || !vRow) {
      throw new Error(`Failed to create new agent version: ${vErr?.message || 'Database error'}`)
    }

    newVersionId = vRow.id as string
  }

  // Update master Agent record
  const agentUpdate: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  }

  if (input.name !== undefined) agentUpdate.name = input.name.trim()
  if (input.description !== undefined) agentUpdate.description = input.description?.trim() || null
  if (input.avatarUrl !== undefined) agentUpdate.avatar_url = input.avatarUrl || null
  if (input.category !== undefined) agentUpdate.category = input.category
  if (input.status !== undefined) agentUpdate.status = input.status
  if (hasExecutionChanges) agentUpdate.current_version_id = newVersionId

  const { data: updatedAgentRow, error: uErr } = await supabase
    .from('ai_agents')
    .update(agentUpdate)
    .eq('id', agentId)
    .eq('account_id', accountId)
    .select('*')
    .single()

  if (uErr || !updatedAgentRow) {
    throw new Error(`Failed to update agent: ${uErr?.message || 'Database error'}`)
  }

  const updatedAgent = mapAgentRow(updatedAgentRow)

  // Fetch active version
  const { data: activeVRow } = await supabase
    .from('ai_agent_versions')
    .select('*')
    .eq('id', updatedAgent.currentVersionId || '')
    .maybeSingle()

  return {
    ...updatedAgent,
    currentVersion: activeVRow ? mapVersionRow(activeVRow) : null,
  }
}

/**
 * Duplicates an existing agent into a new draft agent with "[Copy] <Name>".
 */
export async function duplicateAgent(
  supabase: SupabaseClient,
  accountId: string,
  userId: string | null,
  agentId: string,
): Promise<AgentWithVersion> {
  const existing = await getAgent(supabase, accountId, agentId)
  if (!existing || !existing.agent.currentVersion) {
    throw new Error('Agent or version not found for duplication')
  }

  const baseName = existing.agent.name
  let newName = `[Copy] ${baseName}`
  let counter = 1

  // Ensure unique name within account
  while (true) {
    const { data: match } = await supabase
      .from('ai_agents')
      .select('id')
      .eq('account_id', accountId)
      .eq('name', newName)
      .maybeSingle()

    if (!match) break
    counter++
    newName = `[Copy ${counter}] ${baseName}`
  }

  const currentV = existing.agent.currentVersion

  return createAgent(supabase, accountId, userId, {
    name: newName,
    description: existing.agent.description,
    avatarUrl: existing.agent.avatarUrl,
    category: existing.agent.category,
    status: 'draft',
    systemPrompt: currentV.systemPrompt,
    modelId: currentV.modelId,
    temperature: currentV.temperature,
    maxTokens: currentV.maxTokens,
    responseLanguage: currentV.responseLanguage,
    memoryType: currentV.memoryType,
    toolsConfig: currentV.toolsConfig,
    changeSummary: `Cloned from ${existing.agent.name} (v${currentV.versionNumber})`,
  })
}

/**
 * Soft-archives an agent.
 */
export async function archiveAgent(
  supabase: SupabaseClient,
  accountId: string,
  agentId: string,
): Promise<void> {
  const { error } = await supabase
    .from('ai_agents')
    .update({ status: 'archived', updated_at: new Date().toISOString() })
    .eq('id', agentId)
    .eq('account_id', accountId)

  if (error) {
    throw new Error(`Failed to archive agent: ${error.message}`)
  }
}

/**
 * Deletes an agent.
 */
export async function deleteAgent(
  supabase: SupabaseClient,
  accountId: string,
  agentId: string,
): Promise<void> {
  const { error } = await supabase
    .from('ai_agents')
    .delete()
    .eq('id', agentId)
    .eq('account_id', accountId)

  if (error) {
    throw new Error(`Failed to delete agent: ${error.message}`)
  }
}

// ------------------------------------------------------------
// Internal Mapping Helpers
// ------------------------------------------------------------

function mapAgentRow(row: Record<string, unknown>): Agent {
  return {
    id: row.id as string,
    accountId: row.account_id as string,
    name: row.name as string,
    description: (row.description as string) || null,
    avatarUrl: (row.avatar_url as string) || null,
    category: (row.category as Agent['category']) || 'custom',
    status: (row.status as Agent['status']) || 'draft',
    currentVersionId: (row.current_version_id as string) || null,
    createdBy: (row.created_by as string) || null,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  }
}

function mapVersionRow(row: Record<string, unknown>): AgentVersion {
  return {
    id: row.id as string,
    accountId: row.account_id as string,
    agentId: row.agent_id as string,
    versionNumber: Number(row.version_number || 1),
    systemPrompt: row.system_prompt as string,
    modelId: row.model_id as string,
    temperature: Number(row.temperature ?? 0.7),
    maxTokens: Number(row.max_tokens ?? 1024),
    responseLanguage: (row.response_language as AgentVersion['responseLanguage']) || 'auto',
    memoryType: (row.memory_type as AgentVersion['memoryType']) || 'conversation',
    toolsConfig: Array.isArray(row.tools_config) ? (row.tools_config as AgentVersion['toolsConfig']) : [],
    changeSummary: (row.change_summary as string) || null,
    createdBy: (row.created_by as string) || null,
    createdAt: row.created_at as string,
  }
}

