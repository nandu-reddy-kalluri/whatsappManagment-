// ============================================================
// DOCX Text Extractor — Pure TypeScript & Node.js Native
// Phase 5 — Knowledge Base & RAG Foundations
//
// Extracts text, headings, and tables from Microsoft Word (.docx) files
// by unpacking OpenXML word/document.xml via native zlib deflate decompression.
// Zero external binaries, zero native dependencies.
// ============================================================

import { createHash } from 'node:crypto'
import { inflateRawSync } from 'node:zlib'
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
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]) // PK\x03\x04
const EOCD_MAGIC = 0x06054b50 // PK\x05\x06
const CD_FILE_MAGIC = 0x02014b50 // PK\x01\x02
const LOCAL_FILE_MAGIC = 0x04034b50 // PK\x03\x04

interface ZipEntry {
  filename: string
  compressionMethod: number
  compressedSize: number
  uncompressedSize: number
  localHeaderOffset: number
}

/**
 * Parses central directory of a ZIP archive to find word/document.xml
 */
function findZipEntry(buffer: Buffer, targetFilename: string): ZipEntry | null {
  // Search backward for EOCD marker
  let eocdOffset = -1
  const minEocdSearch = Math.max(0, buffer.length - 65557) // 65535 max comment len + 22 byte EOCD
  for (let i = buffer.length - 22; i >= minEocdSearch; i--) {
    if (buffer.readUInt32LE(i) === EOCD_MAGIC) {
      eocdOffset = i
      break
    }
  }

  if (eocdOffset === -1) {
    return null
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10)
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16)

  let cursor = cdOffset
  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > buffer.length) break
    const magic = buffer.readUInt32LE(cursor)
    if (magic !== CD_FILE_MAGIC) break

    const compressionMethod = buffer.readUInt16LE(cursor + 10)
    const compressedSize = buffer.readUInt32LE(cursor + 20)
    const uncompressedSize = buffer.readUInt32LE(cursor + 24)
    const filenameLen = buffer.readUInt16LE(cursor + 28)
    const extraLen = buffer.readUInt16LE(cursor + 30)
    const commentLen = buffer.readUInt16LE(cursor + 32)
    const localHeaderOffset = buffer.readUInt32LE(cursor + 42)

    const filename = buffer.toString('utf-8', cursor + 46, cursor + 46 + filenameLen)
    cursor += 46 + filenameLen + extraLen + commentLen

    if (filename.toLowerCase() === targetFilename.toLowerCase()) {
      return {
        filename,
        compressionMethod,
        compressedSize,
        uncompressedSize,
        localHeaderOffset,
      }
    }
  }

  return null
}

/**
 * Extracts and decompresses a specific file from the ZIP archive
 */
function extractZipEntryData(buffer: Buffer, entry: ZipEntry): Buffer {
  const headerOffset = entry.localHeaderOffset
  if (headerOffset + 30 > buffer.length) {
    throw new CorruptFileError('Corrupt DOCX archive: invalid local file header offset')
  }

  const magic = buffer.readUInt32LE(headerOffset)
  if (magic !== LOCAL_FILE_MAGIC) {
    throw new CorruptFileError('Corrupt DOCX archive: invalid local file magic signature')
  }

  const filenameLen = buffer.readUInt16LE(headerOffset + 26)
  const extraLen = buffer.readUInt16LE(headerOffset + 28)
  const dataStart = headerOffset + 30 + filenameLen + extraLen
  const dataEnd = dataStart + entry.compressedSize

  if (dataEnd > buffer.length) {
    throw new CorruptFileError('Corrupt DOCX archive: truncated entry data')
  }

  // Decompression bomb defense
  if (entry.uncompressedSize > 50 * 1024 * 1024) {
    throw new ExtractionError(
      'DOCX uncompressed size exceeds 50MB safety limit',
      'DECOMPRESSION_BOMB',
    )
  }

  if (entry.compressedSize > 0 && entry.uncompressedSize / entry.compressedSize > 40) {
    throw new ExtractionError(
      'Decompression ratio exceeded safety limits for DOCX archive',
      'DECOMPRESSION_BOMB',
    )
  }

  const rawBytes = buffer.subarray(dataStart, dataEnd)

  if (entry.compressionMethod === 0) {
    // Uncompressed / Stored
    return rawBytes
  } else if (entry.compressionMethod === 8) {
    // Deflated
    try {
      return inflateRawSync(rawBytes)
    } catch (err) {
      throw new CorruptFileError('Failed to decompress DOCX document body', err)
    }
  } else {
    throw new ExtractionError(
      `Unsupported ZIP compression method in DOCX: ${entry.compressionMethod}`,
      'UNSUPPORTED_FORMAT',
    )
  }
}

/**
 * Decodes XML entities in extracted text strings
 */
function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(parseInt(code, 10)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
}

/**
 * Parses word/document.xml to extract structured paragraphs, headings, and tables
 */
