import { describe, it, expect, vi, beforeEach } from 'vitest';
import { triggerHumanHandoff, resumeAiAutoreply } from './controller';
import { determineTurnRoutingTarget } from '@/app/api/whatsapp/webhook/route';
import type { SupabaseClient } from '@supabase/supabase-js';

describe('Plan 06-03 QA Suite: Handoff State Machine & Inbound Suppression Guarantees', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('Turn Routing Suppression During Handoff State', () => {
    it('strictly suppresses AI auto-reply routing when aiAutoreplyDisabled is true', () => {
      const outcome = determineTurnRoutingTarget({
        contentConsumed: false,
        hasInteractiveReply: false,
        hasInboundText: true,
        hasHumanAssignee: false,
        aiAutoreplyDisabled: true, // Conversation is handed off
        isCentralRuntimeActive: true,
      });

      expect(outcome.routedTo).toBe('suppressed');
      expect(outcome.reason).toContain('AI auto-reply disabled for this conversation thread');
    });

    it('strictly suppresses AI auto-reply when a human agent is assigned', () => {
      const outcome = determineTurnRoutingTarget({
        contentConsumed: false,
        hasInteractiveReply: false,
        hasInboundText: true,
        hasHumanAssignee: true, // Human agent assigned
        aiAutoreplyDisabled: false,
        isCentralRuntimeActive: true,
      });

      expect(outcome.routedTo).toBe('suppressed');
      expect(outcome.reason).toContain('Human agent assigned to conversation');
    });

    it('routes back to central runtime after operator resumes AI', () => {
      const outcome = determineTurnRoutingTarget({
        contentConsumed: false,
        hasInteractiveReply: false,
        hasInboundText: true,
        hasHumanAssignee: false,
        aiAutoreplyDisabled: false, // Successfully resumed
        isCentralRuntimeActive: true,
      });

      expect(outcome.routedTo).toBe('central_runtime');
    });
  });

  describe('Concurrent Handoff State Transitions', () => {
    it('executes handoff and resume in strict sequential order without corrupting status', async () => {
      let state = {
        status: 'open',
        ai_autoreply_disabled: false,
        assigned_agent_id: 'prev-agent',
        ai_handoff_summary: null as string | null,
      };

      const mockSelect = vi.fn().mockImplementation(() => ({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({
              data: { ...state },
              error: null,
            }),
          }),
        }),
      }));

      const mockUpdate = vi.fn().mockImplementation((updates: Partial<typeof state>) => {
        state = { ...state, ...updates };
        return {
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockResolvedValue({ error: null }),
          }),
        };
      });

      const mockSupabase = {
        from: vi.fn().mockImplementation(() => ({
          select: mockSelect,
          update: mockUpdate,
        })),
      } as unknown as SupabaseClient;

      // 1. Hand off to human
      const handoffRes = await triggerHumanHandoff({
        supabase: mockSupabase,
        accountId: 'acc-1',
        conversationId: 'conv-1',
        reason: 'Complex dispute',
      });

      expect(handoffRes.success).toBe(true);
      expect(state.status).toBe('pending');
      expect(state.ai_autoreply_disabled).toBe(true);
      expect(state.assigned_agent_id).toBeNull();
      expect(state.ai_handoff_summary).toBe('Complex dispute');

      // 2. Operator triage & resume
      const resumeRes = await resumeAiAutoreply({
        supabase: mockSupabase,
        accountId: 'acc-1',
        conversationId: 'conv-1',
        userId: 'human-operator-1',
      });

      expect(resumeRes.success).toBe(true);
      expect(state.ai_autoreply_disabled).toBe(false);
      expect(state.ai_handoff_summary).toBeNull();
    });
  });
});

