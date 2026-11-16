/**
 * WhatsApp Voice Note Binary Magic-Byte Signature Inspector
 * Phase 6 — Official WhatsApp Integration (Plan 06-03, WABA-04)
 */

import type { AudioInspectionResult, DetectedAudioFormat } from './types';

/**
 * Inspects a binary buffer to determine whether it contains a valid, safe audio file.
 * Verifies true magic bytes at the byte level rather than trusting caller MIME strings.
 */
export function inspectAudioBuffer(
  buffer: Buffer,
  claimedMimeType?: string
): AudioInspectionResult {
  if (!buffer || buffer.length < 4) {
    return {
      isValid: false,
      detectedFormat: 'unknown',
      mimeType: claimedMimeType || 'application/octet-stream',
      byteLength: buffer?.length ?? 0,
      magicBytesHex: '',
      error: 'Audio buffer is empty or too short to contain a valid container header',
    };
  }

  const hexHeader = buffer.subarray(0, Math.min(16, buffer.length)).toString('hex');
  const detectedFormat = detectFormatFromMagicBytes(buffer);

  if (detectedFormat === 'unknown') {
    return {
      isValid: false,
      detectedFormat: 'unknown',
      mimeType: claimedMimeType || 'application/octet-stream',
      byteLength: buffer.length,
      magicBytesHex: hexHeader,
      error: 'Unrecognized audio container header; magic bytes do not match any supported audio format',
    };
  }

  const standardMime = getStandardMimeForFormat(detectedFormat);

  // If caller specified a MIME type, check for category compatibility
  if (claimedMimeType) {
    const isCompatible = checkMimeCompatibility(claimedMimeType, detectedFormat);
    if (!isCompatible) {
      return {
        isValid: false,
        detectedFormat,
        mimeType: standardMime,
        byteLength: buffer.length,
        magicBytesHex: hexHeader,
        error: `MIME type mismatch: header indicates ${detectedFormat} (${standardMime}), but claimed MIME type was ${claimedMimeType}`,
      };
    }
  }

  return {
    isValid: true,
    detectedFormat,
    mimeType: standardMime,
    byteLength: buffer.length,
    magicBytesHex: hexHeader,
  };
}

/**
 * Detects format based on container magic bytes.
 */
function detectFormatFromMagicBytes(buf: Buffer): DetectedAudioFormat {
  // 1. Ogg container (Opus / Vorbis) — 'OggS' [0x4F, 0x67, 0x67, 0x53]
  if (buf[0] === 0x4f && buf[1] === 0x67 && buf[2] === 0x67 && buf[3] === 0x53) {
    return 'ogg';
  }

  // 2. AMR container — '#!AMR' [0x23, 0x21, 0x41, 0x4D, 0x52]
  if (
    buf.length >= 5 &&
    buf[0] === 0x23 &&
    buf[1] === 0x21 &&
    buf[2] === 0x41 &&
    buf[3] === 0x4d &&
    buf[4] === 0x52
  ) {
    return 'amr';
  }

  // 3. MP4 / M4A / AAC container — 'ftyp' at offset 4 [0x66, 0x74, 0x79, 0x70]
  if (
    buf.length >= 8 &&
    buf[4] === 0x66 &&
    buf[5] === 0x74 &&
    buf[6] === 0x79 &&
    buf[7] === 0x70
  ) {
    return 'mp4';
  }

  // 4. Raw ADTS AAC frame header — [0xFF, 0xF1] or [0xFF, 0xF9]
  if (buf[0] === 0xff && (buf[1] === 0xf1 || buf[1] === 0xf9)) {
    return 'mp4';
  }

  // 5. MP3 — ID3 tag header 'ID3' [0x49, 0x44, 0x33] or MPEG-1/2 frame sync [0xFF, 0xFB/F3/F2]
  if (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) {
    return 'mp3';
  }
  if (
    buf[0] === 0xff &&
    (buf[1] === 0xfb || buf[1] === 0xf3 || buf[1] === 0xf2 || (buf[1] & 0xe0) === 0xe0)
  ) {
    return 'mp3';
  }

  // 6. WAV / RIFF — 'RIFF' at 0 [0x52, 0x49, 0x46, 0x46] and 'WAVE' at 8 [0x57, 0x41, 0x56, 0x45]
  if (
    buf.length >= 12 &&
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x41 &&
    buf[10] === 0x56 &&
    buf[11] === 0x45
  ) {
    return 'wav';
  }

  return 'unknown';
}

function getStandardMimeForFormat(format: DetectedAudioFormat): string {
  switch (format) {
    case 'ogg':
      return 'audio/ogg; codecs=opus';
    case 'mp4':
      return 'audio/mp4';
    case 'amr':
      return 'audio/amr';
    case 'mp3':
      return 'audio/mpeg';
    case 'wav':
      return 'audio/wav';
    default:
      return 'application/octet-stream';
  }
}

function checkMimeCompatibility(claimed: string, detected: DetectedAudioFormat): boolean {
  const norm = claimed.toLowerCase().trim();

  if (detected === 'ogg') {
    return norm.includes('audio/ogg') || norm.includes('opus');
  }
  if (detected === 'mp4') {
    return (
      norm.includes('audio/mp4') ||
      norm.includes('audio/m4a') ||
      norm.includes('audio/aac') ||
      norm.includes('audio/x-m4a')
    );
  }
  if (detected === 'amr') {
    return norm.includes('audio/amr') || norm.includes('audio/3gpp');
  }
  if (detected === 'mp3') {
    return norm.includes('audio/mpeg') || norm.includes('audio/mp3');
  }
  if (detected === 'wav') {
    return norm.includes('audio/wav') || norm.includes('audio/x-wav') || norm.includes('audio/wave');
  }

  return false;
}

