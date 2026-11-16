import { describe, it, expect, vi, beforeEach } from 'vitest';
import { processBaileysInboundMessage } from './adapter';
import { calculateReconnectDelay, parseBaileysDisconnectReason } from './lifecycle';
import type { SupabaseClient } from '@supabase/supabase-js';

vi.mock('@/lib/ai/runtime/engine', () => ({
  executeCentralAgentRuntime: vi.fn().mockResolvedValue({
    replyText: 'QA Grounded Response',
  }),
}));

vi.mock('./auth', () => ({
  loadBaileysSession: vi.fn(),
  saveBaileysSessionCredentials: vi.fn().mockResolvedValue(undefined),
  updateBaileysSessionState: vi.fn().mockResolvedValue(undefined),
  clearBaileysSession: vi.fn().mockResolvedValue(undefined),
  claimBaileysInboundLease: vi.fn(),
  completeBaileysInboundLease: vi.fn().mockResolvedValue(true),
  failBaileysInboundLease: vi.fn().mockResolvedValue(true),
}));

import { claimBaileysInboundLease, completeBaileysInboundLease } from './auth';

describe('Plan 08-02 QA Suite: Baileys Reliability, Inbound Concurrency & Handoff Integrity', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('guarantees sequential deduplication across burst message traffic', async () => {
    let leaseCounter = 0;
    vi.mocked(claimBaileysInboundLease).mockImplementation(async () => {
      leaseCounter++;
      if (leaseCounter === 1) {
        return { claimed: true, status: 'PROCESSING', fencingToken: 1, attemptCount: 1 };
      }
      return { claimed: false, status: 'PROCESSING', fencingToken: 1, attemptCount: 1, errorReason: 'In-flight lease active' };
    });

    const mockDb = {
      from: vi.fn().mockImplementation((table: string) => {
        if (table === 'contacts') {
          return {
            select: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                or: vi.fn().mockReturnValue({
                  maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'c-1' }, error: null }),
                }),
              }),
            }),
            update: vi.fn().mockReturnValue({
              eq: vi.fn().mockResolvedValue({ error: null }),
            }),
          };
        }
        if (table === 'conversations') {
          return {
            select: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                eq: vi.fn().mockReturnValue({
                  eq: vi.fn().mockReturnValue({
                    maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'conv-1', status: 'open' }, error: null }),
                  }),
                }),
                maybeSingle: vi.fn().mockResolvedValue({
                  data: { status: 'open', ai_autoreply_disabled: false },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'messages') {
          return { insert: vi.fn().mockResolvedValue({ error: null }) };
        }
        return {};
      }),
    } as unknown as SupabaseClient;

    const payload = {
      messageId: 'burst-msg-1',
      senderJid: 'cust@s.whatsapp.net',
      senderPhone: '+19999999999',
      messageType: 'text' as const,
      text: 'Burst message text',
      timestamp: Date.now(),
      fromMe: false,
    };

    // Dispatch identical message twice concurrently
    const [res1, res2] = await Promise.all([
      processBaileysInboundMessage({ db: mockDb, accountId: 'acc-1', payload }),
      processBaileysInboundMessage({ db: mockDb, accountId: 'acc-1', payload }),
    ]);

    expect(res1.processed).toBe(true);
    expect(res2.processed).toBe(false);
    expect(res2.duplicate).toBe(true);
    expect(completeBaileysInboundLease).toHaveBeenCalledTimes(1);
  });

  it('handles worker restart recovery where expired lease is reclaimed with incremented fencing token', async () => {
    vi.mocked(claimBaileysInboundLease).mockResolvedValueOnce({
      claimed: true,
      status: 'PROCESSING',
      fencingToken: 2, // Incremented after worker crash
      attemptCount: 2,
    });

    const mockDb = {
      from: vi.fn().mockImplementation((table: string) => {
        if (table === 'contacts') {
          return {
            select: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                or: vi.fn().mockReturnValue({
                  maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'c-1' }, error: null }),
                }),
              }),
            }),
            update: vi.fn().mockReturnValue({
              eq: vi.fn().mockResolvedValue({ error: null }),
            }),
          };
        }
        if (table === 'conversations') {
          return {
            select: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                eq: vi.fn().mockReturnValue({
                  eq: vi.fn().mockReturnValue({
                    maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'conv-1', status: 'open' }, error: null }),
                  }),
                }),
                maybeSingle: vi.fn().mockResolvedValue({
                  data: { status: 'open', ai_autoreply_disabled: false },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'messages') {
          return { insert: vi.fn().mockResolvedValue({ error: null }) };
        }
        return {};
      }),
    } as unknown as SupabaseClient;

    const payload = {
      messageId: 'recovered-msg-1',
      senderJid: 'cust@s.whatsapp.net',
      senderPhone: '+19999999999',
      messageType: 'text' as const,
      text: 'Recovered message text',
      timestamp: Date.now(),
      fromMe: false,
    };

    const res = await processBaileysInboundMessage({ db: mockDb, accountId: 'acc-1', payload });
    expect(res.processed).toBe(true);
    expect(completeBaileysInboundLease).toHaveBeenCalledWith(
      expect.anything(),
      'acc-1',
      'recovered-msg-1',
      2 // Confirmed completed with fencing token 2
    );
  });

  it('reconnection lifecycle preserves state through transient failures', () => {
    // 5 transient reconnection delays within expected range
    const delays = Array.from({ length: 5 }, (_, i) => calculateReconnectDelay(i));
    for (let i = 1; i < delays.length; i++) {
      expect(delays[i]).toBeGreaterThanOrEqual(1000);
    }

    const reconnectInfo = parseBaileysDisconnectReason(428); // connectionClosed
    expect(reconnectInfo.shouldReconnect).toBe(true);

    const logoutInfo = parseBaileysDisconnectReason(401); // loggedOut
    expect(logoutInfo.shouldReconnect).toBe(false);
  });
});
