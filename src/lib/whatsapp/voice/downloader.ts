/**
 * Secure Authenticated Meta Media Downloader with SSRF Defense
 * Phase 6 — Official WhatsApp Integration (Plan 06-03, WABA-04)
 */

import { isDeliverableUrl } from '@/lib/webhooks/ssrf';
import { inspectAudioBuffer } from './signatures';
import type { AudioInspectionResult } from './types';
import { logger } from '@/lib/logger';

export const MAX_VOICE_NOTE_BYTES = 16 * 1024 * 1024; // 16 MB maximum size ceiling
export const DOWNLOAD_TIMEOUT_MS = 10000; // 10 second timeout

export interface DownloadVoiceNoteParams {
  mediaId: string;
  accessToken: string;
  claimedMimeType?: string;
  customFetch?: typeof fetch;
}

export interface DownloadVoiceNoteResult {
  buffer: Buffer;
  inspection: AudioInspectionResult;
}

/**
 * Resolves media URL from Meta Graph API and securely downloads the voice note.
 * Enforces SSRF validation, HTTPS protocol, byte-size limits, and magic byte checking.
 */
export async function downloadWhatsAppVoiceNote({
  mediaId,
  accessToken,
  claimedMimeType,
  customFetch = fetch,
}: DownloadVoiceNoteParams): Promise<DownloadVoiceNoteResult> {
  if (!mediaId || !accessToken) {
    throw new Error('Missing required mediaId or accessToken for media download');
  }

  // 1. Resolve media metadata from Meta Graph API
  const metaLookupUrl = `https://graph.facebook.com/v21.0/${encodeURIComponent(mediaId)}`;
  const metadataRes = await customFetch(metaLookupUrl, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
  });

  if (!metadataRes.ok) {
    throw new Error(
      `Failed to resolve WhatsApp media metadata from Meta (HTTP ${metadataRes.status}): ${await metadataRes.text()}`
    );
  }

  const metadata = (await metadataRes.json()) as { url?: string; mime_type?: string };
  const directDownloadUrl = metadata.url;
  const mimeType = metadata.mime_type || claimedMimeType;

  if (!directDownloadUrl) {
    throw new Error('Meta media metadata response missing download "url"');
  }

  // 2. Security validation: HTTPS protocol check
  const parsedUrl = new URL(directDownloadUrl);
  if (parsedUrl.protocol !== 'https:') {
    throw new Error(`Insecure protocol rejected for media download: ${parsedUrl.protocol}`);
  }

  // 3. SSRF validation: Disallow loopback, private, RFC1918, or metadata IP ranges
  const isSafe = await isDeliverableUrl(directDownloadUrl);
  if (!isSafe) {
    logger.error('Blocked potentially malicious SSRF media download attempt', {
      directDownloadUrl,
    });
    throw new Error('SSRF protection error: media download target resolves to non-public address');
  }

  // 4. Download media stream with strict byte ceiling
  const downloadRes = await customFetch(directDownloadUrl, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
    redirect: 'manual', // Prevent 3xx bounce attacks to internal hosts
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
  });

  if (!downloadRes.ok) {
    throw new Error(
      `Failed to download media bytes from Meta CDN (HTTP ${downloadRes.status})`
    );
  }

  const contentLength = Number(downloadRes.headers.get('content-length'));
  if (contentLength && contentLength > MAX_VOICE_NOTE_BYTES) {
    throw new Error(
      `Voice note exceeds maximum allowable size limit of 16MB (reported size: ${contentLength} bytes)`
    );
  }

  const arrayBuf = await downloadRes.arrayBuffer();
  if (arrayBuf.byteLength > MAX_VOICE_NOTE_BYTES) {
    throw new Error(
      `Voice note payload exceeds 16MB ceiling (${arrayBuf.byteLength} bytes downloaded)`
    );
  }

  const buffer = Buffer.from(arrayBuf);

  // 5. Binary magic-byte inspection
  const inspection = inspectAudioBuffer(buffer, mimeType);
  if (!inspection.isValid) {
    throw new Error(
      `Audio signature inspection failed: ${inspection.error || 'Invalid container format'}`
    );
  }

  return {
    buffer,
    inspection,
  };
}

