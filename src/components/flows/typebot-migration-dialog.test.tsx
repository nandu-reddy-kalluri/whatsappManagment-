import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { TypebotMigrationDialog } from './typebot-migration-dialog';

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
}));

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

describe('TypebotMigrationDialog', () => {
  it('renders title, descriptions, and both tabs when open', () => {
    const html = renderToStaticMarkup(
      <TypebotMigrationDialog open={true} onOpenChange={vi.fn()} />
    );

    expect(html).toContain('Typebot Migration &amp; Portability Hub');
    expect(html).toContain('Bidirectional conversion between WACRM flows and authentic Typebot v6 documents');
    expect(html).toContain('WACRM Flow → Typebot v6');
    expect(html).toContain('Import Typebot (.json) → WACRM');
    expect(html).toContain('Typebot Studio');
  });

  it('renders nothing when closed (open=false)', () => {
    const html = renderToStaticMarkup(
      <TypebotMigrationDialog open={false} onOpenChange={vi.fn()} />
    );
    expect(html).toBe('');
  });
});
