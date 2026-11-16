/**
 * 24-Hour Customer Service Window Enforcement & Template Fallback
 * Phase 6 — Official WhatsApp Integration (Plan 06-02, WABA-03)
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import type { ServiceWindowValidationResult, VerifiedTemplate } from './types';
import { logger } from '@/lib/logger';

export const SERVICE_WINDOW_DURATION_MS = 24 * 60 * 60 * 1000; // 24 hours in milliseconds

export class ServiceWindowViolationError extends Error {
  public readonly remainingMs: number;
  public readonly lastInboundAt: number | null;

  constructor(message: string, remainingMs: number, lastInboundAt: number | null) {
    super(message);
    this.name = 'ServiceWindowViolationError';
    this.remainingMs = remainingMs;
    this.lastInboundAt = lastInboundAt;
  }
}

/**
 * Evaluates whether Meta's 24-hour customer service window is open
 * based on the conversation's last inbound customer timestamp.
 */
export function evaluateCustomerServiceWindow(
  lastInboundTimestamp: number | string | Date | null | undefined,
  currentTimestamp: number = Date.now()
): ServiceWindowValidationResult {
  if (!lastInboundTimestamp) {
    return {
      isOpen: false,
      windowExpiresAt: 0,
      remainingMs: 0,
      lastInboundAt: null,
      requiresTemplate: true,
    };
  }

  let parsedTime: number;
  if (typeof lastInboundTimestamp === 'number') {
    parsedTime = lastInboundTimestamp;
  } else if (lastInboundTimestamp instanceof Date) {
    parsedTime = lastInboundTimestamp.getTime();
  } else {
    parsedTime = new Date(lastInboundTimestamp).getTime();
  }

  if (isNaN(parsedTime) || parsedTime <= 0) {
    return {
      isOpen: false,
      windowExpiresAt: 0,
      remainingMs: 0,
      lastInboundAt: null,
      requiresTemplate: true,
    };
  }

  const windowExpiresAt = parsedTime + SERVICE_WINDOW_DURATION_MS;
  const remainingMs = windowExpiresAt - currentTimestamp;
  const isOpen = remainingMs > 0;

  return {
    isOpen,
    windowExpiresAt,
    remainingMs: Math.max(0, remainingMs),
    lastInboundAt: parsedTime,
    requiresTemplate: !isOpen,
  };
}

/**
 * Asserts that an outbound message can be legally dispatched to Meta.
 * Throws ServiceWindowViolationError if free-form text/media is attempted
 * outside the 24-hour window.
 */
export function assertCanDispatchOutbound(
  lastInboundTimestamp: number | string | Date | null | undefined,
  isTemplateMessage: boolean,
  currentTimestamp: number = Date.now()
): void {
  if (isTemplateMessage) {
    // Approved templates can always be sent outside or inside the 24h window
    return;
  }

  const result = evaluateCustomerServiceWindow(lastInboundTimestamp, currentTimestamp);
  if (!result.isOpen) {
    throw new ServiceWindowViolationError(
      `Cannot dispatch free-form WhatsApp message: the 24-hour customer service window expired ` +
        `${Math.abs(Math.round((currentTimestamp - (result.lastInboundAt ?? 0)) / 1000 / 60))} minutes ago. An approved template is required.`,
      result.remainingMs,
      result.lastInboundAt
    );
  }
}

/**
 * Verifies that a template exists in the database with status = 'APPROVED'
 * and matches the requested tenant and language.
 */
export async function verifyApprovedTemplate(
  supabase: SupabaseClient,
  accountId: string,
  templateName: string,
  languageCode?: string | null
): Promise<VerifiedTemplate | null> {
  if (!accountId || !templateName) {
    return null;
  }

  try {
    const { data, error } = await supabase
      .from('message_templates')
      .select('id, account_id, name, category, status, language, components, updated_at')
      .eq('account_id', accountId)
      .eq('name', templateName);

    if (error || !Array.isArray(data) || data.length === 0) {
      logger.warn('Template lookup returned no rows or error', {
        accountId,
        templateName,
        error: error?.message,
      });
      return null;
    }

    // Filter to only APPROVED templates
    const approvedRows = data.filter((row) => (row.status || '').toUpperCase() === 'APPROVED');
    if (approvedRows.length === 0) {
      logger.warn('Template found but status is not APPROVED', {
        accountId,
        templateName,
        statuses: data.map((r) => r.status),
      });
      return null;
    }

    // Language selection: exact match -> base language -> first approved
    let selected = approvedRows[0];
    if (languageCode) {
      const wanted = languageCode.toLowerCase();
      const exact = approvedRows.find((r) => (r.language || '').toLowerCase() === wanted);
      if (exact) {
        selected = exact;
      } else {
        const wantedBase = wanted.split(/[-_]/)[0];
        const baseMatch = approvedRows.find(
          (r) => (r.language || '').toLowerCase().split(/[-_]/)[0] === wantedBase
        );
        if (baseMatch) {
          selected = baseMatch;
        }
      }
    }

    return {
      id: selected.id,
      accountId: selected.account_id,
      name: selected.name,
      category: selected.category,
      status: 'APPROVED',
      language: selected.language || 'en_US',
      components: Array.isArray(selected.components) ? selected.components : [],
      updatedAt: selected.updated_at || new Date().toISOString(),
    };
  } catch (err) {
    logger.error('Unexpected error verifying approved template', {
      accountId,
      templateName,
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

