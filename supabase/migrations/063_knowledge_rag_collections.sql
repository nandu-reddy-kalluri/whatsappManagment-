-- ============================================================
-- Migration 063: AI Knowledge Base Collections, Ingestion Extensions & Hybrid Retrieval
-- Phase 5 — Knowledge Base & RAG Foundations
--
-- Key Capabilities:
-- 1. Multi-Collection Knowledge Base Architecture:
--    - ai_knowledge_collections table with collection-level model binding.
--    - Tenant isolation enforced via composite unique constraints and RLS.
-- 2. Document Ingestion Lifecycle Extensions:
--    - Extends ai_knowledge_documents with source tracking (file, crawl, manual),
--      file type, storage path, status lifecycle, error logging, and token counts.
--    - Composite foreign key (collection_id, account_id) prevents cross-tenant references.
-- 3. Chunk-Level Source Attribution:
--    - Extends ai_knowledge_chunks with collection_id, page_number, and section_heading.
--    - Composite foreign keys guarantee cascade deletion within the same tenant.
-- 4. Supabase Storage Bucket Configuration:
--    - Private 'knowledge-documents' bucket with 15MB file cap and strict MIME filtering.
--    - Storage RLS policies enforce tenant account folder isolation ('account-<id>/...').
-- 5. Atomic Hybrid Match RPC (SECURITY INVOKER):
--    - Reciprocal Rank Fusion (RRF, k=60) combining vector cosine distance and FTS.
--    - SECURITY INVOKER guarantees RLS enforcement under the caller's JWT (GHSA-fg5p-2qc3-jmxr).
--
-- Purely additive — preserves all structures and functions from migrations 030 and 032.
-- ============================================================

-- Ensure pgvector extension exists
CREATE EXTENSION IF NOT EXISTS vector;

-- ============================================================
-- 1. Knowledge Base Collections Table
-- ============================================================
CREATE TABLE IF NOT EXISTS public.ai_knowledge_collections (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id           uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  name                 text NOT NULL,
  description          text,
  embedding_provider   text NOT NULL DEFAULT 'openai',
  embedding_model      text NOT NULL DEFAULT 'text-embedding-3-small',
  embedding_dimensions integer NOT NULL DEFAULT 1536,
  is_default           boolean NOT NULL DEFAULT false,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_knowledge_collections_id_account_id_unique UNIQUE (id, account_id)
);

CREATE INDEX IF NOT EXISTS idx_ai_knowledge_collections_account_id
  ON public.ai_knowledge_collections (account_id);

CREATE INDEX IF NOT EXISTS idx_ai_knowledge_collections_is_default
  ON public.ai_knowledge_collections (account_id, is_default);

ALTER TABLE public.ai_knowledge_collections ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ai_knowledge_collections_select ON public.ai_knowledge_collections;
CREATE POLICY ai_knowledge_collections_select ON public.ai_knowledge_collections FOR SELECT
  USING (is_account_member(account_id));

DROP POLICY IF EXISTS ai_knowledge_collections_insert ON public.ai_knowledge_collections;
CREATE POLICY ai_knowledge_collections_insert ON public.ai_knowledge_collections FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS ai_knowledge_collections_update ON public.ai_knowledge_collections;
CREATE POLICY ai_knowledge_collections_update ON public.ai_knowledge_collections FOR UPDATE
  USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS ai_knowledge_collections_delete ON public.ai_knowledge_collections;
CREATE POLICY ai_knowledge_collections_delete ON public.ai_knowledge_collections FOR DELETE
  USING (is_account_member(account_id, 'admin'));

CREATE OR REPLACE FUNCTION public.update_ai_knowledge_collections_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS ai_knowledge_collections_updated_at ON public.ai_knowledge_collections;
CREATE TRIGGER ai_knowledge_collections_updated_at
  BEFORE UPDATE ON public.ai_knowledge_collections
  FOR EACH ROW
  EXECUTE FUNCTION public.update_ai_knowledge_collections_updated_at();

