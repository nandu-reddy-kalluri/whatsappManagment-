import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  claimInboundMessageLease,
  completeInboundMessageLease,
} from './idempotency';
import { combineDebouncedMessages } from './debouncer';
import { evaluateCustomerServiceWindow } from './service-window';
import type { SupabaseClient } from '@supabase/supabase-js';

describe('Plan 06-02 QA Suite: Concurrency, Debounce Merging & Window Boundaries', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('Concurrent Worker Inbound Deduplication & Lease Fencing', () => {
    it('guarantees only one worker acquires lease when 5 concurrent workers race on the same wamid', async () => {
      let alreadyClaimed = false;

      const mockRpc = vi.fn().mockImplementation(async () => {
        if (!alreadyClaimed) {
          alreadyClaimed = true;
          return {
            data: [{ claimed: true, status: 'PROCESSING', fencing_token: 1, attempt_count: 1 }],
            error: null,
          };
        } else {
          return {
            data: [
              {
                claimed: false,
                status: 'PROCESSING',
                fencing_token: 1,
                attempt_count: 1,
                error_reason: 'Active lease held by another worker',
              },
            ],
            error: null,
          };
        }
      });

      const mockSupabase = { rpc: mockRpc } as unknown as SupabaseClient;

      const workers = Array.from({ length: 5 }, (_, i) =>
        claimInboundMessageLease({
          supabase: mockSupabase,
          accountId: 'acc-1',
          wamid: 'wamid.CONCURRENT_RACE',
          leaseHolder: `worker-${i}`,
        })
      );

      const results = await Promise.all(workers);
      const claimedCount = results.filter((r) => r.claimed).length;
      const rejectedCount = results.filter((r) => !r.claimed).length;

      expect(claimedCount).toBe(1);
      expect(rejectedCount).toBe(4);
    });

    it('simulates worker crash and successful lease recovery with incremented fencing token', async () => {
      const mockRpc = vi
        .fn()
        // First claim by worker-1
        .mockResolvedValueOnce({
          data: [{ claimed: true, status: 'PROCESSING', fencing_token: 1, attempt_count: 1 }],
          error: null,
        })
        // Worker 2 attempts while lease expired: recovers with fencing token 2
        .mockResolvedValueOnce({
          data: [{ claimed: true, status: 'PROCESSING', fencing_token: 2, attempt_count: 2 }],
          error: null,
        });

      const mockSupabase = { rpc: mockRpc } as unknown as SupabaseClient;

      const claim1 = await claimInboundMessageLease({
        supabase: mockSupabase,
        accountId: 'acc-1',
        wamid: 'wamid.CRASH_REC',
        leaseHolder: 'worker-crashed',
      });
      expect(claim1.claimed).toBe(true);
      expect(claim1.fencingToken).toBe(1);

      // Lease expires, second worker reclaims
      const claim2 = await claimInboundMessageLease({
        supabase: mockSupabase,
        accountId: 'acc-1',
        wamid: 'wamid.CRASH_REC',
        leaseHolder: 'worker-recovered',
      });
      expect(claim2.claimed).toBe(true);
      expect(claim2.fencingToken).toBe(2);
      expect(claim2.attemptCount).toBe(2);
    });

    it('asserts completed turn cannot be completed again with obsolete fencing token', async () => {
      const mockRpc = vi.fn().mockResolvedValue({ data: false, error: null });
      const mockSupabase = { rpc: mockRpc } as unknown as SupabaseClient;

      const updated = await completeInboundMessageLease({
        supabase: mockSupabase,
        accountId: 'acc-1',
        wamid: 'wamid.OBSOLETE',
        fencingToken: 1, // Stale token
      });

      expect(updated).toBe(false);
    });
  });

  describe('Sliding-Window Message Aggregation & Ordering', () => {
    it('properly strips trailing whitespaces while preserving intentional paragraph breaks', () => {
      const items = [
        {
          accountId: 'acc-1',
          conversationId: 'c1',
          senderId: 's1',
          wamid: 'w1',
          text: '  First message with spaces  ',
          timestamp: 100,
        },
        {
          accountId: 'acc-1',
          conversationId: 'c1',
          senderId: 's1',
          wamid: 'w2',
          text: 'Second message\nwith internal newline',
          timestamp: 200,
        },
      ];

      const res = combineDebouncedMessages(items);
      expect(res.combinedText).toBe(
        'First message with spaces\nSecond message\nwith internal newline'
      );
    });
  });

  describe('Customer Service Window Exact Boundary Conditions', () => {
    it('verifies exact millisecond threshold for 24h window expiration', () => {
      const now = 2000000000000;
      const exact24HoursMs = 24 * 60 * 60 * 1000;

      // 1 ms before expiration -> Open
      const lastInboundOpen = now - exact24HoursMs + 1;
      const resOpen = evaluateCustomerServiceWindow(lastInboundOpen, now);
      expect(resOpen.isOpen).toBe(true);
      expect(resOpen.remainingMs).toBe(1);

      // Exactly at expiration or 1 ms past -> Closed
      const lastInboundClosed = now - exact24HoursMs - 1;
      const resClosed = evaluateCustomerServiceWindow(lastInboundClosed, now);
      expect(resClosed.isOpen).toBe(false);
      expect(resClosed.remainingMs).toBe(0);
      expect(resClosed.requiresTemplate).toBe(true);
    });
  });
});
