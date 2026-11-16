// ============================================================
// Multi-Format Ingestion Pipeline — Extractor Types & Interfaces
// Phase 5 — Knowledge Base & RAG Foundations
// ============================================================

export type SupportedDocumentFormat = 'pdf' | 'docx' | 'csv' | 'txt' | 'markdown'

export type SupportedMimeType =
  | 'application/pdf'
  | 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  | 'text/csv'
  | 'text/comma-separated-values'
  | 'text/plain'
  | 'text/markdown'
  | 'text/x-markdown'

export interface ParsedSection {
  /** Section index within document (0-based) */
  sectionIndex: number
  /** Hierarchical heading text if detected (e.g. "Section 2: Pricing") */
  heading?: string
  /** Heading depth level (1 for H1, 2 for H2, etc.) */
  level?: number
  /** Text content of the section */
  content: string
  /** 1-based page number (specifically for PDF documents) */
  pageNumber?: number
}

export interface ExtractorMetadata {
  /** Document title if extracted from metadata/headers */
  title?: string
  /** Detected format */
  format: SupportedDocumentFormat
  /** File size in bytes */
  byteSize: number
  /** Word count in extracted text */
  totalWords: number
  /** Page count (for paginated documents such as PDF) */
  pageCount?: number
  /** SHA-256 hash of extracted clean text for change detection */
  contentHash: string
}

export interface ParsedDocument {
  /** Full normalized concatenated text */
  text: string
  /** Structured sections preserving document hierarchy and page attribution */
  sections: ParsedSection[]
  /** Extraction metadata */
  metadata: ExtractorMetadata
}

export interface ExtractorOptions {
  /** Maximum allowable file size in bytes (default: 15MB) */
  maxSizeBytes?: number
  /** Optional original filename to help resolve format or title */
  filename?: string
  /** Abort signal for execution timeouts */
  signal?: AbortSignal
}

// ------------------------------------------------------------
// Extractor Error Hierarchy
// ------------------------------------------------------------

export class ExtractionError extends Error {
  constructor(
    message: string,
    public readonly code:
      | 'FILE_TOO_LARGE'
      | 'UNSUPPORTED_FORMAT'
      | 'CORRUPT_FILE'
      | 'DECOMPRESSION_BOMB'
      | 'TIMEOUT'
      | 'EMPTY_DOCUMENT'
      | 'PARSE_FAILED',
    public readonly details?: unknown,
  ) {
    super(message)
    this.name = 'ExtractionError'
  }
}

export class FileTooLargeError extends ExtractionError {
  constructor(size: number, limit: number) {
    super(
      `File size (${(size / 1024 / 1024).toFixed(2)} MB) exceeds maximum permitted limit of ${(limit / 1024 / 1024).toFixed(2)} MB`,
      'FILE_TOO_LARGE',
      { size, limit },
    )
    this.name = 'FileTooLargeError'
  }
}

export class UnsupportedFormatError extends ExtractionError {
  constructor(formatOrMime: string) {
    super(`Unsupported document format or MIME type: ${formatOrMime}`, 'UNSUPPORTED_FORMAT', {
      formatOrMime,
    })
    this.name = 'UnsupportedFormatError'
  }
}

export class CorruptFileError extends ExtractionError {
  constructor(message: string, details?: unknown) {
    super(message, 'CORRUPT_FILE', details)
    this.name = 'CorruptFileError'
  }
}

