import { describe, it, expect } from 'vitest';
import {
  calculateReconnectDelay,
  parseBaileysDisconnectReason,
  BASE_RECONNECT_DELAY_MS,
  MAX_RECONNECT_DELAY_MS,
} from './lifecycle';

describe('Baileys Reconnection Lifecycle & Backoff (BAIL-03)', () => {
  it('calculates exponential backoff with jitter bounds', () => {
    const delay0 = calculateReconnectDelay(0);
    expect(delay0).toBe(BASE_RECONNECT_DELAY_MS);

    const delay1 = calculateReconnectDelay(1);
    expect(delay1).toBeGreaterThanOrEqual(1000);
    expect(delay1).toBeLessThanOrEqual(BASE_RECONNECT_DELAY_MS * 2 * 1.25);

    const delayLarge = calculateReconnectDelay(10);
    expect(delayLarge).toBeLessThanOrEqual(MAX_RECONNECT_DELAY_MS * 1.25);
  });

  it('correctly maps disconnect reasons and identifies whether to reconnect', () => {
    // 401 logged out -> no reconnect
    const r401 = parseBaileysDisconnectReason(401);
    expect(r401.reason).toBe('loggedOut');
    expect(r401.shouldReconnect).toBe(false);

    // 408 timed out -> reconnect
    const r408 = parseBaileysDisconnectReason(408);
    expect(r408.reason).toBe('timedOut');
    expect(r408.shouldReconnect).toBe(true);

    // 428 connection closed -> reconnect
    const r428 = parseBaileysDisconnectReason(428);
    expect(r428.reason).toBe('connectionClosed');
    expect(r428.shouldReconnect).toBe(true);

    // 500 bad session -> no reconnect
    const r500 = parseBaileysDisconnectReason(500);
    expect(r500.reason).toBe('badSession');
    expect(r500.shouldReconnect).toBe(false);

    // 515 restart required -> reconnect
    const r515 = parseBaileysDisconnectReason(515);
    expect(r515.reason).toBe('restartRequired');
    expect(r515.shouldReconnect).toBe(true);
  });
});

