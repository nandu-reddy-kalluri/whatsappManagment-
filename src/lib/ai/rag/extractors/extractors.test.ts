import { describe, it, expect } from 'vitest'
import { deflateRawSync, deflateSync } from 'node:zlib'
import {
  extractDocument,
  detectDocumentFormat,
  extractPdf,
  extractDocx,
  extractCsv,
  extractMarkdown,
  extractText,
  parseCsvRows,
  defangCsvCell,
  FileTooLargeError,
  CorruptFileError,
  UnsupportedFormatError,
} from './index'

describe('Document Format Detection', () => {
  it('detects PDF from magic bytes %PDF-', () => {
    const buf = Buffer.from('%PDF-1.4 header text')
    expect(detectDocumentFormat(buf)).toBe('pdf')
  })

  it('detects DOCX from ZIP magic bytes and .docx filename', () => {
    const buf = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00])
    expect(detectDocumentFormat(buf, 'report.docx')).toBe('docx')
  })

  it('detects CSV, Markdown, and TXT by filename and MIME', () => {
    const buf = Buffer.from('hello world')
    expect(detectDocumentFormat(buf, 'data.csv')).toBe('csv')
    expect(detectDocumentFormat(buf, 'doc.md')).toBe('markdown')
    expect(detectDocumentFormat(buf, 'notes.txt')).toBe('txt')
    expect(detectDocumentFormat(buf, undefined, 'text/csv')).toBe('csv')
    expect(detectDocumentFormat(buf, undefined, 'text/markdown')).toBe('markdown')
  })

  it('throws UnsupportedFormatError for unknown file types', () => {
    const buf = Buffer.from([0x00, 0x01, 0x02])
    expect(() => detectDocumentFormat(buf, 'image.png')).toThrow(UnsupportedFormatError)
  })

  it('extractDocument automatically dispatches to appropriate extractor', async () => {
    const buf = Buffer.from('# Master Test\n\nDispatched correctly.')
    const result = await extractDocument(buf, { filename: 'test.md' })
    expect(result.metadata.format).toBe('markdown')
    expect(result.text).toContain('Master Test')
  })
})

describe('PDF Extractor', () => {
  it('rejects files without %PDF- magic bytes', async () => {
    const buf = Buffer.from('NOT A PDF')
    await expect(extractPdf(buf)).rejects.toThrow(CorruptFileError)
  })

  it('rejects files exceeding max size limit', async () => {
    const buf = Buffer.from('%PDF-1.4 dummy')
    await expect(extractPdf(buf, { maxSizeBytes: 5 })).rejects.toThrow(FileTooLargeError)
  })

  it('extracts text from synthetic uncompressed and compressed PDF streams', async () => {
    // Build a minimal synthetic PDF with stream
    const streamContent = 'BT /F1 12 Tf 72 712 Td (Hello Antigravity PDF!) Tj ET'
    const compressedStream = deflateSync(Buffer.from(streamContent))

    const pdfParts = [
      '%PDF-1.4\n',
      '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
      '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
      '3 0 obj\n<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>\nendobj\n',
      `4 0 obj\n<< /Length ${compressedStream.length} /Filter /FlateDecode >>\nstream\n`,
      compressedStream.toString('binary'),
      '\nendstream\nendobj\n',
      'xref\n0 5\n',
      'trailer\n<< /Root 1 0 R >>\n',
      '%%EOF',
    ]

    const pdfBuffer = Buffer.from(pdfParts.join(''), 'binary')
    const result = await extractPdf(pdfBuffer, { filename: 'test.pdf' })

    expect(result.metadata.format).toBe('pdf')
    expect(result.text).toContain('Hello Antigravity PDF!')
    expect(result.sections.length).toBeGreaterThanOrEqual(1)
    expect(result.sections[0].pageNumber).toBe(1)
    expect(result.metadata.contentHash).toBeDefined()
  })
})