function parseOpenXmlDocument(xmlContent: string): ParsedSection[] {
  const sections: ParsedSection[] = []

  // Track active heading hierarchy
  let currentHeading: string | undefined = undefined
  let currentLevel: number | undefined = undefined
  let currentParagraphs: string[] = []

  // Extract all paragraphs (<w:p>...</w:p>) and tables (<w:tbl>...</w:tbl>)
  const blockRegex = /<w:(p|tbl)\b[\s\S]*?<\/w:\1>/g
  let blockMatch: RegExpExecArray | null

  while ((blockMatch = blockRegex.exec(xmlContent)) !== null) {
    const blockType = blockMatch[1]
    const blockXml = blockMatch[0]

    if (blockType === 'p') {
      // Check if this paragraph is a heading
      const styleMatch = blockXml.match(/<w:pStyle\s+[^>]*w:val="([^"]+)"/)
      let headingDetected = false
      let levelDetected = 1

      if (styleMatch) {
        const styleVal = styleMatch[1].toLowerCase()
        const headingMatch = styleVal.match(/^(?:heading|header|h)(\d+)$/)
        if (headingMatch) {
          headingDetected = true
          levelDetected = parseInt(headingMatch[1], 10)
        } else if (styleVal.includes('title')) {
          headingDetected = true
          levelDetected = 1
        }
      }

      // Extract all text runs (<w:t>...</w:t>)
      const tRegex = /<w:t(?:\s+[^>]*)?>([\s\S]*?)<\/w:t>/g
      let tMatch: RegExpExecArray | null
      const runTexts: string[] = []

      while ((tMatch = tRegex.exec(blockXml)) !== null) {
        runTexts.push(decodeXmlEntities(tMatch[1]))
      }

      const paragraphText = runTexts.join('').trim()
      if (paragraphText.length === 0) {
        continue
      }

      if (headingDetected) {
        // Flush previous section
        if (currentParagraphs.length > 0) {
          sections.push({
            sectionIndex: sections.length,
            heading: currentHeading,
            level: currentLevel,
            content: currentParagraphs.join('\n\n'),
          })
          currentParagraphs = []
        }
        currentHeading = paragraphText
        currentLevel = levelDetected
      } else {
        currentParagraphs.push(paragraphText)
      }
    } else if (blockType === 'tbl') {
      // Table parsing: format rows as markdown or pipe-delimited text
      const trRegex = /<w:tr\b[\s\S]*?<\/w:tr>/g
      let trMatch: RegExpExecArray | null
      const rows: string[] = []

      while ((trMatch = trRegex.exec(blockXml)) !== null) {
        const trXml = trMatch[0]
        const tcRegex = /<w:tc\b[\s\S]*?<\/w:tc>/g
        let tcMatch: RegExpExecArray | null
        const cells: string[] = []

        while ((tcMatch = tcRegex.exec(trXml)) !== null) {
          const tcXml = tcMatch[0]
          const tRegex = /<w:t(?:\s+[^>]*)?>([\s\S]*?)<\/w:t>/g
          let tMatch: RegExpExecArray | null
          const cellTexts: string[] = []

          while ((tMatch = tRegex.exec(tcXml)) !== null) {
            cellTexts.push(decodeXmlEntities(tMatch[1]))
          }
          cells.push(cellTexts.join('').trim())
        }

        if (cells.length > 0) {
          rows.push('| ' + cells.join(' | ') + ' |')
        }
      }

      if (rows.length > 0) {
        currentParagraphs.push(rows.join('\n'))
      }
    }
  }

  // Flush remaining paragraphs
  if (currentParagraphs.length > 0) {
    sections.push({
      sectionIndex: sections.length,
      heading: currentHeading,
      level: currentLevel,
      content: currentParagraphs.join('\n\n'),
    })
  }

  return sections
}

/**
 * Pure TypeScript DOCX Extractor.
 * Parses OpenXML word/document.xml to extract hierarchical text and tables.
 */
export async function extractDocx(
  buffer: Buffer,
  options: ExtractorOptions = {},
): Promise<ParsedDocument> {
  const maxSizeBytes = options.maxSizeBytes ?? DEFAULT_MAX_SIZE

  if (buffer.length > maxSizeBytes) {
    throw new FileTooLargeError(buffer.length, maxSizeBytes)
  }

  if (options.signal?.aborted) {
    throw new ExtractionError('DOCX extraction aborted by timeout or client', 'TIMEOUT')
  }

  // Magic bytes check (ZIP format)
  if (buffer.length < 4 || !buffer.subarray(0, 4).equals(ZIP_MAGIC)) {
    throw new CorruptFileError('File lacks standard DOCX/ZIP signature (PK\\x03\\x04)')
  }

  // Locate word/document.xml
  const docEntry = findZipEntry(buffer, 'word/document.xml')
  if (!docEntry) {
    throw new CorruptFileError('DOCX is missing standard word/document.xml package component')
  }

  // Extract and decompress XML
  const xmlBuffer = extractZipEntryData(buffer, docEntry)
  const xmlContent = xmlBuffer.toString('utf-8')

  const sections = parseOpenXmlDocument(xmlContent)

  if (sections.length === 0) {
    throw new ExtractionError('No extractable text found in DOCX document', 'EMPTY_DOCUMENT')
  }

  const fullText = sections
    .map((s) => (s.heading ? `# ${s.heading}\n\n${s.content}` : s.content))
    .join('\n\n')

  const contentHash = createHash('sha256').update(fullText).digest('hex')
  const totalWords = fullText.split(/\s+/).filter(Boolean).length

  return {
    text: fullText,
    sections,
    metadata: {
      title: options.filename,
      format: 'docx',
      byteSize: buffer.length,
      totalWords,
      contentHash,
    },
  }
}

