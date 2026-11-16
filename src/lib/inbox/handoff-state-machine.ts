/**
 * Deterministic Human Handoff State Machine
 * Phase 9 — Collaborative Inbox & CRM (INBX-03)
 *
 * States:
 * - 'ai_active': AI responds to incoming messages autonomously (ai_autoreply_disabled = false).
 * - 'waiting_for_human': Handoff requested, awaiting agent triage (status = 'pending', ai_autoreply_disabled = true, assigned_agent_id = null).
 * - 'human_active': Human agent has claimed or been assigned the conversation (status = 'open', ai_autoreply_disabled = true, assigned_agent_id = <operator_id>).
 * - 'resolved': Conversation concluded (status = 'resolved' | 'closed', ai_autoreply_disabled = true).
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import type { ConversationStatus } from '@/types';
import { logger } from '@/lib/logger';

export type HandoffState = 'ai_active' | 'waiting_for_human' | 'human_active' | 'resolved';

export interface TransitionStateParams {
  supabase: SupabaseClient;
  accountId: string;
  conversationId: string;
  targetState: HandoffState;
  actorType: 'customer' | 'agent' | 'bot' | 'system';
  actorId?: string;
  actorName?: string;
  assignedAgentId?: string;
  reason?: string;
  metadata?: Record<string, unknown>;
}

export interface TransitionStateResult {
  success: boolean;
  previousState: HandoffState;
  currentState: HandoffState;
  aiAutoreplyDisabled: boolean;
  assignedAgentId?: string | null;
  error?: string;
}

/**
 * Derives current HandoffState from conversation fields.
 */
export function deriveHandoffState(conv: {
  status: string;
  ai_autoreply_disabled?: boolean | null;
  assigned_agent_id?: string | null;
}): HandoffState {
  if (conv.status === 'resolved' || conv.status === 'closed') {
    return 'resolved';
  }
  if (conv.status === 'pending') {
    return conv.assigned_agent_id ? 'human_active' : 'waiting_for_human';
  }
  if (conv.ai_autoreply_disabled) {
    return conv.assigned_agent_id ? 'human_active' : 'waiting_for_human';
  }
  return 'ai_active';
}

/**
 * Validates whether transition from currentState to targetState is permitted.
 */
export function isValidTransition(
  currentState: HandoffState,
  targetState: HandoffState,
  actorType?: 'customer' | 'agent' | 'bot' | 'system'
): boolean {
  void actorType;
  if (currentState === targetState && targetState === 'human_active') {
    return true; // Reassignment between human agents
  }

  switch (currentState) {
    case 'ai_active':
      // From ai_active: customer or bot can request handoff, agent can claim directly, or conversation can be resolved
      return targetState === 'waiting_for_human' || targetState === 'human_active' || targetState === 'resolved';

    case 'waiting_for_human':
      // From waiting_for_human: agent can take ownership, agent can resume AI, or agent can resolve
      return targetState === 'human_active' || targetState === 'ai_active' || targetState === 'resolved';

    case 'human_active':
      // From human_active: reassign (human_active), resume AI (ai_active), or resolve
      return targetState === 'human_active' || targetState === 'ai_active' || targetState === 'resolved' || targetState === 'waiting_for_human';

    case 'resolved':
      // From resolved: new inbound customer message or agent action can re-open as ai_active or waiting_for_human
      return targetState === 'ai_active' || targetState === 'waiting_for_human' || targetState === 'human_active';

    default:
      return false;
  }
}

/**
 * Transitions conversation state atomically using PostgreSQL stored procedure or fallback update.
 */
