import { describe, it, expect, vi } from 'vitest'
import {
  resolveAgentExecution,
  extractProviderKeyFromModelId,
} from './resolver'
import {
  AgentNotFoundError,
  AgentInactiveError,
  ProviderCredentialsMissingError,
  RuntimeError,
} from './types'
import { encrypt } from '../../whatsapp/encryption'
import type { SupabaseClient } from '@supabase/supabase-js'

process.env.ENCRYPTION_KEY =
  process.env.ENCRYPTION_KEY ||
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'

describe('Central Agent Runtime: Agent & Version Resolver (Plan 04-01)', () => {
  const accountId = 'acc-1111-2222'
  const otherAccountId = 'acc-9999-8888'

  const activeAgent: Record<string, unknown> = {
    id: 'agent-1',
    account_id: accountId,
    name: 'Sales Concierge',
    description: 'Autonomous sales qualifying agent',
    avatar_url: 'https://example.com/avatar.png',
    category: 'sales',
    status: 'active',
    current_version_id: 'ver-1',
    created_by: 'user-1',
    created_at: '2026-03-01T10:00:00.000Z',
    updated_at: '2026-03-01T10:00:00.000Z',
  }

  const inactiveAgent: Record<string, unknown> = {
    id: 'agent-inactive',
    account_id: accountId,
    name: 'Draft Assistant',
    status: 'draft',
    current_version_id: 'ver-draft',
    created_at: '2026-03-01T11:00:00.000Z',
  }

  const version1: Record<string, unknown> = {
    id: 'ver-1',
    account_id: accountId,
    agent_id: 'agent-1',
    version_number: 1,
    system_prompt: 'You are a helpful sales assistant.',
    model_id: 'openai:gpt-4o',
    temperature: 0.7,
    max_tokens: 1024,
    response_language: 'en',
    memory_type: 'conversation',
    tools_config: [
      { id: 'crm_contact_lookup', name: 'Contact Lookup', enabled: true },
    ],
    change_summary: 'Initial version',
    created_at: '2026-03-01T10:00:00.000Z',
  }

  const version2Pinned: Record<string, unknown> = {
    id: 'ver-2-pinned',
    account_id: accountId,
    agent_id: 'agent-1',
    version_number: 2,
    system_prompt: 'You are an advanced sales assistant.',
    model_id: 'anthropic:claude-3-5-sonnet-20241022',
    temperature: 0.5,
    max_tokens: 2048,
    response_language: 'auto',
    memory_type: 'session',
    tools_config: [
      { id: 'crm_contact_lookup', name: 'Contact Lookup', enabled: true },
      { id: 'crm_create_deal', name: 'Create Deal', enabled: true },
    ],
    change_summary: 'Upgraded model and tools',
    created_at: '2026-03-02T10:00:00.000Z',
  }

  const rawApiKey = 'sk-test-live-key-xyz123'
  const encryptedApiKey = encrypt(rawApiKey)

  const providerRecord: Record<string, unknown> = {
    id: 'prov-openai',
    account_id: accountId,
    provider_key: 'openai',
    is_enabled: true,
    is_default: true,
  }

  const credentialRecord: Record<string, unknown> = {
    id: 'cred-1',
    provider_id: 'prov-openai',
    account_id: accountId,
    encrypted_api_key: encryptedApiKey,
    status: 'active',
  }

  function createMockSupabase(overrides?: {
    agents?: Record<string, unknown>[]
    versions?: Record<string, unknown>[]
    conversations?: Record<string, unknown>[]
    providers?: Record<string, unknown>[]
    credentials?: Record<string, unknown>[]
  }) {
    const agents = overrides?.agents ?? [activeAgent, inactiveAgent]
    const versions = overrides?.versions ?? [version1, version2Pinned]
    const conversations = overrides?.conversations ?? []
    const providers = overrides?.providers ?? [providerRecord]
    const credentials = overrides?.credentials ?? [credentialRecord]

    return {
      from: vi.fn((table: string) => {
        return {
          select: vi.fn(() => {
            let filterAcc: string | null = null
            let filterId: string | null = null
            let filterStatus: string | null = null
            let filterProviderKey: string | null = null
            let filterProviderId: string | null = null
            let filterAgentId: string | null = null
            let filterIsEnabled: boolean | null = null
            let filterIsDefault: boolean | null = null

            interface QueryChain {
              eq: (col: string, val: unknown) => QueryChain
              order: () => QueryChain
              limit: () => QueryChain
              maybeSingle: () => Promise<{ data: Record<string, unknown> | null; error: null }>
            }

            const chain: QueryChain = {
              eq: vi.fn((col: string, val: unknown) => {
                if (col === 'account_id') filterAcc = String(val)
                if (col === 'id') filterId = String(val)
                if (col === 'status') filterStatus = String(val)
                if (col === 'provider_key') filterProviderKey = String(val)
                if (col === 'provider_id') filterProviderId = String(val)
                if (col === 'agent_id') filterAgentId = String(val)
                if (col === 'is_enabled') filterIsEnabled = Boolean(val)
                if (col === 'is_default') filterIsDefault = Boolean(val)
                return chain
              }),
              order: vi.fn(() => chain),
              limit: vi.fn(() => chain),
              maybeSingle: vi.fn(async () => {
                if (table === 'ai_agents') {
                  const match = agents.find((a) => {
                    if (filterAcc && a.account_id !== filterAcc) return false
                    if (filterId && a.id !== filterId) return false
                    if (filterStatus && a.status !== filterStatus) return false
                    return true
                  })
                  return { data: match || null, error: null }
                }

                if (table === 'ai_agent_versions') {
                  const match = versions.find((v) => {
                    if (filterAcc && v.account_id !== filterAcc) return false
                    if (filterId && v.id !== filterId) return false
                    if (filterAgentId && v.agent_id !== filterAgentId) return false
                    return true
                  })
                  return { data: match || null, error: null }
                }

                if (table === 'conversations') {
                  const match = conversations.find((c) => {
                    if (filterAcc && c.account_id !== filterAcc) return false
                    if (filterId && c.id !== filterId) return false
                    return true
                  })
                  return { data: match || null, error: null }
                }

                if (table === 'ai_providers') {
                  const match = providers.find((p) => {
                    if (filterAcc && p.account_id !== filterAcc) return false
                    if (filterProviderKey && p.provider_key !== filterProviderKey) return false
                    if (filterIsEnabled !== null && p.is_enabled !== filterIsEnabled) return false
                    if (filterIsDefault !== null && p.is_default !== filterIsDefault) return false
                    return true
                  })
                  return { data: match || null, error: null }
                }

                if (table === 'ai_provider_credentials') {
                  const match = credentials.find((c) => {
                    if (filterAcc && c.account_id !== filterAcc) return false
                    if (filterProviderId && c.provider_id !== filterProviderId) return false
                    if (filterStatus && c.status !== filterStatus) return false
                    return true
                  })
                  return { data: match || null, error: null }
                }

                return { data: null, error: null }
              }),
            }
            return chain
          }),
        }
      }),
    } as unknown as SupabaseClient
  }

  describe('extractProviderKeyFromModelId', () => {
    it('accurately identifies provider prefixes across all 8 supported AI providers', () => {
      expect(extractProviderKeyFromModelId('openai:gpt-4o')).toBe('openai')
      expect(extractProviderKeyFromModelId('gpt-4o-mini')).toBe('openai')
      expect(extractProviderKeyFromModelId('anthropic:claude-3-5-sonnet')).toBe('anthropic')
      expect(extractProviderKeyFromModelId('claude-3-opus')).toBe('anthropic')
      expect(extractProviderKeyFromModelId('google_gemini:gemini-1.5-pro')).toBe('google_gemini')
      expect(extractProviderKeyFromModelId('gemini-1.5-flash')).toBe('google_gemini')
      expect(extractProviderKeyFromModelId('deepseek:deepseek-chat')).toBe('deepseek')
      expect(extractProviderKeyFromModelId('deepseek-reasoner')).toBe('deepseek')
      expect(extractProviderKeyFromModelId('mistral:mistral-large-latest')).toBe('mistral')
      expect(extractProviderKeyFromModelId('groq:llama-3-70b-8192')).toBe('groq')
      expect(extractProviderKeyFromModelId('together:meta-llama/llama-3-70b-instruct')).toBe('together')
      expect(extractProviderKeyFromModelId('ollama:llama3')).toBe('ollama')
    })
  })

  describe('resolveAgentExecution', () => {
    it('resolves the default active agent and decrypts provider credentials in-memory', async () => {
      const mockDb = createMockSupabase()

      const context = await resolveAgentExecution(
        {
          accountId,
          incomingMessage: 'Hello there!',
          channel: 'whatsapp',
        },
        mockDb,
      )

      expect(context.agent.id).toBe('agent-1')
      expect(context.agent.name).toBe('Sales Concierge')
      expect(context.version.id).toBe('ver-1')
      expect(context.version.versionNumber).toBe(1)
      expect(context.providerKey).toBe('openai')
      expect(context.modelId).toBe('openai:gpt-4o')
      expect(context.decryptedApiKey).toBe(rawApiKey)
      expect(context.fallbackApplied).toBe(false)
      expect(context.toolsConfig).toHaveLength(1)
    })

    it('resolves preferredAgentId over conversation or default active agent', async () => {
      const customAgent = {
        id: 'agent-custom-99',
        account_id: accountId,
        name: 'Technical Support',
        status: 'active',
        current_version_id: 'ver-custom',
      }
      const customVersion = {
        ...version1,
        id: 'ver-custom',
        agent_id: 'agent-custom-99',
      }
      const mockDb = createMockSupabase({
        agents: [activeAgent, customAgent],
        versions: [version1, version2Pinned, customVersion],
      })

      const context = await resolveAgentExecution(
        {
          accountId,
          preferredAgentId: 'agent-custom-99',
          incomingMessage: 'API issue',
          channel: 'inbox',
        },
        mockDb,
      )

      expect(context.agent.id).toBe('agent-custom-99')
      expect(context.agent.name).toBe('Technical Support')
    })

    it('resolves conversation active_agent_id when preferredAgentId is not provided', async () => {
      const convAgent = {
        id: 'agent-conv-assigned',
        account_id: accountId,
        name: 'Onboarding Coach',
        status: 'active',
        current_version_id: 'ver-conv',
      }
      const convVersion = {
        ...version1,
        id: 'ver-conv',
        agent_id: 'agent-conv-assigned',
      }
      const conv = {
        id: 'conv-101',
        account_id: accountId,
        active_agent_id: 'agent-conv-assigned',
        active_agent_version_id: null,
      }
      const mockDb = createMockSupabase({
        agents: [activeAgent, convAgent],
        versions: [version1, version2Pinned, convVersion],
        conversations: [conv],
      })

      const context = await resolveAgentExecution(
        {
          accountId,
          conversationId: 'conv-101',
          incomingMessage: 'How do I onboard?',
          channel: 'whatsapp',
        },
        mockDb,
      )

      expect(context.agent.id).toBe('agent-conv-assigned')
      expect(context.agent.name).toBe('Onboarding Coach')
    })

    it('loads pinnedVersionId over agent.current_version_id with full immutable snapshot', async () => {
      const anthropicRawKey = 'sk-ant-live-999'
      const anthropicEncrypted = encrypt(anthropicRawKey)

      const mockDb = createMockSupabase({
        providers: [
          providerRecord,
          {
            id: 'prov-anthropic',
            account_id: accountId,
            provider_key: 'anthropic',
            is_enabled: true,
            is_default: false,
          },
        ],
        credentials: [
          credentialRecord,
          {
            id: 'cred-ant',
            provider_id: 'prov-anthropic',
            account_id: accountId,
            encrypted_api_key: anthropicEncrypted,
            status: 'active',
          },
        ],
      })

      const context = await resolveAgentExecution(
        {
          accountId,
          pinnedVersionId: 'ver-2-pinned',
          incomingMessage: 'I need a deal created',
          channel: 'whatsapp',
        },
        mockDb,
      )

      expect(context.version.id).toBe('ver-2-pinned')
      expect(context.version.versionNumber).toBe(2)
      expect(context.providerKey).toBe('anthropic')
      expect(context.modelId).toBe('anthropic:claude-3-5-sonnet-20241022')
      expect(context.decryptedApiKey).toBe(anthropicRawKey)
      expect(context.temperature).toBe(0.5)
      expect(context.maxTokens).toBe(2048)
      expect(context.memoryType).toBe('session')
      expect(context.toolsConfig).toHaveLength(2)
    })

    it('resolves Ollama models without requiring credentials or API keys', async () => {
      const ollamaVersion = {
        id: 'ver-ollama',
        account_id: accountId,
        agent_id: 'agent-1',
        version_number: 3,
        system_prompt: 'Local inference agent',
        model_id: 'ollama:llama3',
        temperature: 0.7,
        max_tokens: 1024,
        response_language: 'en',
        memory_type: 'conversation',
        tools_config: [],
      }

      const mockDb = createMockSupabase({
        versions: [version1, ollamaVersion],
      })

      const context = await resolveAgentExecution(
        {
          accountId,
          pinnedVersionId: 'ver-ollama',
          incomingMessage: 'Local turn',
          channel: 'test',
        },
        mockDb,
      )

      expect(context.providerKey).toBe('ollama')
      expect(context.modelId).toBe('ollama:llama3')
      expect(context.decryptedApiKey).toBe('')
    })

    // ------------------------------------------------------------
    // Security & Tenant Isolation Tests
    // ------------------------------------------------------------

    it('enforces tenant isolation: refuses to resolve an agent belonging to a different account', async () => {
      const mockDb = createMockSupabase()

      await expect(
        resolveAgentExecution(
          {
            accountId: otherAccountId, // foreign account
            preferredAgentId: 'agent-1',
            incomingMessage: 'Exploit attempt',
            channel: 'whatsapp',
          },
          mockDb,
        ),
      ).rejects.toThrow(AgentNotFoundError)
    })

    it('enforces tenant isolation: refuses to load version snapshot belonging to a different account', async () => {
      const foreignVersion = {
        ...version1,
        id: 'ver-foreign',
        account_id: otherAccountId,
      }
      const mockDb = createMockSupabase({
        versions: [foreignVersion],
      })

      await expect(
        resolveAgentExecution(
          {
            accountId,
            pinnedVersionId: 'ver-foreign',
            incomingMessage: 'Cross-tenant version probe',
            channel: 'whatsapp',
          },
          mockDb,
        ),
      ).rejects.toThrow(RuntimeError)
    })

    it('enforces tenant isolation: refuses credentials belonging to another account', async () => {
      const foreignCredential = {
        ...credentialRecord,
        account_id: otherAccountId,
      }
      const mockDb = createMockSupabase({
        credentials: [foreignCredential],
      })

      await expect(
        resolveAgentExecution(
          {
            accountId,
            incomingMessage: 'Key probe',
            channel: 'whatsapp',
          },
          mockDb,
        ),
      ).rejects.toThrow(ProviderCredentialsMissingError)
    })

    it('rejects inactive or draft agents with AgentInactiveError', async () => {
      const mockDb = createMockSupabase({
        agents: [inactiveAgent],
      })

      await expect(
        resolveAgentExecution(
          {
            accountId,
            preferredAgentId: 'agent-inactive',
            incomingMessage: 'Hello',
            channel: 'whatsapp',
          },
          mockDb,
        ),
      ).rejects.toThrow(AgentInactiveError)
    })

    it('fails closed when encrypted ciphertext is corrupted or tampered with', async () => {
      const tamperedCredential = {
        ...credentialRecord,
        encrypted_api_key: 'bad-iv:corrupt-data:bad-tag',
      }
      const mockDb = createMockSupabase({
        credentials: [tamperedCredential],
      })

      await expect(
        resolveAgentExecution(
          {
            accountId,
            incomingMessage: 'Cipher test',
            channel: 'whatsapp',
          },
          mockDb,
        ),
      ).rejects.toThrow(ProviderCredentialsMissingError)
    })

    it('never exposes decrypted API keys in error messages', async () => {
      const mockDb = createMockSupabase({
        credentials: [],
      })

      try {
        await resolveAgentExecution(
          {
            accountId,
            incomingMessage: 'Test',
            channel: 'whatsapp',
          },
          mockDb,
        )
        expect.unreachable('Should have thrown')
      } catch (err) {
        const errorMsg = (err as Error).message
        expect(errorMsg).not.toContain(rawApiKey)
        expect(errorMsg).toContain('openai')
      }
    })
  })
})
