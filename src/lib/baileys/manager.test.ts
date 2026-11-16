import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BaileysSocketManager } from './manager';
import type { SupabaseClient } from '@supabase/supabase-js';

vi.mock('./auth', () => ({
  loadBaileysSession: vi.fn(),
  saveBaileysSessionCredentials: vi.fn().mockResolvedValue(undefined),
  updateBaileysSessionState: vi.fn().mockResolvedValue(undefined),
  clearBaileysSession: vi.fn().mockResolvedValue(undefined),
}));

import { loadBaileysSession, saveBaileysSessionCredentials, updateBaileysSessionState } from './auth';

describe('Baileys Socket Manager (BAIL-01, BAIL-02)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('fails to initialize when risk disclosure is unacknowledged', async () => {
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

    const manager = new BaileysSocketManager({} as SupabaseClient, 'acc-1', 'default');

    await expect(manager.initialize()).rejects.toThrow(
      'Risk disclosure must be acknowledged before Baileys session can be started'
    );
  });

  it('generates QR code pairing when risk is acknowledged and no credentials exist', async () => {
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
        risk_acknowledged_at: new Date().toISOString(),
        risk_acknowledged_by: 'user-1',
        last_connected_at: null,
        last_heartbeat_at: new Date().toISOString(),
        error_message: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      authState: null,
    });

    const onQr = vi.fn();
    const manager = new BaileysSocketManager({} as SupabaseClient, 'acc-1', 'default', {
      onQrCode: onQr,
    });

    await manager.initialize();

    expect(manager.getStatus()).toBe('qr_ready');
    expect(manager.getCurrentQr()).toBeTruthy();
    expect(onQr).toHaveBeenCalledWith(manager.getCurrentQr());
    expect(updateBaileysSessionState).toHaveBeenCalledWith(
      expect.anything(),
      'acc-1',
      'default',
      expect.objectContaining({ status: 'qr_ready' })
    );
  });

  it('completes pairing and saves credentials', async () => {
    const onConnect = vi.fn();
    const manager = new BaileysSocketManager({} as SupabaseClient, 'acc-1', 'default', {
      onConnectionUpdate: onConnect,
    });

    await manager.completePairing('+15551234567', '15551234567@s.whatsapp.net');

    expect(manager.getStatus()).toBe('connected');
    expect(manager.getActiveJid()).toBe('15551234567@s.whatsapp.net');
    expect(saveBaileysSessionCredentials).toHaveBeenCalledWith(
      expect.anything(),
      'acc-1',
      'default',
      expect.objectContaining({ creds: expect.anything() }),
      expect.objectContaining({ phone_number: '+15551234567', status: 'connected' })
    );
    expect(onConnect).toHaveBeenCalledWith('connected', expect.anything());
  });

  it('dispatches outbound message when socket is connected', async () => {
    const manager = new BaileysSocketManager({} as SupabaseClient, 'acc-1', 'default');
    await manager.completePairing('+15551234567', '15551234567@s.whatsapp.net');

    const result = await manager.sendMessage({
      toJid: 'customer@s.whatsapp.net',
      text: 'Hello from Baileys agent',
    });

    expect(result.messageId).toContain('BAIL_');
  });

  it('refuses to dispatch outbound message when disconnected', async () => {
    const manager = new BaileysSocketManager({} as SupabaseClient, 'acc-1', 'default');

    await expect(
      manager.sendMessage({
        toJid: 'customer@s.whatsapp.net',
        text: 'Should fail',
      })
    ).rejects.toThrow("Cannot send Baileys message while socket status is 'disconnected'");
  });

  it('rejects dispatch with missing or empty recipient or text', async () => {
    const manager = new BaileysSocketManager({} as SupabaseClient, 'acc-1', 'default');
    await manager.completePairing('+15551234567', '15551234567@s.whatsapp.net');

    await expect(
      manager.sendMessage({
        toJid: '',
        text: 'Hello',
      })
    ).rejects.toThrow('Destination JID (toJid) is required');

    await expect(
      manager.sendMessage({
        toJid: 'customer@s.whatsapp.net',
        text: '   ',
      })
    ).rejects.toThrow('Non-empty text content is required');
  });
});

