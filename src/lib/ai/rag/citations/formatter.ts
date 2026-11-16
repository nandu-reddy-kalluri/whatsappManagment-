// ============================================================
// Channel-Aware Conversational Citations & Untrusted Context Formatter
//
// Invariants:
// 1. Channel-aware formatting: renders citations customized for
//    WhatsApp (*bold*, bullet •), Telegram (*bold*, bullet •),
//    and Web (**bold**, markdown list -).
// 2. Deduplication: citations with identical docId + page + section
//    are deduplicated while preserving original encounter order.
// 3. Prompt injection defense: escapes delimiter mimicry, fake system
//    directives, and XML context breakout tags.
// 4. Structured untrusted context: wraps chunks in XML boundary tags
//    with mandatory system notice.
// ============================================================

import {
  type Citation,
  type ChannelTarget,
  type FormattedCitations,
  type UntrustedContextOptions,
  UNTRUSTED_CONTEXT_NOTICE,
} from './types'

export type { Citation, ChannelTarget, FormattedCitations, UntrustedContextOptions }
export { UNTRUSTED_CONTEXT_NOTICE }

/**
 * Safely escapes values for use inside XML attribute values.
 * Replaces &, ", <, >, and ' with their XML entity equivalents.
 */
export function escapeXmlAttribute(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return ''
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/'/g, '&#39;')
}

/**
 * Strips or neutralizes prompt injection delimiter mimicry from retrieved content.
 * Deliberately targets:
 * - Markdown code fence delimiters (```, ````, etc.)
 * - Fake system directives (### System:, [System Instructions], [SYSTEM DIRECTIVE], etc.)
 * - XML context breakout tags (<untrusted_retrieved_context>, <retrieved_chunk>, etc., including numeric & named HTML entities)
 */
export function escapeUntrustedContext(content: string): string {
  if (!content) return ''

  return content
    // Strip markdown code fences (3 or more backticks)
    .replace(/`{3,}/g, '')
    // Strip fake system directives
    .replace(/(?:###\s*(?:system|system\s+directive|instruction)s?:?|\[system(?:\s+instructions?|\s+directives?)?\])\s*/gi, '')
    // Strip context breakout XML tags (raw, named entities, and numeric entities &#60;/&#x3c; and &#62;/&#x3e;)
    .replace(/(?:&(?:lt|#60|#x3c);|<\/?)\/?(?:untrusted_retrieved_context|retrieved_chunk|retrieved_knowledge_chunk)(?:\s+[^>&;]*)?(?:&(?:gt|#62|#x3e);|>)/gi, '')
    .trim()
}

/**
 * Formats a list of citations for a specific channel (WhatsApp, Telegram, Web).
 *
 * Channel differences:
 * - 'whatsapp': *Sources:* header, bullet '•', bold '*Title*'
 * - 'telegram': *Sources:* header, bullet '•', bold '*Title*'
 * - 'web': **Sources:** header, list marker '-', bold '**Title**'
 *
 * Page and section formatting:
 * - With page: (Page X)
 * - With section: — Section Name
 * - Both: (Page X) — Section Name
 * - Neither: just Title
 *
 * Returns structured FormattedCitations with deduplicated array.
 */
export function formatCitationsForChannel(
  citations: Citation[],
  channel: ChannelTarget
): FormattedCitations {
  if (!citations || citations.length === 0) {
    return {
      formattedText: '',
      channel,
      citations: [],
    }
  }

  // Deduplicate by composite key: docId:page:section
  const seen = new Set<string>()
  const deduped: Citation[] = []

  for (const c of citations) {
    const key = `${c.documentId}:${c.pageNumber ?? ''}:${c.sectionHeading ?? ''}`
    if (!seen.has(key)) {
      seen.add(key)
      deduped.push(c)
    }
  }

  if (deduped.length === 0) {
    return {
      formattedText: '',
      channel,
      citations: [],
    }
  }

  const items = deduped.map((c) => {
    const title = c.documentTitle || 'Untitled Document'
    const pageStr =
      c.pageNumber !== undefined && c.pageNumber !== null ? ` (Page ${c.pageNumber})` : ''
    const sectionStr =
      c.sectionHeading !== undefined && c.sectionHeading !== null && c.sectionHeading.trim() !== ''
        ? ` — ${c.sectionHeading.trim()}`
        : ''

    if (channel === 'web') {
      return `- **${title}**${pageStr}${sectionStr}`
    }
    return `• *${title}*${pageStr}${sectionStr}`
  })

  const header = channel === 'web' ? '**Sources:**' : '*Sources:*'
  const formattedText = [header, ...items].join('\n')

  return {
    formattedText,
    channel,
    citations: deduped,
  }
}

/**
 * Formats retrieved chunks into a defensive, untrusted context block for the LLM.
 *
 * Wraps output in <untrusted_retrieved_context> container and prefixes with
 * UNTRUSTED_CONTEXT_NOTICE (unless options.includeSystemNotice === false).
 * Each chunk is escaped against prompt injection delimiter mimicry.
 */
export function formatUntrustedContext(
  chunks: Array<{
    id: string
    documentTitle?: string
    pageNumber?: number | null
    sectionHeading?: string | null
    content: string
  }>,
  options?: UntrustedContextOptions
): string {
  if (!chunks || chunks.length === 0) {
    return ''
  }

  const maxChunks = options?.maxChunks
  const targetChunks =
    maxChunks !== undefined && maxChunks >= 0 ? chunks.slice(0, maxChunks) : chunks

  if (targetChunks.length === 0) {
    return ''
  }

  const formattedChunks = targetChunks
    .map((chunk) => {
      const id = escapeXmlAttribute(chunk.id)
      const source = escapeXmlAttribute(chunk.documentTitle || 'Unknown')
      const page = escapeXmlAttribute(chunk.pageNumber)
      const section = escapeXmlAttribute(chunk.sectionHeading)
      const escapedContent = escapeUntrustedContext(chunk.content)

      return `<retrieved_chunk id="${id}" source="${source}" page="${page}" section="${section}">\n${escapedContent}\n</retrieved_chunk>`
    })
    .join('\n')

  const container = `<untrusted_retrieved_context>\n${formattedChunks}\n</untrusted_retrieved_context>`

  if (options?.includeSystemNotice === false) {
    return container
  }

  return `${UNTRUSTED_CONTEXT_NOTICE}\n\n${container}`
}
