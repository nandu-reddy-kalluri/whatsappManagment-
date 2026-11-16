import type { SupabaseClient } from '@supabase/supabase-js';
import type { TypebotSessionState, TypebotSessionStatus, WaitingInputBlock } from './runtime-types';

// In-memory fallback cache for environments where migration 073 has not run yet or during unit tests
const inMemorySessionStore = new Map<string, TypebotSessionState>();

function getMemoryKey(accountId: string, contactId: string): string {
  return `${accountId}:${contactId}`;
}

export async function loadActiveSessionForContact(
  db: SupabaseClient,
  accountId: string,
  contactId: string,
): Promise<TypebotSessionState | null> {
  try {
    const { data, error } = await db
      .from('typebot_sessions')
      .select('*')
      .eq('account_id', accountId)
      .eq('contact_id', contactId)
      .in('status', ['active', 'waiting_input'])
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!error && data) {
      // Check TTL expiration
      const expiresAt = new Date(data.expires_at).getTime();
      if (expiresAt < Date.now()) {
        await closeSession(db, data.id, 'expired');
        return null;
      }
      return mapDbRowToSession(data);
    }
  } catch {
    // If DB table is not available, fall back to in-memory session store
  }

  // Fallback to in-memory store
  const memSession = inMemorySessionStore.get(getMemoryKey(accountId, contactId));
  if (memSession) {
    if (new Date(memSession.expiresAt).getTime() < Date.now()) {
      memSession.status = 'expired';
      inMemorySessionStore.delete(getMemoryKey(accountId, contactId));
      return null;
    }
    if (memSession.status === 'active' || memSession.status === 'waiting_input') {
      return memSession;
    }
  }

  return null;
}

export async function createSession(
  db: SupabaseClient,
  params: {
    accountId: string;
    typebotId: string;
    publicId?: string;
    contactId: string;
    conversationId: string;
    channel?: 'whatsapp' | 'telegram' | 'baileys';
    runtimeMode?: 'viewer' | 'in_process';
    variables?: Record<string, unknown>;
    ttlHours?: number;
  },
): Promise<TypebotSessionState> {
  const ttlMs = (params.ttlHours ?? 4) * 60 * 60 * 1000;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlMs).toISOString();
  const sessionId = crypto.randomUUID();

  const sessionObj: TypebotSessionState = {
    id: sessionId,
    accountId: params.accountId,
    typebotId: params.typebotId,
    publicId: params.publicId,
    contactId: params.contactId,
    conversationId: params.conversationId,
    channel: params.channel ?? 'whatsapp',
    runtimeMode: params.runtimeMode ?? 'viewer',
    status: 'active',
    variables: params.variables ?? {},
    visitedEdgeIds: [],
    stepCount: 0,
    expiresAt,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };

  try {
    const { data, error } = await db
      .from('typebot_sessions')
      .insert({
        id: sessionObj.id,
        account_id: sessionObj.accountId,
        typebot_id: sessionObj.typebotId,
        public_id: sessionObj.publicId,
        contact_id: sessionObj.contactId,
        conversation_id: sessionObj.conversationId,
        channel: sessionObj.channel,
        runtime_mode: sessionObj.runtimeMode,
        status: sessionObj.status,
        variables: sessionObj.variables,
        visited_edge_ids: sessionObj.visitedEdgeIds,
        step_count: 0,
        expires_at: sessionObj.expiresAt,
      })
      .select('*')
      .single();

    if (!error && data) {
      const created = mapDbRowToSession(data);
      inMemorySessionStore.set(getMemoryKey(params.accountId, params.contactId), created);
      return created;
    }
  } catch {
    // Graceful fallback to memory store
  }

  inMemorySessionStore.set(getMemoryKey(params.accountId, params.contactId), sessionObj);
  return sessionObj;
}

