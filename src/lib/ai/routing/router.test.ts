/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi } from 'vitest'
import { classifyTask } from './classifier'
import { evaluateAndRankCandidates } from './evaluator'
import { routeModelSelection } from './router'
import type { CandidateEvaluation } from './types'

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

describe('Smart Model Routing — Task Classifier', () => {
  it('classifies coding queries with code fences or keywords', () => {
    const res1 = classifyTask('```typescript\nconst x = 1\n```')
    expect(res1.taskType).toBe('coding')
    expect(res1.confidence).toBeGreaterThanOrEqual(0.8)

    const res2 = classifyTask('Write a Python function to parse JSON files')
    expect(res2.taskType).toBe('coding')

    const res3 = classifyTask('SELECT * FROM accounts WHERE id = 10')
    expect(res3.taskType).toBe('coding')
  })

  it('classifies mathematical reasoning tasks', () => {
    const res1 = classifyTask('Solve for x: 3x^2 + 5x - 2 = 0 with step-by-step logic')
    expect(res1.taskType).toBe('reasoning')

    const res2 = classifyTask('Calculate the trade-off analysis and logical deduction of Option A vs Option B')
    expect(res2.taskType).toBe('reasoning')
  })

  it('classifies structured data extraction requests', () => {
    const res = classifyTask('Extract the contact names, emails and phone numbers into structured JSON format')
    expect(res.taskType).toBe('data_extraction')
  })

  it('classifies fast replies and short greetings', () => {
    const res1 = classifyTask('hello')
    expect(res1.taskType).toBe('fast_reply')

    const res2 = classifyTask('ok thanks!')
    expect(res2.taskType).toBe('fast_reply')
  })

  it('classifies multimodal image tasks', () => {
    const res = classifyTask('Please examine this attached screenshot and read the diagram')
    expect(res.taskType).toBe('multimodal')
  })

  it('defaults to general_chat for open-ended questions', () => {
    const res = classifyTask('Tell me about customer support workflows for WhatsApp CRM')
    expect(res.taskType).toBe('general_chat')
  })
})

describe('Smart Model Routing — Multi-Criteria Evaluator', () => {
  const mockCandidates: CandidateEvaluation[] = [
    {
      modelId: 'openai:gpt-4o',
      modelName: 'GPT-4o',
      providerKey: 'openai',
      category: 'reasoning',
      isConnected: true,
      isHealthy: true,
      satisfiesCapabilities: true,
      estimatedCostUsd: 0.005,
      estimatedLatencyMs: 650,
      qualityTier: 5,
      costScore: 0,
      latencyScore: 0,
      qualityScore: 0,
      totalScore: 0,
    },
    {
      modelId: 'openai:gpt-4o-mini',
      modelName: 'GPT-4o Mini',
      providerKey: 'openai',
      category: 'general_chat',
      isConnected: true,
      isHealthy: true,
      satisfiesCapabilities: true,
      estimatedCostUsd: 0.0003,
      estimatedLatencyMs: 350,
      qualityTier: 3,
      costScore: 0,
      latencyScore: 0,
      qualityScore: 0,
      totalScore: 0,
    },
    {
      modelId: 'groq:llama-3.3-70b-versatile',
      modelName: 'Llama 3.3 70B (Groq)',
      providerKey: 'groq',
      category: 'fast_lightweight',
      isConnected: true,
      isHealthy: true,
      satisfiesCapabilities: true,
      estimatedCostUsd: 0.0007,
      estimatedLatencyMs: 140,
      qualityTier: 3,
      costScore: 0,
      latencyScore: 0,
      qualityScore: 0,
      totalScore: 0,
    },
  ]

  it('ranks lowest cost model first when strategy is lowest_cost', () => {
    const res = evaluateAndRankCandidates({
      candidates: mockCandidates,
      strategy: 'lowest_cost',
      taskType: 'general_chat',
    })

    expect(res.topCandidate?.modelId).toBe('openai:gpt-4o-mini')
    expect(res.decisionReason.toLowerCase()).toContain('lowest_cost')
  })

  it('ranks lowest latency model first when strategy is fastest_response', () => {
    const res = evaluateAndRankCandidates({
      candidates: mockCandidates,
      strategy: 'fastest_response',
      taskType: 'general_chat',
    })

    expect(res.topCandidate?.modelId).toBe('groq:llama-3.3-70b-versatile')
    expect(res.decisionReason.toLowerCase()).toContain('fastest_response')
  })

  it('ranks highest quality model first when strategy is quality_preferred', () => {
    const res = evaluateAndRankCandidates({
      candidates: mockCandidates,
      strategy: 'quality_preferred',
      taskType: 'general_chat',
    })

    expect(res.topCandidate?.modelId).toBe('openai:gpt-4o')
    expect(res.decisionReason.toLowerCase()).toContain('quality_preferred')
  })

  it('selects pinned model when strategy is explicit', () => {
    const res = evaluateAndRankCandidates({
      candidates: mockCandidates,
      strategy: 'explicit',
      taskType: 'general_chat',
      pinnedModelId: 'openai:gpt-4o',
    })

    expect(res.topCandidate?.modelId).toBe('openai:gpt-4o')
    expect(res.decisionReason.toLowerCase()).toContain('explicitly')
  })

  it('handles empty candidates gracefully', () => {
    const res = evaluateAndRankCandidates({
      candidates: [],
      strategy: 'balanced',
      taskType: 'general_chat',
    })

    expect(res.topCandidate).toBeNull()
    expect(res.rankedCandidates).toEqual([])
    expect(res.decisionReason).toContain('No connected and capable')
  })
})

