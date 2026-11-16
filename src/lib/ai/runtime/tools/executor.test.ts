import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  executeToolCall,
  validateUrlSsrf,
  isPrivateOrReservedIp,
  type ToolSandboxContext,
} from './executor'
import {
  validateToolParameters,
  toOpenAiTools,
  toAnthropicTools,
  toGeminiTools,
} from './schemas'
import {
  ToolPermissionDeniedError,
  SSRFAttemptBlockedError,
} from '../types'
import type { AgentVersion, AgentToolConfig } from '../../agents/types'
import type { SupabaseClient } from '@supabase/supabase-js'
import dns from 'dns'

describe('Central Agent Runtime: Server-Side Tool Execution Sandbox (Plan 04-02)', () => {
  const accountId = 'acc-tools-test-111'
  const otherAccountId = 'acc-attacker-999'

  const enabledTools: AgentToolConfig[] = [
    { id: 'crm_contact_lookup', name: 'Contact Lookup', type: 'crm', description: 'Look up contact', enabled: true, parametersSchema: {} },
    { id: 'crm_create_deal', name: 'Create Deal', type: 'crm', description: 'Create deal', enabled: true, parametersSchema: {} },
    { id: 'knowledge_search', name: 'Knowledge Base Search', type: 'knowledge', description: 'Search knowledge', enabled: true, parametersSchema: {} },
    { id: 'human_handoff', name: 'Human Handoff', type: 'system', description: 'Handoff conversation', enabled: true, parametersSchema: {} },
    { id: 'custom_webhook', name: 'Custom Webhook', type: 'webhook', description: 'Dispatch webhook', enabled: true, parametersSchema: {} },
  ]

  const mockAgentVersion: AgentVersion = {
    id: 'ver-sandbox-1',
    accountId,
    agentId: 'agent-sandbox-1',
    versionNumber: 1,
    systemPrompt: 'You are an agent with full tool capabilities.',
    modelId: 'openai:gpt-4o',
    temperature: 0.7,
    maxTokens: 1024,
    responseLanguage: 'en',
    memoryType: 'conversation',
    toolsConfig: enabledTools,
    changeSummary: null,
    createdBy: null,
    createdAt: '2026-03-01T10:00:00Z',
  }

  beforeEach(() => {
    vi.clearAllMocks()
  })

  // ------------------------------------------------------------
  // 1. Predefined Schemas & Format Translators
  // ------------------------------------------------------------

  describe('Predefined Zod Parameter Validation & Translators', () => {
    it('validates correct parameters for all 5 standard tools', () => {
      expect(
        validateToolParameters('crm_contact_lookup', { phone: '+14155552671' }).success,
      ).toBe(true)

      expect(
        validateToolParameters('crm_create_deal', { title: 'New Expansion Deal', value: 5000 })
          .success,
      ).toBe(true)

      expect(
        validateToolParameters('knowledge_search', { query: 'refund policy', topK: 3 }).success,
      ).toBe(true)

      expect(
        validateToolParameters('human_handoff', { reason: 'Escalation requested' }).success,
      ).toBe(true)

      expect(
        validateToolParameters('custom_webhook', {
          endpoint: 'https://api.example.com/webhook',
          method: 'POST',
          payload: { event: 'order_created' },
        }).success,
      ).toBe(true)
    })

    it('rejects crm_contact_lookup when neither phone nor email is supplied', () => {
      const res = validateToolParameters('crm_contact_lookup', {})
      expect(res.success).toBe(false)
      if (!res.success) {
        expect(res.error).toContain('At least one of phone or email must be provided')
      }
    })

    it('rejects crm_create_deal when title is missing or empty', () => {
      const res = validateToolParameters('crm_create_deal', { value: 100 })
      expect(res.success).toBe(false)
      if (!res.success) {
        expect(res.error).toContain('Deal title is required')
      }
    })

    it('rejects custom_webhook with non-URL endpoint', () => {
      const res = validateToolParameters('custom_webhook', { endpoint: 'not-a-url' })
      expect(res.success).toBe(false)
    })

    it('rejects unknown or arbitrary tool names', () => {
      const res = validateToolParameters('run_arbitrary_shell_script', { cmd: 'rm -rf /' })
      expect(res.success).toBe(false)
      if (!res.success) {
        expect(res.error).toContain('Unrecognized or unauthorized tool name')
      }
    })

    it('translates enabled tools to OpenAI, Anthropic, and Gemini wire formats', () => {
      const openAiTools = toOpenAiTools(enabledTools)
      expect(openAiTools).toHaveLength(5)
      expect(openAiTools[0].type).toBe('function')
      expect(openAiTools[0].function.name).toBe('crm_contact_lookup')

      const anthropicTools = toAnthropicTools(enabledTools)
      expect(anthropicTools).toHaveLength(5)
      expect(anthropicTools[1].name).toBe('crm_create_deal')
      expect(anthropicTools[1].input_schema).toBeDefined()

      const geminiTools = toGeminiTools(enabledTools)
      expect(geminiTools).toHaveLength(1)
      expect(geminiTools[0].functionDeclarations).toHaveLength(5)
    })
  })

  // ------------------------------------------------------------
  // 2. Permission Enforcement against Immutable Version Snapshot
  // ------------------------------------------------------------

  describe('Immutable Agent Version Permission Enforcement', () => {
    it('throws ToolPermissionDeniedError if tool is not in agent tools_config', async () => {
      const versionWithoutWebhook: AgentVersion = {
        ...mockAgentVersion,
        toolsConfig: [
          { id: 'crm_contact_lookup', name: 'Contact Lookup', type: 'crm', description: 'Look up contact', enabled: true, parametersSchema: {} },
        ],
      }

      const context: ToolSandboxContext = {
        accountId,
        agentVersion: versionWithoutWebhook,
        executionId: 'exec-perm-1',
        supabase: {} as SupabaseClient,
      }

      await expect(
        executeToolCall(
          {
            toolCallId: 'call-1',
            toolName: 'custom_webhook',
            parameters: { endpoint: 'https://api.example.com' },
          },
          context,
        ),
      ).rejects.toThrow(ToolPermissionDeniedError)
    })

    it('throws ToolPermissionDeniedError if tool is configured but enabled is false', async () => {
      const versionWithDisabledTool: AgentVersion = {
        ...mockAgentVersion,
        toolsConfig: [
          { id: 'crm_create_deal', name: 'Create Deal', type: 'crm', description: 'Create deal', enabled: false, parametersSchema: {} },
        ],
      }

      const context: ToolSandboxContext = {
        accountId,
        agentVersion: versionWithDisabledTool,
        executionId: 'exec-perm-2',
        supabase: {} as SupabaseClient,
      }

      await expect(
        executeToolCall(
          {
            toolCallId: 'call-2',
            toolName: 'crm_create_deal',
            parameters: { title: 'Blocked deal' },
          },
          context,
        ),
      ).rejects.toThrow(ToolPermissionDeniedError)
    })
  })

  // ------------------------------------------------------------
  // 3. CRM Contact Lookup Tool & Tenant Isolation
  // ------------------------------------------------------------

  describe('CRM Contact Lookup Tool', () => {
    it('queries contacts within tenant account_id and returns matching records', async () => {
      const matchingContact = {
        id: 'contact-uuid-1',
        account_id: accountId,
        first_name: 'John',
        last_name: 'Doe',
        phone: '+14155552671',
        email: 'john@example.com',
        tags: ['vip'],
        custom_values: {},
      }

      interface QueryChain {
        eq: (col: string, val: unknown) => QueryChain
        limit: (n: number) => Promise<{ data: Record<string, unknown>[]; error: null }>
      }
      const mockQueryChain: QueryChain = {
        eq: vi.fn(() => mockQueryChain),
        limit: vi.fn().mockResolvedValue({
          data: [matchingContact],
          error: null,
        }),
      }

      const mockDb = {
        from: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnValue(mockQueryChain),
        }),
      } as unknown as SupabaseClient

      const context: ToolSandboxContext = {
        accountId,
        agentVersion: mockAgentVersion,
        executionId: 'exec-lookup-1',
        supabase: mockDb,
      }

      const result = await executeToolCall(
        {
          toolCallId: 'call-lookup-1',
          toolName: 'crm_contact_lookup',
          parameters: { phone: '+14155552671' },
        },
        context,
      )

      expect(result.success).toBe(true)
      expect(result.toolName).toBe('crm_contact_lookup')
      const out = result.output as { found: boolean; count: number; contacts: Record<string, unknown>[] }
      expect(out.found).toBe(true)
      expect(out.count).toBe(1)
      expect(out.contacts[0].first_name).toBe('John')
    })

    it('enforces tenant isolation: queries strictly filter by caller account_id', async () => {
      let queriedAccountId: string | null = null

      const mockDb = {
        from: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnValue({
            eq: vi.fn((col, val) => {
              if (col === 'account_id') queriedAccountId = val
              return {
                limit: vi.fn().mockResolvedValue({ data: [], error: null }),
              }
            }),
          }),
        }),
      } as unknown as SupabaseClient

      const context: ToolSandboxContext = {
        accountId,
        agentVersion: mockAgentVersion,
        executionId: 'exec-lookup-2',
        supabase: mockDb,
      }

      await executeToolCall(
        {
          toolCallId: 'call-lookup-2',
          toolName: 'crm_contact_lookup',
          parameters: { email: 'probe@other.com' },
        },
        context,
      )

      expect(queriedAccountId).toBe(accountId)
      expect(queriedAccountId).not.toBe(otherAccountId)
    })
  })

  // ------------------------------------------------------------
  // 4. CRM Create Deal Tool & Idempotency
  // ------------------------------------------------------------

  describe('CRM Create Deal Tool & Idempotency', () => {
    it('creates deal in pipeline and prevents duplicates on identical tool call replay', async () => {
      const insertedDeal = {
        id: 'deal-created-uuid-1',
        title: 'Enterprise License',
        value: 12000,
        stage_id: 'stage-1',
        created_at: '2026-03-01T12:00:00Z',
      }

      let insertCount = 0

      const mockDb = {
        from: vi.fn((table: string) => {
          if (table === 'deals') {
            return {
              select: vi.fn().mockReturnValue({
                eq: vi.fn().mockReturnValue({
                  eq: vi.fn().mockReturnValue({
                    order: vi.fn().mockReturnValue({
                      limit: vi.fn().mockReturnValue({
                        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
                      }),
                    }),
                  }),
                }),
              }),
              insert: vi.fn().mockImplementation(() => {
                insertCount++
                return {
                  select: vi.fn().mockReturnValue({
                    single: vi.fn().mockResolvedValue({ data: insertedDeal, error: null }),
                  }),
                }
              }),
            }
          }
          if (table === 'pipelines') {
            return {
              select: vi.fn().mockReturnValue({
                eq: vi.fn().mockReturnValue({
                  limit: vi.fn().mockReturnValue({
                    maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'pipe-1' }, error: null }),
                  }),
                }),
              }),
            }
          }
          if (table === 'pipeline_stages') {
            return {
              select: vi.fn().mockReturnValue({
                eq: vi.fn().mockReturnValue({
                  order: vi.fn().mockReturnValue({
                    limit: vi.fn().mockReturnValue({
                      maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'stage-1' }, error: null }),
                    }),
                  }),
                }),
              }),
            }
          }
          return {}
        }),
      } as unknown as SupabaseClient

      const context: ToolSandboxContext = {
        accountId,
        agentVersion: mockAgentVersion,
        executionId: 'exec-deal-idempotent-1',
        supabase: mockDb,
      }

      const request = {
        toolCallId: 'call-deal-turn-1',
        toolName: 'crm_create_deal',
        parameters: {
          title: 'Enterprise License',
          value: 12000,
          idempotencyKey: 'idemp-key-abc-123',
        },
      }

      // First invocation creates the deal
      const res1 = await executeToolCall(request, context)
      expect(res1.success).toBe(true)
      const out1 = res1.output as { duplicatePrevented: boolean; deal: Record<string, unknown> }
      expect(out1.duplicatePrevented).toBe(false)
      expect(insertCount).toBe(1)

      // Second invocation with identical idempotencyKey prevents duplicate insert
      const res2 = await executeToolCall(request, context)
      expect(res2.success).toBe(true)
      const out2 = res2.output as { duplicatePrevented: boolean; deal: Record<string, unknown> }
      expect(out2.duplicatePrevented).toBe(true)
      expect(insertCount).toBe(1) // Still exactly 1 insert executed!
    })
  })

  // ------------------------------------------------------------
  // 5. Phase 5 Decoupled Knowledge Search Stub
  // ------------------------------------------------------------

  describe('Decoupled Knowledge Search Stub (Phase 5 Stub)', () => {
    it('returns a structured unavailable response without throwing an exception', async () => {
      const context: ToolSandboxContext = {
        accountId,
        agentVersion: mockAgentVersion,
        executionId: 'exec-rag-stub-1',
        supabase: {} as SupabaseClient,
      }

      const result = await executeToolCall(
        {
          toolCallId: 'call-rag-1',
          toolName: 'knowledge_search',
          parameters: { query: 'Where is my order?' },
        },
        context,
      )

      expect(result.toolName).toBe('knowledge_search')
      expect(result.success).toBe(false)
      expect(result.unavailable).toBe(true)
      const out = result.output as { status: string; message: string; results: unknown[] }
      expect(out.status).toBe('unavailable')
      expect(out.message).toContain('Phase 5')
      expect(out.results).toEqual([])
    })
  })

  // ------------------------------------------------------------
  // 6. Human Handoff Tool
  // ------------------------------------------------------------

  describe('Human Handoff Tool', () => {
    it('updates conversation status to pending and disables bot auto-reply', async () => {
      let updatedData: Record<string, unknown> | null = null

      const mockDb = {
        from: vi.fn().mockReturnValue({
          update: vi.fn((data) => {
            updatedData = data
            return {
              eq: vi.fn().mockReturnValue({
                eq: vi.fn().mockResolvedValue({ error: null }),
              }),
            }
          }),
        }),
      } as unknown as SupabaseClient

      const context: ToolSandboxContext = {
        accountId,
        agentVersion: mockAgentVersion,
        executionId: 'exec-handoff-1',
        conversationId: 'conv-active-777',
        supabase: mockDb,
      }

      const result = await executeToolCall(
        {
          toolCallId: 'call-handoff-1',
          toolName: 'human_handoff',
          parameters: { reason: 'Customer demands supervisor', note: 'Order #4422 damaged' },
        },
        context,
      )

      expect(result.success).toBe(true)
      expect(updatedData).toBeDefined()
      const data = updatedData as unknown as Record<string, unknown>
      expect(data.status).toBe('pending')
      expect(data.ai_autoreply_disabled).toBe(true)
      expect(data.ai_handoff_summary).toBe('Customer demands supervisor')

      const out = result.output as { status: string; aiAutoreplyDisabled: boolean }
      expect(out.status).toBe('handed_off')
      expect(out.aiAutoreplyDisabled).toBe(true)
    })
  })

  // ------------------------------------------------------------
  // 7. SSRF Protection: IP Ranges, DNS Resolution & Redirect Defense
  // ------------------------------------------------------------

  describe('Advanced SSRF Defenses', () => {
    it('identifies private, loopback, link-local, and cloud metadata IPs', () => {
      // Loopback
      expect(isPrivateOrReservedIp('127.0.0.1')).toBe(true)
      expect(isPrivateOrReservedIp('127.10.20.30')).toBe(true)
      expect(isPrivateOrReservedIp('::1')).toBe(true)

      // RFC 1918 Private
      expect(isPrivateOrReservedIp('10.0.0.1')).toBe(true)
      expect(isPrivateOrReservedIp('10.254.254.254')).toBe(true)
      expect(isPrivateOrReservedIp('172.16.0.1')).toBe(true)
      expect(isPrivateOrReservedIp('172.31.255.255')).toBe(true)
      expect(isPrivateOrReservedIp('192.168.1.1')).toBe(true)

      // Cloud metadata & Link-local
      expect(isPrivateOrReservedIp('169.254.169.254')).toBe(true)
      expect(isPrivateOrReservedIp('169.254.1.1')).toBe(true)

      // Broadcast & Current network
      expect(isPrivateOrReservedIp('0.0.0.0')).toBe(true)
      expect(isPrivateOrReservedIp('255.255.255.255')).toBe(true)

      // Public routable IPs are NOT private
      expect(isPrivateOrReservedIp('8.8.8.8')).toBe(false)
      expect(isPrivateOrReservedIp('1.1.1.1')).toBe(false)
      expect(isPrivateOrReservedIp('104.21.5.12')).toBe(false)
    })

    it('blocks dangerous URL protocols like file:, gopher:, and ftp:', async () => {
      await expect(validateUrlSsrf('file:///etc/passwd')).rejects.toThrow(SSRFAttemptBlockedError)
      await expect(validateUrlSsrf('gopher://127.0.0.1:70/')).rejects.toThrow(SSRFAttemptBlockedError)
      await expect(validateUrlSsrf('ftp://public.server.com/test')).rejects.toThrow(SSRFAttemptBlockedError)
    })

    it('blocks localhost and internal domains directly', async () => {
      await expect(validateUrlSsrf('https://localhost:8080/hook')).rejects.toThrow(SSRFAttemptBlockedError)
      await expect(validateUrlSsrf('https://service.internal/hook')).rejects.toThrow(SSRFAttemptBlockedError)
      await expect(validateUrlSsrf('https://app.local/hook')).rejects.toThrow(SSRFAttemptBlockedError)
      await expect(validateUrlSsrf('https://169.254.169.254/latest/meta-data')).rejects.toThrow(
        SSRFAttemptBlockedError,
      )
    })

    it('blocks direct private IP literals in URLs', async () => {
      await expect(validateUrlSsrf('https://10.0.0.5/api')).rejects.toThrow(SSRFAttemptBlockedError)
      await expect(validateUrlSsrf('https://192.168.1.50:9000/api')).rejects.toThrow(
        SSRFAttemptBlockedError,
      )
    })

    it('post-DNS resolution check: blocks domains that resolve to private IPs', async () => {
      // Mock dns lookup to return a private IP for a deceptive public-looking hostname
      const spy = vi.spyOn(dns.promises, 'lookup') as unknown as {
        mockResolvedValueOnce: (val: unknown) => void
        mockRestore: () => void
      }
      spy.mockResolvedValueOnce([{ address: '10.0.0.99', family: 4 }])

      try {
        await expect(validateUrlSsrf('https://attacker-controlled-domain.com/evil')).rejects.toThrow(
          SSRFAttemptBlockedError,
        )
      } finally {
        spy.mockRestore()
      }
    })

    it('allows verified public HTTPS endpoints through SSRF check', async () => {
      const spy = vi.spyOn(dns.promises, 'lookup') as unknown as {
        mockResolvedValueOnce: (val: unknown) => void
        mockRestore: () => void
      }
      spy.mockResolvedValueOnce([{ address: '93.184.216.34', family: 4 }]) // example.com public IP

      try {
        const validated = await validateUrlSsrf('https://api.verified-vendor.com/webhooks')
        expect(validated).toBe('https://api.verified-vendor.com/webhooks')
      } finally {
        spy.mockRestore()
      }
    })
  })
})
