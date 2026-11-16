import { describe, it, expect, vi } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { TemplateGalleryDialog } from './template-gallery-dialog'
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

describe('TemplateGalleryDialog Component', () => {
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
      pricing: null,
    },
  ]

  it('renders all production templates and custom blank option when open', () => {
    const html = renderToStaticMarkup(
      <TemplateGalleryDialog
        open={true}
        onOpenChange={vi.fn()}
        onSelectTemplate={vi.fn()}
        onStartBlank={vi.fn()}
        catalogModels={mockModels}
      />
    )

    expect(html).toContain('AI Agent Template Gallery')
    expect(html).toContain('Custom Blank Agent')
    expect(html).toContain('Customer Support Specialist')
    expect(html).toContain('Sales &amp; Lead Qualifier')
    expect(html).toContain('Appointment &amp; Booking Coordinator')
    expect(html).toContain('Telugu Support')
    expect(html).toContain('Hindi Customer Care')
  })

  it('renders nothing when open is false', () => {
    const html = renderToStaticMarkup(
      <TemplateGalleryDialog
        open={false}
        onOpenChange={vi.fn()}
        onSelectTemplate={vi.fn()}
        onStartBlank={vi.fn()}
        catalogModels={mockModels}
      />
    )

    expect(html).toBe('')
  })

  it('displays language tags and connected model badges', () => {
    const html = renderToStaticMarkup(
      <TemplateGalleryDialog
        open={true}
        onOpenChange={vi.fn()}
        onSelectTemplate={vi.fn()}
        onStartBlank={vi.fn()}
        catalogModels={mockModels}
      />
    )

    expect(html).toContain('తెలుగు (Telugu)')
    expect(html).toContain('हिन्दी (Hindi)')
    expect(html).toContain('Connected')
  })
})
