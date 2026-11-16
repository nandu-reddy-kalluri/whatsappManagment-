/**
 * Authenticated Telegram Media Downloader with SSRF Protection
 * Phase 7 — Telegram Bot Integration (Plan 07-02, TG-03)
 */

import { isDeliverableUrl } from '@/lib/webhooks/ssrf';
import { callTelegramApi, TELEGRAM_API_BASE } from './api';
import { logger } from '@/lib/logger';

export const MAX_TELEGRAM_FILE_BYTES = 20 * 1024 * 1024; // 20MB limit (Telegram Bot API download cap)
export const DOWNLOAD_TIMEOUT_MS = 15000; // 15 second timeout

export interface DownloadTelegramFileParams {
  botToken: string;
  fileId: string;
  customFetch?: typeof fetch;
}

export interface DownloadTelegramFileResult {
  buffer: Buffer;
  filePath: string;
  fileSize: number;
}

interface TelegramFileInfo {
  file_id: string;
  file_unique_id: string;
  file_size?: number;
  file_path?: string;
}

/**
 * Downloads a media file (voice, photo, audio, document) from Telegram's CDN.
 * Enforces SSRF defense, HTTPS validation, byte-size caps, and manual redirects.
 */
export async function downloadTelegramFile({
  botToken,
  fileId,
  customFetch = fetch,
}: DownloadTelegramFileParams): Promise<DownloadTelegramFileResult> {
  if (!botToken || !fileId) {
    throw new Error('Missing required botToken or fileId');
  }

  // 1. Resolve file path from Telegram getFile API
  const fileInfo = await callTelegramApi<TelegramFileInfo>(botToken, 'getFile', { file_id: fileId }, {
    customFetch,
  });

  if (!fileInfo.file_path) {
    throw new Error(`Telegram getFile response omitted file_path for fileId ${fileId}`);
  }

  if (fileInfo.file_size && fileInfo.file_size > MAX_TELEGRAM_FILE_BYTES) {
    throw new Error(
      `Telegram file size (${fileInfo.file_size} bytes) exceeds maximum allowable limit of 20MB`
    );
  }

  // 2. Build download URL
  const downloadUrl = `${TELEGRAM_API_BASE}/file/bot${botToken}/${fileInfo.file_path}`;

  // 3. Protocol and SSRF validation
  const parsed = new URL(downloadUrl);
  if (parsed.protocol !== 'https:') {
    throw new Error(`Insecure protocol rejected for media download: ${parsed.protocol}`);
  }

  const isSafe = await isDeliverableUrl(downloadUrl);
  if (!isSafe) {
    logger.error('Blocked potentially malicious SSRF media download attempt from Telegram target', {
      downloadUrl,
    });
    throw new Error('SSRF protection error: media download target resolves to non-public address');
  }

  // 4. Download media stream with manual redirect enforcement
  const res = await customFetch(downloadUrl, {
    method: 'GET',
    redirect: 'manual', // Prevent 3xx bounce attacks to internal hosts
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
  });

  if (!res.ok) {
    throw new Error(`Failed to download media bytes from Telegram CDN (HTTP ${res.status})`);
  }

  const arrayBuf = await res.arrayBuffer();
  if (arrayBuf.byteLength > MAX_TELEGRAM_FILE_BYTES) {
    throw new Error(
      `Telegram file payload exceeds 20MB ceiling (${arrayBuf.byteLength} bytes downloaded)`
    );
  }

  return {
    buffer: Buffer.from(arrayBuf),
    filePath: fileInfo.file_path,
    fileSize: arrayBuf.byteLength,
  };
}

