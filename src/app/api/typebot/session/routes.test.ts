/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { POST as startSessionPost } from './start/route';
import { POST as replySessionPost } from './reply/route';
import { POST as stopSessionPost } from './stop/route';
import * as auth from '@/lib/auth/account';
import { clearInMemorySessionStore } from '@/lib/typebot/session';

vi.mock('@/lib/auth/account', () => ({
  requireRole: vi.fn(),
  toErrorResponse: vi.fn((err: any) =>
    new Response(JSON.stringify({ error: err.message || 'Error' }), { status: err.status || 500 }),
  ),
}));

vi.mock('@/lib/typebot/outbound', () => ({
  sendTypebotTurnOutput: vi.fn().mockResolvedValue({
    sentMessageIds: ['wamid.out.1'],
    lastPromptMessageId: 'wamid.out.1',
  }),
}));

describe('Typebot Session API Routes', () => {
  const mockAccountId = 'acc-123';
  const mockUserId = 'usr-456';

  beforeEach(() => {
    vi.clearAllMocks();
    clearInMemorySessionStore();
  });

  describe('POST /api/typebot/session/start', () => {
    it('returns 400 if flowId or contactId is missing', async () => {
      vi.mocked(auth.requireRole).mockResolvedValue({
        supabase: {} as any,
        accountId: mockAccountId,
        userId: mockUserId,
        role: 'admin',
        account: {} as any,
      });

      const req = new Request('http://localhost/api/typebot/session/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ flowId: 'f-1' }), // missing contactId
      });

      const res = await startSessionPost(req);
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain('Missing required fields');
    });

    it('returns 404 if contact does not exist or belongs to another account', async () => {
      const mockSupabase = {
        from: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        }),
      };

      vi.mocked(auth.requireRole).mockResolvedValue({
        supabase: mockSupabase as any,
        accountId: mockAccountId,
        userId: mockUserId,
        role: 'admin',
        account: {} as any,
      });

      const req = new Request('http://localhost/api/typebot/session/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ flowId: 'f-1', contactId: 'ct-nonexistent' }),
      });

      const res = await startSessionPost(req);
      expect(res.status).toBe(404);
      const data = await res.json();
      expect(data.error).toContain('Contact not found');
    });
  });

  describe('POST /api/typebot/session/reply', () => {
    it('returns 400 if sessionId is missing', async () => {
      vi.mocked(auth.requireRole).mockResolvedValue({
        supabase: {} as any,
        accountId: mockAccountId,
        userId: mockUserId,
        role: 'admin',
        account: {} as any,
      });

      const req = new Request('http://localhost/api/typebot/session/reply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'Hello' }),
      });

      const res = await replySessionPost(req);
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain('Missing required field: sessionId');
    });

    it('returns 404 if session not found', async () => {
      const mockSupabase = {
        from: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        }),
      };

      vi.mocked(auth.requireRole).mockResolvedValue({
        supabase: mockSupabase as any,
        accountId: mockAccountId,
        userId: mockUserId,
        role: 'admin',
        account: {} as any,
      });

      const req = new Request('http://localhost/api/typebot/session/reply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: 'sess-invalid', text: 'Hello' }),
      });

      const res = await replySessionPost(req);
      expect(res.status).toBe(404);
    });
  });

  describe('POST /api/typebot/session/stop', () => {
    it('returns 400 if sessionId is missing', async () => {
      vi.mocked(auth.requireRole).mockResolvedValue({
        supabase: {} as any,
        accountId: mockAccountId,
        userId: mockUserId,
        role: 'admin',
        account: {} as any,
      });

      const req = new Request('http://localhost/api/typebot/session/stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });

      const res = await stopSessionPost(req);
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain('Missing required field: sessionId');
    });

    it('successfully cancels active session', async () => {
      const mockSession = {
        id: 'sess-active-1',
        account_id: mockAccountId,
        status: 'active',
      };

      const mockSupabase = {
        from: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: mockSession, error: null }),
          update: vi.fn().mockReturnThis(),
        }),
      };

      vi.mocked(auth.requireRole).mockResolvedValue({
        supabase: mockSupabase as any,
        accountId: mockAccountId,
        userId: mockUserId,
        role: 'admin',
        account: {} as any,
      });

      const req = new Request('http://localhost/api/typebot/session/stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: 'sess-active-1' }),
      });

      const res = await stopSessionPost(req);
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.status).toBe('cancelled');
    });

    it('rejects requests with payload size exceeding 64KB with HTTP 413', async () => {
      const req = new Request('http://localhost/api/typebot/session/stop', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'content-length': '70000',
        },
        body: JSON.stringify({ sessionId: 's-1' }),
      });

      const res = await stopSessionPost(req);
      expect(res.status).toBe(413);
      const data = await res.json();
      expect(data.error).toContain('Payload too large');
    });
  });
});
