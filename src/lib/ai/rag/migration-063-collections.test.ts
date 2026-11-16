// ============================================================
// Migration 063: Collections & Hybrid RAG Integrity Tests
//
// Regression tests verifying SQL safety invariants in migration 063:
// 1. Composite foreign keys targeting collections with ON DELETE SET NULL
// 2. Cascade deletion on chunks when documents are removed
// 3. SECURITY INVOKER declaration on match_ai_knowledge_hybrid
// 4. ai_knowledge_collections guard in redeem_invitation RPC
// ============================================================

import { describe, it, expect } from 'vitest'
import * as fs from 'node:fs'
import * as path from 'node:path'

describe('Migration 063 — SQL Safety Invariants', () => {
  const migrationPath = path.resolve(
    process.cwd(),
    'supabase/migrations/063_knowledge_rag_collections.sql',
  )
  const sql = fs.readFileSync(migrationPath, 'utf-8')

  it('enforces composite foreign key on documents referencing collections with ON DELETE SET NULL', () => {
    expect(sql).toMatch(
      /CONSTRAINT\s+fk_ai_knowledge_documents_collection\s+FOREIGN KEY\s*\(\s*collection_id\s*,\s*account_id\s*\)\s*REFERENCES\s+public\.ai_knowledge_collections\s*\(\s*id\s*,\s*account_id\s*\)\s*ON DELETE SET NULL/i,
    )
  })

  it('enforces composite foreign keys on chunks referencing documents (CASCADE) and collections (SET NULL)', () => {
    expect(sql).toMatch(
      /CONSTRAINT\s+fk_ai_knowledge_chunks_document\s+FOREIGN KEY\s*\(\s*document_id\s*,\s*account_id\s*\)\s*REFERENCES\s+public\.ai_knowledge_documents\s*\(\s*id\s*,\s*account_id\s*\)\s*ON DELETE CASCADE/i,
    )
    expect(sql).toMatch(
      /CONSTRAINT\s+fk_ai_knowledge_chunks_collection\s+FOREIGN KEY\s*\(\s*collection_id\s*,\s*account_id\s*\)\s*REFERENCES\s+public\.ai_knowledge_collections\s*\(\s*id\s*,\s*account_id\s*\)\s*ON DELETE SET NULL/i,
    )
  })

  it('declares match_ai_knowledge_hybrid with SECURITY INVOKER and vector(1536) casting', () => {
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.match_ai_knowledge_hybrid')
    expect(sql).toContain('SECURITY INVOKER')
    expect(sql).toContain('::vector(1536)')
    expect(sql).toContain('c.account_id = p_account_id')
  })

  it('includes ai_knowledge_collections in redeem_invitation data guard', () => {
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.redeem_invitation')
    expect(sql).toMatch(
      /SELECT\s+1\s+FROM\s+ai_knowledge_collections\s+WHERE\s+account_id\s*=\s*v_old_account_id/i,
    )
  })
})
