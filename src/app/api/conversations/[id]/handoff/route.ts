import { NextResponse } from 'next/server';
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import { transitionConversationState, type HandoffState } from '@/lib/inbox/handoff-state-machine';

/**
 * POST /api/conversations/[id]/handoff
 * Executes an atomic handoff state transition:
 * - 'ai_active': Resume AI auto-replies
 * - 'waiting_for_human': Request human assistance (triage)
 * - 'human_active': Assign or claim conversation
 * - 'resolved': Mark conversation resolved/closed
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: conversationId } = await params;
    const { supabase, accountId, userId } = await getCurrentAccount();

    const body = (await request.json()) as {
      targetState?: HandoffState;
      assignedAgentId?: string;
      reason?: string;
      metadata?: Record<string, unknown>;
    };

    if (!body.targetState) {
      return NextResponse.json({ error: 'targetState is required' }, { status: 400 });
    }

    const result = await transitionConversationState({
      supabase,
      accountId,
      conversationId,
      targetState: body.targetState,
      actorType: 'agent',
      actorId: userId,
      assignedAgentId: body.assignedAgentId || (body.targetState === 'human_active' ? userId : undefined),
      reason: body.reason,
      metadata: body.metadata,
    });

    if (!result.success) {
      return NextResponse.json({ error: result.error || 'Transition failed' }, { status: 400 });
    }

    return NextResponse.json(result);
  } catch (err) {
    return toErrorResponse(err);
  }
}

