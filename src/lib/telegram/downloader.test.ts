import { describe, it, expect, vi, beforeEach } from 'vitest';
import { downloadTelegramFile, MAX_TELEGRAM_FILE_BYTES } from './downloader';

vi.mock('@/lib/webhooks/ssrf', () => ({
  isDeliverableUrl: vi.fn().mockImplementation(async (url: string) => {
    return !url.includes('127.0.0.1') && !url.includes('169.254');
  }),
}));

describe('Telegram Media Downloader (TG-03)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('downloads file successfully from Telegram CDN', async () => {
    const fileBytes = Buffer.from('TELEGRAM_AUDIO_BYTES');

    const mockFetch = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes('/getFile')) {
        return {
          ok: true,
          json: async () => ({
            ok: true,
            result: { file_id: 'f1', file_unique_id: 'u1', file_path: 'voice/file_1.oga', file_size: fileBytes.length },
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () => fileBytes.buffer.slice(fileBytes.byteOffset, fileBytes.byteOffset + fileBytes.byteLength),
      };
    });

    const res = await downloadTelegramFile({
      botToken: 'token-123',
      fileId: 'f1',
      customFetch: mockFetch as unknown as typeof fetch,
    });

    expect(res.filePath).toBe('voice/file_1.oga');
    expect(res.buffer.toString()).toBe('TELEGRAM_AUDIO_BYTES');
    expect(res.fileSize).toBe(fileBytes.length);
  });

  it('blocks files exceeding 20MB ceiling', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: true,
        result: { file_id: 'f_huge', file_path: 'video/huge.mp4', file_size: MAX_TELEGRAM_FILE_BYTES + 1024 },
      }),
    });

    await expect(
      downloadTelegramFile({
        botToken: 'token-123',
        fileId: 'f_huge',
        customFetch: mockFetch as unknown as typeof fetch,
      })
    ).rejects.toThrow('exceeds maximum allowable limit of 20MB');
  });

  it('blocks SSRF attempt targeting private IP range', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: true,
        result: { file_id: 'f_ssrf', file_path: 'file.txt' },
      }),
    });

    // We simulate api.telegram.org resolving to an unsafe target
    const ssrfModule = await import('@/lib/webhooks/ssrf');
    vi.mocked(ssrfModule.isDeliverableUrl).mockResolvedValueOnce(false);

    await expect(
      downloadTelegramFile({
        botToken: 'token-123',
        fileId: 'f_ssrf',
        customFetch: mockFetch as unknown as typeof fetch,
      })
    ).rejects.toThrow('SSRF protection error');
  });
});