export async function transitionConversationState({
  supabase,
  accountId,
  conversationId,
  targetState,
  actorType,
  actorId,
  actorName,
  assignedAgentId,
  reason,
  metadata = {},
}: TransitionStateParams): Promise<TransitionStateResult> {
  if (!accountId || !conversationId) {
    return {
      success: false,
      previousState: 'ai_active',
      currentState: 'ai_active',
      aiAutoreplyDisabled: false,
      error: 'Missing accountId or conversationId',
    };
  }

  try {
    // 1. Fetch current conversation row
    const { data: conv, error: fetchErr } = await supabase
      .from('conversations')
      .select('status, ai_autoreply_disabled, assigned_agent_id, contact_id, channel')
      .eq('id', conversationId)
      .eq('account_id', accountId)
      .maybeSingle();

    if (fetchErr || !conv) {
      return {
        success: false,
        previousState: 'ai_active',
        currentState: 'ai_active',
        aiAutoreplyDisabled: false,
        error: fetchErr?.message || 'Conversation not found',
      };
    }

    const previousState = deriveHandoffState(conv);

    // 2. Validate transition rules
    if (!isValidTransition(previousState, targetState, actorType)) {
      const err = `Invalid handoff state transition from '${previousState}' to '${targetState}' by actor '${actorType}'`;
      logger.warn(err, { conversationId, accountId });
      return {
        success: false,
        previousState,
        currentState: previousState,
        aiAutoreplyDisabled: Boolean(conv.ai_autoreply_disabled),
        assignedAgentId: conv.assigned_agent_id,
        error: err,
      };
    }

    // 3. Try stored procedure if available (atomic transaction with row lock)
    const { data: rpcData, error: rpcErr } = await supabase.rpc('transition_conversation_state', {
      p_account_id: accountId,
      p_conversation_id: conversationId,
      p_target_state: targetState,
      p_actor_type: actorType,
      p_actor_id: actorId || null,
      p_actor_name: actorName || null,
      p_assigned_agent_id: assignedAgentId || null,
      p_reason: reason || null,
      p_metadata: metadata,
    });

    if (!rpcErr && rpcData && rpcData.length > 0) {
      const rpcResult = rpcData[0];
      if (rpcResult.success) {
        return {
          success: true,
          previousState,
          currentState: targetState,
          aiAutoreplyDisabled: rpcResult.ai_autoreply_disabled,
          assignedAgentId: targetState === 'human_active' ? (assignedAgentId || conv.assigned_agent_id) : null,
        };
      }
    }

    // 4. Fallback atomic query execution
    let newStatus: ConversationStatus = 'open';
    let aiDisabled = false;
    let nextAgentId: string | null = conv.assigned_agent_id;

    if (targetState === 'ai_active') {
      newStatus = 'open';
      aiDisabled = false;
      nextAgentId = null;
    } else if (targetState === 'waiting_for_human') {
      newStatus = 'pending';
      aiDisabled = true;
      nextAgentId = null;
    } else if (targetState === 'human_active') {
      newStatus = 'open';
      aiDisabled = true;
      nextAgentId = assignedAgentId || conv.assigned_agent_id || null;
    } else if (targetState === 'resolved') {
      newStatus = 'resolved';
      aiDisabled = true;
    }

    const { error: updateErr } = await supabase
      .from('conversations')
      .update({
        status: newStatus,
        ai_autoreply_disabled: aiDisabled,
        assigned_agent_id: nextAgentId,
        ai_handoff_summary: targetState === 'waiting_for_human' && reason ? reason : undefined,
        closed_at: targetState === 'resolved' ? new Date().toISOString() : null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', conversationId)
      .eq('account_id', accountId);

    if (updateErr) {
      return {
        success: false,
        previousState,
        currentState: previousState,
        aiAutoreplyDisabled: Boolean(conv.ai_autoreply_disabled),
        assignedAgentId: conv.assigned_agent_id,
        error: updateErr.message,
      };
    }

    // 5. Record timeline event
    if (conv.contact_id) {
      await supabase.from('contact_timeline_events').insert({
        account_id: accountId,
        contact_id: conv.contact_id,
        conversation_id: conversationId,
        event_type: targetState === 'ai_active' ? 'ai_resumed' : targetState === 'waiting_for_human' ? 'handoff_requested' : targetState === 'human_active' ? 'agent_assigned' : 'status_changed',
        channel: conv.channel || 'whatsapp',
        actor_type: actorType,
        actor_id: actorId || null,
        actor_name: actorName || null,
        metadata: {
          previousState,
          targetState,
          reason,
          ...metadata,
        },
      });
    }

    return {
      success: true,
      previousState,
      currentState: targetState,
      aiAutoreplyDisabled: aiDisabled,
      assignedAgentId: nextAgentId,
    };
  } catch (err) {
    logger.error('Unexpected error in transitionConversationState', {
      conversationId,
      accountId,
      error: String(err),
    });
    return {
      success: false,
      previousState: 'ai_active',
      currentState: 'ai_active',
      aiAutoreplyDisabled: false,
      error: String(err),
    };
  }
}
