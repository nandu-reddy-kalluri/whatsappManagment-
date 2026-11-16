/**
 * Multi-Provider Speech-to-Text Transcriber with Prompt Injection Defense
 * Phase 6 — Official WhatsApp Integration (Plan 06-03, WABA-04)
 */

import type {
  TranscriptionRequest,
  TranscriptionResult,
  FramedVoiceTranscript,
  DetectedAudioFormat,
} from './types';
import { logger } from '@/lib/logger';

export const OPENAI_TRANSCRIPTION_URL = 'https://api.openai.com/v1/audio/transcriptions';
export const GROQ_TRANSCRIPTION_URL = 'https://api.groq.com/openai/v1/audio/transcriptions';

export interface TranscriberOptions {
  openaiApiKey?: string;
  groqApiKey?: string;
  customFetch?: typeof fetch;
}

/**
 * Transcribes an audio buffer using OpenAI Whisper with automatic Groq whisper-large-v3 fallback.
 */
export async function transcribeVoiceNote(
  request: TranscriptionRequest,
  options: TranscriberOptions = {}
): Promise<TranscriptionResult> {
  const customFetch = options.customFetch || fetch;
  const openaiKey = options.openaiApiKey || process.env.OPENAI_API_KEY;
  const groqKey = options.groqApiKey || process.env.GROQ_API_KEY;

  if (!openaiKey && !groqKey) {
    throw new Error(
      'No transcription provider API keys configured (missing OPENAI_API_KEY and GROQ_API_KEY)'
    );
  }

  // 1. Primary: OpenAI Whisper
  if (openaiKey) {
    try {
      return await callWhisperEndpoint({
        endpoint: OPENAI_TRANSCRIPTION_URL,
        apiKey: openaiKey,
        model: 'whisper-1',
        provider: 'openai',
        request,
        customFetch,
      });
    } catch (openaiErr) {
      logger.warn('Primary OpenAI Whisper transcription failed, attempting Groq fallback', {
        error: openaiErr instanceof Error ? openaiErr.message : String(openaiErr),
      });

      if (!groqKey) {
        throw openaiErr;
      }
    }
  }

  // 2. Fallback: Groq whisper-large-v3
  if (groqKey) {
    try {
      return await callWhisperEndpoint({
        endpoint: GROQ_TRANSCRIPTION_URL,
        apiKey: groqKey,
        model: 'whisper-large-v3',
        provider: 'groq',
        request,
        customFetch,
      });
    } catch (groqErr) {
      logger.error('Groq fallback transcription also failed', {
        error: groqErr instanceof Error ? groqErr.message : String(groqErr),
      });
      throw groqErr;
    }
  }

  throw new Error('Transcription failed on all available providers');
}

/**
 * Dispatches multipart/form-data request to OpenAI-compatible audio transcription endpoint.
 */
async function callWhisperEndpoint(params: {
  endpoint: string;
  apiKey: string;
  model: string;
  provider: 'openai' | 'groq';
  request: TranscriptionRequest;
  customFetch: typeof fetch;
}): Promise<TranscriptionResult> {
  const { endpoint, apiKey, model, provider, request, customFetch } = params;

  const formData = new FormData();
  const fileBlob = new Blob([new Uint8Array(request.audioBuffer)], { type: request.mimeType });
  formData.append('file', fileBlob, request.fileName || 'audio.ogg');
  formData.append('model', model);
  formData.append('response_format', 'json');

  if (request.language) {
    formData.append('language', request.language);
  }
  if (request.temperature !== undefined) {
    formData.append('temperature', String(request.temperature));
  }

  const res = await customFetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
    body: formData,
    signal: AbortSignal.timeout(20000), // 20s timeout
  });

  if (!res.ok) {
    const errorText = await res.text();
    throw new Error(
      `${provider.toUpperCase()} audio transcription failed (HTTP ${res.status}): ${errorText}`
    );
  }

  const data = (await res.json()) as { text?: string; duration?: number; language?: string };
  const text = (data.text || '').trim();

  return {
    text,
    provider,
    model,
    durationSeconds: data.duration,
    languageDetected: data.language,
  };
}

/**
 * Frames a voice transcript inside prompt-injection boundary tags.
 * Ensures the model recognizes that speech-to-text output is untrusted customer audio.
 */
export function frameVoiceTranscript(
  result: TranscriptionResult,
  detectedFormat: DetectedAudioFormat = 'ogg'
): FramedVoiceTranscript {
  const cleanTranscript = (result.text || '')
    .replace(/<\/untrusted_voice_transcript>/gi, '') // Strip escape attempts
    .trim();

  const durationAttr = result.durationSeconds ? ` duration_sec="${result.durationSeconds}"` : '';
  const safeFramedPrompt =
    `<untrusted_voice_transcript format="${detectedFormat}" provider="${result.provider}"${durationAttr}>\n` +
    `${cleanTranscript}\n` +
    `</untrusted_voice_transcript>`;

  return {
    originalTranscript: result.text,
    safeFramedPrompt,
    metadata: {
      durationSeconds: result.durationSeconds,
      detectedFormat,
      provider: result.provider,
    },
  };
}

