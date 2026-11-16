/**
 * Baileys Connection Lifecycle, Reconnection Backoff & Telemetry
 * Phase 8 — Baileys Experimental Integration (Plan 08-02, BAIL-03)
 */

import type { BaileysDisconnectInfo } from './types';

export const BASE_RECONNECT_DELAY_MS = 2000;
export const MAX_RECONNECT_DELAY_MS = 60000;
export const MAX_RECONNECT_ATTEMPTS = 5;

/**
 * Calculates exponential backoff with random jitter for reconnect attempts.
 */
export function calculateReconnectDelay(attempt: number): number {
  if (attempt <= 0) return BASE_RECONNECT_DELAY_MS;
  const exponential = Math.min(BASE_RECONNECT_DELAY_MS * Math.pow(2, attempt), MAX_RECONNECT_DELAY_MS);
  // Add jitter ±20%
  const jitter = exponential * 0.2 * (Math.random() * 2 - 1);
  return Math.max(1000, Math.floor(exponential + jitter));
}

/**
 * Maps DisconnectReason status codes to normalized disconnect info.
 */
export function parseBaileysDisconnectReason(statusCode?: number): BaileysDisconnectInfo {
  // Standard Baileys DisconnectReason codes:
  // 401: loggedOut
  // 408: timedOut
  // 411: badSession
  // 428: connectionClosed
  // 440: connectionReplaced
  // 500: badSession
  // 515: restartRequired

  switch (statusCode) {
    case 401:
      return {
        reason: 'loggedOut',
        statusCode,
        shouldReconnect: false,
      };
    case 408:
      return {
        reason: 'timedOut',
        statusCode,
        shouldReconnect: true,
      };
    case 411:
    case 500:
      return {
        reason: 'badSession',
        statusCode,
        shouldReconnect: false,
      };
    case 428:
      return {
        reason: 'connectionClosed',
        statusCode,
        shouldReconnect: true,
      };
    case 515:
      return {
        reason: 'restartRequired',
        statusCode,
        shouldReconnect: true,
      };
    default:
      return {
        reason: 'connectionLost',
        statusCode,
        shouldReconnect: true,
      };
  }
}

