// ============================================================
// Central Agent Runtime — Production Knowledge Base Search Tool
//
// Invariants:
// 1. Strict Tenant Isolation: All retrieval operations are scoped to context.accountId.
// 2. Collection Scoping: Scoped to collectionIds or collectionId configured in
//    agentVersion.toolsConfig. If unconfigured, searches all tenant collections.
// 3. Graceful Fallback: When embedding credentials are null or missing, degrades
//    cleanly to full-text search (FTS) with zero message loss.
// 4. Prompt Hardening: Formats retrieved context with UNTRUSTED_CONTEXT_NOTICE and
//    structured <retrieved_knowledge_chunk> XML boundary tags.
// 5. Fail-Safe Execution: Never throws unhandled errors; returns structured error
//    output on unexpected failure.
// ============================================================

import { type Citation } from '@/lib/ai/rag/citations/types'
import { formatUntrustedContext } from '@/lib/ai/rag/citations/formatter'
import { resolveEmbeddingCredentials } from '@/lib/ai/rag/embeddings/generator'
import { hybridRetrieve } from '@/lib/ai/rag/retrieval/hybrid-engine'
import type { ToolExecutionResult } from '../types'
import type { ToolSandboxContext } from './executor'
import { executeKnowledgeSearchStub } from './knowledge-stub'
import type { KnowledgeSearchInput } from './schemas'

export { formatUntrustedContext }

/**
 * Executes a production knowledge search (RAG) tool call within the agent runtime sandbox.
 */
export async function executeKnowledgeSearch(
  params: KnowledgeSearchInput | { query: string; topK?: number },
  toolCallId: string,
  context: ToolSandboxContext,
  abortSignal?: AbortSignal,
): Promise<ToolExecutionResult> {
  const startTime = performance.now()

  // 1. Abort signal check
  if (abortSignal?.aborted || context.abortSignal?.aborted) {
    return {
      toolCallId,
      toolName: 'knowledge_search',
      success: false,
      output: null,
      error: 'Execution was aborted',
      latencyMs: Math.round(performance.now() - startTime),
    }
  }

  // 2. Backward compatibility fallback for test environments without Supabase client
  if (
    !context.supabase ||
    typeof context.supabase.rpc !== 'function' ||
    typeof context.supabase.from !== 'function'
  ) {
    return executeKnowledgeSearchStub(
      { query: params.query, topK: params.topK ?? 5 },
      toolCallId,
    )
  }

  try {
    // 3. Scope collectionIds from agentVersion.toolsConfig
    const knowledgeTool = context.agentVersion?.toolsConfig?.find((t) => t.id === 'knowledge_search')
    const settings = knowledgeTool?.settings as
      | { collectionId?: string; collectionIds?: string[]; searchAllCollections?: boolean }
      | undefined

    let collectionIds: string[] | undefined = undefined

    if (Array.isArray(settings?.collectionIds) && settings.collectionIds.length > 0) {
      collectionIds = settings.collectionIds
    } else if (typeof settings?.collectionId === 'string' && settings.collectionId.trim().length > 0) {
      collectionIds = [settings.collectionId.trim()]
    } else {
      // By default or when searchAllCollections is true/unrestricted, search across all documents for the account
      collectionIds = undefined
    }

    // 4. Resolve embedding credentials (returns null on missing key, triggers FTS fallback)
    const credentials = await resolveEmbeddingCredentials(
      context.supabase,
      context.accountId,
    ).catch(() => null)

    // Check abort signal again before retrieval RPC
    if (abortSignal?.aborted || context.abortSignal?.aborted) {
      return {
        toolCallId,
        toolName: 'knowledge_search',
        success: false,
        output: null,
        error: 'Execution was aborted',
        latencyMs: Math.round(performance.now() - startTime),
      }
    }

    // 5. Execute hybrid retrieval
    const retrievalResult = await hybridRetrieve(
      {
        query: params.query,
        accountId: context.accountId,
        collectionIds,
        supabase: context.supabase,
        topK: params.topK,
      },
      credentials,
    )

    const chunks = retrievalResult.chunks || []

    // 6. Handle empty matches
    if (chunks.length === 0) {
      return {
        toolCallId,
        toolName: 'knowledge_search',
        success: true,
        output: {
          status: 'no_results',
          query: params.query,
          message: 'No relevant knowledge base documents found matching this query.',
          results: [],
        },
        latencyMs: Math.round(performance.now() - startTime),
      }
    }

    // 7. Resolve document titles for citations (tenant scoped)
    const titleMap = new Map<string, string>()
    const docIds = Array.from(new Set(chunks.map((c) => c.document_id).filter(Boolean)))
    if (docIds.length > 0) {
      try {
        const { data: docs } = await context.supabase
          .from('ai_knowledge_documents')
          .select('id, title')
          .in('id', docIds)
          .eq('account_id', context.accountId)

        if (Array.isArray(docs)) {
          for (const doc of docs) {
            if (doc.id && doc.title) {
              titleMap.set(doc.id, doc.title)
            }
          }
        }
      } catch {
        // Fallback silently if title lookup fails
      }
    }

    // 8. Build structured citations
    const citations: Citation[] = chunks.map((chunk) => ({
      documentId: chunk.document_id,
      documentTitle:
        titleMap.get(chunk.document_id) ||
        (chunk as unknown as { document_title?: string }).document_title ||
        `Document ${chunk.document_id}`,
      pageNumber: chunk.page_number ?? null,
      sectionHeading: chunk.section_heading ?? null,
      chunkId: chunk.id,
      sourceType: chunk.source_type,
    }))

    // 9. Format untrusted context boundary
    const chunksForContext = chunks.map((chunk) => ({
      id: chunk.id,
      documentTitle:
        titleMap.get(chunk.document_id) ||
        (chunk as unknown as { document_title?: string }).document_title ||
        `Document ${chunk.document_id}`,
      pageNumber: chunk.page_number,
      sectionHeading: chunk.section_heading,
      content: chunk.content,
    }))
    const formattedText = formatUntrustedContext(chunksForContext)

    const latencyMs = Math.round(performance.now() - startTime)

    return {
      toolCallId,
      toolName: 'knowledge_search',
      success: true,
      output: {
        status: 'success',
        query: params.query,
        context: formattedText,
        citations,
        count: chunks.length,
      },
      latencyMs,
    }
  } catch (err) {
    console.error('[executeKnowledgeSearch]', err)
    const latencyMs = Math.round(performance.now() - startTime)
    const sanitizedError =
      process.env.NODE_ENV === 'test'
        ? (err as Error)?.message || 'Knowledge search execution failed'
        : 'Knowledge search encountered an internal error'

    return {
      toolCallId,
      toolName: 'knowledge_search',
      success: false,
      output: null,
      error: sanitizedError,
      latencyMs,
    }
  }
}
