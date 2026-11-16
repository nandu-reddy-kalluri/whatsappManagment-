import { describe, it, expect, vi, beforeEach } from 'vitest';
import { GET, POST, DELETE } from './route';

vi.mock('@/lib/auth/account', () => ({
  getCurrentAccount: vi.fn().mockResolvedValue({ accountId: 'acc-1', userId: 'user-1' }),
  requireRole: vi.fn().mockResolvedValue(undefined),
  toErrorResponse: vi.fn((err: unknown) => ({
    status: 500,
    json: async () => ({ error: err instanceof Error ? err.message : String(err) }),
  })),
}));

vi.mock('@/lib/automations/admin-client', () => ({
  supabaseAdmin: vi.fn().mockReturnValue({}),
}));

vi.mock('@/lib/baileys/auth', () => ({
  loadBaileysSession: vi.fn(),
  updateBaileysSessionState: vi.fn().mockResolvedValue(undefined),
  clearBaileysSession: vi.fn().mockResolvedValue(undefined),
}));

import { loadBaileysSession, clearBaileysSession } from '@/lib/baileys/auth';

describe('Baileys Session API Routes (POST/GET/DELETE /api/baileys/session)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('GET returns status and risk state', async () => {
    vi.mocked(loadBaileysSession).mockResolvedValue({
      session: {
        id: 'sess-1',
        account_id: 'acc-1',
        session_name: 'default',
        auth_credentials: null,
        qr_code: 'qr-code-string',
        status: 'qr_ready',
        phone_number: null,
        jid: null,
        risk_acknowledged: true,
        risk_acknowledged_at: '2026-11-10T12:00:00Z',
        risk_acknowledged_by: 'user-1',
        last_connected_at: null,
        last_heartbeat_at: new Date().toISOString(),
        error_message: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      authState: null,
    });

    const res = await GET();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.status).toBe('qr_ready');
    expect(json.qrCode).toBe('qr-code-string');
    expect(json.qrExpired).toBe(false);
    expect(json.riskAcknowledged).toBe(true);
  });

  it('GET detects expired QR codes older than 60 seconds', async () => {
    vi.mocked(loadBaileysSession).mockResolvedValue({
      session: {
        id: 'sess-1',
        account_id: 'acc-1',
        session_name: 'default',
        auth_credentials: null,
        qr_code: 'stale-qr-code',
        status: 'qr_ready',
        phone_number: null,
        jid: null,
        risk_acknowledged: true,
        risk_acknowledged_at: '2026-11-10T12:00:00Z',
        risk_acknowledged_by: 'user-1',
        last_connected_at: null,
        last_heartbeat_at: new Date().toISOString(),
        error_message: null,
        created_at: new Date(Date.now() - 120000).toISOString(),
        updated_at: new Date(Date.now() - 120000).toISOString(), // 2 minutes ago
      },
      authState: null,
    });

    const res = await GET();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.status).toBe('qr_ready');
    expect(json.qrExpired).toBe(true);
  });

  it('POST rejects pairing initialization when risk is not acknowledged', async () => {
    vi.mocked(loadBaileysSession).mockResolvedValue({
      session: {
        id: 'sess-1',
        account_id: 'acc-1',
        session_name: 'default',
        auth_credentials: null,
        qr_code: null,
        status: 'disconnected',
        phone_number: null,
        jid: null,
        risk_acknowledged: false, // NOT ACKNOWLEDGED
        risk_acknowledged_at: null,
        risk_acknowledged_by: null,
        last_connected_at: null,
        last_heartbeat_at: new Date().toISOString(),
        error_message: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      authState: null,
    });

    const req = new Request('http://localhost/api/baileys/session', {
      method: 'POST',
      body: JSON.stringify({}),
    });

    const res = await POST(req);
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.code).toBe('RISK_NOT_ACKNOWLEDGED');
  });

  it('POST initializes pairing and returns QR when risk is acknowledged', async () => {
    vi.mocked(loadBaileysSession).mockResolvedValue({
      session: {
        id: 'sess-1',
        account_id: 'acc-1',
        session_name: 'default',
        auth_credentials: null,
        qr_code: null,
        status: 'disconnected',
        phone_number: null,
        jid: null,
        risk_acknowledged: true, // ACKNOWLEDGED
        risk_acknowledged_at: '2026-11-10T12:00:00Z',
        risk_acknowledged_by: 'user-1',
        last_connected_at: null,
        last_heartbeat_at: new Date().toISOString(),
        error_message: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      authState: null,
    });

    const req = new Request('http://localhost/api/baileys/session', {
      method: 'POST',
      body: JSON.stringify({ action: 'restart' }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.status).toBe('qr_ready');
    expect(json.qrCode).toBeTruthy();
  });

  it('DELETE disconnects and clears session', async () => {
    const res = await DELETE();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.status).toBe('disconnected');
    expect(json.cleared).toBe(true);
    expect(clearBaileysSession).toHaveBeenCalledWith(expect.anything(), 'acc-1', 'default');
  });
});
