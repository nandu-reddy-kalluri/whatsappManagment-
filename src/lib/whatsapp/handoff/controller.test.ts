import { describe, it, expect, vi, beforeEach } from 'vitest';
import { triggerHumanHandoff, resumeAiAutoreply } from './controller';
import type { SupabaseClient } from '@supabase/supabase-js';

describe('Human Operator Handoff Controller (WABA-05)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('triggerHumanHandoff', () => {
    it('atomically transitions conversation to pending and disables AI auto-reply', async () => {
      const mockSelect = vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({
              data: { status: 'open', ai_autoreply_disabled: false },
              error: null,
            }),
          }),
        }),
      });

      const mockUpdate = vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockResolvedValue({ error: null }),
        }),
      });

      const mockSupabase = {
        from: vi.fn().mockImplementation((table: string) => {
          if (table === 'conversations') {
            return {
              select: mockSelect,
              update: mockUpdate,
            };
          }
          return {};
        }),
      } as unknown as SupabaseClient;

      const result = await triggerHumanHandoff({
        supabase: mockSupabase,
        accountId: 'acc-1',
        conversationId: 'conv-123',
        reason: 'Customer requested human assistance',
      });

      expect(result.success).toBe(true);
      expect(result.previousStatus).toBe('open');
      expect(result.newStatus).toBe('pending');
      expect(result.aiAutoreplyDisabled).toBe(true);

      expect(mockUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'pending',
          ai_autoreply_disabled: true,
          assigned_agent_id: null,
          ai_handoff_summary: 'Customer requested human assistance',
        })
      );
    });

    it('returns error if conversation is not found in tenant', async () => {
      const mockSelect = vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({
              data: null,
              error: null,
            }),
          }),
        }),
      });

      const mockSupabase = {
        from: vi.fn().mockReturnValue({ select: mockSelect }),
      } as unknown as SupabaseClient;

      const result = await triggerHumanHandoff({
        supabase: mockSupabase,
        accountId: 'acc-1',
        conversationId: 'conv-missing',
      });

      expect(result.success).toBe(false);
      expect(result.error).toContain('Conversation not found');
    });
  });

  describe('resumeAiAutoreply', () => {
    it('resets ai_autoreply_disabled to false and clears summary', async () => {
      const mockUpdate = vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockResolvedValue({ error: null }),
        }),
      });

      const mockSupabase = {
        from: vi.fn().mockReturnValue({ update: mockUpdate }),
      } as unknown as SupabaseClient;

      const result = await resumeAiAutoreply({
        supabase: mockSupabase,
        accountId: 'acc-1',
        conversationId: 'conv-123',
        userId: 'agent-456',
      });

      expect(result.success).toBe(true);
      expect(result.aiAutoreplyDisabled).toBe(false);
      expect(result.resumedByUserId).toBe('agent-456');

      expect(mockUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          ai_autoreply_disabled: false,
          ai_handoff_summary: null,
        })
      );
    });
  });
});