-- ============================================================
-- 2. Extend ai_knowledge_documents Table
-- ============================================================
ALTER TABLE public.ai_knowledge_documents
  ADD COLUMN IF NOT EXISTS collection_id uuid,
  ADD COLUMN IF NOT EXISTS source_type text NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS file_type text,
  ADD COLUMN IF NOT EXISTS file_size_bytes bigint,
  ADD COLUMN IF NOT EXISTS storage_path text,
  ADD COLUMN IF NOT EXISTS content_hash text,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'indexed',
  ADD COLUMN IF NOT EXISTS error_message text,
  ADD COLUMN IF NOT EXISTS chunk_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS token_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_synced_at timestamptz;

-- Composite unique constraint for foreign key targets
ALTER TABLE public.ai_knowledge_documents
  DROP CONSTRAINT IF EXISTS ai_knowledge_documents_id_account_id_unique;

ALTER TABLE public.ai_knowledge_documents
  ADD CONSTRAINT ai_knowledge_documents_id_account_id_unique UNIQUE (id, account_id);

-- Composite foreign key enforcing account isolation on collections
ALTER TABLE public.ai_knowledge_documents
  DROP CONSTRAINT IF EXISTS fk_ai_knowledge_documents_collection;

ALTER TABLE public.ai_knowledge_documents
  ADD CONSTRAINT fk_ai_knowledge_documents_collection
  FOREIGN KEY (collection_id, account_id)
  REFERENCES public.ai_knowledge_collections(id, account_id)
  ON DELETE SET NULL;

-- Status and source_type constraints
ALTER TABLE public.ai_knowledge_documents
  DROP CONSTRAINT IF EXISTS ai_knowledge_documents_status_check;

ALTER TABLE public.ai_knowledge_documents
  ADD CONSTRAINT ai_knowledge_documents_status_check
  CHECK (status IN ('pending', 'processing', 'indexed', 'failed'));

ALTER TABLE public.ai_knowledge_documents
  DROP CONSTRAINT IF EXISTS ai_knowledge_documents_source_type_check;

ALTER TABLE public.ai_knowledge_documents
  ADD CONSTRAINT ai_knowledge_documents_source_type_check
  CHECK (source_type IN ('manual', 'file', 'crawl'));

CREATE INDEX IF NOT EXISTS idx_ai_knowledge_documents_collection_id
  ON public.ai_knowledge_documents (collection_id);

CREATE INDEX IF NOT EXISTS idx_ai_knowledge_documents_status
  ON public.ai_knowledge_documents (status);

CREATE INDEX IF NOT EXISTS idx_ai_knowledge_documents_content_hash
  ON public.ai_knowledge_documents (content_hash);

CREATE INDEX IF NOT EXISTS idx_ai_knowledge_documents_account_collection
  ON public.ai_knowledge_documents (account_id, collection_id);

-- ============================================================
-- 3. Extend ai_knowledge_chunks Table
-- ============================================================
ALTER TABLE public.ai_knowledge_chunks
  ADD COLUMN IF NOT EXISTS collection_id uuid,
  ADD COLUMN IF NOT EXISTS page_number integer,
  ADD COLUMN IF NOT EXISTS section_heading text;

-- Composite foreign keys enforcing account isolation
ALTER TABLE public.ai_knowledge_chunks
  DROP CONSTRAINT IF EXISTS fk_ai_knowledge_chunks_document;

ALTER TABLE public.ai_knowledge_chunks
  ADD CONSTRAINT fk_ai_knowledge_chunks_document
  FOREIGN KEY (document_id, account_id)
  REFERENCES public.ai_knowledge_documents(id, account_id)
  ON DELETE CASCADE;

ALTER TABLE public.ai_knowledge_chunks
  DROP CONSTRAINT IF EXISTS fk_ai_knowledge_chunks_collection;

ALTER TABLE public.ai_knowledge_chunks
  ADD CONSTRAINT fk_ai_knowledge_chunks_collection
  FOREIGN KEY (collection_id, account_id)
  REFERENCES public.ai_knowledge_collections(id, account_id)
  ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_ai_knowledge_chunks_collection_id
  ON public.ai_knowledge_chunks (collection_id);

CREATE INDEX IF NOT EXISTS idx_ai_knowledge_chunks_doc_chunk_idx
  ON public.ai_knowledge_chunks (document_id, chunk_index);

