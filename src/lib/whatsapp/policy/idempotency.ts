/**
 * Persistent WhatsApp Inbound Idempotency & Lease Engine
 * Phase 6 — Official WhatsApp Integration (Plan 06-02, WABA-02)
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import type { IdempotencyClaimResult, IdempotencyLeaseState } from './types';
import { logger } from '@/lib/logger';

export interface ClaimInboundLeaseParams {
  supabase: SupabaseClient;
  accountId: string;
  wamid: string;
  leaseHolder?: string;
  leaseSeconds?: number;
  conversationId?: string;
}

export interface FinalizeInboundLeaseParams {
  supabase: SupabaseClient;
  accountId: string;
  wamid: string;
  fencingToken: number;
}

export interface FailInboundLeaseParams extends FinalizeInboundLeaseParams {
  isRetryable: boolean;
  errorReason: string;
}

export interface RenewInboundLeaseParams extends FinalizeInboundLeaseParams {
  extendSeconds?: number;
}

/**
 * Atomically attempts to claim an exclusive processing lease on an inbound message.
 * Utilizes Postgres stored RPC `claim_whatsapp_inbound_lease` with monotonic fencing tokens.
 */
export async function claimInboundMessageLease({
  supabase,
  accountId,
  wamid,
  leaseHolder = `worker-${process.pid || 'srv'}-${Math.random().toString(36).substring(2, 8)}`,
  leaseSeconds = 60,
  conversationId,
}: ClaimInboundLeaseParams): Promise<IdempotencyClaimResult> {
  if (!accountId || !wamid) {
    return {
      claimed: false,
      status: 'FAILED_FATAL',
      fencingToken: 0,
      attemptCount: 0,
      errorReason: 'Missing required accountId or wamid',
    };
  }

  try {
    const { data, error } = await supabase.rpc('claim_whatsapp_inbound_lease', {
      p_account_id: accountId,
      p_wamid: wamid,
      p_lease_holder: leaseHolder,
      p_lease_seconds: leaseSeconds,
      p_conversation_id: conversationId || null,
    });

    if (error) {
      logger.error('Failed to claim inbound WhatsApp lease via RPC', {
        error: error.message,
        accountId,
        wamid,
      });

      // Defensive in-application fallback if RPC not installed yet
      return executeDirectTableClaimFallback({
        supabase,
        accountId,
        wamid,
        leaseHolder,
        leaseSeconds,
        conversationId,
      });
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (!row) {
      return {
        claimed: false,
        status: 'UNKNOWN',
        fencingToken: 0,
        attemptCount: 0,
        errorReason: 'Empty response from claim RPC',
      };
    }

    return {
      claimed: Boolean(row.claimed),
      status: (row.status as IdempotencyLeaseState) || 'UNKNOWN',
      fencingToken: Number(row.fencing_token) || 1,
      attemptCount: Number(row.attempt_count) || 1,
      errorReason: row.error_reason || null,
    };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    logger.error('Unexpected exception during claimInboundMessageLease', {
      error: errorMsg,
      accountId,
      wamid,
    });
    return {
      claimed: false,
      status: 'FAILED_RETRYABLE',
      fencingToken: 0,
      attemptCount: 0,
      errorReason: errorMsg,
    };
  }
}

/**
 * Marks an inbound message as successfully COMPLETED, asserting fencing token.
 */
export async function completeInboundMessageLease({
  supabase,
  accountId,
  wamid,
  fencingToken,
}: FinalizeInboundLeaseParams): Promise<boolean> {
  try {
    const { data, error } = await supabase.rpc('complete_whatsapp_inbound_lease', {
      p_account_id: accountId,
      p_wamid: wamid,
      p_fencing_token: fencingToken,
    });

    if (error) {
      logger.warn('Direct complete RPC failed, falling back to table update', {
        error: error.message,
        accountId,
        wamid,
      });

      const { data: updated, error: updateErr } = await supabase
        .from('whatsapp_inbound_idempotency')
        .update({ status: 'COMPLETED', updated_at: new Date().toISOString() })
        .eq('account_id', accountId)
        .eq('wamid', wamid)
        .eq('fencing_token', fencingToken)
        .select('id');

      return !updateErr && (updated?.length ?? 0) > 0;
    }

    return Boolean(data);
  } catch (err) {
    logger.error('Failed to complete inbound WhatsApp lease', {
      error: err instanceof Error ? err.message : String(err),
      accountId,
      wamid,
    });
    return false;
  }
}

/**
 * Transitions lease to FAILED_RETRYABLE or FAILED_FATAL, asserting fencing token.
 */
export async function failInboundMessageLease({
  supabase,
  accountId,
  wamid,
  fencingToken,
  isRetryable,
  errorReason,
}: FailInboundLeaseParams): Promise<boolean> {
  try {
    const { data, error } = await supabase.rpc('fail_whatsapp_inbound_lease', {
      p_account_id: accountId,
      p_wamid: wamid,
      p_fencing_token: fencingToken,
      p_is_retryable: isRetryable,
      p_error_reason: errorReason,
    });

    if (error) {
      logger.warn('Direct fail RPC failed, falling back to table update', {
        error: error.message,
        accountId,
        wamid,
      });

      const newStatus: IdempotencyLeaseState = isRetryable ? 'FAILED_RETRYABLE' : 'FAILED_FATAL';
      const { data: updated, error: updateErr } = await supabase
        .from('whatsapp_inbound_idempotency')
        .update({
          status: newStatus,
          error_reason: errorReason,
          updated_at: new Date().toISOString(),
        })
        .eq('account_id', accountId)
        .eq('wamid', wamid)
        .eq('fencing_token', fencingToken)
        .select('id');

      return !updateErr && (updated?.length ?? 0) > 0;
    }

    return Boolean(data);
  } catch (err) {
    logger.error('Failed to fail inbound WhatsApp lease', {
      error: err instanceof Error ? err.message : String(err),
      accountId,
      wamid,
    });
    return false;
  }
}

/**
 * Renews processing lease expiration (heartbeat during long agent/RAG executions).
 */
export async function renewInboundMessageLease({
  supabase,
  accountId,
  wamid,
  fencingToken,
  extendSeconds = 30,
}: RenewInboundLeaseParams): Promise<boolean> {
  try {
    const { data, error } = await supabase.rpc('renew_whatsapp_inbound_lease', {
      p_account_id: accountId,
      p_wamid: wamid,
      p_fencing_token: fencingToken,
      p_extend_seconds: extendSeconds,
    });

    if (error) {
      const newExpiry = new Date(Date.now() + extendSeconds * 1000).toISOString();
      const { data: updated, error: updateErr } = await supabase
        .from('whatsapp_inbound_idempotency')
        .update({ lease_expires_at: newExpiry, updated_at: new Date().toISOString() })
        .eq('account_id', accountId)
        .eq('wamid', wamid)
        .eq('fencing_token', fencingToken)
        .eq('status', 'PROCESSING')
        .select('id');

      return !updateErr && (updated?.length ?? 0) > 0;
    }

    return Boolean(data);
  } catch {
    return false;
  }
}

/**
 * Defensive application-level fallback for when Postgres RPC is not accessible.
 */
async function executeDirectTableClaimFallback({
  supabase,
  accountId,
  wamid,
  leaseHolder,
  leaseSeconds,
  conversationId,
}: ClaimInboundLeaseParams & { leaseHolder: string; leaseSeconds: number }): Promise<IdempotencyClaimResult> {
  const now = new Date();
  const leaseExpiresAt = new Date(now.getTime() + leaseSeconds * 1000).toISOString();

  // Try insert
  const { data: inserted, error: insertError } = await supabase
    .from('whatsapp_inbound_idempotency')
    .insert({
      account_id: accountId,
      wamid,
      status: 'PROCESSING',
      lease_holder: leaseHolder,
      lease_expires_at: leaseExpiresAt,
      fencing_token: 1,
      attempt_count: 1,
      conversation_id: conversationId || null,
    })
    .select('status, fencing_token, attempt_count')
    .maybeSingle();

  if (inserted && !insertError) {
    return {
      claimed: true,
      status: 'PROCESSING',
      fencingToken: Number(inserted.fencing_token) || 1,
      attemptCount: Number(inserted.attempt_count) || 1,
    };
  }

  // Row already exists - fetch current state
  const { data: existing } = await supabase
    .from('whatsapp_inbound_idempotency')
    .select('*')
    .eq('account_id', accountId)
    .eq('wamid', wamid)
    .maybeSingle();

  if (!existing) {
    return {
      claimed: false,
      status: 'UNKNOWN',
      fencingToken: 0,
      attemptCount: 0,
      errorReason: 'Record could not be retrieved',
    };
  }

  if (existing.status === 'COMPLETED') {
    return {
      claimed: false,
      status: 'COMPLETED',
      fencingToken: Number(existing.fencing_token),
      attemptCount: Number(existing.attempt_count),
    };
  }

  if (existing.status === 'FAILED_FATAL') {
    return {
      claimed: false,
      status: 'FAILED_FATAL',
      fencingToken: Number(existing.fencing_token),
      attemptCount: Number(existing.attempt_count),
      errorReason: existing.error_reason,
    };
  }

  const isExpired = new Date(existing.lease_expires_at).getTime() <= now.getTime();
  if (existing.status === 'PROCESSING' && !isExpired) {
    return {
      claimed: false,
      status: 'PROCESSING',
      fencingToken: Number(existing.fencing_token),
      attemptCount: Number(existing.attempt_count),
      errorReason: `Active lease held by ${existing.lease_holder}`,
    };
  }

  const currentAttempts = Number(existing.attempt_count) || 1;
  const maxAttempts = Number(existing.max_attempts) || 3;

  if (currentAttempts >= maxAttempts) {
    await supabase
      .from('whatsapp_inbound_idempotency')
      .update({ status: 'FAILED_FATAL', error_reason: 'Max retry attempts reached' })
      .eq('id', existing.id);

    return {
      claimed: false,
      status: 'FAILED_FATAL',
      fencingToken: Number(existing.fencing_token),
      attemptCount: currentAttempts,
      errorReason: 'Max retry attempts reached',
    };
  }

  const nextFencingToken = (Number(existing.fencing_token) || 1) + 1;
  const { data: updated, error: updateErr } = await supabase
    .from('whatsapp_inbound_idempotency')
    .update({
      status: 'PROCESSING',
      lease_holder: leaseHolder,
      lease_expires_at: leaseExpiresAt,
      fencing_token: nextFencingToken,
      attempt_count: currentAttempts + 1,
      conversation_id: conversationId || existing.conversation_id,
      error_reason: null,
      updated_at: now.toISOString(),
    })
    .eq('id', existing.id)
    .eq('fencing_token', existing.fencing_token)
    .select('status, fencing_token, attempt_count')
    .maybeSingle();

  if (updateErr || !updated) {
    return {
      claimed: false,
      status: 'PROCESSING',
      fencingToken: Number(existing.fencing_token),
      attemptCount: currentAttempts,
      errorReason: 'Failed to acquire lease in race condition',
    };
  }

  return {
    claimed: true,
    status: 'PROCESSING',
    fencingToken: Number(updated.fencing_token),
    attemptCount: Number(updated.attempt_count),
  };
}

