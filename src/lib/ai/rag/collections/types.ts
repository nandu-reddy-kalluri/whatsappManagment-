// ============================================================
// Knowledge Base Collections — Boundary Types & Schemas
//
// Defines Zod schemas and TypeScript interfaces for multi-collection
// RAG knowledge bases in WACRM.
//
// Invariants:
// 1. Embedding configurations (provider, model, dimensions) are immutable
//    after collection creation to guarantee vector integrity.
// 2. Strict tenant isolation requires account_id scoping on all records.
// ============================================================

import { z } from 'zod'
import { EMBEDDING_DIMENSIONS, EMBEDDING_MODEL } from '@/lib/ai/embeddings'

/**
 * Zod validation schema for creating a new knowledge collection.
 */
export const CreateCollectionSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Collection name is required')
    .max(100, 'Collection name cannot exceed 100 characters'),
  description: z
    .string()
    .trim()
    .max(500, 'Description cannot exceed 500 characters')
    .optional(),
  embedding_provider: z.string().default('openai'),
  embedding_model: z.string().default(EMBEDDING_MODEL),
  embedding_dimensions: z
    .number()
    .int()
    .min(64, 'Embedding dimensions must be at least 64')
    .max(4096, 'Embedding dimensions cannot exceed 4096')
    .default(EMBEDDING_DIMENSIONS),
  is_default: z.boolean().default(false),
})

/**
 * Zod validation schema for updating an existing knowledge collection.
 * Note: embedding_provider, embedding_model, and embedding_dimensions
 * are strictly immutable to prevent vector invalidation.
 */
export const UpdateCollectionSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Collection name is required')
    .max(100, 'Collection name cannot exceed 100 characters')
    .optional(),
  description: z
    .string()
    .trim()
    .max(500, 'Description cannot exceed 500 characters')
    .nullish(),
  is_default: z.boolean().optional(),
})

export type CreateCollectionInput = z.infer<typeof CreateCollectionSchema>
export type UpdateCollectionInput = z.infer<typeof UpdateCollectionSchema>

/**
 * Knowledge Base Collection entity representation.
 */
export interface KnowledgeCollection {
  id: string
  account_id: string
  name: string
  description: string | null
  embedding_provider: string
  embedding_model: string
  embedding_dimensions: number
  is_default: boolean
  document_count?: number
  created_at: string
  updated_at: string
}