describe('Smart Model Routing — routeModelSelection Orchestrator', () => {
  const accountId = 'acc-test-123'

  const mockSupabase: any = {
    from: vi.fn((table: string) => {
      if (table === 'ai_routing_policies') {
        return createChainableQuery({
          account_id: accountId,
          default_strategy: 'balanced',
          budget_limit_usd_per_turn: 0.10,
          monthly_budget_usd: 100.0,
          fallback_enabled: true,
          allowed_models: null,
          disabled_models: null,
        })
      }
      if (table === 'ai_provider_health') {
        return createChainableQuery([])
      }
      if (table === 'ai_providers') {
        return createChainableQuery([
          { id: 'prov-openai', provider_key: 'openai', is_enabled: true },
          { id: 'prov-groq', provider_key: 'groq', is_enabled: true },
        ])
      }
      if (table === 'ai_provider_credentials') {
        return createChainableQuery([
          { provider_id: 'prov-openai', status: 'active' },
          { provider_id: 'prov-groq', status: 'active' },
        ])
      }
      if (table === 'model_catalog') {
        return createChainableQuery([
          {
            id: 'openai:gpt-4o',
            model_id: 'gpt-4o',
            provider_key: 'openai',
            model_name: 'GPT-4o',
            category: 'flagship',
            context_window: 128000,
            max_output_tokens: 4096,
            supports_tools: true,
            supports_vision: true,
            supports_streaming: true,
            supports_structured_output: true,
            is_active: true,
          },
          {
            id: 'openai:gpt-4o-mini',
            model_id: 'gpt-4o-mini',
            provider_key: 'openai',
            model_name: 'GPT-4o Mini',
            category: 'balanced',
            context_window: 128000,
            max_output_tokens: 4096,
            supports_tools: true,
            supports_vision: true,
            supports_streaming: true,
            supports_structured_output: true,
            is_active: true,
          },
          {
            id: 'groq:llama-3.3-70b-versatile',
            model_id: 'llama-3.3-70b-versatile',
            provider_key: 'groq',
            model_name: 'Llama 3.3 70B',
            category: 'fast_lightweight',
            context_window: 128000,
            max_output_tokens: 4096,
            supports_tools: true,
            supports_vision: false,
            supports_streaming: true,
            supports_structured_output: false,
            is_active: true,
          },
        ])
      }
      if (table === 'current_model_pricing') {
        return createChainableQuery([
          {
            model_id: 'openai:gpt-4o',
            input_price_per_million: 2.5,
            output_price_per_million: 10.0,
            pricing_tier: 'standard',
          },
          {
            model_id: 'openai:gpt-4o-mini',
            input_price_per_million: 0.15,
            output_price_per_million: 0.6,
            pricing_tier: 'budget',
          },
          {
            model_id: 'groq:llama-3.3-70b-versatile',
            input_price_per_million: 0.59,
            output_price_per_million: 0.79,
            pricing_tier: 'budget',
          },
        ])
      }
      return createChainableQuery([])
    }),
  }

  it('routes to fastest model for short greeting with fastest_response strategy', async () => {
    const decision = await routeModelSelection(mockSupabase, {
      accountId,
      incomingMessage: 'Hello there!',
      strategyOverride: 'fastest_response',
    })

    expect(decision.selectedModelId).toBe('groq:llama-3.3-70b-versatile')
    expect(decision.selectedProvider).toBe('groq')
    expect(decision.fallbackChain.length).toBeGreaterThan(0)
  })

  it('routes to cheapest model with lowest_cost strategy', async () => {
    const decision = await routeModelSelection(mockSupabase, {
      accountId,
      incomingMessage: 'Summarize this customer note',
      strategyOverride: 'lowest_cost',
    })

    expect(decision.selectedModelId).toBe('openai:gpt-4o-mini')
    expect(decision.selectedProvider).toBe('openai')
  })

  it('disqualifies models that lack required capabilities', async () => {
    const decision = await routeModelSelection(mockSupabase, {
      accountId,
      incomingMessage: 'Inspect this image and extract the table',
      requiredCapabilities: {
        supportsVision: true,
      },
      strategyOverride: 'fastest_response',
    })

    // Groq model lacks vision, so it must be disqualified even if fastest
    expect(decision.selectedModelId).not.toBe('groq:llama-3.3-70b-versatile')
    const groqCandidate = decision.candidatesEvaluated.find(
      (c) => c.modelId === 'groq:llama-3.3-70b-versatile',
    )
    expect(groqCandidate?.satisfiesCapabilities).toBe(false)
    expect(groqCandidate?.rejectionReason).toContain('vision')
  })
})
