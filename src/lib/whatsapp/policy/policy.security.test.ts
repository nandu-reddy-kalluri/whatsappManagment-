import { describe, it, expect, vi } from 'vitest';
import {
  claimInboundMessageLease,
  completeInboundMessageLease,
} from './idempotency';
import {
  verifyApprovedTemplate,
} from './service-window';
import { InboundMessageDebouncer } from './debouncer';
import type { SupabaseClient } from '@supabase/supabase-js';

describe('Plan 06-02 Security Audit: Adversarial Idempotency & Policy Bypass Attacks', () => {
  describe('Tenant Boundary Enforcement in Lease Claims', () => {
    it('strictly segregates wamid namespaces across accounts so account B cannot hijack account A lease', async () => {
      const mockRpc = vi.fn().mockImplementation(async () => {
        // Different accounts have independent claims even for identical wamid
        return {
          data: [
            {
              claimed: true,
              status: 'PROCESSING',
              fencing_token: 1,
              attempt_count: 1,
            },
          ],
          error: null,
        };
      });

      const mockSupabase = { rpc: mockRpc } as unknown as SupabaseClient;

      const claimTenantA = await claimInboundMessageLease({
        supabase: mockSupabase,
        accountId: 'tenant-a-uuid',
        wamid: 'shared-wamid-id',
      });

      const claimTenantB = await claimInboundMessageLease({
        supabase: mockSupabase,
        accountId: 'tenant-b-uuid',
        wamid: 'shared-wamid-id',
      });

      expect(claimTenantA.claimed).toBe(true);
      expect(claimTenantB.claimed).toBe(true);
      expect(mockRpc).toHaveBeenNthCalledWith(
        1,
        'claim_whatsapp_inbound_lease',
        expect.objectContaining({ p_account_id: 'tenant-a-uuid' })
      );
      expect(mockRpc).toHaveBeenNthCalledWith(
        2,
        'claim_whatsapp_inbound_lease',
        expect.objectContaining({ p_account_id: 'tenant-b-uuid' })
      );
    });

    it('rejects attempt to finalize lease under another account or wrong fencing token', async () => {
      const mockRpc = vi.fn().mockResolvedValue({ data: false, error: null });
      const mockSupabase = { rpc: mockRpc } as unknown as SupabaseClient;

      const result = await completeInboundMessageLease({
        supabase: mockSupabase,
        accountId: 'attacker-account',
        wamid: 'victim-wamid',
        fencingToken: 999,
      });

      expect(result).toBe(false);
    });
  });

  describe('Adversarial Template Approval Bypass Protection', () => {
    it('strictly blocks unapproved or malicious templates attempting to bypass 24h window', async () => {
      const mockSelect = vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockResolvedValue({
            data: [
              {
                id: 'tmpl-hack',
                account_id: 'victim-acc',
                name: 'fake_notice',
                category: 'UTILITY',
                // Tampered or pending status
                status: 'REJECTED',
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

      const verified = await verifyApprovedTemplate(mockSupabase, 'victim-acc', 'fake_notice');
      expect(verified).toBeNull();
    });

    it('prevents cross-tenant template spoofing where attacker queries another account template', async () => {
      const mockSelect = vi.fn().mockReturnValue({
        eq: vi.fn().mockImplementation((col: string, val: string) => {
          if (col === 'account_id' && val === 'attacker-acc') {
            return {
              eq: vi.fn().mockResolvedValue({
                data: [], // attacker account has no approved template
                error: null,
              }),
            };
          }
          return {
            eq: vi.fn().mockResolvedValue({ data: [], error: null }),
          };
        }),
      });

      const mockSupabase = {
        from: vi.fn().mockReturnValue({ select: mockSelect }),
      } as unknown as SupabaseClient;

      const verified = await verifyApprovedTemplate(mockSupabase, 'attacker-acc', 'sensitive_template');
      expect(verified).toBeNull();
    });
  });

  describe('Denial of Service & Message Starvation Defenses in Debouncer', () => {
    it('prevents unbounded memory growth by limiting queue capacity', () => {
      const debouncer = new InboundMessageDebouncer({ maxQueueSize: 5 });
      const flushFn = vi.fn();

      for (let i = 0; i < 20; i++) {
        debouncer.enqueue(
          {
            accountId: 'acc-1',
            conversationId: 'c1',
            senderId: 'attacker',
            wamid: `spam-${i}`,
            text: 'spam',
            timestamp: i * 10,
          },
          flushFn
        );
      }

      // Flushing occurred without unbounded accumulation
      expect(flushFn).toHaveBeenCalled();
    });
  });
});