-- ============================================================
-- 4. Supabase Storage Bucket: knowledge-documents
-- ============================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'knowledge-documents',
  'knowledge-documents',
  FALSE,
  15728640, -- 15 MB limit
  ARRAY[
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'text/csv',
    'text/plain',
    'text/markdown',
    'text/x-markdown'
  ]
)
ON CONFLICT (id) DO UPDATE
SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Storage RLS: Tenant-isolated folder structure ('account-<account_id>/...')
DROP POLICY IF EXISTS "Members can read knowledge documents" ON storage.objects;
CREATE POLICY "Members can read knowledge documents"
  ON storage.objects FOR SELECT
  USING (
    bucket_id = 'knowledge-documents'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
    )
  );

DROP POLICY IF EXISTS "Admins can upload knowledge documents" ON storage.objects;
CREATE POLICY "Admins can upload knowledge documents"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'knowledge-documents'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
        AND p.account_role IN ('owner', 'admin')
    )
  );

DROP POLICY IF EXISTS "Admins can update knowledge documents" ON storage.objects;
CREATE POLICY "Admins can update knowledge documents"
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'knowledge-documents'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
        AND p.account_role IN ('owner', 'admin')
    )
  );

DROP POLICY IF EXISTS "Admins can delete knowledge documents" ON storage.objects;
CREATE POLICY "Admins can delete knowledge documents"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'knowledge-documents'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
        AND p.account_role IN ('owner', 'admin')
    )
  );

-- ============================================================
-- 5. Atomic Hybrid Match RPC: match_ai_knowledge_hybrid
--
-- Combines dense vector search (<=> cosine distance) and sparse
-- lexical search (tsvector FTS) using Reciprocal Rank Fusion (RRF).
-- Set to SECURITY INVOKER to enforce RLS under the caller's JWT (GHSA-fg5p-2qc3-jmxr).
-- ============================================================
CREATE OR REPLACE FUNCTION public.match_ai_knowledge_hybrid(
  p_account_id        uuid,
  p_collection_ids    uuid[],
  p_query_text        text,
  p_query_embedding   text,
  p_match_count       integer DEFAULT 5,
  p_similarity_thresh real DEFAULT 0.70,
  p_rrf_k             integer DEFAULT 60
)
RETURNS TABLE (
  id              uuid,
  document_id     uuid,
  collection_id   uuid,
  content         text,
  page_number     integer,
  section_heading text,
  document_title  text,
  cosine_distance real,
  fts_rank        real,
  rrf_score       real
) AS $$
  WITH dense_matches AS (
    SELECT
      c.id,
      c.document_id,
      c.collection_id,
      c.content,
      c.page_number,
      c.section_heading,
      CASE
        WHEN p_query_embedding IS NOT NULL AND c.embedding IS NOT NULL
        THEN (c.embedding <=> p_query_embedding::vector(1536))
        ELSE 1.0
      END AS cosine_distance,
      ROW_NUMBER() OVER (
        ORDER BY
          CASE
            WHEN p_query_embedding IS NOT NULL AND c.embedding IS NOT NULL
            THEN (c.embedding <=> p_query_embedding::vector(1536))
            ELSE 1.0
          END ASC
      ) AS dense_rank
    FROM public.ai_knowledge_chunks c
    WHERE c.account_id = p_account_id
      AND (p_collection_ids IS NULL OR cardinality(p_collection_ids) = 0 OR c.collection_id = ANY(p_collection_ids))
      AND c.embedding IS NOT NULL
      AND p_query_embedding IS NOT NULL
      AND (1.0 - (c.embedding <=> p_query_embedding::vector(1536))) >= p_similarity_thresh
    LIMIT GREATEST(p_match_count * 2, 20)
  ),
  lexical_matches AS (
    SELECT
      c.id,
      c.document_id,
      c.collection_id,
      c.content,
      c.page_number,
      c.section_heading,
      ts_rank(c.fts, plainto_tsquery('simple', p_query_text)) AS fts_rank,
      ROW_NUMBER() OVER (ORDER BY ts_rank(c.fts, plainto_tsquery('simple', p_query_text)) DESC) AS lexical_rank
    FROM public.ai_knowledge_chunks c
    WHERE c.account_id = p_account_id
      AND (p_collection_ids IS NULL OR cardinality(p_collection_ids) = 0 OR c.collection_id = ANY(p_collection_ids))
      AND p_query_text IS NOT NULL
      AND p_query_text <> ''
      AND c.fts @@ plainto_tsquery('simple', p_query_text)
    LIMIT GREATEST(p_match_count * 2, 20)
  ),
  fused AS (
    SELECT
      COALESCE(d.id, l.id) AS id,
      COALESCE(d.document_id, l.document_id) AS document_id,
      COALESCE(d.collection_id, l.collection_id) AS collection_id,
      COALESCE(d.content, l.content) AS content,
      COALESCE(d.page_number, l.page_number) AS page_number,
      COALESCE(d.section_heading, l.section_heading) AS section_heading,
      d.cosine_distance,
      l.fts_rank,
      (COALESCE(1.0 / (p_rrf_k + d.dense_rank), 0.0) +
       COALESCE(1.0 / (p_rrf_k + l.lexical_rank), 0.0)) AS rrf_score
    FROM dense_matches d
    FULL OUTER JOIN lexical_matches l ON d.id = l.id
  )
  SELECT
    f.id,
    f.document_id,
    f.collection_id,
    f.content,
    f.page_number,
    f.section_heading,
    doc.title AS document_title,
    f.cosine_distance,
    f.fts_rank,
    f.rrf_score
  FROM fused f
  JOIN public.ai_knowledge_documents doc ON doc.id = f.document_id
  ORDER BY f.rrf_score DESC
  LIMIT GREATEST(p_match_count, 1);
