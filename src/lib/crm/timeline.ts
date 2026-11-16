/**
 * Customer Timeline Service
 * Phase 9 — Collaborative Inbox & CRM (CRM-01)
 *
 * Consolidates chronological timeline interactions across all supported channels
 * (WhatsApp Cloud API, Baileys, Telegram, Inbox private notes, deals, and handoff events).
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import type { TimelineEvent, TimelineEventType } from '@/types';
import { logger } from '@/lib/logger';

export interface GetContactTimelineParams {
  supabase: SupabaseClient;
  accountId: string;
  contactId: string;
  limit?: number;
  offset?: number;
  eventType?: TimelineEventType;
}

export interface GetContactTimelineResult {
  events: TimelineEvent[];
  total: number;
  hasMore: boolean;
}

/**
 * Retrieves chronological timeline events for a given customer contact.
 */
export async function getContactTimeline({
  supabase,
  accountId,
  contactId,
  limit = 50,
  offset = 0,
  eventType,
}: GetContactTimelineParams): Promise<GetContactTimelineResult> {
  if (!accountId || !contactId) {
    return { events: [], total: 0, hasMore: false };
  }

  try {
    let query = supabase
      .from('contact_timeline_events')
      .select('*', { count: 'exact' })
      .eq('account_id', accountId)
      .eq('contact_id', contactId)
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (eventType) {
      query = query.eq('event_type', eventType);
    }

    const { data, count, error } = await query;

    if (error) {
      logger.error('Failed to query contact timeline events', {
        accountId,
        contactId,
        error: error.message,
      });
      return { events: [], total: 0, hasMore: false };
    }

    const events = (data || []) as TimelineEvent[];
    const total = count ?? events.length;
    const hasMore = offset + events.length < total;

    return {
      events,
      total,
      hasMore,
    };
  } catch (err) {
    logger.error('Unexpected error fetching contact timeline', {
      accountId,
      contactId,
      error: String(err),
    });
    return { events: [], total: 0, hasMore: false };
  }
}

export interface RecordTimelineEventParams {
  supabase: SupabaseClient;
  accountId: string;
  contactId: string;
  conversationId?: string | null;
  eventType: TimelineEventType;
  channel?: 'whatsapp' | 'telegram' | 'baileys' | 'inbox' | 'system';
  actorType: 'customer' | 'agent' | 'bot' | 'system';
  actorId?: string;
  actorName?: string;
  metadata?: Record<string, unknown>;
}

/**
 * Records an interaction or lifecycle event in the customer timeline.
 */
export async function recordTimelineEvent({
  supabase,
  accountId,
  contactId,
  conversationId,
  eventType,
  channel = 'system',
  actorType,
  actorId,
  actorName,
  metadata = {},
}: RecordTimelineEventParams): Promise<TimelineEvent | null> {
  if (!accountId || !contactId) return null;

  try {
    const { data, error } = await supabase
      .from('contact_timeline_events')
      .insert({
        account_id: accountId,
        contact_id: contactId,
        conversation_id: conversationId || null,
        event_type: eventType,
        channel,
        actor_type: actorType,
        actor_id: actorId || null,
        actor_name: actorName || null,
        metadata,
        created_at: new Date().toISOString(),
      })
      .select('*')
      .single();

    if (error) {
      logger.error('Failed to insert timeline event', {
        accountId,
        contactId,
        eventType,
        error: error.message,
      });
      return null;
    }

    return data as TimelineEvent;
  } catch (err) {
    logger.error('Unexpected error recording timeline event', {
      accountId,
      contactId,
      eventType,
      error: String(err),
    });
    return null;
  }
}

