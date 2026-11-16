import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  combineDebouncedMessages,
  InboundMessageDebouncer,
} from './debouncer';
import type { DebounceQueueItem } from './types';

describe('WhatsApp Burst Message Debouncer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('combineDebouncedMessages', () => {
    it('aggregates multiple burst text messages in chronological order', () => {
      const items: DebounceQueueItem[] = [
        {
          accountId: 'acc-1',
          conversationId: 'conv-1',
          senderId: 'user-1',
          wamid: 'wamid-2',
          text: 'Can you help me check my booking?',
          timestamp: 2000,
        },
        {
          accountId: 'acc-1',
          conversationId: 'conv-1',
          senderId: 'user-1',
          wamid: 'wamid-1',
          text: 'Hello!',
          timestamp: 1000,
        },
        {
          accountId: 'acc-1',
          conversationId: 'conv-1',
          senderId: 'user-1',
          wamid: 'wamid-3',
          text: 'Reference number is BK-9942',
          timestamp: 3000,
        },
      ];

      const result = combineDebouncedMessages(items);
      expect(result.accountId).toBe('acc-1');
      expect(result.conversationId).toBe('conv-1');
      expect(result.messageCount).toBe(3);
      expect(result.combinedText).toBe(
        'Hello!\nCan you help me check my booking?\nReference number is BK-9942'
      );
      expect(result.wamids).toEqual(['wamid-1', 'wamid-2', 'wamid-3']);
      expect(result.earliestTimestamp).toBe(1000);
      expect(result.latestTimestamp).toBe(3000);
    });

    it('deduplicates wamids and mediaUrls while preserving order', () => {
      const items: DebounceQueueItem[] = [
        {
          accountId: 'acc-1',
          conversationId: 'conv-1',
          senderId: 'user-1',
          wamid: 'wamid-1',
          text: 'Photo 1',
          timestamp: 1000,
          mediaUrls: ['https://cdn.example.com/photo1.jpg'],
        },
        {
          accountId: 'acc-1',
          conversationId: 'conv-1',
          senderId: 'user-1',
          wamid: 'wamid-1', // duplicate wamid
          text: 'Photo 1 again',
          timestamp: 1500,
          mediaUrls: ['https://cdn.example.com/photo1.jpg', 'https://cdn.example.com/photo2.jpg'],
        },
      ];

      const result = combineDebouncedMessages(items);
      expect(result.wamids).toEqual(['wamid-1']);
      expect(result.mediaUrls).toEqual([
        'https://cdn.example.com/photo1.jpg',
        'https://cdn.example.com/photo2.jpg',
      ]);
    });

    it('throws error when items list is empty', () => {
      expect(() => combineDebouncedMessages([])).toThrow('Cannot aggregate empty debounce items');
    });
  });

  describe('InboundMessageDebouncer sliding-window behavior', () => {
    it('debounces rapid messages and triggers onFlush after quiet period', async () => {
      const debouncer = new InboundMessageDebouncer({ windowMs: 2000, maxWaitMs: 5000 });
      const flushFn = vi.fn();

      debouncer.enqueue(
        {
          accountId: 'acc-1',
          conversationId: 'conv-1',
          senderId: 'user-1',
          wamid: 'wamid-1',
          text: 'Hi',
          timestamp: Date.now(),
        },
        flushFn
      );

      expect(debouncer.getPendingCount('acc-1', 'conv-1')).toBe(1);
      expect(flushFn).not.toHaveBeenCalled();

      // Advance 1000ms, then enqueue second message (sliding window reset)
      vi.advanceTimersByTime(1000);
      debouncer.enqueue(
        {
          accountId: 'acc-1',
          conversationId: 'conv-1',
          senderId: 'user-1',
          wamid: 'wamid-2',
          text: 'Are you there?',
          timestamp: Date.now() + 1000,
        },
        flushFn
      );

      expect(debouncer.getPendingCount('acc-1', 'conv-1')).toBe(2);

      // Advance 1500ms (total 2500ms from start, but only 1500ms since message 2)
      vi.advanceTimersByTime(1500);
      expect(flushFn).not.toHaveBeenCalled();

      // Advance remaining 500ms (2000ms since message 2)
      vi.advanceTimersByTime(500);
      expect(flushFn).toHaveBeenCalledTimes(1);

      const aggregated = flushFn.mock.calls[0][0];
      expect(aggregated.messageCount).toBe(2);
      expect(aggregated.combinedText).toBe('Hi\nAre you there?');
      expect(debouncer.getPendingCount('acc-1', 'conv-1')).toBe(0);
    });

    it('forces immediate flush when maxWaitMs ceiling is reached', async () => {
      const debouncer = new InboundMessageDebouncer({ windowMs: 2000, maxWaitMs: 4000 });
      const flushFn = vi.fn();

      // Message 1 at t=0
      debouncer.enqueue(
        {
          accountId: 'acc-1',
          conversationId: 'conv-1',
          senderId: 'user-1',
          wamid: 'wamid-1',
          text: 'm1',
          timestamp: 0,
        },
        flushFn
      );

      // Message 2 at t=1500
      vi.advanceTimersByTime(1500);
      debouncer.enqueue(
        {
          accountId: 'acc-1',
          conversationId: 'conv-1',
          senderId: 'user-1',
          wamid: 'wamid-2',
          text: 'm2',
          timestamp: 1500,
        },
        flushFn
      );

      // Message 3 at t=3000
      vi.advanceTimersByTime(1500);
      debouncer.enqueue(
        {
          accountId: 'acc-1',
          conversationId: 'conv-1',
          senderId: 'user-1',
          wamid: 'wamid-3',
          text: 'm3',
          timestamp: 3000,
        },
        flushFn
      );

      // Advance to t=4000 (reaches maxWaitMs 4000ms)
      vi.advanceTimersByTime(1000);
      expect(flushFn).toHaveBeenCalledTimes(1);
      const aggregated = flushFn.mock.calls[0][0];
      expect(aggregated.messageCount).toBe(3);
      expect(aggregated.combinedText).toBe('m1\nm2\nm3');
    });

    it('forces immediate flush when maxQueueSize is reached', async () => {
      const debouncer = new InboundMessageDebouncer({ maxQueueSize: 3, windowMs: 5000 });
      const flushFn = vi.fn();

      for (let i = 1; i <= 3; i++) {
        debouncer.enqueue(
          {
            accountId: 'acc-1',
            conversationId: 'conv-1',
            senderId: 'user-1',
            wamid: `wamid-${i}`,
            text: `msg-${i}`,
            timestamp: i * 100,
          },
          flushFn
        );
      }

      // Enqueueing the 3rd message immediately hits maxQueueSize 3
      expect(flushFn).toHaveBeenCalledTimes(1);
      expect(debouncer.getPendingCount('acc-1', 'conv-1')).toBe(0);
    });
  });
});

