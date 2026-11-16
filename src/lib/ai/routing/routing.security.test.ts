/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi } from 'vitest'
import { logRoutingDecision } from './logger'
import { matchEligibleCandidates } from './matcher'
import type { RoutingDecision } from './types'

function createChainableQuery(data: any) {
  const query: any = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data, error: null }),
    then: (resolve: any) => resolve({ data, error: null }),
  }
  return query
}

describe('Smart Model Routing — Security & Multi-Tenant Isolation', () => {
  it('enforces compound account_id filter when querying provider credentials', async () => {
    let checkedCredsAccountId = false

    const credsQuery: any = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockImplementation((col: string, val: any) => {
        if (col === 'account_id') {
          expect(val).toBe('tenant-alpha')
          checkedCredsAccountId = true
        }
        return credsQuery
      }),
      in: vi.fn().mockReturnThis(),
      then: (resolve: any) =>
        resolve({
          data: [{ provider_id: 'prov-1', status: 'active' }],
          error: null,
        }),
    }

    const mockSupabase: any = {
      from: vi.fn((table: string) => {
        if (table === 'ai_providers') {
          return createChainableQuery([{ id: 'prov-1', provider_key: 'openai' }])
        }
        if (table === 'ai_provider_credentials') {
          return credsQuery
        }
        if (table === 'model_catalog') {
          return createChainableQuery([])
        }
        if (table === 'current_model_pricing') {
          return createChainableQuery([])
        }
        return createChainableQuery([])
      }),
    }

    await matchEligibleCandidates({
      supabase: mockSupabase,
      accountId: 'tenant-alpha',
    })

    expect(mockSupabase.from).toHaveBeenCalledWith('ai_providers')
    expect(mockSupabase.from).toHaveBeenCalledWith('ai_provider_credentials')
    expect(checkedCredsAccountId).toBe(true)
  })

  it('never leaks prompt content, credentials, or API tokens into ai_routing_decisions', async () => {
    let insertedRow: any = null

    const mockSupabase: any = {
      from: vi.fn((table: string) => {
        expect(table).toBe('ai_routing_decisions')
        return {
          insert: vi.fn().mockImplementation((row: any) => {
            insertedRow = row
            return Promise.resolve({ error: null })
          }),
        }
      }),
    }

    const mockDecision: RoutingDecision = {
      selectedModelId: 'openai:gpt-4o',
      selectedProvider: 'openai',
      strategy: 'balanced',
      taskType: 'coding',
      decisionReason: 'Optimal Pareto trade-off for coding task.',
      estimatedCostUsd: 0.005,
      estimatedLatencyMs: 600,
      candidatesEvaluated: [],
      fallbackChain: ['anthropic:claude-3-5-sonnet'],
    }

    await logRoutingDecision(mockSupabase, mockDecision, {
      accountId: 'tenant-beta',
      executionId: 'exec-xyz',
    })

    expect(insertedRow).not.toBeNull()
    expect(insertedRow.account_id).toBe('tenant-beta')
    expect(insertedRow.selected_model_id).toBe('openai:gpt-4o')

    // Stringify row to ensure no accidental prompt or secret leakage
    const serialized = JSON.stringify(insertedRow)
    expect(serialized).not.toContain('sk-')
    expect(serialized).not.toContain('password')
    expect(serialized).not.toContain('secret')
    expect(insertedRow).not.toHaveProperty('prompt')
    expect(insertedRow).not.toHaveProperty('apiKey')
    expect(insertedRow).not.toHaveProperty('incomingMessage')
  })

  it('strictly rejects models exceeding account budget ceiling', async () => {
    const mockSupabase: any = {
      from: vi.fn((table: string) => {
        if (table === 'ai_providers') {
          return createChainableQuery([{ id: 'p1', provider_key: 'openai' }])
        }
        if (table === 'ai_provider_credentials') {
          return createChainableQuery([{ provider_id: 'p1', status: 'active' }])
        }
        if (table === 'model_catalog') {
          return createChainableQuery([
            {
              id: 'openai:expensive-model',
              model_id: 'expensive-model',
              provider_key: 'openai',
              model_name: 'Expensive Frontier Model',
              category: 'reasoning',
              context_window: 128000,
              max_output_tokens: 4096,
              supports_tools: true,
              supports_vision: true,
              supports_streaming: true,
              supports_structured_output: true,
              is_active: true,
            },
          ])
        }
        if (table === 'current_model_pricing') {
          return createChainableQuery([
            {
              model_id: 'openai:expensive-model',
              input_price_per_million: 100.0,
              output_price_per_million: 300.0,
              pricing_tier: 'premium',
            },
          ])
        }
        return createChainableQuery([])
      }),
    }

    // Turn budget is $0.01, but 10,000 prompt tokens + 2,000 completion tokens costs $1.60
    const result = await matchEligibleCandidates({
      supabase: mockSupabase,
      accountId: 'tenant-budget',
      estimatedPromptTokens: 10000,
      expectedCompletionTokens: 2000,
      budgetLimitUsd: 0.01,
    })

    expect(result.eligible.length).toBe(0)
    expect(result.disqualified.length).toBe(1)
    expect(result.disqualified[0].rejectionReason).toContain('exceeds_budget')
  })
})
