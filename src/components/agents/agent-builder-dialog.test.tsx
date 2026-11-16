import { describe, it, expect, vi } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { AgentBuilderDialog } from './agent-builder-dialog'
import type { AgentWithVersion } from '@/lib/ai/agents/types'
import type { CatalogModel } from '@/lib/ai/models/catalog'

vi.mock('@/components/ui/dialog', () => ({
  Dialog: ({ open, children }: { open: boolean; children: React.ReactNode }) =>
    open ? <div data-testid="dialog">{children}</div> : null,
  DialogContent: ({ children, className }: { children: React.ReactNode; className?: string }) => (
    <div className={className}>{children}</div>
  ),
  DialogHeader: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogTitle: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
  DialogDescription: ({ children }: { children: React.ReactNode }) => <p>{children}</p>,
  DialogFooter: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

describe('AgentBuilderDialog Component', () => {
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
        sourceUrl: 'https://openai.com',
        verifiedAt: '2026-01-01',
        isVerified: true,
        pricingTier: 'standard',
        verificationStatus: 'current',
      },
    },
  ]

  const mockExistingAgent: AgentWithVersion = {
    id: 'agent-101',
    accountId: 'acc-1',
    name: 'Enterprise Support Agent',
    description: 'Tier 1 enterprise support agent.',
    avatarUrl: '🛡️',
    category: 'support',
    status: 'active',
    currentVersionId: 'v-1',
    createdBy: 'user-1',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-02T00:00:00Z',
    currentVersion: {
      id: 'v-1',
      accountId: 'acc-1',
      agentId: 'agent-101',
      versionNumber: 1,
      systemPrompt: 'You are an enterprise support representative.',
      modelId: 'gpt-4o',
      temperature: 0.7,
      maxTokens: 1024,
      responseLanguage: 'auto',
      memoryType: 'conversation',
      toolsConfig: [
        {
          id: 'knowledge_search',
          name: 'Knowledge Base Search (RAG)',
          type: 'knowledge',
          description: 'Search knowledge.',
          enabled: true,
          parametersSchema: {},
        },
      ],
      changeSummary: 'Initial version',
      createdBy: 'user-1',
      createdAt: '2026-01-01T00:00:00Z',
    },
  }

  it('renders in create mode with blank fields and tabs', () => {
    const html = renderToStaticMarkup(
      <AgentBuilderDialog
        open={true}
        onOpenChange={vi.fn()}
        catalogModels={mockModels}
        onSaveSuccess={vi.fn()}
      />
    )

    expect(html).toContain('Create AI Agent')
    expect(html).toContain('Identity &amp; Role')
    expect(html).toContain('System Prompt')
    expect(html).toContain('Model &amp; Gen')
    expect(html).toContain('Memory')
    expect(html).toContain('Capabilities')
    expect(html).toContain('Review')
    expect(html).toContain('Create Agent')
  })

  it('renders in edit mode prefilled with existing agent details and version badge', () => {
    const html = renderToStaticMarkup(
      <AgentBuilderDialog
        open={true}
        onOpenChange={vi.fn()}
        agentToEdit={mockExistingAgent}
        catalogModels={mockModels}
        onSaveSuccess={vi.fn()}
      />
    )

    expect(html).toContain('Configure: Enterprise Support Agent')
    expect(html).toContain('v1')
    expect(html).toContain('Save Changes')
    expect(html).toContain('Versions (0)')
  })

  it('renders security note about prompt injection and untrusted context', () => {
    const html = renderToStaticMarkup(
      <AgentBuilderDialog
        open={true}
        onOpenChange={vi.fn()}
        initialTab="prompt"
        catalogModels={mockModels}
        onSaveSuccess={vi.fn()}
      />
    )

    expect(html).toContain('Prompt Injection Protection')
    expect(html).toContain('Customer inputs and retrieved context are treated as untrusted')
  })

  it('renders nothing when open is false', () => {
    const html = renderToStaticMarkup(
      <AgentBuilderDialog
        open={false}
        onOpenChange={vi.fn()}
        catalogModels={mockModels}
        onSaveSuccess={vi.fn()}
      />
    )

    expect(html).toBe('')
  })
})
