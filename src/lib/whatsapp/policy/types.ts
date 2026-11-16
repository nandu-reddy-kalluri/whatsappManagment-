/**
 * WhatsApp Policy, Idempotency & Service Window Type Definitions
 * Phase 6 — Official WhatsApp Integration (Plan 06-02)
 */

export type IdempotencyLeaseState =
  | 'PROCESSING'
  | 'COMPLETED'
  | 'FAILED_RETRYABLE'
  | 'FAILED_FATAL'
  | 'UNKNOWN';

export interface IdempotencyClaimResult {
  claimed: boolean;
  status: IdempotencyLeaseState;
  fencingToken: number;
  attemptCount: number;
  errorReason?: string | null;
}

export interface InboundIdempotencyRecord {
  id: string;
  accountId: string;
  wamid: string;
  status: IdempotencyLeaseState;
  leaseHolder: string;
  leaseExpiresAt: string;
  fencingToken: number;
  attemptCount: number;
  maxAttempts: number;
  conversationId?: string | null;
  errorReason?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DebounceQueueItem {
  accountId: string;
  conversationId: string;
  senderId: string;
  wamid: string;
  text: string;
  timestamp: number;
  mediaUrls?: string[];
  metadata?: Record<string, unknown>;
}

export interface AggregatedDebounceTurn {
  accountId: string;
  conversationId: string;
  senderId: string;
  wamids: string[];
  combinedText: string;
  messageCount: number;
  earliestTimestamp: number;
  latestTimestamp: number;
  mediaUrls: string[];
}

export interface ServiceWindowValidationResult {
  isOpen: boolean;
  windowExpiresAt: number;
  remainingMs: number;
  lastInboundAt: number | null;
  requiresTemplate: boolean;
}

export interface TemplateFallbackOptions {
  accountId: string;
  conversationId: string;
  recipientPhone: string;
  templateName: string;
  languageCode: string;
  parameters?: Record<string, string>;
}

export interface VerifiedTemplate {
  id: string;
  accountId: string;
  name: string;
  category: string;
  status: 'APPROVED' | 'PENDING' | 'REJECTED' | 'PAUSED';
  language: string;
  components: unknown[];
  updatedAt: string;
}

