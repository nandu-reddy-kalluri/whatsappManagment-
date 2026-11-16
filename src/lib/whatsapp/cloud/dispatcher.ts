/**
 * Official WhatsApp Cloud API Outbound Dispatcher.
 *
 * Handles formatting of AI and system outbound conversational turns for WhatsApp,
 * including Markdown syntax normalization, message chunking at Meta's 4096-character limit,
 * pre-send typing indicator lifecycle, and delivery via Meta Graph API.
 *
 * Enforces strict delivery state tracking to prevent duplicate message sends upon
 * network timeouts or partial chunk delivery failures.
 */

import {
  sendTextMessage,
  sendTypingIndicator,
  sendInteractiveButtons,
  type MetaSendResult,
} from '@/lib/whatsapp/meta-api'
import type {
  WhatsAppOutboundTurnOptions,
  CloudAdapterConfig,
} from './types'
import {
  assertCanDispatchOutbound,
  ServiceWindowViolationError,
} from '@/lib/whatsapp/policy/service-window'

export const META_TEXT_CHARACTER_LIMIT = 4096
export const META_INTERACTIVE_BODY_LIMIT = 1024
export const META_MAX_BUTTONS = 3
export const META_MAX_BUTTON_TITLE_LENGTH = 20

/**
 * Granular classification of outbound dispatch failure states.
 * - `pre_send`: Validation or credential failure before any network transmission to Meta.
 * - `in_flight`: Network error, timeout, or HTTP rejection on initial message/chunk. Outcome is ambiguous.
 * - `partial_chunks`: One or more chunks already confirmed delivered to Meta before a subsequent chunk failed.
 *   MUST NEVER be retried from beginning to avoid duplicate customer messages.
 */
export type OutboundFailureStage = 'pre_send' | 'in_flight' | 'partial_chunks'

/**
 * Structured error representing an outbound dispatch failure with verified delivery state.
 */
export class WhatsAppDispatchError extends Error {
  readonly stage: OutboundFailureStage
  readonly chunksDelivered: number
  readonly isRetryable: boolean
  readonly originalError?: unknown

  constructor(
    message: string,
    options: {
      stage: OutboundFailureStage
      chunksDelivered: number
      isRetryable: boolean
      originalError?: unknown
    },
  ) {
    super(message)
    this.name = 'WhatsAppDispatchError'
    this.stage = options.stage
    this.chunksDelivered = options.chunksDelivered
    this.isRetryable = options.isRetryable
    this.originalError = options.originalError
  }
}

/**
 * Result of an outbound WhatsApp dispatch including confirmed chunk delivery count.
 */
export interface WhatsAppDispatchResult extends MetaSendResult {
  chunksDelivered: number
}

/**
 * Normalizes standard GitHub / CommonMark markdown into WhatsApp's native formatting syntax:
 * - Bold: `**bold**` or `__bold__` -> `*bold*`
 * - Strikethrough: `~~strike~~` -> `~strike~`
 * - Headers: `# Header` / `## Header` -> `*Header*`
 * - Hyperlinks: `[Text](url)` -> `Text (url)`
 * - Code blocks and inline code spans are preserved.
 * - Raw HTML tags are stripped.
 */
