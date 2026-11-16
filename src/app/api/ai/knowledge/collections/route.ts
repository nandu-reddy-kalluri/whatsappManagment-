import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { CreateCollectionSchema } from '@/lib/ai/rag/collections/types'
import { listCollections, createCollection } from '@/lib/ai/rag/collections/service'
import { ZodError } from 'zod'

export const dynamic = 'force-dynamic'

/**
 * GET /api/ai/knowledge/collections
 *
 * Enforce role: member of account with role in ('admin', 'agent').
 * Resolves accountId via header 'x-account-id' or user's profile account.
 * Returns { collections: KnowledgeCollection[] }.
 */
export async function GET(request: Request) {
  try {
    const { supabase, accountId: profileAccountId, userId } = await requireRole('agent')

    const limit = checkRateLimit(`ai-kb-collections-get:${userId}`, RATE_LIMITS.publicApi)
    if (!limit.success) {
      return rateLimitResponse(limit)
    }

    const accountId = request.headers.get('x-account-id') || profileAccountId

    const collections = await listCollections(supabase, accountId)

    return NextResponse.json({ collections })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * POST /api/ai/knowledge/collections
 *
 * Enforce role: admin only.
 * Apply rate limiting.
 * Parse request JSON, validate with CreateCollectionSchema.
 * Call createCollection(supabase, accountId, body).
 * Return 201 { collection: KnowledgeCollection }.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId: profileAccountId, userId } = await requireRole('admin')

    const limit = checkRateLimit(`ai-kb-collections-post:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) {
      return rateLimitResponse(limit)
    }

    const accountId = request.headers.get('x-account-id') || profileAccountId

    let rawBody: unknown
    try {
      rawBody = await request.json()
    } catch {
      return NextResponse.json(
        { error: 'Invalid JSON request body' },
        { status: 400 },
      )
    }

    if (!rawBody || typeof rawBody !== 'object') {
      return NextResponse.json(
        { error: 'Request body must be a valid JSON object' },
        { status: 400 },
      )
    }

    let parsedBody
    try {
      parsedBody = CreateCollectionSchema.parse(rawBody)
    } catch (zodErr) {
      if (zodErr instanceof ZodError) {
        return NextResponse.json(
          { error: zodErr.issues[0]?.message || 'Validation failed', details: zodErr.issues },
          { status: 400 },
        )
      }
      throw zodErr
    }

    const collection = await createCollection(supabase, accountId, parsedBody)

    return NextResponse.json({ collection }, { status: 201 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
