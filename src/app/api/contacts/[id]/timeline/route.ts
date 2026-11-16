import { NextResponse } from 'next/server';
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import { getContactTimeline } from '@/lib/crm/timeline';
import type { TimelineEventType } from '@/types';

/**
 * GET /api/contacts/[id]/timeline
 * Retrieves chronological timeline events for a customer contact.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: contactId } = await params;
    const { supabase, accountId } = await getCurrentAccount();

    const { searchParams } = new URL(request.url);
    const limit = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') || '50', 10)));
    const offset = Math.max(0, parseInt(searchParams.get('offset') || '0', 10));
    const eventType = (searchParams.get('eventType') as TimelineEventType) || undefined;

    const result = await getContactTimeline({
      supabase,
      accountId,
      contactId,
      limit,
      offset,
      eventType,
    });

    return NextResponse.json(result);
  } catch (err) {
    return toErrorResponse(err);
  }
}

