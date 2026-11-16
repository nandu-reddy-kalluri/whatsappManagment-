import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RiskDisclosureModal } from './risk-disclosure-modal';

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

vi.mock('@/components/ui/alert', () => ({
  Alert: ({ children, className }: { children: React.ReactNode; className?: string }) => (
    <div className={className}>{children}</div>
  ),
  AlertTitle: ({ children }: { children: React.ReactNode }) => <h4>{children}</h4>,
  AlertDescription: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock('@/components/ui/checkbox', () => ({
  Checkbox: ({ id, checked }: { id?: string; checked?: boolean }) => (
    <input type="checkbox" id={id} defaultChecked={checked} />
  ),
}));

vi.mock('@/components/ui/button', () => ({
  Button: ({
    children,
    disabled,
    onClick,
  }: {
    children: React.ReactNode;
    disabled?: boolean;
    onClick?: () => void;
  }) => (
    <button disabled={disabled} onClick={onClick}>
      {children}
    </button>
  ),
}));

describe('RiskDisclosureModal Component (BAIL-04)', () => {
  it('renders explicit warning when open', () => {
    const html = renderToStaticMarkup(
      <RiskDisclosureModal open={true} onOpenChange={vi.fn()} onAcknowledged={vi.fn()} />
    );

    expect(html).toContain('Unofficial WhatsApp Client Warning');
    expect(html).toContain('Account Suspension &amp; Ban Risk');
    expect(html).toContain('Meta actively detects and permanently bans phone numbers');
    expect(html).toContain('Accept Risk &amp; Proceed');
  });

  it('renders nothing when closed', () => {
    const html = renderToStaticMarkup(
      <RiskDisclosureModal open={false} onOpenChange={vi.fn()} onAcknowledged={vi.fn()} />
    );

    expect(html).toBe('');
  });
});

