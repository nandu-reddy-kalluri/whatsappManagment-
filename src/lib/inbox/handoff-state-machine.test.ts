import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  deriveHandoffState,
  isValidTransition,
  transitionConversationState,
  type HandoffState,
} from './handoff-state-machine';
import type { SupabaseClient } from '@supabase/supabase-js';

describe('Human Handoff State Machine (INBX-03)', () => {
  describe('deriveHandoffState', () => {
    it('identifies resolved/closed conversations', () => {
      expect(deriveHandoffState({ status: 'resolved' })).toBe('resolved');
      expect(deriveHandoffState({ status: 'closed' })).toBe('resolved');
    });

    it('identifies waiting_for_human when status is pending', () => {
      expect(deriveHandoffState({ status: 'pending', ai_autoreply_disabled: true })).toBe('waiting_for_human');
    });

    it('identifies human_active when ai is disabled and an agent is assigned', () => {
      expect(
        deriveHandoffState({
          status: 'open',
          ai_autoreply_disabled: true,
          assigned_agent_id: 'agent-123',
        })
      ).toBe('human_active');
    });

    it('identifies ai_active when open and ai is enabled with no agent', () => {
      expect(
        deriveHandoffState({
          status: 'open',
          ai_autoreply_disabled: false,
          assigned_agent_id: null,
        })
      ).toBe('ai_active');
    });
  });

  describe('isValidTransition', () => {
    it('allows ai_active -> waiting_for_human', () => {
      expect(isValidTransition('ai_active', 'waiting_for_human', 'customer')).toBe(true);
      expect(isValidTransition('ai_active', 'waiting_for_human', 'bot')).toBe(true);
    });

    it('allows waiting_for_human -> human_active', () => {
      expect(isValidTransition('waiting_for_human', 'human_active', 'agent')).toBe(true);
    });

    it('allows human_active reassignment to another human_active', () => {
      expect(isValidTransition('human_active', 'human_active', 'agent')).toBe(true);
    });

    it('allows human_active -> ai_active upon explicit resume', () => {
      expect(isValidTransition('human_active', 'ai_active', 'agent')).toBe(true);
    });

    it('allows human_active -> resolved upon resolution', () => {
      expect(isValidTransition('human_active', 'resolved', 'agent')).toBe(true);
    });

    it('allows customer inbound on resolved conversation to reopen as ai_active', () => {
      expect(isValidTransition('resolved', 'ai_active', 'customer')).toBe(true);
    });

    it('rejects invalid or nonsensical transitions', () => {
      expect(isValidTransition('resolved' as HandoffState, 'unknown_state' as HandoffState, 'agent')).toBe(false);
    });
  });

  describe('transitionConversationState', () => {
    beforeEach(() => {
      vi.clearAllMocks();
    });

    it('executes atomic transition via RPC', async () => {
      const mockDb = {
        from: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                maybeSingle: vi.fn().mockResolvedValue({
                  data: {
                    id: 'conv-1',
                    status: 'open',
                    ai_autoreply_disabled: false,
                    assigned_agent_id: null,
                    contact_id: 'contact-1',
                    channel: 'whatsapp',
                  },
                  error: null,
                }),
              }),
            }),
          }),
        }),
        rpc: vi.fn().mockResolvedValue({
          data: [{ success: true, ai_autoreply_disabled: true }],
          error: null,
        }),
      } as unknown as SupabaseClient;

      const result = await transitionConversationState({
        supabase: mockDb,
        accountId: 'acc-1',
        conversationId: 'conv-1',
        targetState: 'waiting_for_human',
        actorType: 'customer',
        reason: 'Need billing assistance',
      });

      expect(result.success).toBe(true);
      expect(result.previousState).toBe('ai_active');
      expect(result.currentState).toBe('waiting_for_human');
      expect(result.aiAutoreplyDisabled).toBe(true);
    });

    it('rejects illegal transition and preserves current state', async () => {
      const mockDb = {
        from: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                maybeSingle: vi.fn().mockResolvedValue({
                  data: {
                    id: 'conv-1',
                    status: 'pending',
                    ai_autoreply_disabled: true,
                    assigned_agent_id: null,
                  },
                  error: null,
                }),
              }),
            }),
          }),
        }),
        rpc: vi.fn(),
      } as unknown as SupabaseClient;

      // waiting_for_human -> unknown transition
      const result = await transitionConversationState({
        supabase: mockDb,
        accountId: 'acc-1',
        conversationId: 'conv-1',
        targetState: 'invalid_state' as HandoffState,
        actorType: 'customer',
      });

      expect(result.success).toBe(false);
      expect(result.error).toContain('Invalid handoff state transition');
    });
  });
});

