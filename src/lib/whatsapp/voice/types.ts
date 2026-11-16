/**
 * WhatsApp Voice Note Transcription Type Definitions
 * Phase 6 — Official WhatsApp Integration (Plan 06-03, WABA-04)
 */

export type SupportedAudioMimeType =
  | 'audio/ogg'
  | 'audio/ogg; codecs=opus'
  | 'audio/mp4'
  | 'audio/m4a'
  | 'audio/aac'
  | 'audio/amr'
  | 'audio/mpeg'
  | 'audio/mp3'
  | 'audio/wav'
  | 'audio/x-wav';

export type DetectedAudioFormat = 'ogg' | 'mp4' | 'amr' | 'mp3' | 'wav' | 'unknown';

export interface AudioInspectionResult {
  isValid: boolean;
  detectedFormat: DetectedAudioFormat;
  mimeType: string;
  byteLength: number;
  magicBytesHex: string;
  error?: string;
}

export type TranscriptionProviderKey = 'openai' | 'groq';

export interface TranscriptionRequest {
  audioBuffer: Buffer;
  fileName: string;
  mimeType: string;
  language?: string;
  prompt?: string;
  temperature?: number;
}

export interface TranscriptionResult {
  text: string;
  provider: TranscriptionProviderKey;
  model: string;
  durationSeconds?: number;
  languageDetected?: string;
}

export interface FramedVoiceTranscript {
  originalTranscript: string;
  safeFramedPrompt: string;
  metadata: {
    durationSeconds?: number;
    detectedFormat: DetectedAudioFormat;
    provider: TranscriptionProviderKey;
  };
}

