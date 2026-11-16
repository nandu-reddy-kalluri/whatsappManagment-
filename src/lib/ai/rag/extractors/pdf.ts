// ============================================================
// PDF Text Extractor — Pure TypeScript & Node.js Native
// Phase 5 — Knowledge Base & RAG Foundations
//
// Extracts text, page numbers, and structural sections from PDF documents
// using native Node.js zlib decompression and PDF stream syntax parsing
// without requiring external C++ or canvas dependencies.
// ============================================================

import { createHash } from 'node:crypto'
import { inflateRawSync, inflateSync } from 'node:zlib'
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
const PDF_MAGIC = Buffer.from('%PDF-')

/**
 * Decodes literal PDF text string bytes with octal escapes and standard escape characters.
 */
function decodePdfLiteralString(raw: string): string {
  let result = ''
  let i = 0
  const len = raw.length

  while (i < len) {
    const ch = raw[i]
    if (ch === '\\' && i + 1 < len) {
      const next = raw[i + 1]
      if (next >= '0' && next <= '7') {
        // Octal escape \ooo (up to 3 octal digits)
        let octalStr = next
        i += 2
        while (i < len && octalStr.length < 3 && raw[i] >= '0' && raw[i] <= '7') {
          octalStr += raw[i]
          i++
        }
        result += String.fromCharCode(parseInt(octalStr, 8))
        continue
      }

      switch (next) {
        case 'n':
          result += '\n'
          break
        case 'r':
          result += '\r'
          break
        case 't':
          result += '\t'
          break
        case 'b':
          result += '\b'
          break
        case 'f':
          result += '\f'
          break
        case '(':
        case ')':
        case '\\':
          result += next
          break
        default:
          result += next
          break
      }
      i += 2
    } else {
      result += ch
      i++
    }
  }

  // Handle potential UTF-16BE byte order mark in literal strings
  if (result.startsWith('\xFE\xFF')) {
    let utf16 = ''
    for (let j = 2; j < result.length - 1; j += 2) {
      const code = (result.charCodeAt(j) << 8) | result.charCodeAt(j + 1)
      utf16 += String.fromCharCode(code)
    }
    return utf16
  }

  return result
}

/**
 * Decodes hex string representations like <00480065006C006C006F>
 */
function decodePdfHexString(hex: string): string {
  const cleanHex = hex.replace(/\s+/g, '')
  if (cleanHex.length % 2 !== 0) {
    return ''
  }
  const bytes = Buffer.from(cleanHex, 'hex')
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let utf16 = ''
    for (let j = 2; j < bytes.length - 1; j += 2) {
      const code = (bytes[j] << 8) | bytes[j + 1]
      utf16 += String.fromCharCode(code)
    }
    return utf16
  }
  return bytes.toString('utf-8')
}

/**
 * Extracts plain text from a decompressed PDF content stream.
 */
function extractTextFromContentStream(streamContent: string): string {
  const pieces: string[] = []

  // Match text objects between BT and ET
  const btRegex = /\bBT\b([\s\S]*?)\bET\b/g
  let btMatch: RegExpExecArray | null

  while ((btMatch = btRegex.exec(streamContent)) !== null) {
    const block = btMatch[1]

    // 1. Array TJ operator: [ (Hello ) -100 (World) ] TJ or [ <0048> -20 <0065> ] TJ
    const tjArrayRegex = /\[([\s\S]*?)\]\s*TJ/g
    let tjArrayMatch: RegExpExecArray | null

    while ((tjArrayMatch = tjArrayRegex.exec(block)) !== null) {
      const arrayInner = tjArrayMatch[1]
      const itemRegex = /\((?:[^()\\]|\\.)*\)|<[0-9a-fA-F\s]+>/g
      let itemMatch: RegExpExecArray | null
      let line = ''

      while ((itemMatch = itemRegex.exec(arrayInner)) !== null) {
        const token = itemMatch[0]
        if (token.startsWith('(') && token.endsWith(')')) {
          line += decodePdfLiteralString(token.slice(1, -1))
        } else if (token.startsWith('<') && token.endsWith('>')) {
          line += decodePdfHexString(token.slice(1, -1))
        }
      }

      if (line.trim().length > 0) {
        pieces.push(line.trim())
      }
    }

    // 2. Simple Tj operator: (Hello World) Tj
    const tjSimpleRegex = /\(((?:[^()\\]|\\.)*)\)\s*Tj/g
    let tjSimpleMatch: RegExpExecArray | null

    while ((tjSimpleMatch = tjSimpleRegex.exec(block)) !== null) {
      const decoded = decodePdfLiteralString(tjSimpleMatch[1])
      if (decoded.trim().length > 0) {
        pieces.push(decoded.trim())
      }
    }

    // 3. Hex string Tj operator: <48656C6C6F> Tj
    const tjHexRegex = /<([0-9a-fA-F\s]+)>\s*Tj/g
    let tjHexMatch: RegExpExecArray | null

    while ((tjHexMatch = tjHexRegex.exec(block)) !== null) {
      const decoded = decodePdfHexString(tjHexMatch[1])
      if (decoded.trim().length > 0) {
        pieces.push(decoded.trim())
      }
    }

    // 4. Single-quote operator ' (move to next line and show text)
    const quoteRegex = /\(((?:[^()\\]|\\.)*)\)\s*'/g
    let quoteMatch: RegExpExecArray | null

    while ((quoteMatch = quoteRegex.exec(block)) !== null) {
      const decoded = decodePdfLiteralString(quoteMatch[1])
      if (decoded.trim().length > 0) {
        pieces.push(decoded.trim())
      }
    }
  }

  return pieces.join(' ')
}

