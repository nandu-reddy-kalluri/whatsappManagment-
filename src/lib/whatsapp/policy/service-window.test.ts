import { describe, it, expect, vi } from 'vitest';
import {
  evaluateCustomerServiceWindow,
  assertCanDispatchOutbound,
  verifyApprovedTemplate,
  ServiceWindowViolationError,
  SERVICE_WINDOW_DURATION_MS,
} from './service-window';
import type { SupabaseClient } from '@supabase/supabase-js';

describe('WhatsApp 24-Hour Customer Service Window & Template Verification', () => {
  const fixedNow = 1700000000000;

  describe('evaluateCustomerServiceWindow', () => {
    it('returns isOpen: true when last inbound message was within 24 hours', () => {
      const lastInbound = fixedNow - (2 * 60 * 60 * 1000); // 2 hours ago
      const result = evaluateCustomerServiceWindow(lastInbound, fixedNow);

      expect(result.isOpen).toBe(true);
      expect(result.requiresTemplate).toBe(false);
      expect(result.remainingMs).toBe(SERVICE_WINDOW_DURATION_MS - 2 * 60 * 60 * 1000);
      expect(result.lastInboundAt).toBe(lastInbound);
    });

    it('returns isOpen: false and requiresTemplate: true when last inbound was 25 hours ago', () => {
      const lastInbound = fixedNow - (25 * 60 * 60 * 1000); // 25 hours ago
      const result = evaluateCustomerServiceWindow(lastInbound, fixedNow);

      expect(result.isOpen).toBe(false);
      expect(result.requiresTemplate).toBe(true);
      expect(result.remainingMs).toBe(0);
      expect(result.lastInboundAt).toBe(lastInbound);
    });

    it('handles ISO string and Date inputs correctly', () => {
      const dateObj = new Date(fixedNow - 3600000);
      const isoStr = dateObj.toISOString();

      const resFromDate = evaluateCustomerServiceWindow(dateObj, fixedNow);
      expect(resFromDate.isOpen).toBe(true);

      const resFromIso = evaluateCustomerServiceWindow(isoStr, fixedNow);
      expect(resFromIso.isOpen).toBe(true);
      expect(resFromIso.lastInboundAt).toBe(dateObj.getTime());
    });

    it('safely handles missing, null, or invalid dates', () => {
      expect(evaluateCustomerServiceWindow(null, fixedNow).isOpen).toBe(false);
      expect(evaluateCustomerServiceWindow(undefined, fixedNow).isOpen).toBe(false);
      expect(evaluateCustomerServiceWindow('invalid-date', fixedNow).isOpen).toBe(false);
    });
  });

  describe('assertCanDispatchOutbound', () => {
    it('allows approved template messages even if the 24-hour window is expired', () => {
      const expiredInbound = fixedNow - (30 * 60 * 60 * 1000);
      expect(() => {
        assertCanDispatchOutbound(expiredInbound, true, fixedNow);
      }).not.toThrow();
    });

    it('allows free-form text if within the 24-hour window', () => {
      const activeInbound = fixedNow - (10 * 60 * 1000); // 10 minutes ago
      expect(() => {
        assertCanDispatchOutbound(activeInbound, false, fixedNow);
      }).not.toThrow();
    });

    it('throws ServiceWindowViolationError if free-form text is attempted outside 24h window', () => {
      const expiredInbound = fixedNow - (26 * 60 * 60 * 1000);
      expect(() => {
        assertCanDispatchOutbound(expiredInbound, false, fixedNow);
      }).toThrow(ServiceWindowViolationError);
    });
  });

  describe('verifyApprovedTemplate', () => {
    it('returns template when an APPROVED row matches account, name and language', async () => {
      const mockSelect = vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockResolvedValue({
            data: [
              {
                id: 'tmpl-1',
                account_id: 'acc-1',
                name: 'order_update',
                category: 'UTILITY',
                status: 'APPROVED',
                language: 'en_US',
                components: [{ type: 'BODY', text: 'Order status: {{1}}' }],
                updated_at: '2026-01-01T00:00:00Z',
              },
            ],
            error: null,
          }),
        }),
      });

      const mockSupabase = {
        from: vi.fn().mockReturnValue({ select: mockSelect }),
      } as unknown as SupabaseClient;

      const result = await verifyApprovedTemplate(mockSupabase, 'acc-1', 'order_update', 'en_US');
      expect(result).not.toBeNull();
      expect(result?.name).toBe('order_update');
      expect(result?.status).toBe('APPROVED');
      expect(result?.language).toBe('en_US');
    });

    it('rejects template when status is PENDING or REJECTED', async () => {
      const mockSelect = vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockResolvedValue({
            data: [
              {
                id: 'tmpl-2',
                account_id: 'acc-1',
                name: 'promo_blast',
                category: 'MARKETING',
                status: 'PENDING',
                language: 'en_US',
                components: [],
                updated_at: '2026-01-01T00:00:00Z',
              },
            ],
            error: null,
          }),
        }),
      });

      const mockSupabase = {
        from: vi.fn().mockReturnValue({ select: mockSelect }),
      } as unknown as SupabaseClient;

      const result = await verifyApprovedTemplate(mockSupabase, 'acc-1', 'promo_blast');
      expect(result).toBeNull();
    });

    it('returns null if no template exists or query fails', async () => {
      const mockSelect = vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockResolvedValue({
            data: [],
            error: null,
          }),
        }),
      });

      const mockSupabase = {
        from: vi.fn().mockReturnValue({ select: mockSelect }),
      } as unknown as SupabaseClient;

      const result = await verifyApprovedTemplate(mockSupabase, 'acc-1', 'nonexistent');
      expect(result).toBeNull();
    });
  });
});

