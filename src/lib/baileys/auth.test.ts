import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  loadBaileysSession,
  saveBaileysSessionCredentials,
  clearBaileysSession,
  claimBaileysInboundLease,
  completeBaileysInboundLease,
} from './auth';
import type { SupabaseClient } from '@supabase/supabase-js';

// Mock encryption
vi.mock('@/lib/whatsapp/encryption', () => ({
  encrypt: vi.fn((text: string) => `enc:${text}`),
  decrypt: vi.fn((cipher: string) => cipher.replace(/^enc:/, '')),
}));

describe('Baileys Auth Storage & State Management (BAIL-01, BAIL-02)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('loads and decrypts session credentials correctly', async () => {
    const mockDb = {
      from: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({
                data: {
                  id: 'session-1',
                  account_id: 'acc-1',
                  session_name: 'default',
                  auth_credentials: 'enc:{"creds":{"me":{"id":"user@s.whatsapp.net"}},"keys":{}}',
                  status: 'connected',
                  risk_acknowledged: true,
                },
                error: null,
              }),
            }),
          }),
        }),
      }),
    } as unknown as SupabaseClient;

    const { session, authState } = await loadBaileysSession(mockDb, 'acc-1', 'default');

    expect(session).not.toBeNull();
    expect(session?.status).toBe('connected');
    expect(authState?.creds?.me).toEqual({ id: 'user@s.whatsapp.net' });
  });

  it('encrypts and upserts session credentials', async () => {
    const upsertFn = vi.fn().mockResolvedValue({ error: null });
    const mockDb = {
      from: vi.fn().mockReturnValue({
        upsert: upsertFn,
      }),
    } as unknown as SupabaseClient;

    const authState = { creds: { token: 'secret-token' }, keys: {} };
    await saveBaileysSessionCredentials(mockDb, 'acc-1', 'default', authState, {
      status: 'connected',
      phone_number: '+15551234567',
    });

    expect(upsertFn).toHaveBeenCalledWith(
      expect.objectContaining({
        account_id: 'acc-1',
        session_name: 'default',
        auth_credentials: 'enc:{"creds":{"token":"secret-token"},"keys":{}}',
        status: 'connected',
        phone_number: '+15551234567',
      }),
      { onConflict: 'account_id,session_name' }
    );
  });

  it('clears session credentials on logout', async () => {
    const updateFn = vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        eq: vi.fn().mockResolvedValue({ error: null }),
      }),
    });
    const mockDb = {
      from: vi.fn().mockReturnValue({
        update: updateFn,
      }),
    } as unknown as SupabaseClient;

    await clearBaileysSession(mockDb, 'acc-1', 'default');

    expect(updateFn).toHaveBeenCalledWith(
      expect.objectContaining({
        auth_credentials: null,
        qr_code: null,
        status: 'disconnected',
        phone_number: null,
      })
    );
  });

  it('claims and completes inbound idempotency lease via RPC', async () => {
    const mockDb = {
      rpc: vi.fn().mockImplementation((name: string) => {
        if (name === 'claim_baileys_inbound_lease') {
          return Promise.resolve({
            data: [{ claimed: true, status: 'PROCESSING', fencing_token: 1, attempt_count: 1 }],
            error: null,
          });
        }
        if (name === 'complete_baileys_inbound_lease') {
          return Promise.resolve({ data: true, error: null });
        }
        return Promise.resolve({ data: null, error: null });
      }),
    } as unknown as SupabaseClient;

    const claim = await claimBaileysInboundLease(mockDb, 'acc-1', 'msg-1', 'worker-1');
    expect(claim.claimed).toBe(true);
    expect(claim.fencingToken).toBe(1);

    const completed = await completeBaileysInboundLease(mockDb, 'acc-1', 'msg-1', claim.fencingToken);
    expect(completed).toBe(true);
  });
});
