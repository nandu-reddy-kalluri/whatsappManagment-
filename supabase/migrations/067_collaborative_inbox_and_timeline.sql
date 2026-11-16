-- ============================================================
-- Migration 067: Collaborative Unified Inbox, Handoff State Machine & Customer Timeline
-- Phase 9 — Collaborative Inbox & CRM (INBX-01, INBX-02, INBX-03, CRM-01)
--
-- Key Capabilities:
-- 1. Messages Internal Private Notes:
--    - messages.is_internal boolean (default false).
--    - Excluded from customer-facing outbound channel dispatch.
-- 2. Conversations Status Extension:
--    - conversations.status extended to support ('open', 'pending', 'closed', 'resolved').
-- 3. Customer Timeline Events:
--    - contact_timeline_events table consolidating interactions across WhatsApp, Telegram, Baileys, and Inbox.
--    - Indexed on (account_id, contact_id, created_at DESC) for fast timeline pagination.
--    - RLS multi-tenant isolation via is_account_member(account_id).
-- 4. Atomic Handoff Transition & Audit RPCs:
--    - transition_conversation_state procedure enforcing valid state transitions with row locks.
-- ============================================================

-- 1. Extend Messages with is_internal for Private Notes
ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS is_internal boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.messages.is_internal IS
  'If true, this message is an internal team note. It must never be dispatched to external messaging channels.';

CREATE INDEX IF NOT EXISTS idx_messages_internal
  ON public.messages (conversation_id, is_internal);

-- 2. Extend Conversations Status to support 'resolved'
ALTER TABLE public.conversations
  DROP CONSTRAINT IF EXISTS conversations_status_check;

ALTER TABLE public.conversations
  ADD CONSTRAINT conversations_status_check
  CHECK (status IN ('open', 'pending', 'closed', 'resolved'));

