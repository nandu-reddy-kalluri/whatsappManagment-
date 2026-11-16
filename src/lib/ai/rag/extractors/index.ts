// ============================================================
// Multi-Format Ingestion Pipeline — Master Extractor Index
// Phase 5 — Knowledge Base & RAG Foundations
//
// Automatically detects document format from binary magic numbers,
// file extensions, and MIME types, dispatching to dedicated extractors.
// ============================================================

import type {
  ExtractorOptions,
  ParsedDocument,
  SupportedDocumentFormat,
} from './types'
import {
  UnsupportedFormatError,
} from './types'
import { extractPdf } from './pdf'
import { extractDocx } from './docx'
import { extractCsv } from './csv'
import { extractMarkdown } from './markdown'
import { extractText } from './text'

export * from './types'
export { extractPdf } from './pdf'
export { extractDocx } from './docx'
export { extractCsv, parseCsvRows, defangCsvCell } from './csv'
export { extractMarkdown } from './markdown'
export { extractText } from './text'

const PDF_MAGIC = Buffer.from('%PDF-')
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04])

/**
 * Resolves document format from file signature, extension, and optional MIME type.
 */
export function detectDocumentFormat(
  buffer: Buffer,
  filename?: string,
  mimeType?: string,
): SupportedDocumentFormat {
  // 1. Magic byte checks
  if (buffer.length >= 5 && buffer.subarray(0, 5).equals(PDF_MAGIC)) {
    return 'pdf'
  }

  if (buffer.length >= 4 && buffer.subarray(0, 4).equals(ZIP_MAGIC)) {
    if (
      filename?.toLowerCase().endsWith('.docx') ||
      mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    ) {
      return 'docx'
    }
  }

  // 2. Extension checks
  const ext = filename?.toLowerCase().split('.').pop()
  if (ext === 'pdf') return 'pdf'
  if (ext === 'docx') return 'docx'
  if (ext === 'csv') return 'csv'
  if (ext === 'md' || ext === 'markdown') return 'markdown'
  if (ext === 'txt') return 'txt'

  // 3. MIME type checks
  if (mimeType) {
    const cleanMime = mimeType.toLowerCase().split(';')[0].trim()
    switch (cleanMime) {
      case 'application/pdf':
        return 'pdf'
      case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
        return 'docx'
      case 'text/csv':
      case 'text/comma-separated-values':
        return 'csv'
      case 'text/markdown':
      case 'text/x-markdown':
        return 'markdown'
      case 'text/plain':
        return 'txt'
    }
  }

  throw new UnsupportedFormatError(
    `Unable to determine document format for file "${filename ?? 'unknown'}" (MIME: "${mimeType ?? 'unknown'}")`,
  )
}

/**
 * Universal text extraction entrypoint.
 * Automatically detects format and runs the appropriate extractor.
 */
export async function extractDocument(
  buffer: Buffer,
  options: ExtractorOptions = {},
  mimeType?: string,
): Promise<ParsedDocument> {
  const format = detectDocumentFormat(buffer, options.filename, mimeType)

  switch (format) {
    case 'pdf':
      return await extractPdf(buffer, options)
    case 'docx':
      return await extractDocx(buffer, options)
    case 'csv':
      return await extractCsv(buffer, options)
    case 'markdown':
      return await extractMarkdown(buffer, options)
    case 'txt':
      return await extractText(buffer, options)
    default:
      throw new UnsupportedFormatError(format)
  }
}