export async function updateSession(
  db: SupabaseClient,
  sessionId: string,
  updates: Partial<TypebotSessionState>,
): Promise<TypebotSessionState | null> {
  const nowIso = new Date().toISOString();
  const updatePayload: Record<string, unknown> = {
    updated_at: nowIso,
  };

  if (updates.status !== undefined) updatePayload.status = updates.status;
  if (updates.currentGroupId !== undefined) updatePayload.current_group_id = updates.currentGroupId;
  if (updates.currentBlockId !== undefined) updatePayload.current_block_id = updates.currentBlockId;
  if (updates.waitingForInputBlock !== undefined) updatePayload.waiting_for_input_block = updates.waitingForInputBlock;
  if (updates.variables !== undefined) updatePayload.variables = updates.variables;
  if (updates.visitedEdgeIds !== undefined) updatePayload.visited_edge_ids = updates.visitedEdgeIds;
  if (updates.lastPromptMessageId !== undefined) updatePayload.last_prompt_message_id = updates.lastPromptMessageId;
  if (updates.lastInboundMessageId !== undefined) updatePayload.last_inbound_message_id = updates.lastInboundMessageId;
  if (updates.viewerSessionId !== undefined) updatePayload.viewer_session_id = updates.viewerSessionId;
  if (updates.stepCount !== undefined) updatePayload.step_count = updates.stepCount;
  if (updates.runtimeMode !== undefined) updatePayload.runtime_mode = updates.runtimeMode;
  if (updates.expiresAt !== undefined) updatePayload.expires_at = updates.expiresAt;

  try {
    const { data, error } = await db
      .from('typebot_sessions')
      .update(updatePayload)
      .eq('id', sessionId)
      .select('*')
      .maybeSingle();

    if (!error && data) {
      const mapped = mapDbRowToSession(data);
      inMemorySessionStore.set(getMemoryKey(mapped.accountId, mapped.contactId), mapped);
      return mapped;
    }
  } catch {
    // Memory store fallback
  }

  // Update in memory if found
  for (const [key, session] of inMemorySessionStore.entries()) {
    if (session.id === sessionId) {
      const updated: TypebotSessionState = {
        ...session,
        ...updates,
        updatedAt: nowIso,
      };
      inMemorySessionStore.set(key, updated);
      return updated;
    }
  }

  return null;
}

export async function loadSessionById(
  db: SupabaseClient,
  sessionId: string,
): Promise<TypebotSessionState | null> {
  try {
    const { data, error } = await db
      .from('typebot_sessions')
      .select('*')
      .eq('id', sessionId)
      .maybeSingle();

    if (!error && data) {
      return mapDbRowToSession(data);
    }
  } catch {
    // Fall back to memory
  }

  for (const session of inMemorySessionStore.values()) {
    if (session.id === sessionId) {
      return session;
    }
  }

  return null;
}

export async function closeSession(
  db: SupabaseClient,
  sessionId: string,
  status: TypebotSessionStatus = 'completed',
): Promise<void> {
  try {
    await db
      .from('typebot_sessions')
      .update({
        status,
        updated_at: new Date().toISOString(),
      })
      .eq('id', sessionId);
  } catch {
    // Ignore DB error
  }

  for (const [key, session] of inMemorySessionStore.entries()) {
    if (session.id === sessionId) {
      session.status = status;
      inMemorySessionStore.delete(key);
      break;
    }
  }
}

function mapDbRowToSession(row: Record<string, unknown>): TypebotSessionState {
  return {
    id: String(row.id),
    accountId: String(row.account_id),
    typebotId: String(row.typebot_id),
    publicId: row.public_id ? String(row.public_id) : undefined,
    contactId: String(row.contact_id),
    conversationId: String(row.conversation_id),
    channel: (row.channel as TypebotSessionState['channel']) || 'whatsapp',
    runtimeMode: (row.runtime_mode as TypebotSessionState['runtimeMode']) || 'viewer',
    status: (row.status as TypebotSessionState['status']) || 'active',
    currentGroupId: row.current_group_id ? String(row.current_group_id) : undefined,
    currentBlockId: row.current_block_id ? String(row.current_block_id) : undefined,
    waitingForInputBlock: row.waiting_for_input_block as WaitingInputBlock | undefined,
    variables: (row.variables as Record<string, unknown>) || {},
    visitedEdgeIds: (row.visited_edge_ids as string[]) || [],
    lastPromptMessageId: row.last_prompt_message_id ? String(row.last_prompt_message_id) : null,
    lastInboundMessageId: row.last_inbound_message_id ? String(row.last_inbound_message_id) : null,
    viewerSessionId: row.viewer_session_id ? String(row.viewer_session_id) : null,
    stepCount: Number(row.step_count ?? 0),
    expiresAt: String(row.expires_at || new Date().toISOString()),
    createdAt: String(row.created_at || new Date().toISOString()),
    updatedAt: String(row.updated_at || new Date().toISOString()),
  };
}

/** Clear in-memory store (for test resets) */
export function clearInMemorySessionStore(): void {
  inMemorySessionStore.clear();
}
