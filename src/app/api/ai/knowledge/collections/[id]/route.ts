import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { UpdateCollectionSchema } from '@/lib/ai/rag/collections/types'
import {
  getCollection,
  updateCollection,
  deleteCollection,
} from '@/lib/ai/rag/collections/service'
import { ZodError } from 'zod'

export const dynamic = 'force-dynamic'

/**
 * GET /api/ai/knowledge/collections/[id]
 *
 * Enforce role: member of account with role in ('admin', 'agent').
 * Resolves accountId via header 'x-account-id' or user's profile account.
 * Returns 404 if not found or belongs to another tenant.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const { supabase, accountId: profileAccountId, userId } = await requireRole('agent')

    const limit = checkRateLimit(`ai-kb-collections-get-id:${userId}`, RATE_LIMITS.publicApi)
    if (!limit.success) {
      return rateLimitResponse(limit)
    }

    const accountId = request.headers.get('x-account-id') || profileAccountId

    const collection = await getCollection(supabase, accountId, id)
    if (!collection) {
      return NextResponse.json({ error: 'Collection not found' }, { status: 404 })
    }

    return NextResponse.json({ collection })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * PATCH /api/ai/knowledge/collections/[id]
 *
 * Enforce role: admin only.
 * Validate with UpdateCollectionSchema.
 * Updates collection name/description/is_default.
 * Returns 200 { collection }.
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const { supabase, accountId: profileAccountId, userId } = await requireRole('admin')

    const limit = checkRateLimit(`ai-kb-collections-patch-id:${userId}`, RATE_LIMITS.adminAction)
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
      parsedBody = UpdateCollectionSchema.parse(rawBody)
    } catch (zodErr) {
      if (zodErr instanceof ZodError) {
        return NextResponse.json(
          { error: zodErr.issues[0]?.message || 'Validation failed', details: zodErr.issues },
          { status: 400 },
        )
      }
      throw zodErr
    }

    const collection = await updateCollection(supabase, accountId, id, parsedBody)

    return NextResponse.json({ collection })
  } catch (err) {
    if (err instanceof Error && err.message === 'Collection not found') {
      return NextResponse.json({ error: 'Collection not found' }, { status: 404 })
    }
    return toErrorResponse(err)
  }
}

/**
 * DELETE /api/ai/knowledge/collections/[id]
 *
 * Enforce role: admin only.
 * Deletes collection if belonging to account.
 * Returns 200 { success: true }.
 */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const { supabase, accountId: profileAccountId, userId } = await requireRole('admin')

    const limit = checkRateLimit(`ai-kb-collections-delete-id:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) {
      return rateLimitResponse(limit)
    }

    const accountId = request.headers.get('x-account-id') || profileAccountId

    await deleteCollection(supabase, accountId, id)

    return NextResponse.json({ success: true })
  } catch (err) {
    if (err instanceof Error && err.message === 'Collection not found') {
      return NextResponse.json({ error: 'Collection not found' }, { status: 404 })
    }
    return toErrorResponse(err)
  }
}
