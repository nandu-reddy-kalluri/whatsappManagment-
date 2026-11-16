import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BaileysWorkerService } from '../../../worker/baileys-worker';

vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn(),
}));

const mockDisconnect = vi.fn().mockResolvedValue(undefined);
const mockInitialize = vi.fn().mockResolvedValue(undefined);

vi.mock('./manager', () => {
  return {
    BaileysSocketManager: vi.fn().mockImplementation(function () {
      return {
        initialize: mockInitialize,
        disconnect: mockDisconnect,
      };
    }),
  };
});

import { createClient } from '@supabase/supabase-js';
import { BaileysSocketManager } from './manager';

describe('Baileys Standalone Background Worker (worker/baileys-worker.ts)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
  });

  it('polls active acknowledged sessions and creates socket managers', async () => {
    const mockSessions = [
      {
        id: 'sess-1',
        account_id: 'acc-1',
        session_name: 'default',
        status: 'connecting',
        risk_acknowledged: true,
      },
    ];

    const mockSelect = vi.fn().mockReturnValue({
      in: vi.fn().mockReturnValue({
        eq: vi.fn().mockResolvedValue({ data: mockSessions, error: null }),
      }),
    });

    const mockDb = {
      from: vi.fn().mockReturnValue({
        select: mockSelect,
      }),
    } as unknown as ReturnType<typeof createClient>;

    vi.mocked(createClient).mockReturnValue(mockDb);

    const worker = new BaileysWorkerService();
    await worker.start();

    expect(createClient).toHaveBeenCalledWith(
      'https://example.supabase.co',
      'test-service-key',
      expect.anything()
    );
    expect(BaileysSocketManager).toHaveBeenCalledWith(
      mockDb,
      'acc-1',
      'default',
      expect.anything()
    );

    // Stop worker cleanly
    await worker.stop();
  });

  it('performs graceful shutdown disconnecting all active sessions', async () => {
    mockDisconnect.mockClear();

    const mockSessions = [
      {
        id: 'sess-1',
        account_id: 'acc-1',
        session_name: 'default',
        status: 'connected',
        risk_acknowledged: true,
      },
    ];

    const mockDb = {
      from: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          in: vi.fn().mockReturnValue({
            eq: vi.fn().mockResolvedValue({ data: mockSessions, error: null }),
          }),
        }),
      }),
    } as unknown as ReturnType<typeof createClient>;

    vi.mocked(createClient).mockReturnValue(mockDb);

    const worker = new BaileysWorkerService();
    await worker.start();

    // Verify stop disconnects sessions
    await worker.stop();
    expect(mockDisconnect).toHaveBeenCalledWith('connectionClosed');
  });
});
