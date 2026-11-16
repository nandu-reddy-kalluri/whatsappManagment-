// ============================================================
// Multi-Format Ingestion Pipeline — Document Upload API
// POST /api/ai/knowledge/upload
// Phase 5 — Knowledge Base & RAG Foundations
//
// Handles multipart file uploads (PDF, DOCX, CSV, TXT, Markdown),
// validates 15MB file caps, performs pure TypeScript text extraction,
// stores raw files in Supabase Storage 'knowledge-documents',
// chunks text semantically, and indexes into PostgreSQL.
// ============================================================

import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { extractDocument, ExtractionError } from '@/lib/ai/rag/extractors'
import { chunkDocument } from '@/lib/ai/rag/chunking/semantic-chunker'

const MAX_FILE_SIZE_BYTES = 15 * 1024 * 1024 // 15MB
const CHUNK_INSERT_BATCH = 100
const STORAGE_BUCKET = 'knowledge-documents'

export async function POST(request: Request) {
  try {
    // 1. Role verification: requires admin or owner
    const { supabase, accountId, userId } = await requireRole('admin')

    // 2. Rate limiting check
    const limit = checkRateLimit(`ai-kb-upload:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) {
      return rateLimitResponse(limit)
    }

    // 3. Parse multipart form data
    let formData: FormData
    try {
      formData = await request.formData()
    } catch {
      return NextResponse.json(
        { error: 'Invalid multipart/form-data request body' },
        { status: 400 },
      )
    }

    const file = formData.get('file')
    if (!file || typeof file === 'string') {
      return NextResponse.json(
        { error: 'A valid document file is required' },
        { status: 400 },
      )
    }

    const collectionIdRaw = formData.get('collectionId')
    const collectionId =
      typeof collectionIdRaw === 'string' && collectionIdRaw.trim().length > 0
        ? collectionIdRaw.trim()
        : null

    const titleOverride = formData.get('title')
    const customTitle =
      typeof titleOverride === 'string' && titleOverride.trim().length > 0
        ? titleOverride.trim()
        : null

    // 4. File size validation (15MB cap)
    if (file.size > MAX_FILE_SIZE_BYTES) {
      return NextResponse.json(
        {
          error: `File size (${(file.size / 1024 / 1024).toFixed(2)} MB) exceeds maximum limit of 15 MB`,
        },
        { status: 400 },
      )
    }

    if (file.size === 0) {
      return NextResponse.json(
        { error: 'File is empty (0 bytes)' },
        { status: 400 },
      )
    }

    // 5. Verify collection tenancy if specified
    if (collectionId) {
      const { data: col, error: colError } = await supabase
        .from('ai_knowledge_collections')
        .select('id')
        .eq('id', collectionId)
        .eq('account_id', accountId)
        .maybeSingle()

      if (colError || !col) {
        return NextResponse.json(
          { error: 'Specified knowledge collection does not exist or does not belong to this workspace' },
          { status: 404 },
        )
      }
    }

    // 6. Read buffer and extract text
    const fileBuffer = Buffer.from(await file.arrayBuffer())
    let parsedDoc
    try {
      parsedDoc = await extractDocument(
        fileBuffer,
        {
          filename: file.name,
          maxSizeBytes: MAX_FILE_SIZE_BYTES,
        },
        file.type,
      )
    } catch (err) {
      if (err instanceof ExtractionError) {
        return NextResponse.json(
          { error: `Extraction failed: ${err.message}`, code: err.code },
          { status: 400 },
        )
      }
      return NextResponse.json(
        { error: `Extraction error: ${err instanceof Error ? err.message : 'Unknown parse error'}` },
        { status: 400 },
      )
    }

    // 7. Sanitize filename and determine storage path
    const sanitizedFilename = file.name.replace(/[^a-zA-Z0-9._-]/g, '_')
    const finalTitle = customTitle || parsedDoc.metadata.title || file.name

    // 8. Create initial document record with status = 'processing'
    const { data: docRecord, error: insertError } = await supabase
      .from('ai_knowledge_documents')
      .insert({
        account_id: accountId,
        collection_id: collectionId,
        created_by: userId,
        title: finalTitle,
        content: parsedDoc.text,
        source_type: 'file',
        file_type: parsedDoc.metadata.format,
        file_size_bytes: file.size,
        content_hash: parsedDoc.metadata.contentHash,
        status: 'processing',
        chunk_count: 0,
        token_count: 0,
      })
      .select('id')
      .single()

    if (insertError || !docRecord) {
      console.error('[ai/knowledge/upload] Document insert error:', insertError)
      return NextResponse.json(
        { error: 'Failed to record document in knowledge base' },
        { status: 500 },
      )
    }

    const docId = docRecord.id
    const storagePath = `account-${accountId}/${collectionId || 'default'}/${docId}-${sanitizedFilename}`

    // 9. Persist raw file to Supabase Storage (non-blocking failure tolerance)
    try {
      await supabase.storage
        .from(STORAGE_BUCKET)
        .upload(storagePath, fileBuffer, {
          contentType: file.type || 'application/octet-stream',
          upsert: true,
        })

      await supabase
        .from('ai_knowledge_documents')
        .update({ storage_path: storagePath })
        .eq('id', docId)
        .eq('account_id', accountId)
    } catch (storageErr) {
      console.warn('[ai/knowledge/upload] Storage upload notice:', storageErr)
      // Storage upload failure does not abort text extraction/indexing
    }

    // 10. Perform recursive semantic chunking
    try {
      const chunks = chunkDocument(parsedDoc)

      if (chunks.length > 0) {
        const chunkRows = chunks.map((chunk) => ({
          document_id: docId,
          account_id: accountId,
          collection_id: collectionId,
          chunk_index: chunk.chunkIndex,
          content: chunk.content,
          page_number: chunk.pageNumber ?? null,
          section_heading: chunk.sectionHeading ?? null,
        }))

        // Batch insert chunks
        for (let i = 0; i < chunkRows.length; i += CHUNK_INSERT_BATCH) {
          const batch = chunkRows.slice(i, i + CHUNK_INSERT_BATCH)
          const { error: chunkError } = await supabase
            .from('ai_knowledge_chunks')
            .insert(batch)

          if (chunkError) {
            throw chunkError
          }
        }
      }

      const totalTokens = chunks.reduce((acc, c) => acc + c.tokenCount, 0)

      // 11. Update document status to 'indexed'
      await supabase
        .from('ai_knowledge_documents')
        .update({
          status: 'indexed',
          chunk_count: chunks.length,
          token_count: totalTokens,
          last_synced_at: new Date().toISOString(),
        })
        .eq('id', docId)
        .eq('account_id', accountId)

      return NextResponse.json(
        {
          success: true,
          document: {
            id: docId,
            title: finalTitle,
            collectionId,
            format: parsedDoc.metadata.format,
            fileSizeBytes: file.size,
            chunkCount: chunks.length,
            tokenCount: totalTokens,
            pageCount: parsedDoc.metadata.pageCount,
            status: 'indexed',
          },
        },
        { status: 201 },
      )
    } catch (indexErr) {
      console.error('[ai/knowledge/upload] Chunking/indexing error:', indexErr)

      await supabase
        .from('ai_knowledge_documents')
        .update({
          status: 'failed',
          error_message:
            indexErr instanceof Error ? indexErr.message : 'Unknown indexing failure',
        })
        .eq('id', docId)
        .eq('account_id', accountId)

      return NextResponse.json(
        {
          error: 'Document extraction succeeded but indexing chunks failed',
          documentId: docId,
        },
        { status: 500 },
      )
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}
