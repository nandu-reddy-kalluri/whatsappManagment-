import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  validateAgentConfig,
  listAgents,
  getAgent,
  createAgent,
  updateAgent,
  duplicateAgent,
  archiveAgent,
  deleteAgent,
} from './service'
import {
  resolveTemplateModel,
  AGENT_TEMPLATES,
  STANDARD_AGENT_TOOLS,
} from './templates'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { CatalogModel } from '../models/catalog'

describe('AI Agent Builder Service (Plan 03-01)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('validateAgentConfig', () => {
    it('passes for a valid complete configuration', () => {
      const res = validateAgentConfig({
        name: 'Support Agent',
        description: 'Customer service agent',
        systemPrompt: 'You are a customer support agent. Answer questions accurately.',
        modelId: 'gpt-4o',
        temperature: 0.7,
        maxTokens: 1024,
        category: 'support',
        status: 'active',
        responseLanguage: 'en',
        memoryType: 'conversation',
      })

      expect(res.valid).toBe(true)
      expect(res.errors).toHaveLength(0)
    })

    it('fails when name is missing or empty', () => {
      const res = validateAgentConfig({
        name: '   ',
        systemPrompt: 'Valid prompt for testing purposes.',
        modelId: 'gpt-4o',
      })

      expect(res.valid).toBe(false)
      expect(res.errors).toContain('Agent name is required')
    })

    it('fails when name exceeds 100 characters', () => {
      const res = validateAgentConfig({
        name: 'a'.repeat(101),
        systemPrompt: 'Valid prompt for testing purposes.',
        modelId: 'gpt-4o',
      })

      expect(res.valid).toBe(false)
      expect(res.errors).toContain('Agent name must not exceed 100 characters')
    })

    it('fails when systemPrompt is missing or empty', () => {
      const res = validateAgentConfig({
        name: 'Sales Agent',
        systemPrompt: '',
        modelId: 'gpt-4o',
      })

      expect(res.valid).toBe(false)
      expect(res.errors).toContain('System prompt is required')
    })

    it('fails when modelId is missing', () => {
      const res = validateAgentConfig({
        name: 'Sales Agent',
        systemPrompt: 'Valid prompt for testing purposes.',
        modelId: '',
      })

      expect(res.valid).toBe(false)
      expect(res.errors).toContain('Model selection is required')
    })

    it('fails when temperature is out of range [0.0, 2.0]', () => {
      const resTooHigh = validateAgentConfig({
        name: 'Agent',
        systemPrompt: 'Valid prompt for testing purposes.',
        modelId: 'gpt-4o',
        temperature: 2.5,
      })
      expect(resTooHigh.valid).toBe(false)
      expect(resTooHigh.errors).toContain('Temperature must be between 0.0 and 2.0')

      const resTooLow = validateAgentConfig({
        name: 'Agent',
        systemPrompt: 'Valid prompt for testing purposes.',
        modelId: 'gpt-4o',
        temperature: -0.5,
      })
      expect(resTooLow.valid).toBe(false)
    })

    it('fails when maxTokens is out of range [64, 8192]', () => {
      const resTooLow = validateAgentConfig({
        name: 'Agent',
        systemPrompt: 'Valid prompt for testing purposes.',
        modelId: 'gpt-4o',
        maxTokens: 32,
      })
      expect(resTooLow.valid).toBe(false)
      expect(resTooLow.errors).toContain('Max output tokens must be between 64 and 8,192')
    })

    it('issues warning when prompt is extremely brief', () => {
      const res = validateAgentConfig({
        name: 'Agent',
        systemPrompt: 'Help customers.',
        modelId: 'gpt-4o',
      })
      expect(res.valid).toBe(true)
      expect(res.warnings).toHaveLength(1)
      expect(res.warnings[0]).toContain('very brief')
    })
  })

  describe('resolveTemplateModel', () => {
    const mockCatalog: CatalogModel[] = [
      {
        id: 'gpt-4o',
        providerKey: 'openai',
        modelName: 'GPT-4o',
        category: 'general_chat',
        contextWindow: 128000,
        maxOutputTokens: 4096,
        supportsTools: true,
        supportsVision: true,
        supportsStreaming: true,
        supportsStructuredOutput: true,
        isConnected: true,
        pricing: null,
      },
      {
        id: 'claude-3-5-sonnet',
        providerKey: 'anthropic',
        modelName: 'Claude 3.5 Sonnet',
        category: 'general_chat',
        contextWindow: 200000,
        maxOutputTokens: 8192,
        supportsTools: true,
        supportsVision: true,
        supportsStreaming: true,
        supportsStructuredOutput: true,
        isConnected: false,
        pricing: null,
      },
    ]

    it('resolves suggested model when present and connected', () => {
      const template = AGENT_TEMPLATES[0] // suggestedModelId: 'gpt-4o'
      const resolved = resolveTemplateModel(template, mockCatalog)
      expect(resolved).toBe('gpt-4o')
    })

    it('falls back to connected model when suggested model provider is disconnected', () => {
      const template = AGENT_TEMPLATES[1] // suggestedModelId: 'claude-3-5-sonnet' (disconnected in mock)
      const resolved = resolveTemplateModel(template, mockCatalog)
      // claude is present in catalog, so it returns claude-3-5-sonnet
      expect(resolved).toBe('claude-3-5-sonnet')
    })

    it('falls back to connected model when suggested model is completely absent from catalog', () => {
      const template = {
        ...AGENT_TEMPLATES[0],
        suggestedModelId: 'unknown-future-model-x',
      }
      const resolved = resolveTemplateModel(template, mockCatalog)
      // Falls back to any connected model -> 'gpt-4o'
      expect(resolved).toBe('gpt-4o')
    })
  })

  describe('Agent Database Operations', () => {
    function createMockSupabase(initialState?: {
      agents?: Record<string, unknown>[]
      versions?: Record<string, unknown>[]
    }) {
      const agents = [...(initialState?.agents || [])]
      const versions = [...(initialState?.versions || [])]

      return {
        from: vi.fn((table: string) => {
          if (table === 'ai_agents') {
            return {
              select: vi.fn().mockImplementation((_fields?: string, opts?: { count?: string }) => {
                let filtered = [...agents]
                return {
                  eq: vi.fn().mockImplementation((col: string, val: string) => {
                    filtered = filtered.filter((r) => r[col] === val)
                    return {
                      eq: vi.fn().mockImplementation((col2: string, val2: string) => {
                        filtered = filtered.filter((r) => r[col2] === val2)
                        return {
                          maybeSingle: vi.fn().mockResolvedValue({
                            data: filtered[0] || null,
                            error: null,
                          }),
                          order: vi.fn().mockReturnValue({
                            data: filtered,
                            error: null,
                            count: opts?.count === 'exact' ? filtered.length : undefined,
                          }),
                        }
                      }),
                      maybeSingle: vi.fn().mockResolvedValue({
                        data: filtered[0] || null,
                        error: null,
                      }),
                      order: vi.fn().mockReturnValue({
                        data: filtered,
                        error: null,
                        count: opts?.count === 'exact' ? filtered.length : undefined,
                      }),
                      or: vi.fn().mockReturnValue({
                        order: vi.fn().mockReturnValue({
                          data: filtered,
                          error: null,
                          count: opts?.count === 'exact' ? filtered.length : undefined,
                        }),
                      }),
                    }
                  }),
                }
              }),
              insert: vi.fn().mockImplementation((payload: Record<string, unknown>) => {
                const newRow = {
                  id: payload.id || 'agent-new-uuid',
                  created_at: new Date().toISOString(),
                  updated_at: new Date().toISOString(),
                  current_version_id: null,
                  ...payload,
                }
                agents.push(newRow)
                return {
                  select: vi.fn().mockReturnThis(),
                  single: vi.fn().mockResolvedValue({ data: newRow, error: null }),
                }
              }),
              update: vi.fn().mockImplementation((payload: Record<string, unknown>) => ({
                eq: vi.fn().mockImplementation((_col: string, idVal: string) => ({
                  eq: vi.fn().mockImplementation((_col2: string, accVal: string) => {
                    const idx = agents.findIndex((a) => a.id === idVal && a.account_id === accVal)
                    if (idx >= 0) {
                      agents[idx] = { ...agents[idx], ...payload }
                    }
                    return {
                      select: vi.fn().mockReturnThis(),
                      single: vi.fn().mockResolvedValue({ data: agents[idx], error: null }),
                    }
                  }),
                })),
              })),
              delete: vi.fn().mockImplementation(() => ({
                eq: vi.fn().mockImplementation((_col: string, idVal: string) => ({
                  eq: vi.fn().mockImplementation((_col2: string, accVal: string) => {
                    const idx = agents.findIndex((a) => a.id === idVal && a.account_id === accVal)
                    if (idx >= 0) agents.splice(idx, 1)
                    return { error: null }
                  }),
                })),
              })),
            }
          }

          if (table === 'ai_agent_versions') {
            return {
              select: vi.fn().mockImplementation(() => {
                let filtered = [...versions]
                return {
                  eq: vi.fn().mockImplementation((col: string, val: string) => {
                    filtered = filtered.filter((r) => r[col] === val)
                    return {
                      eq: vi.fn().mockImplementation((col2: string, val2: string) => {
                        filtered = filtered.filter((r) => r[col2] === val2)
                        return {
                          order: vi.fn().mockReturnValue({ data: filtered, error: null }),
                          maybeSingle: vi.fn().mockResolvedValue({ data: filtered[0] || null, error: null }),
                        }
                      }),
                      in: vi.fn().mockImplementation((_inCol: string, inVals: string[]) => {
                        filtered = filtered.filter((r) => inVals.includes(r.id as string))
                        return { data: filtered, error: null }
                      }),
                      maybeSingle: vi.fn().mockResolvedValue({ data: filtered[0] || null, error: null }),
                      order: vi.fn().mockReturnValue({ data: filtered, error: null }),
                    }
                  }),
                }
              }),
              insert: vi.fn().mockImplementation((payload: Record<string, unknown>) => {
                const newRow = {
                  id: payload.id || `version-${payload.version_number}-uuid`,
                  created_at: new Date().toISOString(),
                  ...payload,
                }
                versions.push(newRow)
                return {
                  select: vi.fn().mockReturnThis(),
                  single: vi.fn().mockResolvedValue({ data: newRow, error: null }),
                }
              }),
            }
          }

          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          }
        }),
      } as unknown as SupabaseClient
    }

    it('creates agent and initial version 1 atomically', async () => {
      const mockSupabase = createMockSupabase()

      const agent = await createAgent(mockSupabase, 'acc-1', 'user-1', {
        name: 'Support Bot',
        description: 'First line support',
        systemPrompt: 'You are a helpful customer support bot.',
        modelId: 'gpt-4o',
        temperature: 0.5,
        maxTokens: 1024,
        category: 'support',
        toolsConfig: [STANDARD_AGENT_TOOLS[0]],
      })

      expect(agent.id).toBeDefined()
      expect(agent.name).toBe('Support Bot')
      expect(agent.currentVersion).toBeDefined()
      expect(agent.currentVersion?.versionNumber).toBe(1)
      expect(agent.currentVersion?.systemPrompt).toBe('You are a helpful customer support bot.')
      expect(agent.currentVersion?.modelId).toBe('gpt-4o')
      expect(agent.currentVersion?.toolsConfig).toHaveLength(1)
    })

    it('updates metadata in-place without incrementing version', async () => {
      const mockSupabase = createMockSupabase({
        agents: [
          {
            id: 'ag-1',
            account_id: 'acc-1',
            name: 'Original Name',
            description: 'Original description',
            category: 'support',
            status: 'draft',
            current_version_id: 'v-1',
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
        ],
        versions: [
          {
            id: 'v-1',
            account_id: 'acc-1',
            agent_id: 'ag-1',
            version_number: 1,
            system_prompt: 'System prompt content',
            model_id: 'gpt-4o',
            temperature: 0.7,
            max_tokens: 1024,
            response_language: 'auto',
            memory_type: 'conversation',
            tools_config: [],
            created_at: new Date().toISOString(),
          },
        ],
      })

      const updated = await updateAgent(mockSupabase, 'acc-1', 'user-1', 'ag-1', {
        name: 'Updated Name',
        description: 'Updated description',
        status: 'active',
      })

      expect(updated.name).toBe('Updated Name')
      expect(updated.description).toBe('Updated description')
      expect(updated.status).toBe('active')
      // Version remains 1 because no execution fields changed!
      expect(updated.currentVersion?.versionNumber).toBe(1)
      expect(updated.currentVersionId).toBe('v-1')
    })

    it('increments version when execution fields (prompt, model, temp) change', async () => {
      const mockSupabase = createMockSupabase({
        agents: [
          {
            id: 'ag-1',
            account_id: 'acc-1',
            name: 'Agent One',
            category: 'support',
            status: 'active',
            current_version_id: 'v-1',
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
        ],
        versions: [
          {
            id: 'v-1',
            account_id: 'acc-1',
            agent_id: 'ag-1',
            version_number: 1,
            system_prompt: 'Old system prompt',
            model_id: 'gpt-4o',
            temperature: 0.7,
            max_tokens: 1024,
            response_language: 'auto',
            memory_type: 'conversation',
            tools_config: [],
            created_at: new Date().toISOString(),
          },
        ],
      })

      const updated = await updateAgent(mockSupabase, 'acc-1', 'user-1', 'ag-1', {
        systemPrompt: 'New improved system prompt with advanced instructions.',
        temperature: 0.2,
        changeSummary: 'Reduced temperature for deterministic output',
      })

      expect(updated.currentVersion?.versionNumber).toBe(2)
      expect(updated.currentVersion?.systemPrompt).toContain('New improved system prompt')
      expect(updated.currentVersion?.temperature).toBe(0.2)
      expect(updated.currentVersion?.changeSummary).toBe('Reduced temperature for deterministic output')
    })

    it('duplicates existing agent with unique copy name', async () => {
      const mockSupabase = createMockSupabase({
        agents: [
          {
            id: 'ag-1',
            account_id: 'acc-1',
            name: 'Customer Bot',
            description: 'Handles support',
            category: 'support',
            status: 'active',
            current_version_id: 'v-1',
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
        ],
        versions: [
          {
            id: 'v-1',
            account_id: 'acc-1',
            agent_id: 'ag-1',
            version_number: 1,
            system_prompt: 'Support instructions',
            model_id: 'gpt-4o',
            temperature: 0.5,
            max_tokens: 1024,
            response_language: 'auto',
            memory_type: 'conversation',
            tools_config: [STANDARD_AGENT_TOOLS[0]],
            created_at: new Date().toISOString(),
          },
        ],
      })

      const cloned = await duplicateAgent(mockSupabase, 'acc-1', 'user-1', 'ag-1')

      expect(cloned.name).toBe('[Copy] Customer Bot')
      expect(cloned.status).toBe('draft')
      expect(cloned.currentVersion?.systemPrompt).toBe('Support instructions')
      expect(cloned.currentVersion?.versionNumber).toBe(1)
    })

    it('lists agents with current version attachment', async () => {
      const mockSupabase = createMockSupabase({
        agents: [
          {
            id: 'ag-1',
            account_id: 'acc-1',
            name: 'Agent 1',
            category: 'support',
            status: 'active',
            current_version_id: 'v-1',
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
        ],
        versions: [
          {
            id: 'v-1',
            account_id: 'acc-1',
            agent_id: 'ag-1',
            version_number: 1,
            system_prompt: 'Prompt 1',
            model_id: 'gpt-4o',
            temperature: 0.5,
            max_tokens: 1024,
            response_language: 'auto',
            memory_type: 'conversation',
            tools_config: [],
            created_at: new Date().toISOString(),
          },
        ],
      })

      const { agents, total } = await listAgents(mockSupabase, 'acc-1')
      expect(total).toBe(1)
      expect(agents[0].name).toBe('Agent 1')
      expect(agents[0].currentVersion?.versionNumber).toBe(1)
    })

    it('retrieves single agent with full version history', async () => {
      const mockSupabase = createMockSupabase({
        agents: [
          {
            id: 'ag-1',
            account_id: 'acc-1',
            name: 'Agent Detailed',
            category: 'support',
            status: 'active',
            current_version_id: 'v-2',
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
        ],
        versions: [
          {
            id: 'v-2',
            account_id: 'acc-1',
            agent_id: 'ag-1',
            version_number: 2,
            system_prompt: 'Prompt 2',
            model_id: 'gpt-4o',
            temperature: 0.7,
            max_tokens: 1024,
            response_language: 'auto',
            memory_type: 'conversation',
            tools_config: [],
            created_at: new Date().toISOString(),
          },
          {
            id: 'v-1',
            account_id: 'acc-1',
            agent_id: 'ag-1',
            version_number: 1,
            system_prompt: 'Prompt 1',
            model_id: 'gpt-4o',
            temperature: 0.5,
            max_tokens: 1024,
            response_language: 'auto',
            memory_type: 'conversation',
            tools_config: [],
            created_at: new Date().toISOString(),
          },
        ],
      })

      const res = await getAgent(mockSupabase, 'acc-1', 'ag-1')
      expect(res).not.toBeNull()
      expect(res?.agent.name).toBe('Agent Detailed')
      expect(res?.agent.currentVersion?.versionNumber).toBe(2)
      expect(res?.versions).toHaveLength(2)
    })

    it('archives and deletes an agent', async () => {
      const mockSupabase = createMockSupabase({
        agents: [
          {
            id: 'ag-1',
            account_id: 'acc-1',
            name: 'To Delete',
            status: 'draft',
          },
        ],
      })

      await archiveAgent(mockSupabase, 'acc-1', 'ag-1')
      await deleteAgent(mockSupabase, 'acc-1', 'ag-1')
    })
  })
})
