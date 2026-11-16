// ============================================================
// Plain Text Extractor — Pure TypeScript
// Phase 5 — Knowledge Base & RAG Foundations
//
// Extracts paragraph-structured sections from plain text (.txt) files
// and validates binary safety (checks for null bytes).
// ============================================================

import { createHash } from 'node:crypto'
import type {
  ExtractorOptions,
  ParsedDocument,
  ParsedSection,
} from './types'
import {
  CorruptFileError,
  ExtractionError,
  FileTooLargeError,
} from './types'

const DEFAULT_MAX_SIZE = 15 * 1024 * 1024 // 15MB
const PARAGRAPHS_PER_SECTION = 10

/**
 * Checks if the buffer contains null bytes in its initial segment (binary detection).
 */
function isBinaryBuffer(buffer: Buffer): boolean {
  const checkLen = Math.min(buffer.length, 1024)
  for (let i = 0; i < checkLen; i++) {
    if (buffer[i] === 0x00) {
      return true
    }
  }
  return false
}

/**
 * Pure TypeScript Plain Text Extractor.
 * Splits plain text by paragraph boundaries into structured sections.
 */
export async function extractText(
  buffer: Buffer,
  options: ExtractorOptions = {},
): Promise<ParsedDocument> {
  const maxSizeBytes = options.maxSizeBytes ?? DEFAULT_MAX_SIZE

  if (buffer.length > maxSizeBytes) {
    throw new FileTooLargeError(buffer.length, maxSizeBytes)
  }

  if (options.signal?.aborted) {
    throw new ExtractionError('Text extraction aborted by timeout or client', 'TIMEOUT')
  }

  // Binary detection check
  if (isBinaryBuffer(buffer)) {
    throw new CorruptFileError('File contains binary null bytes and is not valid UTF-8 plain text')
  }

  const cleanText = buffer.toString('utf-8').trim()

  if (cleanText.length === 0) {
    throw new ExtractionError('Plain text file is empty', 'EMPTY_DOCUMENT')
  }

  const rawParagraphs = cleanText.split(/\r?\n\s*\r?\n/)
  const paragraphs = rawParagraphs.map((p) => p.trim()).filter((p) => p.length > 0)

  if (paragraphs.length === 0) {
    throw new ExtractionError('Plain text file contains no readable paragraphs', 'EMPTY_DOCUMENT')
  }

  // Group paragraphs into sections of PARAGRAPHS_PER_SECTION
  const sections: ParsedSection[] = []
  for (let i = 0; i < paragraphs.length; i += PARAGRAPHS_PER_SECTION) {
    const chunkParagraphs = paragraphs.slice(i, i + PARAGRAPHS_PER_SECTION)
    sections.push({
      sectionIndex: sections.length,
      heading: sections.length === 0 ? 'Document Content' : `Section ${sections.length + 1}`,
      level: 2,
      content: chunkParagraphs.join('\n\n'),
    })
  }

  const fullText = cleanText
  const contentHash = createHash('sha256').update(fullText).digest('hex')
  const totalWords = fullText.split(/\s+/).filter(Boolean).length

  return {
    text: fullText,
    sections,
    metadata: {
      title: options.filename,
      format: 'txt',
      byteSize: buffer.length,
      totalWords,
      contentHash,
    },
  }
}

