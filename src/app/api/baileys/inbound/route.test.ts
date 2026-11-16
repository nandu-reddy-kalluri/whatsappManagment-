import { describe, it, expect, vi, beforeEach } from 'vitest';
import { POST } from './route';

vi.mock('@/lib/automations/admin-client', () => ({
  supabaseAdmin: vi.fn().mockReturnValue({}),
}));

vi.mock('@/lib/baileys/adapter', () => ({
  processBaileysInboundMessage: vi.fn(),
}));

import { processBaileysInboundMessage } from '@/lib/baileys/adapter';

describe('POST /api/baileys/inbound (Worker Ingress)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects unauthorized worker request without valid secret with 401', async () => {
    const req = new Request('http://localhost/api/baileys/inbound', {
      method: 'POST',
      body: JSON.stringify({}),
    });

    const res = await POST(req);
    expect(res.status).toBe(401);
  });

  it('rejects invalid payload missing accountId or messageId with 400', async () => {
    const req = new Request('http://localhost/api/baileys/inbound', {
      method: 'POST',
      headers: { 'x-baileys-worker-secret': 'wacrm-baileys-worker-internal-key' },
      body: JSON.stringify({}),
    });

    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  it('routes valid incoming message to processBaileysInboundMessage', async () => {
    vi.mocked(processBaileysInboundMessage).mockResolvedValue({
      processed: true,
      duplicate: false,
      replyText: 'Hello from AI',
    });

    const payload = {
      messageId: 'msg-1',
      senderJid: '15551234567@s.whatsapp.net',
      senderPhone: '+15551234567',
      messageType: 'text' as const,
      text: 'Hello',
      timestamp: Date.now(),
      fromMe: false,
    };

    const req = new Request('http://localhost/api/baileys/inbound', {
      method: 'POST',
      headers: { 'x-baileys-worker-secret': 'wacrm-baileys-worker-internal-key' },
      body: JSON.stringify({
        accountId: 'acc-1',
        payload,
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.processed).toBe(true);
    expect(json.replyText).toBe('Hello from AI');
    expect(processBaileysInboundMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        accountId: 'acc-1',
        payload,
      })
    );
  });
});

