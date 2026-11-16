import { describe, it, expect, vi } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { AgentCatalogGrid } from './agent-catalog-grid'
import type { AgentWithVersion } from '@/lib/ai/agents/types'

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

describe('AgentCatalogGrid Component', () => {
  const mockAgents: AgentWithVersion[] = [
    {
      id: 'agent-1',
      accountId: 'acc-1',
      name: 'Customer Support Bot',
      description: 'Handles support inquiries and human handoffs.',
      avatarUrl: '🤖',
      category: 'support',
      status: 'active',
      currentVersionId: 'v-1',
      createdBy: 'user-1',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-02T00:00:00Z',
      currentVersion: {
        id: 'v-1',
        accountId: 'acc-1',
        agentId: 'agent-1',
        versionNumber: 1,
        systemPrompt: 'You are support.',
        modelId: 'gpt-4o',
        temperature: 0.7,
        maxTokens: 1024,
        responseLanguage: 'auto',
        memoryType: 'conversation',
        toolsConfig: [
          {
            id: 'human_handoff',
            name: 'Human Handoff',
            type: 'system',
            description: 'Escalate to human.',
            enabled: true,
            parametersSchema: {},
          },
        ],
        changeSummary: 'Initial version',
        createdBy: 'user-1',
        createdAt: '2026-01-01T00:00:00Z',
      },
    },
    {
      id: 'agent-2',
      accountId: 'acc-1',
      name: 'Telugu Sales Rep',
      description: 'Assists customers in native Telugu.',
      avatarUrl: '🌐',
      category: 'sales',
      status: 'draft',
      currentVersionId: 'v-2',
      createdBy: 'user-1',
      createdAt: '2026-01-03T00:00:00Z',
      updatedAt: '2026-01-04T00:00:00Z',
      currentVersion: {
        id: 'v-2',
        accountId: 'acc-1',
        agentId: 'agent-2',
        versionNumber: 2,
        systemPrompt: 'You are Telugu sales.',
        modelId: 'gemini-1.5-flash',
        temperature: 0.5,
        maxTokens: 2048,
        responseLanguage: 'te',
        memoryType: 'session',
        toolsConfig: [
          {
            id: 'crm_contact_lookup',
            name: 'Contact Lookup',
            type: 'crm',
            description: 'Look up contact.',
            enabled: true,
            parametersSchema: {},
          },
        ],
        changeSummary: 'Bumped model to Gemini',
        createdBy: 'user-1',
        createdAt: '2026-01-04T00:00:00Z',
      },
    },
  ]

  it('renders agent cards with name, description, category, and version badge', () => {
    const html = renderToStaticMarkup(
      <AgentCatalogGrid
        agents={mockAgents}
        onCreateAgent={vi.fn()}
        onOpenTemplates={vi.fn()}
        onEditAgent={vi.fn()}
      />
    )

    expect(html).toContain('Customer Support Bot')
    expect(html).toContain('Handles support inquiries and human handoffs.')
    expect(html).toContain('support')
    expect(html).toContain('v1')
    expect(html).toContain('gpt-4o')

    expect(html).toContain('Telugu Sales Rep')
    expect(html).toContain('Assists customers in native Telugu.')
    expect(html).toContain('sales')
    expect(html).toContain('v2')
    expect(html).toContain('gemini-1.5-flash')
    expect(html).toContain('తెలుగు')
  })

  it('displays correct KPI statistics', () => {
    const html = renderToStaticMarkup(
      <AgentCatalogGrid
        agents={mockAgents}
        onCreateAgent={vi.fn()}
        onOpenTemplates={vi.fn()}
        onEditAgent={vi.fn()}
      />
    )

    // Total: 2, Active: 1, Draft: 1, Multilingual: 1
    expect(html).toContain('Total Agents')
    expect(html).toContain('Active Agents')
    expect(html).toContain('Draft Agents')
    expect(html).toContain('Multilingual')
  })

  it('renders empty state when agent list is empty', () => {
    const html = renderToStaticMarkup(
      <AgentCatalogGrid
        agents={[]}
        onCreateAgent={vi.fn()}
        onOpenTemplates={vi.fn()}
        onEditAgent={vi.fn()}
      />
    )

    expect(html).toContain('No AI agents created yet')
    expect(html).toContain('Browse Templates')
    expect(html).toContain('Start from Scratch')
  })

  it('renders loading state when loading=true and no agents', () => {
    const html = renderToStaticMarkup(
      <AgentCatalogGrid
        agents={[]}
        loading={true}
        onCreateAgent={vi.fn()}
        onOpenTemplates={vi.fn()}
        onEditAgent={vi.fn()}
      />
    )

    expect(html).toContain('Loading AI Agents...')
  })

  it('renders error state when error is passed and no agents', () => {
    const html = renderToStaticMarkup(
      <AgentCatalogGrid
        agents={[]}
        error="Server database connection failed"
        onCreateAgent={vi.fn()}
        onOpenTemplates={vi.fn()}
        onEditAgent={vi.fn()}
      />
    )

    expect(html).toContain('Failed to Load AI Agents')
    expect(html).toContain('Server database connection failed')
  })

  it('restricts edit actions when canEdit is false (viewer role)', () => {
    const html = renderToStaticMarkup(
      <AgentCatalogGrid
        agents={mockAgents}
        canEdit={false}
        onCreateAgent={vi.fn()}
        onOpenTemplates={vi.fn()}
        onEditAgent={vi.fn()}
      />
    )

    expect(html).toContain('disabled')
    expect(html).toContain('View Details')
  })

  it('renders 1-click starter template cards when agent list is empty', () => {
    const html = renderToStaticMarkup(
      <AgentCatalogGrid
        agents={[]}
        onCreateAgent={vi.fn()}
        onOpenTemplates={vi.fn()}
        onEditAgent={vi.fn()}
      />
    )

    expect(html).toContain('Customer Support Bot')
    expect(html).toContain('Sales &amp; Lead Qualifier')
    expect(html).toContain('Appointment Scheduler')
    expect(html).toContain('Custom Blank Agent')
    expect(html).toContain('Launch Support Bot')
  })

  it('renders Test Chat action button on agent card when onTestAgent is passed', () => {
    const html = renderToStaticMarkup(
      <AgentCatalogGrid
        agents={mockAgents}
        onCreateAgent={vi.fn()}
        onOpenTemplates={vi.fn()}
        onEditAgent={vi.fn()}
        onTestAgent={vi.fn()}
      />
    )

    expect(html).toContain('Test Chat')
  })
})

