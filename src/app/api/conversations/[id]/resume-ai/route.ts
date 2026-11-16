import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/automations/admin-client';
import { resumeAiAutoreply } from '@/lib/whatsapp/handoff/controller';

/**
 * POST /api/conversations/[id]/resume-ai
 *
 * Role-gated operator endpoint (requires role >= 'agent') to unpause AI
 * auto-reply for a previously handed-off conversation.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: conversationId } = await params;

  try {
    // Enforce role authorization: agents, admins, and owners can resume AI
    const ctx = await requireRole('agent');

    const db = supabaseAdmin();
    const result = await resumeAiAutoreply({
      supabase: db,
      accountId: ctx.accountId,
      conversationId,
      userId: ctx.userId,
    });

    if (!result.success) {
      return NextResponse.json(
        { error: result.error || 'Failed to resume AI autoreply' },
        { status: 400 }
      );
    }

    return NextResponse.json({
      success: true,
      data: result,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

