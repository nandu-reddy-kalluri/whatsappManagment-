// ============================================================
// CSV Text Extractor — RFC 4180 with Key-Value Contextualization
// Phase 5 — Knowledge Base & RAG Foundations
//
// Converts tabular CSV files into semantic key-value textual records
// and sanitizes formula injection vectors (=, +, -, @).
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
const ROWS_PER_SECTION = 50

/**
 * Sanitizes spreadsheet formula injection prefixes (=, +, -, @)
 */
export function defangCsvCell(cell: string): string {
  const trimmed = cell.trim()
  if (
    trimmed.startsWith('=') ||
    trimmed.startsWith('+') ||
    trimmed.startsWith('-') ||
    trimmed.startsWith('@')
  ) {
    return `'${cell}`
  }
  return cell
}

/**
 * RFC 4180 compliant CSV parser supporting quoted strings with commas and newlines.
 */
export function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = []
  let currentRow: string[] = []
  let currentField = ''
  let inQuotes = false

  // Strip optional UTF-8 Byte Order Mark
  const cleanText = csvText.startsWith('\uFEFF') ? csvText.slice(1) : csvText
  const len = cleanText.length

  for (let i = 0; i < len; i++) {
    const ch = cleanText[i]

    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < len && cleanText[i + 1] === '"') {
          // Escaped quote ""
          currentField += '"'
          i++
        } else {
          // End quote
          inQuotes = false
        }
      } else {
        currentField += ch
      }
    } else {
      if (ch === '"') {
        inQuotes = true
      } else if (ch === ',') {
        currentRow.push(defangCsvCell(currentField))
        currentField = ''
      } else if (ch === '\r') {
        // Handle CRLF or standalone CR
        if (i + 1 < len && cleanText[i + 1] === '\n') {
          i++
        }
        currentRow.push(defangCsvCell(currentField))
        currentField = ''
        if (currentRow.some((f) => f.trim().length > 0)) {
          rows.push(currentRow)
        }
        currentRow = []
      } else if (ch === '\n') {
        currentRow.push(defangCsvCell(currentField))
        currentField = ''
        if (currentRow.some((f) => f.trim().length > 0)) {
          rows.push(currentRow)
        }
        currentRow = []
      } else {
        currentField += ch
      }
    }
  }

  // Final field and row
  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(defangCsvCell(currentField))
    if (currentRow.some((f) => f.trim().length > 0)) {
      rows.push(currentRow)
    }
  }

  return rows
}

/**
 * Pure TypeScript CSV Extractor.
 * Converts CSV rows into contextual key-value records for RAG embedding.
 */
export async function extractCsv(
  buffer: Buffer,
  options: ExtractorOptions = {},
): Promise<ParsedDocument> {
  const maxSizeBytes = options.maxSizeBytes ?? DEFAULT_MAX_SIZE

  if (buffer.length > maxSizeBytes) {
    throw new FileTooLargeError(buffer.length, maxSizeBytes)
  }

  if (options.signal?.aborted) {
    throw new ExtractionError('CSV extraction aborted by timeout or client', 'TIMEOUT')
  }

  const csvText = buffer.toString('utf-8')
  const rows = parseCsvRows(csvText)

  if (rows.length === 0) {
    throw new ExtractionError('CSV file contains no readable rows', 'EMPTY_DOCUMENT')
  }

  // First non-empty row is treated as headers
  const headers = rows[0].map((h, i) => h.trim() || `Column_${i + 1}`)
  const dataRows = rows.slice(1)

  if (dataRows.length === 0) {
    throw new ExtractionError('CSV file contains headers but no data records', 'EMPTY_DOCUMENT')
  }

  // Convert rows into contextual textual records:
  // "Record 1: [Header1: Value1, Header2: Value2, ...]"
  const formattedRecords: string[] = []
  for (let i = 0; i < dataRows.length; i++) {
    const row = dataRows[i]
    const fields: string[] = []
    for (let j = 0; j < headers.length; j++) {
      const header = headers[j]
      const val = (row[j] ?? '').trim()
      if (val.length > 0) {
        fields.push(`${header}: ${val}`)
      }
    }
    if (fields.length > 0) {
      formattedRecords.push(`Record ${i + 1}: [${fields.join(', ')}]`)
    }
  }

  if (formattedRecords.length === 0) {
    throw new ExtractionError('No extractable data found in CSV records', 'EMPTY_DOCUMENT')
  }

  // Group records into sections of ROWS_PER_SECTION
  const sections: ParsedSection[] = []
  for (let i = 0; i < formattedRecords.length; i += ROWS_PER_SECTION) {
    const chunkRecords = formattedRecords.slice(i, i + ROWS_PER_SECTION)
    const startRecord = i + 1
    const endRecord = Math.min(i + ROWS_PER_SECTION, formattedRecords.length)
    sections.push({
      sectionIndex: sections.length,
      heading: `Records ${startRecord}-${endRecord}`,
      level: 2,
      content: chunkRecords.join('\n'),
    })
  }

  const fullText = sections.map((s) => `## ${s.heading}\n\n${s.content}`).join('\n\n')
  const contentHash = createHash('sha256').update(fullText).digest('hex')
  const totalWords = fullText.split(/\s+/).filter(Boolean).length

  return {
    text: fullText,
    sections,
    metadata: {
      title: options.filename,
      format: 'csv',
      byteSize: buffer.length,
      totalWords,
      contentHash,
    },
  }
}

