/**
 * WhatsApp Human Operator Handoff Type Definitions
 * Phase 6 — Official WhatsApp Integration (Plan 06-03, WABA-05)
 */

export type ConversationStatus = 'open' | 'pending' | 'closed';

export interface HandoffStateChange {
  conversationId: string;
  accountId: string;
  status: ConversationStatus;
  aiAutoreplyDisabled: boolean;
  assignedAgentId: string | null;
  aiHandoffSummary?: string | null;
  transferredAt: string;
}

export interface HandoffTransitionResult {
  success: boolean;
  previousStatus: ConversationStatus;
  newStatus: ConversationStatus;
  aiAutoreplyDisabled: boolean;
  conversationId: string;
  error?: string;
}

export interface ResumeAiResponse {
  success: boolean;
  conversationId: string;
  aiAutoreplyDisabled: boolean;
  resumedByUserId: string;
  resumedAt: string;
  error?: string;
}

