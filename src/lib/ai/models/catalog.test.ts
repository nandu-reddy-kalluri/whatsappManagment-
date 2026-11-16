import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  estimateCost,
  normalizePricingRow,
  filterCatalogModels,
  listCatalogModels,
  getCatalogModel,
  mergeDiscoveredModels,
  calculatePricingProvenance,
  type CatalogModel,
  type ModelPricing,
  type DiscoveredModelSummary,
} from './catalog'
import { discoverProviderModels } from './discovery'

describe('Model Catalog Engine & Pricing Calculator', () => {
  describe('estimateCost', () => {
    const samplePricing: ModelPricing = {
      modelId: 'gpt-4o',
      inputPricePerMillion: 2.5,
      outputPricePerMillion: 10.0,
      cachedInputPricePerMillion: 1.25,
      currency: 'USD',
      effectiveDate: '2026-01-01T00:00:00Z',
      sourceUrl: 'https://openai.com/api/pricing/',
      verifiedAt: '2026-01-01T00:00:00Z',
      isVerified: true,
      pricingTier: 'standard',
      verificationStatus: 'current',
    }

    it('returns zero and sets local_inference tier for Ollama without declaring zero total operating cost', () => {
      const freePricing: ModelPricing = {
        ...samplePricing,
        pricingTier: 'local_inference',
        inputPricePerMillion: 0,
        outputPricePerMillion: 0,
      }
      const cost = estimateCost(freePricing, 50000, 20000)
      expect(cost.inputCostUsd).toBe(0)
      expect(cost.outputCostUsd).toBe(0)
      expect(cost.cachedInputCostUsd).toBe(0)
      expect(cost.totalCostUsd).toBe(0)
      expect(cost.pricingTier).toBe('local_inference')
      expect(cost.formattedTotal).toBe('$0.000000')
      expect(cost.hasUnknownPricing).toBe(false)
    })

    it('flags unpriced models when pricing is null instead of fabricating prices', () => {
      const cost = estimateCost(null, 1000, 500)
      expect(cost.totalCostUsd).toBe(0)
      expect(cost.hasUnknownPricing).toBe(true)
      expect(cost.pricingTier).toBe('unpriced')
      expect(cost.formattedTotal).toContain('Pricing Unavailable')
    })

    it('calculates exact fractional USD cost for prompt and output tokens', () => {
      // 1,000 prompt tokens * $2.50 / 1M = $0.002500
      // 500 output tokens * $10.00 / 1M = $0.005000
      // Total = $0.007500
      const cost = estimateCost(samplePricing, 1000, 500)
      expect(cost.inputCostUsd).toBe(0.0025)
      expect(cost.outputCostUsd).toBe(0.005)
      expect(cost.totalCostUsd).toBe(0.0075)
      expect(cost.formattedTotal).toBe('$0.007500')
      expect(cost.hasUnknownPricing).toBe(false)
    })

    it('applies discounted rate for cached input tokens', () => {
      // 1,000 prompt tokens * $2.50 / 1M = $0.002500
      // 500 output tokens * $10.00 / 1M = $0.005000
      // 2,000 cached tokens * $1.25 / 1M = $0.002500
      // Total = $0.010000
      const cost = estimateCost(samplePricing, 1000, 500, 2000)
      expect(cost.cachedInputCostUsd).toBe(0.0025)
      expect(cost.totalCostUsd).toBe(0.01)
      expect(cost.formattedTotal).toBe('$0.010000')
    })

    it('clamps negative token values to 0 safely', () => {
      const cost = estimateCost(samplePricing, -100, -50)
      expect(cost.totalCostUsd).toBe(0)
      expect(cost.formattedTotal).toBe('$0.000000')
    })
  })

  describe('normalizePricingRow & Verification Status', () => {
    it('sets status to unverified if is_verified is false', () => {
      const res = normalizePricingRow({
        model_id: 'deepseek-chat',
        input_price_per_million: 0.27,
        output_price_per_million: 1.1,
        is_verified: false,
        verified_at: new Date().toISOString(),
      })
      expect(res.verificationStatus).toBe('unverified')
      expect(res.isVerified).toBe(false)
    })

    it('sets status to stale if verified_at is older than 180 days', () => {
      const oldDate = new Date(Date.now() - 190 * 24 * 60 * 60 * 1000).toISOString()
      const res = normalizePricingRow({
        model_id: 'gpt-4o',
        input_price_per_million: 2.5,
        output_price_per_million: 10,
        is_verified: true,
        verified_at: oldDate,
      })
      expect(res.verificationStatus).toBe('stale')
      expect(res.isVerified).toBe(true)
    })

    it('sets status to current if verified within 180 days', () => {
      const res = normalizePricingRow({
        model_id: 'claude-3-5-sonnet',
        input_price_per_million: 3,
        output_price_per_million: 15,
        is_verified: true,
        verified_at: new Date().toISOString(),
      })
      expect(res.verificationStatus).toBe('current')
    })
  })

  describe('filterCatalogModels', () => {
    const sampleModels: CatalogModel[] = [
      {
        id: 'gpt-4o',
        providerKey: 'openai',
        modelName: 'GPT-4o',
        category: 'general_chat',
        contextWindow: 128000,
        maxOutputTokens: 16384,
        supportsTools: true,
        supportsVision: true,
        supportsStreaming: true,
        supportsStructuredOutput: true,
        pricing: {
          modelId: 'gpt-4o',
          inputPricePerMillion: 2.5,
          outputPricePerMillion: 10.0,
          cachedInputPricePerMillion: 1.25,
          currency: 'USD',
          effectiveDate: '2026-01-01',
          sourceUrl: 'https://openai.com/api/pricing/',
          verifiedAt: '2026-01-01',
          isVerified: true,
          pricingTier: 'standard',
          verificationStatus: 'current',
        },
        isConnected: true,
      },
      {
        id: 'gemini-2.0-flash',
        providerKey: 'google_gemini',
        modelName: 'Gemini 2.0 Flash',
        category: 'fast_lightweight',
        contextWindow: 1048576,
        maxOutputTokens: 8192,
        supportsTools: true,
        supportsVision: true,
        supportsStreaming: true,
        supportsStructuredOutput: true,
        pricing: {
          modelId: 'gemini-2.0-flash',
          inputPricePerMillion: 0.1,
          outputPricePerMillion: 0.4,
          cachedInputPricePerMillion: 0.025,
          currency: 'USD',
          effectiveDate: '2026-01-01',
          sourceUrl: 'https://ai.google.dev/pricing',
          verifiedAt: '2026-01-01',
          isVerified: true,
          pricingTier: 'standard',
          verificationStatus: 'current',
        },
        isConnected: false,
      },
      {
        id: 'deepseek-reasoner',
        providerKey: 'deepseek',
        modelName: 'DeepSeek R1 Reasoner',
        category: 'reasoning',
        contextWindow: 64000,
        maxOutputTokens: 8192,
        supportsTools: false,
        supportsVision: false,
        supportsStreaming: true,
        supportsStructuredOutput: false,
        pricing: {
          modelId: 'deepseek-reasoner',
          inputPricePerMillion: 0.55,
          outputPricePerMillion: 2.19,
          cachedInputPricePerMillion: 0.14,
          currency: 'USD',
          effectiveDate: '2026-01-01',
          sourceUrl: 'https://api-docs.deepseek.com',
          verifiedAt: '2026-01-01',
          isVerified: true,
          pricingTier: 'standard',
          verificationStatus: 'current',
        },
        isConnected: true,
      },
    ]

    it('filters by search term matching name, id, or provider', () => {
      const res = filterCatalogModels(sampleModels, { search: 'gemini' })
      expect(res).toHaveLength(1)
      expect(res[0].id).toBe('gemini-2.0-flash')
    })

    it('filters by providerKey', () => {
      const res = filterCatalogModels(sampleModels, { provider: 'openai' })
      expect(res).toHaveLength(1)
      expect(res[0].id).toBe('gpt-4o')
    })

    it('filters by category', () => {
      const res = filterCatalogModels(sampleModels, { category: 'reasoning' })
      expect(res).toHaveLength(1)
      expect(res[0].id).toBe('deepseek-reasoner')
    })

    it('filters by capability flags', () => {
      const toolsOnly = filterCatalogModels(sampleModels, { supportsTools: true })
      expect(toolsOnly).toHaveLength(2)

      const visionOnly = filterCatalogModels(sampleModels, { supportsVision: true })
      expect(visionOnly).toHaveLength(2)
      expect(visionOnly.map((m) => m.id)).not.toContain('deepseek-reasoner')
    })

    it('filters by onlyConnected: true', () => {
      const connected = filterCatalogModels(sampleModels, { onlyConnected: true })
      expect(connected).toHaveLength(2)
      expect(connected.map((m) => m.id)).toEqual(['deepseek-reasoner', 'gpt-4o'])
    })

    it('sorts by contextWindow descending', () => {
      const sorted = filterCatalogModels(sampleModels, { sortBy: 'context_desc' })
      expect(sorted[0].id).toBe('gemini-2.0-flash') // 1M tokens
      expect(sorted[1].id).toBe('gpt-4o') // 128k tokens
      expect(sorted[2].id).toBe('deepseek-reasoner') // 64k tokens
    })

    it('sorts by input price ascending and descending', () => {
      const asc = filterCatalogModels(sampleModels, { sortBy: 'price_asc' })
      expect(asc[0].id).toBe('gemini-2.0-flash') // $0.10
      expect(asc[1].id).toBe('deepseek-reasoner') // $0.55
      expect(asc[2].id).toBe('gpt-4o') // $2.50

      const desc = filterCatalogModels(sampleModels, { sortBy: 'price_desc' })
      expect(desc[0].id).toBe('gpt-4o') // $2.50
      expect(desc[1].id).toBe('deepseek-reasoner') // $0.55
      expect(desc[2].id).toBe('gemini-2.0-flash') // $0.10
    })
  })

  describe('listCatalogModels & getCatalogModel with Mock Supabase', () => {
    function createMockClient() {
      const mockCatalogRows = [
        {
          id: 'gpt-4o',
          provider_key: 'openai',
          model_name: 'GPT-4o',
          category: 'general_chat',
          context_window: 128000,
          max_output_tokens: 16384,
          supports_tools: true,
          supports_vision: true,
          supports_streaming: true,
          supports_structured_output: true,
        },
      ]
      const mockPricingRows = [
        {
          model_id: 'gpt-4o',
          input_price_per_million: 2.5,
          output_price_per_million: 10.0,
          cached_input_price_per_million: 1.25,
          currency: 'USD',
          effective_date: '2026-01-01',
          source_url: 'https://openai.com/api/pricing/',
          verified_at: '2026-01-01',
          is_verified: true,
          pricing_tier: 'standard',
          verification_status: 'current',
        },
      ]

      return {
        from: (table: string) => {
          let selectedId: string | null = null
          const builder: Record<string, unknown> = {
            select: () => builder,
            order: () => builder,
            eq: (_col: string, val: string) => {
              selectedId = val
              return builder
            },
            maybeSingle: async () => {
              if (table === 'model_catalog') {
                const found = mockCatalogRows.find((r) => r.id === selectedId) || null
                return { data: found, error: null }
              }
              const found = mockPricingRows.find((r) => r.model_id === selectedId) || null
              return { data: found, error: null }
            },
            then: (resolve: (val: unknown) => unknown) => {
              if (table === 'model_catalog') {
                return Promise.resolve({ data: mockCatalogRows, error: null }).then(resolve)
              }
              return Promise.resolve({ data: mockPricingRows, error: null }).then(resolve)
            },
          }
          return builder
        },
      }
    }

    it('queries and combines model_catalog and current_model_pricing', async () => {
      const mockSupabase = createMockClient() as unknown as Parameters<typeof listCatalogModels>[0]
      const models = await listCatalogModels(mockSupabase, {}, ['openai'])

      expect(models).toHaveLength(1)
      expect(models[0].id).toBe('gpt-4o')
      expect(models[0].isConnected).toBe(true)
      expect(models[0].pricing?.inputPricePerMillion).toBe(2.5)
      expect(models[0].pricing?.verificationStatus).toBe('current')
    })

    it('retrieves single model by ID via getCatalogModel', async () => {
      const mockSupabase = createMockClient() as unknown as Parameters<typeof getCatalogModel>[0]
      const model = await getCatalogModel(mockSupabase, 'gpt-4o')

      expect(model).not.toBeNull()
      expect(model!.id).toBe('gpt-4o')
      expect(model!.modelName).toBe('GPT-4o')
      expect(model!.pricing?.outputPricePerMillion).toBe(10)
    })

    it('falls back to default market models when database has no records or errors', async () => {
      const emptyMockSupabase = {
        from: () => ({
          select: () => ({
            order: () => Promise.resolve({ data: [], error: null }),
            eq: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: null }) }),
          }),
        }),
      } as unknown as Parameters<typeof listCatalogModels>[0]

      const fallbackModels = await listCatalogModels(emptyMockSupabase, {}, ['xai', 'google_gemini'])

      expect(fallbackModels.length).toBeGreaterThan(10)
      const grok = fallbackModels.find((m) => m.id === 'grok-2-latest')
      expect(grok).toBeDefined()
      expect(grok?.providerKey).toBe('xai')
      expect(grok?.isConnected).toBe(true)

      const gemini = fallbackModels.find((m) => m.id === 'gemini-2.0-flash')
      expect(gemini).toBeDefined()
      expect(gemini?.providerKey).toBe('google_gemini')
      expect(gemini?.isConnected).toBe(true)
    })
  })

  describe('discoverProviderModels', () => {
    const originalFetch = global.fetch

    beforeEach(() => {
      global.fetch = vi.fn()
    })

    afterEach(() => {
      global.fetch = originalFetch
    })

    it('discovers models from Ollama /api/tags endpoint', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          models: [
            { name: 'llama3.2:latest', model: 'llama3.2' },
            { name: 'qwen2.5-coder:7b', model: 'qwen2.5-coder' },
          ],
        }),
      } as Response)

      const models = await discoverProviderModels('ollama')
      expect(models).toHaveLength(2)
      expect(models[0].id).toBe('llama3.2')
      expect(models[0].providerKey).toBe('ollama')
      expect(models[1].id).toBe('qwen2.5-coder')
    })

    it('discovers models from Google Gemini /models endpoint', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          models: [
            {
              name: 'models/gemini-2.0-flash',
              displayName: 'Gemini 2.0 Flash',
              inputTokenLimit: 1048576,
            },
          ],
        }),
      } as Response)

      const models = await discoverProviderModels('google_gemini', 'fake-key')
      expect(models).toHaveLength(1)
      expect(models[0].id).toBe('gemini-2.0-flash')
      expect(models[0].name).toBe('Gemini 2.0 Flash')
      expect(models[0].contextWindow).toBe(1048576)
    })

    it('discovers models from OpenAI-compatible /v1/models endpoint', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          data: [{ id: 'llama-3.3-70b-versatile' }, { id: 'mixtral-8x7b-32768' }],
        }),
      } as Response)

      const models = await discoverProviderModels('groq', 'fake-groq-key')
      expect(models).toHaveLength(2)
      expect(models[0].id).toBe('llama-3.3-70b-versatile')
      expect(models[1].id).toBe('mixtral-8x7b-32768')
    })

    it('blocks SSRF on cloud metadata endpoints', async () => {
      await expect(
        discoverProviderModels('openai', 'key', 'http://169.254.169.254/v1'),
      ).rejects.toThrow('SSRF blocked')
    })
  })

  describe('Dynamic Model Discovery Merging & State Resilience (Task 2)', () => {
    const baseCatalog: CatalogModel[] = [
      {
        id: 'gpt-4o',
        providerKey: 'openai',
        modelName: 'GPT-4o',
        category: 'general_chat',
        contextWindow: 128000,
        maxOutputTokens: 16384,
        supportsTools: true,
        supportsVision: true,
        supportsStreaming: true,
        supportsStructuredOutput: true,
        pricing: null,
      },
    ]

    it('newly discovered uncataloged model appears in the list with isDiscovered: true', () => {
      const incoming: DiscoveredModelSummary[] = [
        {
          id: 'qwen2.5-coder:7b',
          name: 'Qwen 2.5 Coder 7B',
          providerKey: 'ollama',
          category: 'coding',
          contextWindow: 32768,
          isCatalogMatch: false,
        },
      ]

      const uncataloged = mergeDiscoveredModels(baseCatalog, [], incoming)
      expect(uncataloged).toHaveLength(1)
      expect(uncataloged[0].id).toBe('qwen2.5-coder:7b')
      expect(uncataloged[0].modelName).toBe('Qwen 2.5 Coder 7B')
      expect(uncataloged[0].providerKey).toBe('ollama')
      expect(uncataloged[0].category).toBe('coding')
      expect(uncataloged[0].isDiscovered).toBe(true)
      expect(uncataloged[0].isConnected).toBe(true)
      expect(uncataloged[0].pricing).toBeNull()
    })

    it('catalog-matched model does not appear twice in uncataloged list', () => {
      const incoming: DiscoveredModelSummary[] = [
        {
          id: 'gpt-4o', // Already in baseCatalog
          name: 'GPT-4o',
          providerKey: 'openai',
          isCatalogMatch: true,
        },
        {
          id: 'deepseek-r1:8b',
          name: 'DeepSeek R1 8B',
          providerKey: 'ollama',
          isCatalogMatch: false,
        },
      ]

      const uncataloged = mergeDiscoveredModels(baseCatalog, [], incoming)
      expect(uncataloged).toHaveLength(1)
      expect(uncataloged[0].id).toBe('deepseek-r1:8b')
      // Catalog model is not duplicated
      const combined = [...baseCatalog, ...uncataloged]
      expect(combined.filter((m) => m.id === 'gpt-4o')).toHaveLength(1)
    })

    it('repeated discovery does not create duplicate entries and updates existing', () => {
      const initialIncoming: DiscoveredModelSummary[] = [
        {
          id: 'custom-model:v1',
          name: 'Custom Model v1',
          providerKey: 'ollama',
          contextWindow: 8192,
        },
      ]

      const firstPass = mergeDiscoveredModels(baseCatalog, [], initialIncoming)
      expect(firstPass).toHaveLength(1)
      expect(firstPass[0].contextWindow).toBe(8192)

      // Second discovery run with updated contextWindow and an additional model
      const secondIncoming: DiscoveredModelSummary[] = [
        {
          id: 'custom-model:v1',
          name: 'Custom Model v1 (Updated)',
          providerKey: 'ollama',
          contextWindow: 16384,
        },
        {
          id: 'custom-model:v2',
          name: 'Custom Model v2',
          providerKey: 'ollama',
        },
      ]

      const secondPass = mergeDiscoveredModels(baseCatalog, firstPass, secondIncoming)
      expect(secondPass).toHaveLength(2)
      // Updated the existing model without duplicating
      const v1Matches = secondPass.filter((m) => m.id === 'custom-model:v1')
      expect(v1Matches).toHaveLength(1)
      expect(v1Matches[0].modelName).toBe('Custom Model v1 (Updated)')
      expect(v1Matches[0].contextWindow).toBe(16384)
    })

    it('discovery with partial or missing metadata does not crash and applies safe defaults', () => {
      const partialIncoming: DiscoveredModelSummary[] = [
        {
          id: 'bare-bones-model',
          name: '', // Empty name
          providerKey: 'together',
          // Missing category and contextWindow
        },
      ]

      const uncataloged = mergeDiscoveredModels(baseCatalog, [], partialIncoming)
      expect(uncataloged).toHaveLength(1)
      expect(uncataloged[0].id).toBe('bare-bones-model')
      expect(uncataloged[0].modelName).toBe('bare-bones-model') // Falls back to ID
      expect(uncataloged[0].category).toBe('general_chat') // Safe fallback category
      expect(uncataloged[0].contextWindow).toBe(0) // Safe non-crash context
      expect(uncataloged[0].maxOutputTokens).toBe(0)
      expect(uncataloged[0].pricing).toBeNull() // Pricing remains unknown, never invented
    })

    it('failed discovery preserves existing catalog and discovered models', () => {
      const existingDiscovered: CatalogModel[] = [
        {
          id: 'saved-discovered-model',
          providerKey: 'ollama',
          modelName: 'Saved Model',
          category: 'general_chat',
          contextWindow: 4096,
          maxOutputTokens: 0,
          supportsTools: false,
          supportsVision: false,
          supportsStreaming: true,
          supportsStructuredOutput: false,
          pricing: null,
          isDiscovered: true,
          isConnected: true,
        },
      ]

      // Simulate a failed discovery where incoming array is empty (error caught in UI)
      // and previous state is retained
      const result = mergeDiscoveredModels(baseCatalog, existingDiscovered, [])
      expect(result).toHaveLength(1)
      expect(result[0].id).toBe('saved-discovered-model')
      // Catalog models remain untouched
      expect(baseCatalog).toHaveLength(1)
      expect(baseCatalog[0].id).toBe('gpt-4o')
    })
  })

  describe('calculatePricingProvenance (Task 3)', () => {
    const verifiedPricing: ModelPricing = {
      modelId: 'gpt-4o',
      inputPricePerMillion: 2.5,
      outputPricePerMillion: 10.0,
      cachedInputPricePerMillion: 1.25,
      currency: 'USD',
      effectiveDate: '2026-01-01T00:00:00Z',
      sourceUrl: 'https://openai.com/api/pricing/',
      verifiedAt: '2026-01-01T00:00:00Z',
      isVerified: true,
      pricingTier: 'standard',
      verificationStatus: 'current',
    }

    const makeModel = (overrides: Partial<CatalogModel>): CatalogModel => ({
      id: 'test-model',
      providerKey: 'openai',
      modelName: 'Test Model',
      category: 'general_chat',
      contextWindow: 128000,
      maxOutputTokens: 4096,
      supportsTools: true,
      supportsVision: true,
      supportsStreaming: true,
      supportsStructuredOutput: true,
      pricing: verifiedPricing,
      ...overrides,
    })

    it('returns 100% when every eligible catalog model has current verified pricing', () => {
      const models: CatalogModel[] = [
        makeModel({ id: 'gpt-4o', providerKey: 'openai' }),
        makeModel({ id: 'claude-3-5-sonnet', providerKey: 'anthropic' }),
      ]
      const result = calculatePricingProvenance(models)
      expect(result.percentage).toBe(100)
      expect(result.verifiedCount).toBe(2)
      expect(result.totalCount).toBe(2)
      expect(result.staleCount).toBe(0)
      expect(result.unverifiedCount).toBe(0)
      expect(result.missingCount).toBe(0)
    })

    it('returns partial percentage when some models have current verified pricing', () => {
      const models: CatalogModel[] = [
        makeModel({ id: 'gpt-4o', providerKey: 'openai', pricing: verifiedPricing }),
        makeModel({
          id: 'stale-model',
          providerKey: 'mistral',
          pricing: { ...verifiedPricing, verificationStatus: 'stale' },
        }),
        makeModel({
          id: 'unverified-model',
          providerKey: 'deepseek',
          pricing: { ...verifiedPricing, isVerified: false, verificationStatus: 'unverified' },
        }),
        makeModel({ id: 'unpriced-model', providerKey: 'groq', pricing: null }),
      ]
      const result = calculatePricingProvenance(models)
      // 1 verified out of 4 total models = 25%
      expect(result.percentage).toBe(25)
      expect(result.verifiedCount).toBe(1)
      expect(result.totalCount).toBe(4)
      expect(result.staleCount).toBe(1)
      expect(result.unverifiedCount).toBe(1)
      expect(result.missingCount).toBe(1)
    })

    it('returns 0% when none have current verified pricing', () => {
      const models: CatalogModel[] = [
        makeModel({
          id: 'stale-model',
          pricing: { ...verifiedPricing, verificationStatus: 'stale' },
        }),
        makeModel({
          id: 'unverified-model',
          pricing: { ...verifiedPricing, isVerified: false, verificationStatus: 'unverified' },
        }),
        makeModel({ id: 'missing-model', pricing: null }),
      ]
      const result = calculatePricingProvenance(models)
      expect(result.percentage).toBe(0)
      expect(result.verifiedCount).toBe(0)
      expect(result.totalCount).toBe(3)
    })

    it('strictly excludes stale and unverified pricing from verified count', () => {
      const models: CatalogModel[] = [
        makeModel({
          id: 'stale-1',
          pricing: { ...verifiedPricing, verificationStatus: 'stale' },
        }),
        makeModel({
          id: 'unverified-1',
          pricing: { ...verifiedPricing, isVerified: false, verificationStatus: 'unverified' },
        }),
      ]
      const result = calculatePricingProvenance(models)
      expect(result.verifiedCount).toBe(0)
      expect(result.staleCount).toBe(1)
      expect(result.unverifiedCount).toBe(1)
      expect(result.percentage).toBe(0)
    })

    it('strictly excludes missing pricing (pricing: null)', () => {
      const models: CatalogModel[] = [
        makeModel({ id: 'null-pricing', pricing: null }),
      ]
      const result = calculatePricingProvenance(models)
      expect(result.verifiedCount).toBe(0)
      expect(result.missingCount).toBe(1)
      expect(result.percentage).toBe(0)
    })

    it('strictly excludes Ollama local inference from verified commercial API pricing', () => {
      const models: CatalogModel[] = [
        makeModel({ id: 'gpt-4o', providerKey: 'openai', pricing: verifiedPricing }),
        makeModel({
          id: 'llama3.2:latest',
          providerKey: 'ollama',
          pricing: {
            ...verifiedPricing,
            pricingTier: 'local_inference',
            inputPricePerMillion: 0,
            outputPricePerMillion: 0,
          },
        }),
      ]
      const result = calculatePricingProvenance(models)
      // Ollama is tracked under localInferenceCount and excluded from verifiedCount
      expect(result.localInferenceCount).toBe(1)
      expect(result.verifiedCount).toBe(1)
      expect(result.totalCount).toBe(2)
      // 1 / 2 = 50%
      expect(result.percentage).toBe(50)
    })

    it('handles empty catalog safely without division by zero or NaN', () => {
      const result = calculatePricingProvenance([])
      expect(result.percentage).toBe(0)
      expect(result.verifiedCount).toBe(0)
      expect(result.totalCount).toBe(0)
      expect(Number.isNaN(result.percentage)).toBe(false)
    })

    it('discovered uncataloged models do not inflate the verified percentage', () => {
      // Start with 2 verified catalog models -> 100%
      const baseModels: CatalogModel[] = [
        makeModel({ id: 'gpt-4o', providerKey: 'openai', pricing: verifiedPricing }),
        makeModel({ id: 'claude-3-5', providerKey: 'anthropic', pricing: verifiedPricing }),
      ]
      expect(calculatePricingProvenance(baseModels).percentage).toBe(100)

      // Dynamically discover 2 uncataloged models (which have pricing: null)
      const withDiscovered: CatalogModel[] = [
        ...baseModels,
        makeModel({
          id: 'custom-discovered-1',
          providerKey: 'together',
          pricing: null,
          isDiscovered: true,
        }),
        makeModel({
          id: 'ollama-discovered-1',
          providerKey: 'ollama',
          pricing: null,
          isDiscovered: true,
        }),
      ]

      const result = calculatePricingProvenance(withDiscovered)
      // Denominator expands from 2 to 4, verified count remains 2 -> 50%
      expect(result.totalCount).toBe(4)
      expect(result.verifiedCount).toBe(2)
      expect(result.percentage).toBe(50)
      // Verified count was not inflated
      expect(result.percentage).toBeLessThan(100)
    })
  })
})
