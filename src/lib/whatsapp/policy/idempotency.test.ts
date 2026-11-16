import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  claimInboundMessageLease,
  completeInboundMessageLease,
  failInboundMessageLease,
  renewInboundMessageLease,
} from './idempotency';
import type { SupabaseClient } from '@supabase/supabase-js';

describe('WhatsApp Inbound Idempotency & Lease Engine', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('claimInboundMessageLease', () => {
    it('returns FAILED_FATAL when missing required identifiers', async () => {
      const mockSupabase = {} as SupabaseClient;
      const res1 = await claimInboundMessageLease({
        supabase: mockSupabase,
        accountId: '',
        wamid: 'wamid.123',
      });
      expect(res1.claimed).toBe(false);
      expect(res1.status).toBe('FAILED_FATAL');

      const res2 = await claimInboundMessageLease({
        supabase: mockSupabase,
        accountId: 'acc-1',
        wamid: '',
      });
      expect(res2.claimed).toBe(false);
      expect(res2.status).toBe('FAILED_FATAL');
    });

    it('successfully claims an incoming lease via RPC', async () => {
      const mockRpc = vi.fn().mockResolvedValue({
        data: [{ claimed: true, status: 'PROCESSING', fencing_token: 1, attempt_count: 1 }],
        error: null,
      });
      const mockSupabase = { rpc: mockRpc } as unknown as SupabaseClient;

      const result = await claimInboundMessageLease({
        supabase: mockSupabase,
        accountId: 'acc-1',
        wamid: 'wamid.HBgL12345',
        conversationId: 'conv-1',
      });

      expect(mockRpc).toHaveBeenCalledWith('claim_whatsapp_inbound_lease', {
        p_account_id: 'acc-1',
        p_wamid: 'wamid.HBgL12345',
        p_lease_holder: expect.stringContaining('worker-'),
        p_lease_seconds: 60,
        p_conversation_id: 'conv-1',
      });
      expect(result.claimed).toBe(true);
      expect(result.status).toBe('PROCESSING');
      expect(result.fencingToken).toBe(1);
      expect(result.attemptCount).toBe(1);
    });

    it('rejects a message that was already COMPLETED', async () => {
      const mockRpc = vi.fn().mockResolvedValue({
        data: [{ claimed: false, status: 'COMPLETED', fencing_token: 1, attempt_count: 1 }],
        error: null,
      });
      const mockSupabase = { rpc: mockRpc } as unknown as SupabaseClient;

      const result = await claimInboundMessageLease({
        supabase: mockSupabase,
        accountId: 'acc-1',
        wamid: 'wamid.HBgL12345',
      });

      expect(result.claimed).toBe(false);
      expect(result.status).toBe('COMPLETED');
    });

    it('rejects duplicate concurrent message when lease is currently held by active worker', async () => {
      const mockRpc = vi.fn().mockResolvedValue({
        data: [
          {
            claimed: false,
            status: 'PROCESSING',
            fencing_token: 1,
            attempt_count: 1,
            error_reason: 'Active lease held by worker-123',
          },
        ],
        error: null,
      });
      const mockSupabase = { rpc: mockRpc } as unknown as SupabaseClient;

      const result = await claimInboundMessageLease({
        supabase: mockSupabase,
        accountId: 'acc-1',
        wamid: 'wamid.HBgL12345',
      });

      expect(result.claimed).toBe(false);
      expect(result.status).toBe('PROCESSING');
      expect(result.errorReason).toContain('worker-123');
    });

    it('successfully recovers and increments fencing token after lease crash timeout', async () => {
      const mockRpc = vi.fn().mockResolvedValue({
        data: [{ claimed: true, status: 'PROCESSING', fencing_token: 2, attempt_count: 2 }],
        error: null,
      });
      const mockSupabase = { rpc: mockRpc } as unknown as SupabaseClient;

      const result = await claimInboundMessageLease({
        supabase: mockSupabase,
        accountId: 'acc-1',
        wamid: 'wamid.HBgL12345',
      });

      expect(result.claimed).toBe(true);
      expect(result.fencingToken).toBe(2);
      expect(result.attemptCount).toBe(2);
    });
  });

  describe('completeInboundMessageLease', () => {
    it('calls complete RPC with correct fencing token', async () => {
      const mockRpc = vi.fn().mockResolvedValue({ data: true, error: null });
      const mockSupabase = { rpc: mockRpc } as unknown as SupabaseClient;

      const success = await completeInboundMessageLease({
        supabase: mockSupabase,
        accountId: 'acc-1',
        wamid: 'wamid.123',
        fencingToken: 3,
      });

      expect(mockRpc).toHaveBeenCalledWith('complete_whatsapp_inbound_lease', {
        p_account_id: 'acc-1',
        p_wamid: 'wamid.123',
        p_fencing_token: 3,
      });
      expect(success).toBe(true);
    });
  });

  describe('failInboundMessageLease', () => {
    it('records retryable failure with error reason', async () => {
      const mockRpc = vi.fn().mockResolvedValue({ data: true, error: null });
      const mockSupabase = { rpc: mockRpc } as unknown as SupabaseClient;

      const success = await failInboundMessageLease({
        supabase: mockSupabase,
        accountId: 'acc-1',
        wamid: 'wamid.123',
        fencingToken: 2,
        isRetryable: true,
        errorReason: 'Meta Graph API 503 gateway timeout',
      });

      expect(mockRpc).toHaveBeenCalledWith('fail_whatsapp_inbound_lease', {
        p_account_id: 'acc-1',
        p_wamid: 'wamid.123',
        p_fencing_token: 2,
        p_is_retryable: true,
        p_error_reason: 'Meta Graph API 503 gateway timeout',
      });
      expect(success).toBe(true);
    });
  });

  describe('renewInboundMessageLease', () => {
    it('extends lease with heartbeat RPC', async () => {
      const mockRpc = vi.fn().mockResolvedValue({ data: true, error: null });
      const mockSupabase = { rpc: mockRpc } as unknown as SupabaseClient;

      const success = await renewInboundMessageLease({
        supabase: mockSupabase,
        accountId: 'acc-1',
        wamid: 'wamid.123',
        fencingToken: 1,
        extendSeconds: 45,
      });

      expect(mockRpc).toHaveBeenCalledWith('renew_whatsapp_inbound_lease', {
        p_account_id: 'acc-1',
        p_wamid: 'wamid.123',
        p_fencing_token: 1,
        p_extend_seconds: 45,
      });
      expect(success).toBe(true);
    });
  });
});

