// ============================================================
// AI Knowledge Base Collections Service Layer
//
// Core service operations for Phase 5 (Knowledge Base & RAG Foundations):
// - Multi-collection CRUD with compound account_id scoping.
// - Strict multi-tenant isolation on all database queries.
// - Single default collection enforcement per account.
// - Immutable embedding parameters (provider, model, dimensions).
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import {
  CreateCollectionSchema,
  UpdateCollectionSchema,
  type UpdateCollectionInput,
  type KnowledgeCollection,
} from './types'

/**
 * Maps a raw database row and optional document count to the typed KnowledgeCollection entity.
 */
function mapCollectionRow(
  row: Record<string, unknown>,
  documentCount?: number,
): KnowledgeCollection {
  return {
    id: row.id as string,
    account_id: row.account_id as string,
    name: row.name as string,
    description: (row.description as string) || null,
    embedding_provider: (row.embedding_provider as string) || 'openai',
    embedding_model: (row.embedding_model as string) || 'text-embedding-3-small',
    embedding_dimensions: Number(row.embedding_dimensions ?? 1536),
    is_default: Boolean(row.is_default),
    document_count:
      documentCount !== undefined
        ? documentCount
        : row.document_count !== undefined
          ? Number(row.document_count)
          : 0,
    created_at: row.created_at as string,
    updated_at: row.updated_at as string,
  }
}

/**
 * List all knowledge collections for the given account.
 * Results are sorted with default collection first, then oldest created.
 * Also queries and aggregates document counts from ai_knowledge_documents.
 */
export async function listCollections(
  supabase: SupabaseClient,
  accountId: string,
): Promise<KnowledgeCollection[]> {
  const { data: rows, error } = await supabase
    .from('ai_knowledge_collections')
    .select('*')
    .eq('account_id', accountId)
    .order('is_default', { ascending: false })
    .order('created_at', { ascending: true })

  if (error) {
    throw new Error(`Failed to list collections: ${error.message}`)
  }

  if (!rows || rows.length === 0) {
    return []
  }

  // Aggregate document counts per collection for this account
  const { data: docRows, error: docError } = await supabase
    .from('ai_knowledge_documents')
    .select('collection_id')
    .eq('account_id', accountId)

  if (docError) {
    console.warn('[listCollections] failed to fetch document counts:', docError)
  }

  const countMap = new Map<string, number>()
  if (docRows) {
    for (const doc of docRows) {
      if (doc.collection_id) {
        countMap.set(doc.collection_id, (countMap.get(doc.collection_id) || 0) + 1)
      }
    }
  }

  return rows.map((row) => mapCollectionRow(row, countMap.get(row.id as string) ?? 0))
}

/**
 * Fetch a single knowledge collection by ID, scoped strictly to the account.
 * Returns null if not found or if it belongs to another account.
 */
export async function getCollection(
  supabase: SupabaseClient,
  accountId: string,
  collectionId: string,
): Promise<KnowledgeCollection | null> {
  const { data: row, error } = await supabase
    .from('ai_knowledge_collections')
    .select('*')
    .eq('id', collectionId)
    .eq('account_id', accountId)
    .maybeSingle()

  if (error || !row) {
    return null
  }

  const { count } = await supabase
    .from('ai_knowledge_documents')
    .select('id', { count: 'exact', head: true })
    .eq('collection_id', collectionId)
    .eq('account_id', accountId)

  return mapCollectionRow(row, count ?? 0)
}

/**
 * Creates a new knowledge collection for an account.
 * Validates input against CreateCollectionSchema.
 * If is_default is true, resets previous default collections in this account.
 */
export async function createCollection(
  supabase: SupabaseClient,
  accountId: string,
  input: z.input<typeof CreateCollectionSchema>,
): Promise<KnowledgeCollection> {
  const validated = CreateCollectionSchema.parse(input)

  if (validated.is_default) {
    const { error: resetErr } = await supabase
      .from('ai_knowledge_collections')
      .update({ is_default: false })
      .eq('account_id', accountId)
      .eq('is_default', true)

    if (resetErr) {
      throw new Error(`Failed to reset existing default collection: ${resetErr.message}`)
    }
  }

  const { data: row, error: insertErr } = await supabase
    .from('ai_knowledge_collections')
    .insert({
      account_id: accountId,
      name: validated.name,
      description: validated.description ?? null,
      embedding_provider: validated.embedding_provider,
      embedding_model: validated.embedding_model,
      embedding_dimensions: validated.embedding_dimensions,
      is_default: validated.is_default,
    })
    .select('*')
    .single()

  if (insertErr || !row) {
    throw new Error(`Failed to create collection: ${insertErr?.message || 'Database error'}`)
  }

  return mapCollectionRow(row, 0)
}

/**
 * Updates an existing knowledge collection.
 * Validates input against UpdateCollectionSchema.
 * Note: Embedding configuration fields are strictly excluded from update payload
 * to maintain vector representation integrity.
 */
export async function updateCollection(
  supabase: SupabaseClient,
  accountId: string,
  collectionId: string,
  input: UpdateCollectionInput,
): Promise<KnowledgeCollection> {
  const validated = UpdateCollectionSchema.parse(input)

  const existing = await getCollection(supabase, accountId, collectionId)
  if (!existing) {
    throw new Error('Collection not found')
  }

  if (validated.is_default) {
    const { error: resetErr } = await supabase
      .from('ai_knowledge_collections')
      .update({ is_default: false })
      .eq('account_id', accountId)
      .eq('is_default', true)

    if (resetErr) {
      throw new Error(`Failed to reset existing default collection: ${resetErr.message}`)
    }
  }

  const updatePayload: Record<string, unknown> = {}
  if (validated.name !== undefined) {
    updatePayload.name = validated.name
  }
  if (validated.description !== undefined) {
    updatePayload.description = validated.description
  }
  if (validated.is_default !== undefined) {
    updatePayload.is_default = validated.is_default
  }

  const { data: updatedRow, error: updateErr } = await supabase
    .from('ai_knowledge_collections')
    .update(updatePayload)
    .eq('id', collectionId)
    .eq('account_id', accountId)
    .select('*')
    .single()

  if (updateErr || !updatedRow) {
    throw new Error(`Failed to update collection: ${updateErr?.message || 'Database error'}`)
  }

  return mapCollectionRow(updatedRow, existing.document_count)
}

/**
 * Deletes a collection belonging to the account.
 * Migration 063 handles foreign keys with ON DELETE SET NULL on documents/chunks.
 */
export async function deleteCollection(
  supabase: SupabaseClient,
  accountId: string,
  collectionId: string,
): Promise<void> {
  const { data: existing, error: findErr } = await supabase
    .from('ai_knowledge_collections')
    .select('id')
    .eq('id', collectionId)
    .eq('account_id', accountId)
    .maybeSingle()

  if (findErr || !existing) {
    throw new Error('Collection not found')
  }

  const { error: deleteErr } = await supabase
    .from('ai_knowledge_collections')
    .delete()
    .eq('id', collectionId)
    .eq('account_id', accountId)

  if (deleteErr) {
    throw new Error(`Failed to delete collection: ${deleteErr.message}`)
  }
}
