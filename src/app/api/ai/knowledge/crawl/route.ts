// ============================================================
// WACRM Knowledge Base — Secure Web Ingestion Route
// POST /api/ai/knowledge/crawl
// Phase 5 — Knowledge Base & RAG Foundations
//
// Authenticates admin role, checks rate limits, validates schema via Zod,
// verifies tenant isolation, performs incremental SSRF-protected crawl,
// and records crawled pages into ai_knowledge_documents.
// ============================================================

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { crawlUrl, SSRFAttemptBlockedError } from '@/lib/ai/rag/crawler/crawler'
import type { CrawlOptions, CrawlRequest } from '@/lib/ai/rag/crawler/types'

const crawlBodySchema = z.object({
  url: z.string().url('A valid HTTP/HTTPS URL is required'),
  collectionId: z.string().uuid('A valid collection UUID is required'),
  options: z.record(z.string(), z.unknown()).optional(),
})

export async function POST(request: Request) {
  try {
    // 1. Role verification: requires admin or owner
    const { supabase, accountId, userId } = await requireRole('admin')

    // 2. Rate limiting check
    const limit = checkRateLimit(`ai-kb-crawl:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) {
      return rateLimitResponse(limit)
    }

    // 3. Parse and validate JSON request body
    let rawBody: unknown
    try {
      rawBody = await request.json()
    } catch {
      return NextResponse.json(
        { error: 'Invalid JSON request body' },
        { status: 400 },
      )
    }

    const parseResult = crawlBodySchema.safeParse(rawBody)
    if (!parseResult.success) {
      return NextResponse.json(
        {
          error: 'Validation failed',
          details: parseResult.error.issues,
        },
        { status: 400 },
      )
    }

    const { url, collectionId, options } = parseResult.data

    // 4. Strict tenant isolation: verify collection ownership
    const { data: collection, error: colError } = await supabase
      .from('ai_knowledge_collections')
      .select('id')
      .eq('id', collectionId)
      .eq('account_id', accountId)
      .maybeSingle()

    if (colError || !collection) {
      return NextResponse.json(
        {
          error:
            'Specified knowledge collection does not exist or does not belong to this workspace',
        },
        { status: 404 },
      )
    }

    // 5. Query existing document for incremental ETag & SHA-256 caching
    let existingDoc: {
      id: string
      content_hash?: string | null
      metadata?: Record<string, unknown> | null
    } | null = null

    const { data: foundByTitle } = await supabase
      .from('ai_knowledge_documents')
      .select('id, content_hash, metadata')
      .eq('account_id', accountId)
      .eq('title', url)
      .maybeSingle()

    if (foundByTitle) {
      existingDoc = foundByTitle
    } else {
      const { data: foundByStorage } = await supabase
        .from('ai_knowledge_documents')
        .select('id, content_hash, metadata')
        .eq('account_id', accountId)
        .eq('storage_path', url)
        .maybeSingle()

      if (foundByStorage) {
        existingDoc = foundByStorage
      }
    }

    const existingEtag =
      (existingDoc?.metadata as Record<string, unknown> | undefined)?.etag as
        | string
        | undefined ?? null
    const existingContentHash = existingDoc?.content_hash ?? null

    // 6. Execute SSRF-validated crawl
    const crawlRequest: CrawlRequest = {
      url,
      collectionId,
      accountId,
      options: options as CrawlOptions | undefined,
    }

    const result = await crawlUrl(crawlRequest, existingEtag, existingContentHash)

    // 7. Handle skipped response (ETag or SHA-256 match)
    if (result.skipped) {
      return NextResponse.json(
        {
          message: 'Content unchanged, skipping re-index',
          skipped: true,
          reason: result.skipReason,
        },
        { status: 200 },
      )
    }

    // 8. Insert or update ai_knowledge_documents record
    const finalTitle = result.title || result.finalUrl
    const payload = {
      account_id: accountId,
      collection_id: collectionId,
      created_by: userId,
      title: finalTitle,
      content: result.content,
      source_type: 'crawl',
      storage_path: url,
      file_type: 'text/html',
      file_size_bytes: Buffer.byteLength(result.content, 'utf8'),
      content_hash: result.contentHash,
      status: 'pending',
      chunk_count: 0,
      token_count: 0,
      metadata: {
        etag: result.etag,
        finalUrl: result.finalUrl,
        crawledAt: result.crawledAt,
      },
    }

    if (existingDoc) {
      const { error: updateError } = await supabase
        .from('ai_knowledge_documents')
        .update(payload)
        .eq('id', existingDoc.id)
        .eq('account_id', accountId)

      if (updateError) {
        console.error('[ai/knowledge/crawl] Document update error:', updateError)
        return NextResponse.json(
          { error: 'Failed to update crawled document record' },
          { status: 500 },
        )
      }
    } else {
      const { error: insertError } = await supabase
        .from('ai_knowledge_documents')
        .insert(payload)

      if (insertError) {
        console.error('[ai/knowledge/crawl] Document insert error:', insertError)
        return NextResponse.json(
          { error: 'Failed to record crawled document in knowledge base' },
          { status: 500 },
        )
      }
    }

    return NextResponse.json(
      {
        success: true,
        url: result.finalUrl,
        contentLength: result.content.length,
        skipped: false,
      },
      { status: 201 },
    )
  } catch (err: unknown) {
    if (err instanceof SSRFAttemptBlockedError) {
      return NextResponse.json(
        { error: err.message, code: 'ssrf_blocked' },
        { status: 400 },
      )
    }
    return toErrorResponse(err)
  }
}

