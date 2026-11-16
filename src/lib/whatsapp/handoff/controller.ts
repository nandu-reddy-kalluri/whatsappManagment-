/**
 * Human Operator Handoff Controller & State Machine
 * Phase 6 — Official WhatsApp Integration (Plan 06-03, WABA-05)
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  HandoffTransitionResult,
  ResumeAiResponse,
  ConversationStatus,
} from './types';
import { logger } from '@/lib/logger';

export interface TriggerHandoffParams {
  supabase: SupabaseClient;
  accountId: string;
  conversationId: string;
  reason?: string;
}

export interface ResumeAiParams {
  supabase: SupabaseClient;
  accountId: string;
  conversationId: string;
  userId: string;
}

/**
 * Executes an atomic handoff from AI to human operators:
 * - Marks `ai_autoreply_disabled = true` (sticky lock stopping subsequent AI inbounds).
 * - Sets `status = 'pending'` (routes into unassigned triage queue in Unified Inbox).
 * - Unassigns previous agent (`assigned_agent_id = null`).
 * - Records `ai_handoff_summary = reason`.
 */
export async function triggerHumanHandoff({
  supabase,
  accountId,
  conversationId,
  reason = 'Customer requested human operator',
}: TriggerHandoffParams): Promise<HandoffTransitionResult> {
  if (!accountId || !conversationId) {
    return {
      success: false,
      previousStatus: 'open',
      newStatus: 'open',
      aiAutoreplyDisabled: false,
      conversationId,
      error: 'Missing required accountId or conversationId',
    };
  }

  try {
    // 1. Fetch current conversation state
    const { data: conv, error: fetchErr } = await supabase
      .from('conversations')
      .select('status, ai_autoreply_disabled')
      .eq('id', conversationId)
      .eq('account_id', accountId)
      .maybeSingle();

    if (fetchErr || !conv) {
      return {
        success: false,
        previousStatus: 'open',
        newStatus: 'open',
        aiAutoreplyDisabled: false,
        conversationId,
        error: fetchErr?.message || 'Conversation not found',
      };
    }

    const previousStatus = (conv.status as ConversationStatus) || 'open';

    // 2. Perform atomic update
    const { error: updateErr } = await supabase
      .from('conversations')
      .update({
        status: 'pending',
        ai_autoreply_disabled: true,
        assigned_agent_id: null,
        ai_handoff_summary: reason,
        updated_at: new Date().toISOString(),
      })
      .eq('id', conversationId)
      .eq('account_id', accountId);

    if (updateErr) {
      logger.error('Failed to update conversation during human handoff', {
        conversationId,
        accountId,
        error: updateErr.message,
      });
      return {
        success: false,
        previousStatus,
        newStatus: previousStatus,
        aiAutoreplyDisabled: conv.ai_autoreply_disabled ?? false,
        conversationId,
        error: updateErr.message,
      };
    }

    logger.info('Successfully triggered human handoff', {
      conversationId,
      accountId,
      reason,
    });

    return {
      success: true,
      previousStatus,
      newStatus: 'pending',
      aiAutoreplyDisabled: true,
      conversationId,
    };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    logger.error('Unexpected exception during triggerHumanHandoff', {
      conversationId,
      error: errorMsg,
    });
    return {
      success: false,
      previousStatus: 'open',
      newStatus: 'open',
      aiAutoreplyDisabled: false,
      conversationId,
      error: errorMsg,
    };
  }
}

/**
 * Resumes AI auto-reply for a conversation after human intervention.
 * Can only be invoked by an authorized human operator.
 */
export async function resumeAiAutoreply({
  supabase,
  accountId,
  conversationId,
  userId,
}: ResumeAiParams): Promise<ResumeAiResponse> {
  if (!accountId || !conversationId) {
    return {
      success: false,
      conversationId,
      aiAutoreplyDisabled: true,
      resumedByUserId: userId,
      resumedAt: new Date().toISOString(),
      error: 'Missing required accountId or conversationId',
    };
  }

  try {
    const nowIso = new Date().toISOString();
    const { error: updateErr } = await supabase
      .from('conversations')
      .update({
        ai_autoreply_disabled: false,
        ai_handoff_summary: null,
        updated_at: nowIso,
      })
      .eq('id', conversationId)
      .eq('account_id', accountId);

    if (updateErr) {
      logger.error('Failed to resume AI autoreply', {
        conversationId,
        accountId,
        error: updateErr.message,
      });
      return {
        success: false,
        conversationId,
        aiAutoreplyDisabled: true,
        resumedByUserId: userId,
        resumedAt: nowIso,
        error: updateErr.message,
      };
    }

    logger.info('AI autoreply resumed by operator', {
      conversationId,
      accountId,
      userId,
    });

    return {
      success: true,
      conversationId,
      aiAutoreplyDisabled: false,
      resumedByUserId: userId,
      resumedAt: nowIso,
    };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    logger.error('Unexpected exception during resumeAiAutoreply', {
      conversationId,
      error: errorMsg,
    });
    return {
      success: false,
      conversationId,
      aiAutoreplyDisabled: true,
      resumedByUserId: userId,
      resumedAt: new Date().toISOString(),
      error: errorMsg,
    };
  }
}