-- 3. Customer Timeline Events Table
CREATE TABLE IF NOT EXISTS public.contact_timeline_events (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id       uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  contact_id       uuid NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  conversation_id  uuid REFERENCES public.conversations(id) ON DELETE SET NULL,
  event_type       text NOT NULL CHECK (event_type IN (
    'conversation_created',
    'message_sent',
    'message_received',
    'handoff_requested',
    'agent_assigned',
    'ai_resumed',
    'status_changed',
    'note_added',
    'deal_updated'
  )),
  channel          text CHECK (channel IN ('whatsapp', 'telegram', 'baileys', 'inbox', 'system')),
  actor_type       text NOT NULL CHECK (actor_type IN ('customer', 'agent', 'bot', 'system')),
  actor_id         uuid,
  actor_name       text,
  metadata         jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_contact_timeline_events_contact
  ON public.contact_timeline_events (account_id, contact_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_contact_timeline_events_conv
  ON public.contact_timeline_events (account_id, conversation_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_contact_timeline_events_type
  ON public.contact_timeline_events (account_id, event_type);

-- RLS for Customer Timeline Events
ALTER TABLE public.contact_timeline_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS contact_timeline_events_select ON public.contact_timeline_events;
CREATE POLICY contact_timeline_events_select ON public.contact_timeline_events FOR SELECT
  USING (is_account_member(account_id));

DROP POLICY IF EXISTS contact_timeline_events_insert ON public.contact_timeline_events;
CREATE POLICY contact_timeline_events_insert ON public.contact_timeline_events FOR INSERT
  WITH CHECK (is_account_member(account_id, 'agent'));

DROP POLICY IF EXISTS contact_timeline_events_delete ON public.contact_timeline_events;
CREATE POLICY contact_timeline_events_delete ON public.contact_timeline_events FOR DELETE
  USING (is_account_member(account_id, 'admin'));

-- 4. Atomic Handoff Transition & State Audit Stored Procedure
CREATE OR REPLACE FUNCTION public.transition_conversation_state(
  p_account_id uuid,
  p_conversation_id uuid,
  p_target_state text,
  p_actor_type text,
  p_actor_id uuid DEFAULT NULL,
  p_actor_name text DEFAULT NULL,
  p_assigned_agent_id uuid DEFAULT NULL,
  p_reason text DEFAULT NULL,
  p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS TABLE (
  success boolean,
  previous_state text,
  new_state text,
  ai_autoreply_disabled boolean,
  error_message text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_conv record;
  v_new_status text;
  v_ai_disabled boolean;
  v_now timestamptz := clock_timestamp();
  v_event_type text;
BEGIN
  -- 1. Lock conversation row
  SELECT * INTO v_conv
  FROM public.conversations
  WHERE id = p_conversation_id AND account_id = p_account_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT false, NULL::text, NULL::text, false, 'Conversation not found'::text;
    RETURN;
  END IF;

  -- 2. State machine transition logic
  -- Valid target states: 'ai_active', 'waiting_for_human', 'human_active', 'resolved'
  CASE p_target_state
    WHEN 'ai_active' THEN
      v_new_status := 'open';
      v_ai_disabled := false;
      v_event_type := 'ai_resumed';

    WHEN 'waiting_for_human' THEN
      v_new_status := 'pending';
      v_ai_disabled := true;
      v_event_type := 'handoff_requested';

    WHEN 'human_active' THEN
      v_new_status := 'open';
      v_ai_disabled := true;
      v_event_type := 'agent_assigned';

    WHEN 'resolved' THEN
      v_new_status := 'resolved';
      v_ai_disabled := true;
      v_event_type := 'status_changed';

    WHEN 'closed' THEN
      v_new_status := 'closed';
      v_ai_disabled := true;
      v_event_type := 'status_changed';

    ELSE
      RETURN QUERY SELECT false, v_conv.status, v_conv.status, COALESCE(v_conv.ai_autoreply_disabled, false), 'Invalid target state'::text;
      RETURN;
  END CASE;

  -- 3. Update conversation row
  UPDATE public.conversations
  SET status = v_new_status,
      ai_autoreply_disabled = v_ai_disabled,
      assigned_agent_id = CASE
        WHEN p_target_state = 'human_active' THEN COALESCE(p_assigned_agent_id, v_conv.assigned_agent_id)
        WHEN p_target_state = 'ai_active' THEN NULL
        WHEN p_target_state = 'waiting_for_human' THEN NULL
        ELSE v_conv.assigned_agent_id
      END,
      ai_handoff_summary = CASE
        WHEN p_target_state = 'waiting_for_human' AND p_reason IS NOT NULL THEN p_reason
        ELSE v_conv.ai_handoff_summary
      END,
      closed_at = CASE
        WHEN v_new_status IN ('closed', 'resolved') THEN v_now
        ELSE NULL
      END,
      updated_at = v_now
  WHERE id = p_conversation_id AND account_id = p_account_id;

  -- 4. Record event in contact_timeline_events
  IF v_conv.contact_id IS NOT NULL THEN
    INSERT INTO public.contact_timeline_events (
      account_id,
      contact_id,
      conversation_id,
      event_type,
      channel,
      actor_type,
      actor_id,
      actor_name,
      metadata,
      created_at
    )
    VALUES (
      p_account_id,
      v_conv.contact_id,
      p_conversation_id,
      v_event_type,
      COALESCE(v_conv.channel, 'whatsapp'),
      p_actor_type,
      p_actor_id,
      p_actor_name,
      jsonb_build_object(
        'previous_status', v_conv.status,
        'new_status', v_new_status,
        'target_state', p_target_state,
        'reason', p_reason
      ) || p_metadata,
      v_now
    );
  END IF;

  RETURN QUERY SELECT true, v_conv.status, v_new_status, v_ai_disabled, NULL::text;
END;
$$;

-- Explicit RPC execution permissions
REVOKE EXECUTE ON FUNCTION public.transition_conversation_state FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.transition_conversation_state TO authenticated, service_role;