/**
 * Extracts and decompresses all stream contents from raw PDF buffer.
 */
function extractDecompressedStreams(buffer: Buffer): Array<{ streamIndex: number; text: string }> {
  const binaryStr = buffer.toString('binary')
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g
  let match: RegExpExecArray | null
  const results: Array<{ streamIndex: number; text: string }> = []
  let streamIndex = 0

  while ((match = streamRegex.exec(binaryStr)) !== null) {
    streamIndex++
    const streamStart = match.index + match[0].indexOf('\n') + 1
    const streamEnd = match.index + match[0].lastIndexOf('\nendstream')
    const rawStreamBytes = buffer.subarray(streamStart, streamEnd)

    // Check pre-stream dictionary for /Filter
    const dictSlice = binaryStr.substring(Math.max(0, match.index - 500), match.index)
    const isFlate = dictSlice.includes('/FlateDecode')

    let decompressed: Buffer | null = null

    if (isFlate) {
      try {
        decompressed = inflateSync(rawStreamBytes)
      } catch {
        try {
          decompressed = inflateRawSync(rawStreamBytes)
        } catch {
          // Stream might be uncompressed or corrupt, fallback to raw
          decompressed = rawStreamBytes
        }
      }
    } else {
      decompressed = rawStreamBytes
    }

    if (decompressed && decompressed.length > 0) {
      // Decompression bomb check: limit single stream text to 10MB
      if (decompressed.length > 10 * 1024 * 1024) {
        throw new ExtractionError(
          'Decompression ratio exceeded safety limits for PDF stream',
          'DECOMPRESSION_BOMB',
        )
      }
      const streamText = extractTextFromContentStream(decompressed.toString('binary'))
      if (streamText.length > 0) {
        results.push({ streamIndex, text: streamText })
      }
    }
  }

  return results
}

/**
 * Pure TypeScript PDF Extractor.
 * Parses PDF buffers, resolves text objects, and structures sections by pages.
 */
export async function extractPdf(
  buffer: Buffer,
  options: ExtractorOptions = {},
): Promise<ParsedDocument> {
  const maxSizeBytes = options.maxSizeBytes ?? DEFAULT_MAX_SIZE

  if (buffer.length > maxSizeBytes) {
    throw new FileTooLargeError(buffer.length, maxSizeBytes)
  }

  if (options.signal?.aborted) {
    throw new ExtractionError('PDF extraction aborted by timeout or client', 'TIMEOUT')
  }

  // Magic bytes check
  if (buffer.length < 5 || !buffer.subarray(0, 5).equals(PDF_MAGIC)) {
    throw new CorruptFileError('File lacks standard PDF header (%PDF-)')
  }

  const binaryStr = buffer.toString('binary')

  // Find page count hint from /Count in /Pages dictionary or count /Type /Page
  let pageCount = 1
  const pagesCountMatch = binaryStr.match(/\/Type\s*\/Pages[\s\S]*?\/Count\s+(\d+)/)
  if (pagesCountMatch) {
    pageCount = Math.max(1, parseInt(pagesCountMatch[1], 10))
  } else {
    const pageMatches = binaryStr.match(/\/Type\s*\/Page\b/g)
    if (pageMatches) {
      pageCount = Math.max(1, pageMatches.length)
    }
  }

  // Extract text from all content streams
  const streams = extractDecompressedStreams(buffer)

  if (streams.length === 0) {
    // Check if there is plain ASCII text in the document
    const fallbackTextMatch = binaryStr.match(/\((?:[^()\\]|\\.)*\)\s*Tj/g)
    if (fallbackTextMatch && fallbackTextMatch.length > 0) {
      const fallbackPieces = fallbackTextMatch.map((m) =>
        decodePdfLiteralString(m.replace(/^\(/, '').replace(/\)\s*Tj$/, '')),
      )
      const joined = fallbackPieces.join(' ').trim()
      if (joined.length > 0) {
        const hash = createHash('sha256').update(joined).digest('hex')
        return {
          text: joined,
          sections: [
            {
              sectionIndex: 0,
              content: joined,
              pageNumber: 1,
            },
          ],
          metadata: {
            title: options.filename,
            format: 'pdf',
            byteSize: buffer.length,
            totalWords: joined.split(/\s+/).filter(Boolean).length,
            pageCount: 1,
            contentHash: hash,
          },
        }
      }
    }

    throw new ExtractionError(
      'No extractable text found in PDF document (may be scanned image or encrypted)',
      'EMPTY_DOCUMENT',
    )
  }

  // Distribute streams across pages
  const sections: ParsedSection[] = []
  const streamsPerPage = Math.max(1, Math.ceil(streams.length / pageCount))

  let currentPage = 1
  let currentAccumulator: string[] = []

  for (let i = 0; i < streams.length; i++) {
    currentAccumulator.push(streams[i].text)

    const isPageEnd = (i + 1) % streamsPerPage === 0 || i === streams.length - 1
    if (isPageEnd) {
      const pageText = currentAccumulator.join('\n\n').trim()
      if (pageText.length > 0) {
        sections.push({
          sectionIndex: sections.length,
          content: pageText,
          pageNumber: currentPage,
          heading: `Page ${currentPage}`,
        })
      }
      currentPage++
      currentAccumulator = []
    }
  }

  const fullText = sections.map((s) => s.content).join('\n\n')
  const contentHash = createHash('sha256').update(fullText).digest('hex')
  const totalWords = fullText.split(/\s+/).filter(Boolean).length

  return {
    text: fullText,
    sections,
    metadata: {
      title: options.filename,
      format: 'pdf',
      byteSize: buffer.length,
      totalWords,
      pageCount: sections.length || 1,
      contentHash,
    },
  }
}
