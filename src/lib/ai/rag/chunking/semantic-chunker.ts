// ============================================================
// Recursive Semantic Chunker — Boundary-Aware Windowing
// Phase 5 — Knowledge Base & RAG Foundations
//
// Hierarchically splits documents along Headings -> Paragraphs -> Sentences,
// maintaining 800-1200 character target boundaries and a 120-character sliding overlap.
// ============================================================

import type { ParsedDocument, ParsedSection } from '../extractors/types'
import type { ChunkingConfig, TextChunk } from './types'

const DEFAULT_TARGET_SIZE = 1000
const DEFAULT_MAX_SIZE = 1200
const DEFAULT_OVERLAP_SIZE = 120

/**
 * Splits a text block into natural sentence units using punctuation lookbehinds.
 */
function splitIntoSentences(text: string): string[] {
  // Split on '.', '!', '?' followed by whitespace, preserving punctuation
  const raw = text.split(/(?<=[.!?])\s+/)
  return raw.map((s) => s.trim()).filter((s) => s.length > 0)
}

/**
 * Extracts a sliding overlap prefix from the tail of a text string,
 * snapping backward to the nearest word boundary.
 */
function getOverlapPrefix(text: string, overlapSize: number): string {
  if (overlapSize <= 0 || text.length <= overlapSize) {
    return ''
  }

  const slice = text.slice(-overlapSize)
  // Find first whitespace to avoid cutting a word in half
  const firstSpace = slice.indexOf(' ')
  if (firstSpace !== -1 && firstSpace < slice.length - 1) {
    return slice.slice(firstSpace + 1).trim()
  }

  return slice.trim()
}

/**
 * Estimates token count from character count (~4 characters per token).
 */
function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4))
}

/**
 * Recursively chunks text sections into semantic retrieval units.
 */
export function chunkDocument(
  document: ParsedDocument,
  config: ChunkingConfig = {},
): TextChunk[] {
  const targetSize = config.targetChunkSize ?? DEFAULT_TARGET_SIZE
  const maxSize = config.maxChunkSize ?? DEFAULT_MAX_SIZE
  const overlapSize = config.overlapSize ?? DEFAULT_OVERLAP_SIZE
  const prependHeading = config.prependHeading ?? true

  const chunks: TextChunk[] = []
  let globalChunkIndex = 0

  for (const section of document.sections) {
    const sectionChunks = chunkSection(section, {
      targetSize,
      maxSize,
      overlapSize,
      prependHeading,
      startIndex: globalChunkIndex,
    })

    chunks.push(...sectionChunks)
    globalChunkIndex += sectionChunks.length
  }

  return chunks
}

interface SectionChunkOptions {
  targetSize: number
  maxSize: number
  overlapSize: number
  prependHeading: boolean
  startIndex: number
}

/**
 * Chunks an individual section along paragraph and sentence boundaries.
 */
export function chunkSection(
  section: ParsedSection,
  options: SectionChunkOptions,
): TextChunk[] {
  const { targetSize, maxSize, overlapSize, prependHeading, startIndex } = options
  const chunks: TextChunk[] = []

  const headingPrefix =
    prependHeading && section.heading ? `[Section: ${section.heading}]\n\n` : ''
  const availableTarget = targetSize - headingPrefix.length
  const availableMax = maxSize - headingPrefix.length

  // Split section into paragraphs
  const paragraphs = section.content.split(/\r?\n\s*\r?\n/).map((p) => p.trim()).filter(Boolean)
  if (paragraphs.length === 0) {
    return []
  }

  let currentBuffer: string[] = []
  let currentLength = 0
  let overlapCarryover = ''

  const emitChunk = () => {
    if (currentBuffer.length === 0) return

    let bodyText = currentBuffer.join(' ')
    if (overlapCarryover && !bodyText.startsWith(overlapCarryover)) {
      bodyText = `${overlapCarryover} ${bodyText}`
    }

    const fullContent = `${headingPrefix}${bodyText}`.trim()
    chunks.push({
      chunkIndex: startIndex + chunks.length,
      content: fullContent,
      pageNumber: section.pageNumber,
      sectionHeading: section.heading,
      tokenCount: estimateTokens(fullContent),
      characterCount: fullContent.length,
    })

    // Capture overlap from current chunk body
    overlapCarryover = getOverlapPrefix(bodyText, overlapSize)
    currentBuffer = []
    currentLength = overlapCarryover.length
  }

  for (const paragraph of paragraphs) {
    // If paragraph fits comfortably in current buffer, add it
    if (currentLength + paragraph.length + 1 <= availableTarget) {
      currentBuffer.push(paragraph)
      currentLength += paragraph.length + 1
      continue
    }

    // Paragraph doesn't fit, break it into sentences
    const sentences = splitIntoSentences(paragraph)

    for (const sentence of sentences) {
      if (currentLength + sentence.length + 1 <= availableTarget) {
        currentBuffer.push(sentence)
        currentLength += sentence.length + 1
      } else if (currentBuffer.length > 0 && currentLength + sentence.length + 1 <= availableMax) {
        // Can fit within max limit without breaking sentence
        currentBuffer.push(sentence)
        currentLength += sentence.length + 1
        emitChunk()
      } else {
        // Flush buffer and start new chunk
        if (currentBuffer.length > 0) {
          emitChunk()
        }

        // Handle single sentence larger than max limit (word-wrap)
        if (sentence.length > availableMax) {
          const words = sentence.split(/\s+/)
          let wordBuffer: string[] = []
          let wordLength = 0

          for (const word of words) {
            if (wordLength + word.length + 1 > availableTarget && wordBuffer.length > 0) {
              currentBuffer = [...wordBuffer]
              emitChunk()
              wordBuffer = [word]
              wordLength = word.length
            } else {
              wordBuffer.push(word)
              wordLength += word.length + 1
            }
          }

          if (wordBuffer.length > 0) {
            currentBuffer = [...wordBuffer]
            currentLength = wordLength
          }
        } else {
          currentBuffer.push(sentence)
          currentLength += sentence.length + 1
        }
      }
    }
  }

  // Flush remaining buffer
  if (currentBuffer.length > 0) {
    emitChunk()
  }

  return chunks
}