describe('DOCX Extractor', () => {
  it('rejects files without PK\\x03\\x04 zip signature', async () => {
    const buf = Buffer.from('NOT A DOCX')
    await expect(extractDocx(buf)).rejects.toThrow(CorruptFileError)
  })

  it('extracts paragraphs, headings, and tables from synthetic DOCX', async () => {
    const xmlContent = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p>
      <w:pPr><w:pStyle w:val="Heading1"/></w:pPr>
      <w:r><w:t>Company Overview</w:t></w:r>
    </w:p>
    <w:p>
      <w:r><w:t>Acme Corporation specializes in enterprise messaging solutions.</w:t></w:r>
    </w:p>
    <w:tbl>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Product</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Price</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>WACRM Pro</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>$99/mo</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
  </w:body>
</w:document>`

    const deflatedXml = deflateRawSync(Buffer.from(xmlContent, 'utf-8'))
    const filename = 'word/document.xml'
    const filenameBytes = Buffer.from(filename, 'utf-8')

    // Construct valid minimal ZIP file containing word/document.xml
    const localHeader = Buffer.alloc(30 + filenameBytes.length)
    localHeader.writeUInt32LE(0x04034b50, 0) // magic
    localHeader.writeUInt16LE(20, 4) // version
    localHeader.writeUInt16LE(0, 6) // flags
    localHeader.writeUInt16LE(8, 8) // deflate
    localHeader.writeUInt32LE(0, 10) // mod time
    localHeader.writeUInt32LE(0, 14) // crc32
    localHeader.writeUInt32LE(deflatedXml.length, 18) // comp size
    localHeader.writeUInt32LE(Buffer.byteLength(xmlContent), 22) // uncomp size
    localHeader.writeUInt16LE(filenameBytes.length, 26) // filename length
    localHeader.writeUInt16LE(0, 28) // extra len
    filenameBytes.copy(localHeader, 30)

    const cdHeader = Buffer.alloc(46 + filenameBytes.length)
    cdHeader.writeUInt32LE(0x02014b50, 0) // cd magic
    cdHeader.writeUInt16LE(20, 4) // ver made by
    cdHeader.writeUInt16LE(20, 6) // ver needed
    cdHeader.writeUInt16LE(0, 8) // flags
    cdHeader.writeUInt16LE(8, 10) // deflate
    cdHeader.writeUInt32LE(0, 12) // mod time
    cdHeader.writeUInt32LE(0, 16) // crc32
    cdHeader.writeUInt32LE(deflatedXml.length, 20) // comp size
    cdHeader.writeUInt32LE(Buffer.byteLength(xmlContent), 24) // uncomp size
    cdHeader.writeUInt16LE(filenameBytes.length, 28)
    cdHeader.writeUInt16LE(0, 30) // extra
    cdHeader.writeUInt16LE(0, 32) // comment
    cdHeader.writeUInt16LE(0, 34) // disk num
    cdHeader.writeUInt16LE(0, 36) // int attr
    cdHeader.writeUInt32LE(0, 38) // ext attr
    cdHeader.writeUInt32LE(0, 42) // rel offset of local header
    filenameBytes.copy(cdHeader, 46)

    const cdOffset = localHeader.length + deflatedXml.length
    const cdSize = cdHeader.length

    const eocd = Buffer.alloc(22)
    eocd.writeUInt32LE(0x06054b50, 0) // eocd magic
    eocd.writeUInt16LE(0, 4) // disk num
    eocd.writeUInt16LE(0, 6) // start disk
    eocd.writeUInt16LE(1, 8) // entries on disk
    eocd.writeUInt16LE(1, 10) // total entries
    eocd.writeUInt32LE(cdSize, 12) // cd size
    eocd.writeUInt32LE(cdOffset, 16) // cd offset
    eocd.writeUInt16LE(0, 20) // comment len

    const docxBuffer = Buffer.concat([localHeader, deflatedXml, cdHeader, eocd])

    const result = await extractDocx(docxBuffer, { filename: 'overview.docx' })
    expect(result.metadata.format).toBe('docx')
    expect(result.text).toContain('Company Overview')
    expect(result.text).toContain('Acme Corporation specializes')
    expect(result.text).toContain('| Product | Price |')
    expect(result.text).toContain('| WACRM Pro | $99/mo |')
  })
})

describe('CSV Extractor', () => {
  it('defangs dangerous formula characters (=, +, -, @)', () => {
    expect(defangCsvCell('=SUM(A1:A10)')).toBe("'=SUM(A1:A10)")
    expect(defangCsvCell('+cmd|')).toBe("'+cmd|")
    expect(defangCsvCell('-123')).toBe("'-123")
    expect(defangCsvCell('@malicious')).toBe("'@malicious")
    expect(defangCsvCell('Safe Text')).toBe('Safe Text')
  })

  it('parses RFC 4180 CSV rows with quoted fields and commas', () => {
    const csv = 'Name,Title,Notes\n"Smith, John","VP, Sales","Quote with ""escaped"" text"\nAlice,Engineer,Normal'
    const rows = parseCsvRows(csv)
    expect(rows.length).toBe(3)
    expect(rows[1][0]).toBe('Smith, John')
    expect(rows[1][1]).toBe('VP, Sales')
    expect(rows[1][2]).toBe('Quote with "escaped" text')
    expect(rows[2][0]).toBe('Alice')
  })

  it('converts rows into contextual key-value records', async () => {
    const csv = `Customer,Plan,Status\nAcme Corp,Enterprise,Active\nGlobex,Starter,Pending`
    const buf = Buffer.from(csv, 'utf-8')
    const result = await extractCsv(buf, { filename: 'customers.csv' })

    expect(result.metadata.format).toBe('csv')
    expect(result.text).toContain('Record 1: [Customer: Acme Corp, Plan: Enterprise, Status: Active]')
    expect(result.text).toContain('Record 2: [Customer: Globex, Plan: Starter, Status: Pending]')
  })
})

describe('Markdown & Plain Text Extractors', () => {
  it('extracts Markdown and strips frontmatter', async () => {
    const md = `---
title: System Architecture Guide
author: Core Team
---

# Architecture Overview

This is the primary runtime layer.

## Storage Layer

Supabase pgvector handles 1536-dim embeddings.
`
    const buf = Buffer.from(md, 'utf-8')
    const result = await extractMarkdown(buf, { filename: 'guide.md' })

    expect(result.metadata.format).toBe('markdown')
    expect(result.metadata.title).toBe('System Architecture Guide')
    expect(result.text).not.toContain('author: Core Team')
    expect(result.text).toContain('Architecture Overview')
    expect(result.text).toContain('Storage Layer')
    expect(result.sections.length).toBe(2)
  })

  it('extracts plain text and splits into paragraph sections', async () => {
    const txt = `First paragraph with key information.

Second paragraph with follow-up details.

Third paragraph concluding the notes.`
    const buf = Buffer.from(txt, 'utf-8')
    const result = await extractText(buf, { filename: 'notes.txt' })

    expect(result.metadata.format).toBe('txt')
    expect(result.text).toContain('First paragraph')
    expect(result.sections.length).toBeGreaterThanOrEqual(1)
  })

  it('rejects binary files containing null bytes in plain text extractor', async () => {
    const buf = Buffer.from([0x48, 0x65, 0x6c, 0x6c, 0x6f, 0x00, 0x57, 0x6f, 0x72, 0x6c, 0x64])
    await expect(extractText(buf)).rejects.toThrow(CorruptFileError)
  })
})