export function formatMarkdownForWhatsApp(markdown: string): string {
  if (!markdown) return ''

  // Preserve code blocks during formatting replacements
  const codeBlocks: string[] = []
  let formatted = markdown.replace(/```[\s\S]*?```/g, (match) => {
    codeBlocks.push(match)
    return `__CODE_BLOCK_${codeBlocks.length - 1}__`
  })

  // Preserve inline code spans
  const inlineCodes: string[] = []
  formatted = formatted.replace(/`[^`\n]+`/g, (match) => {
    inlineCodes.push(match)
    return `__INLINE_CODE_${inlineCodes.length - 1}__`
  })

  // Strip raw HTML tags (e.g. <br>, <p>, <span>)
  formatted = formatted.replace(/<br\s*\/?>/gi, '\n')
  formatted = formatted.replace(/<\/p>/gi, '\n\n')
  formatted = formatted.replace(/<[^>]+>/g, '')

  // Convert markdown headers (# Header) to bold lines (*Header*)
  formatted = formatted.replace(/^[ \t]*#{1,6}[ \t]+([^\n]+)/gm, '*$1*')

  // Convert markdown links: [Title](url) -> Title (url)
  formatted = formatted.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1 ($2)')

  // Convert bold: **text** or __text__ -> *text*
  formatted = formatted.replace(/\*\*([^*\n]+)\*\*/g, '*$1*')
  formatted = formatted.replace(/__([^_\n]+)__/g, '*$1*')

  // Convert strikethrough: ~~text~~ -> ~text~
  formatted = formatted.replace(/~~([^~\n]+)~~/g, '~$1~')

  // Restore inline code spans
  formatted = formatted.replace(/__INLINE_CODE_(\d+)__/g, (_, idx) => {
    return inlineCodes[parseInt(idx, 10)] ?? ''
  })

  // Restore code blocks
  formatted = formatted.replace(/__CODE_BLOCK_(\d+)__/g, (_, idx) => {
    return codeBlocks[parseInt(idx, 10)] ?? ''
  })

  return formatted.trim()
}

/**
 * Splits text into chunks adhering to Meta's character limit while respecting paragraph
 * and sentence boundaries wherever possible.
 */
export function chunkWhatsAppText(text: string, limit = META_TEXT_CHARACTER_LIMIT): string[] {
  if (text.length <= limit) {
    return [text]
  }

  const chunks: string[] = []
  let remaining = text

  while (remaining.length > 0) {
    if (remaining.length <= limit) {
      chunks.push(remaining)
      break
    }

    // Try splitting at a double newline within limit
    let splitIndex = remaining.lastIndexOf('\n\n', limit)
    if (splitIndex === -1 || splitIndex < limit * 0.4) {
      // Try single newline
      splitIndex = remaining.lastIndexOf('\n', limit)
    }
    if (splitIndex === -1 || splitIndex < limit * 0.4) {
      // Try period / sentence end
      splitIndex = remaining.lastIndexOf('. ', limit)
      if (splitIndex !== -1) {
        splitIndex += 1 // include period
      }
    }
    if (splitIndex === -1 || splitIndex < limit * 0.4) {
      // Try space
      splitIndex = remaining.lastIndexOf(' ', limit)
    }
    if (splitIndex === -1) {
      // Hard split if no suitable whitespace boundary exists
      splitIndex = limit
    }

    const chunk = remaining.slice(0, splitIndex).trim()
    if (chunk.length > 0) {
      chunks.push(chunk)
    }
    remaining = remaining.slice(splitIndex).trim()
  }

  return chunks
}

/**
 * Dispatches an outbound turn to a customer via Meta WhatsApp Cloud API.
 *
 * Guarantees:
 * 1. Pre-send parameters and credentials validated before network activity.
 * 2. Non-blocking typing indicator lifecycle.
 * 3. Markdown formatting normalization and interactive button constraint enforcement.
 * 4. Transparent chunking for text exceeding Meta's 4096 character threshold.
 * 5. Explicit failure classification: partial chunk delivery failures report
 *    chunksDelivered > 0 and MUST NOT be retried from beginning.
 */
export async function dispatchWhatsAppOutbound(
  options: WhatsAppOutboundTurnOptions,
  config: CloudAdapterConfig,
): Promise<WhatsAppDispatchResult> {
  const { recipientPhone, replyText, interactiveButtons, inboundMessageId } = options
  const { phoneNumberId, accessToken } = config

  // Pre-send validation
  if (!phoneNumberId || !accessToken) {
    throw new WhatsAppDispatchError(
      'Missing WhatsApp Cloud API credentials (phoneNumberId, accessToken)',
      { stage: 'pre_send', chunksDelivered: 0, isRetryable: false },
    )
  }
  if (!recipientPhone || recipientPhone.trim().length === 0) {
    throw new WhatsAppDispatchError(
      'Missing recipientPhone for outbound dispatch',
      { stage: 'pre_send', chunksDelivered: 0, isRetryable: false },
    )
  }
  if (!replyText || replyText.trim().length === 0) {
    throw new WhatsAppDispatchError(
      'Missing replyText for outbound dispatch',
      { stage: 'pre_send', chunksDelivered: 0, isRetryable: false },
    )
  }

  // Pre-flight 24-hour customer service window validation
  if (options.lastInboundMessageAt !== undefined) {
    try {
      assertCanDispatchOutbound(options.lastInboundMessageAt, Boolean(options.isTemplate))
    } catch (err) {
      if (err instanceof ServiceWindowViolationError) {
        throw new WhatsAppDispatchError(err.message, {
          stage: 'pre_send',
          chunksDelivered: 0,
          isRetryable: false,
          originalError: err,
        })
      }
      throw err
    }
  }

  // 1. Pre-flight typing indicator (best effort, non-blocking)
  if (inboundMessageId) {
    try {
      await sendTypingIndicator({
        phoneNumberId,
        accessToken,
        messageId: inboundMessageId,
      })
    } catch (err) {
      console.warn('[whatsapp-dispatcher] typing indicator failed (non-blocking):', err)
    }
  }

  // 2. Format reply text
  const formattedText = formatMarkdownForWhatsApp(replyText)

  // 3. Interactive quick-reply buttons (1 to 3 buttons)
  if (interactiveButtons && interactiveButtons.length > 0) {
    const rawButtons = interactiveButtons.slice(0, META_MAX_BUTTONS)
    const sanitizedButtons = rawButtons.map((btn, index) => {
      const id = btn.id?.trim() || `btn_${index + 1}`
      const title = (btn.title?.trim() || `Option ${index + 1}`).slice(0, META_MAX_BUTTON_TITLE_LENGTH)
      return { id, title }
    })

    const bodyText = formattedText.length > META_INTERACTIVE_BODY_LIMIT
      ? formattedText.slice(0, META_INTERACTIVE_BODY_LIMIT - 3) + '...'
      : formattedText

    try {
      const res = await sendInteractiveButtons({
        phoneNumberId,
        accessToken,
        to: recipientPhone,
        bodyText,
        buttons: sanitizedButtons,
        contextMessageId: inboundMessageId,
      })
      return { messageId: res.messageId, chunksDelivered: 1 }
    } catch (err) {
      throw new WhatsAppDispatchError(
        `Interactive button dispatch failed: ${err instanceof Error ? err.message : String(err)}`,
        {
          stage: 'in_flight',
          chunksDelivered: 0,
          isRetryable: false,
          originalError: err,
        },
      )
    }
  }

  // 4. Plain text message with chunking
  const chunks = chunkWhatsAppText(formattedText, META_TEXT_CHARACTER_LIMIT)
  let lastResult: MetaSendResult = { messageId: '' }
  let chunksDelivered = 0

  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i]
    try {
      lastResult = await sendTextMessage({
        phoneNumberId,
        accessToken,
        to: recipientPhone,
        text: chunk,
        contextMessageId: i === 0 ? inboundMessageId : undefined,
      })
      chunksDelivered++
    } catch (err) {
      if (chunksDelivered > 0) {
        throw new WhatsAppDispatchError(
          `Chunk ${i + 1} of ${chunks.length} failed after ${chunksDelivered} chunks were already delivered. Do not retry entire message.`,
          {
            stage: 'partial_chunks',
            chunksDelivered,
            isRetryable: false,
            originalError: err,
          },
        )
      }
      throw new WhatsAppDispatchError(
        `Text dispatch failed on initial chunk: ${err instanceof Error ? err.message : String(err)}`,
        {
          stage: 'in_flight',
          chunksDelivered: 0,
          isRetryable: false,
          originalError: err,
        },
      )
    }
  }

  return { messageId: lastResult.messageId, chunksDelivered }
}
