// ============================================================
// Markdown Text Extractor — Pure TypeScript
// Phase 5 — Knowledge Base & RAG Foundations
//
// Extracts structural sections, heading hierarchy, and clean prose
// from Markdown (.md) documents while stripping decorative frontmatter.
// ============================================================

import { createHash } from 'node:crypto'
import type {
  ExtractorOptions,
  ParsedDocument,
  ParsedSection,
} from './types'
import {
  ExtractionError,
  FileTooLargeError,
} from './types'

const DEFAULT_MAX_SIZE = 15 * 1024 * 1024 // 15MB

/**
 * Strips YAML frontmatter from top of Markdown file if present.
 */
function stripFrontmatter(text: string): { cleanText: string; title?: string } {
  let title: string | undefined = undefined
  const trimmed = text.trimStart()

  if (trimmed.startsWith('---')) {
    const endIdx = trimmed.indexOf('\n---', 3)
    if (endIdx !== -1) {
      const frontmatter = trimmed.slice(3, endIdx)
      const titleMatch = frontmatter.match(/^title:\s*["']?([^"'\n\r]+)["']?/m)
      if (titleMatch) {
        title = titleMatch[1].trim()
      }
      return { cleanText: trimmed.slice(endIdx + 4).trimStart(), title }
    }
  }

  return { cleanText: text, title }
}

/**
 * Pure TypeScript Markdown Extractor.
 * Parses headings (#, ##, ###) and groups paragraphs into hierarchical sections.
 */
export async function extractMarkdown(
  buffer: Buffer,
  options: ExtractorOptions = {},
): Promise<ParsedDocument> {
  const maxSizeBytes = options.maxSizeBytes ?? DEFAULT_MAX_SIZE

  if (buffer.length > maxSizeBytes) {
    throw new FileTooLargeError(buffer.length, maxSizeBytes)
  }

  if (options.signal?.aborted) {
    throw new ExtractionError('Markdown extraction aborted by timeout or client', 'TIMEOUT')
  }

  const rawText = buffer.toString('utf-8')
  const { cleanText, title: frontmatterTitle } = stripFrontmatter(rawText)

  if (cleanText.trim().length === 0) {
    throw new ExtractionError('Markdown file contains no readable text', 'EMPTY_DOCUMENT')
  }

  const lines = cleanText.split(/\r?\n/)
  const sections: ParsedSection[] = []

  let currentHeading: string | undefined = undefined
  let currentLevel: number | undefined = undefined
  let currentParagraphs: string[] = []
  let documentTitle: string | undefined = frontmatterTitle

  for (const line of lines) {
    const headingMatch = line.match(/^(#{1,6})\s+(.+)$/)

    if (headingMatch) {
      // Flush previous section
      if (currentParagraphs.length > 0) {
        sections.push({
          sectionIndex: sections.length,
          heading: currentHeading,
          level: currentLevel,
          content: currentParagraphs.join('\n').trim(),
        })
        currentParagraphs = []
      }

      const level = headingMatch[1].length
      const headingText = headingMatch[2].trim()

      if (!documentTitle && level === 1) {
        documentTitle = headingText
      }

      currentHeading = headingText
      currentLevel = level
    } else {
      currentParagraphs.push(line)
    }
  }

  // Flush remaining paragraphs
  if (currentParagraphs.length > 0 && currentParagraphs.join('\n').trim().length > 0) {
    sections.push({
      sectionIndex: sections.length,
      heading: currentHeading,
      level: currentLevel,
      content: currentParagraphs.join('\n').trim(),
    })
  }

  // If no headings found, treat entire document as single section
  if (sections.length === 0) {
    sections.push({
      sectionIndex: 0,
      content: cleanText.trim(),
    })
  }

  const fullText = sections
    .map((s) => (s.heading ? `${'#'.repeat(s.level ?? 1)} ${s.heading}\n\n${s.content}` : s.content))
    .join('\n\n')

  const contentHash = createHash('sha256').update(fullText).digest('hex')
  const totalWords = fullText.split(/\s+/).filter(Boolean).length

  return {
    text: fullText,
    sections,
    metadata: {
      title: documentTitle ?? options.filename,
      format: 'markdown',
      byteSize: buffer.length,
      totalWords,
      contentHash,
    },
  }
}