$$ LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public;

-- Revoke and re-grant execute permissions
REVOKE ALL ON FUNCTION public.match_ai_knowledge_hybrid(uuid, uuid[], text, text, integer, real, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.match_ai_knowledge_hybrid(uuid, uuid[], text, text, integer, real, integer) TO authenticated, service_role;

-- ============================================================
-- 6. Update redeem_invitation RPC with ai_knowledge_collections guard
-- ============================================================
CREATE OR REPLACE FUNCTION public.redeem_invitation(
  p_token_hash TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_inv account_invitations%ROWTYPE;
  v_old_account_id UUID;
  v_old_account_owner UUID;
  v_has_other_members BOOLEAN;
  v_has_data BOOLEAN;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invitation has already been redeemed'
      USING ERRCODE = '22023';
  END IF;
  IF v_inv.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Invitation has expired' USING ERRCODE = '22023';
  END IF;

  SELECT p.account_id, a.owner_user_id
  INTO v_old_account_id, v_old_account_owner
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = v_caller_id
  FOR UPDATE OF p, a;

  IF v_old_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501';
  END IF;

  IF v_old_account_id = v_inv.account_id THEN
    RAISE EXCEPTION 'You are already a member of this account'
      USING ERRCODE = '23505';
  END IF;

  IF v_old_account_owner <> v_caller_id THEN
    RAISE EXCEPTION 'You are already in a shared account; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM profiles
    WHERE account_id = v_old_account_id
      AND user_id <> v_caller_id
  ) INTO v_has_other_members;

  IF v_has_other_members THEN
    RAISE EXCEPTION 'Your account has other members; remove them or transfer ownership before joining another account'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM contacts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM conversations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM broadcasts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_logs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_pending_executions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flows WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flow_runs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM pipelines WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM deals WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM message_templates WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tags WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM custom_fields WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM contact_notes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_config WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM api_keys WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM webhook_endpoints WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM quick_replies WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM notifications WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_configs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_documents WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_chunks WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_collections WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_usage_log WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_providers WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_agents WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_agent_versions WHERE account_id = v_old_account_id
    LIMIT 1
  ) INTO v_has_data;

  IF v_has_data THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  UPDATE profiles
  SET account_id = v_inv.account_id,
      account_role = v_inv.role
  WHERE user_id = v_caller_id;

  UPDATE account_invitations
  SET accepted_at = NOW(),
      accepted_by_user_id = v_caller_id
  WHERE id = v_inv.id;

  DELETE FROM accounts WHERE id = v_old_account_id;

  RETURN v_inv.account_id;
END;
$$;

ALTER FUNCTION public.redeem_invitation(TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.redeem_invitation(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.redeem_invitation(TEXT) TO authenticated;
