/**
 * Inbound Burst Message Debouncer & Sliding-Window Aggregator
 * Phase 6 — Official WhatsApp Integration (Plan 06-02, WABA-02)
 */

import type { DebounceQueueItem, AggregatedDebounceTurn } from './types';
import { logger } from '@/lib/logger';

export interface DebouncerOptions {
  windowMs?: number; // Quiet period after last message (default: 3500ms)
  maxWaitMs?: number; // Hard ceiling from first message (default: 8000ms)
  maxQueueSize?: number; // Max messages per burst (default: 10)
}

/**
 * Pure aggregation function combining a sequence of burst messages
 * into a single coherent conversational turn.
 */
export function combineDebouncedMessages(items: DebounceQueueItem[]): AggregatedDebounceTurn {
  if (items.length === 0) {
    throw new Error('Cannot aggregate empty debounce items');
  }

  const sorted = [...items].sort((a, b) => a.timestamp - b.timestamp);
  const first = sorted[0];
  const last = sorted[sorted.length - 1];

  const wamids: string[] = [];
  const textParts: string[] = [];
  const mediaUrls: string[] = [];

  for (const item of sorted) {
    if (item.wamid && !wamids.includes(item.wamid)) {
      wamids.push(item.wamid);
    }
    const trimmed = item.text?.trim();
    if (trimmed) {
      textParts.push(trimmed);
    }
    if (item.mediaUrls) {
      for (const url of item.mediaUrls) {
        if (!mediaUrls.includes(url)) {
          mediaUrls.push(url);
        }
      }
    }
  }

  return {
    accountId: first.accountId,
    conversationId: first.conversationId,
    senderId: first.senderId,
    wamids,
    combinedText: textParts.join('\n'),
    messageCount: sorted.length,
    earliestTimestamp: first.timestamp,
    latestTimestamp: last.timestamp,
    mediaUrls,
  };
}

interface ActiveDebounceSession {
  items: DebounceQueueItem[];
  timer: NodeJS.Timeout | null;
  firstTimestamp: number;
  onFlush: (aggregated: AggregatedDebounceTurn) => Promise<void> | void;
}

/**
 * Stateful sliding-window debouncer for inbound WhatsApp messages.
 */
export class InboundMessageDebouncer {
  private readonly windowMs: number;
  private readonly maxWaitMs: number;
  private readonly maxQueueSize: number;
  private sessions = new Map<string, ActiveDebounceSession>();

  constructor(options: DebouncerOptions = {}) {
    this.windowMs = Math.max(500, options.windowMs ?? 3500);
    this.maxWaitMs = Math.max(this.windowMs, options.maxWaitMs ?? 8000);
    this.maxQueueSize = Math.max(2, options.maxQueueSize ?? 10);
  }

  /**
   * Enqueues an inbound message for the given conversation.
   * If subsequent messages arrive within `windowMs`, resets the timer.
   */
  public enqueue(
    item: DebounceQueueItem,
    onFlush: (aggregated: AggregatedDebounceTurn) => Promise<void> | void
  ): void {
    const key = `${item.accountId}:${item.conversationId}`;
    const now = Date.now();
    const existing = this.sessions.get(key);

    if (!existing) {
      const session: ActiveDebounceSession = {
        items: [item],
        timer: null,
        firstTimestamp: now,
        onFlush,
      };

      session.timer = setTimeout(() => {
        void this.flush(key);
      }, this.windowMs);

      this.sessions.set(key, session);
      return;
    }

    // Existing session active
    existing.items.push(item);
    existing.onFlush = onFlush;

    if (existing.timer) {
      clearTimeout(existing.timer);
      existing.timer = null;
    }

    const elapsed = now - existing.firstTimestamp;
    const reachedQueueLimit = existing.items.length >= this.maxQueueSize;
    const reachedMaxWait = elapsed >= this.maxWaitMs;

    if (reachedQueueLimit || reachedMaxWait) {
      logger.info('Debounce threshold ceiling reached, flushing immediately', {
        key,
        count: existing.items.length,
        elapsed,
      });
      void this.flush(key);
      return;
    }

    // Reset sliding timer
    const remainingToMax = this.maxWaitMs - elapsed;
    const nextWait = Math.min(this.windowMs, remainingToMax);

    existing.timer = setTimeout(() => {
      void this.flush(key);
    }, nextWait);
  }

  /**
   * Immediately flushes an active debounce session.
   */
  public async flush(key: string): Promise<AggregatedDebounceTurn | null> {
    const session = this.sessions.get(key);
    if (!session) return null;

    if (session.timer) {
      clearTimeout(session.timer);
      session.timer = null;
    }

    this.sessions.delete(key);

    if (session.items.length === 0) return null;

    const aggregated = combineDebouncedMessages(session.items);
    try {
      await session.onFlush(aggregated);
    } catch (err) {
      logger.error('Error during debouncer onFlush callback', {
        key,
        error: err instanceof Error ? err.message : String(err),
      });
    }

    return aggregated;
  }

  /**
   * Checks if an active debounce session exists for the conversation.
   */
  public hasActiveSession(accountId: string, conversationId: string): boolean {
    return this.sessions.has(`${accountId}:${conversationId}`);
  }

  /**
   * Returns current pending item count for a session.
   */
  public getPendingCount(accountId: string, conversationId: string): number {
    return this.sessions.get(`${accountId}:${conversationId}`)?.items.length ?? 0;
  }

  /**
   * Cancels and discards any pending debounce sessions without triggering flush.
   */
  public clear(): void {
    for (const session of this.sessions.values()) {
      if (session.timer) {
        clearTimeout(session.timer);
      }
    }
    this.sessions.clear();
  }
}

// Global singleton instance for application use
export const globalInboundDebouncer = new InboundMessageDebouncer();

