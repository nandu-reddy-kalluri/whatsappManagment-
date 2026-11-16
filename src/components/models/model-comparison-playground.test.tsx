import { describe, it, expect, vi } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ModelComparisonPlayground } from './model-comparison-playground'
import type { CatalogModel } from '@/lib/ai/models/catalog'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/models',
}))

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  },
}))

describe('ModelComparisonPlayground Component', () => {
  const mockModels: CatalogModel[] = [
    {
      id: 'gpt-4o',
      providerKey: 'openai',
      modelName: 'GPT-4o (Omni)',
      category: 'general_chat',
      contextWindow: 128000,
      maxOutputTokens: 4096,
      supportsTools: true,
      supportsVision: true,
      supportsStreaming: true,
      supportsStructuredOutput: true,
      isConnected: true,
      pricing: {
        id: 'p-1',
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
      isConnected: true,
      pricing: {
        id: 'p-2',
        modelId: 'claude-3-5-sonnet',
        inputPricePerMillion: 3.0,
        outputPricePerMillion: 15.0,
        cachedInputPricePerMillion: 1.5,
        currency: 'USD',
        effectiveDate: '2026-01-01',
        sourceUrl: 'https://anthropic.com/pricing',
        verifiedAt: '2026-01-01',
        isVerified: true,
        pricingTier: 'standard',
        verificationStatus: 'current',
      },
    },
    {
      id: 'llama3.2',
      providerKey: 'ollama',
      modelName: 'Llama 3.2 (Local)',
      category: 'general_chat',
      contextWindow: 128000,
      maxOutputTokens: 4096,
      supportsTools: true,
      supportsVision: false,
      supportsStreaming: true,
      supportsStructuredOutput: false,
      isConnected: false,
      pricing: {
        id: 'p-3',
        modelId: 'llama3.2',
        inputPricePerMillion: 0,
        outputPricePerMillion: 0,
        cachedInputPricePerMillion: 0,
        currency: 'USD',
        effectiveDate: '2026-01-01',
        sourceUrl: 'https://ollama.com',
        verifiedAt: '2026-01-01',
        isVerified: true,
        pricingTier: 'local_inference',
        verificationStatus: 'current',
      },
    },
  ]

  it('renders in side-by-side comparison mode by default with Model A and Model B pickers', () => {
    const html = renderToStaticMarkup(
      <ModelComparisonPlayground
        catalogModels={mockModels}
        initialModelA="gpt-4o"
        initialModelB="claude-3-5-sonnet"
        initialMode="comparison"
      />,
    )

    expect(html).toContain('Side-by-Side (Comparison)')
    expect(html).toContain('Primary Model (Model A)')
    expect(html).toContain('Comparison Model (Model B)')
    expect(html).toContain('GPT-4o (Omni)')
    expect(html).toContain('Claude 3.5 Sonnet')
  })

  it('renders all evaluation presets', () => {
    const html = renderToStaticMarkup(
      <ModelComparisonPlayground catalogModels={mockModels} />,
    )

    expect(html).toContain('Customer FAQ')
    expect(html).toContain('JSON Extraction')
    expect(html).toContain('Tone Analysis')
    expect(html).toContain('Code Translation')
  })

  it('renders single model mode without Model B picker', () => {
    const html = renderToStaticMarkup(
      <ModelComparisonPlayground
        catalogModels={mockModels}
        initialModelA="gpt-4o"
        initialMode="single"
      />,
    )

    expect(html).toContain('Single Model')
    expect(html).toContain('Primary Model (Model A)')
    expect(html).not.toContain('Comparison Model (Model B)')
  })

  it('renders initial instructions empty state when no comparison has run', () => {
    const html = renderToStaticMarkup(
      <ModelComparisonPlayground catalogModels={mockModels} />,
    )

    expect(html).toContain('Side-by-Side Model Comparison')
    expect(html).toContain('Select two models above and enter a prompt')
  })
})

