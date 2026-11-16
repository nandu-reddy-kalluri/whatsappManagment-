// ============================================================
// Central Agent Runtime — Phase 5 Decoupled Knowledge Search Stub
//
// Provides a safe, controlled stub for `knowledge_search` (RAG)
// prior to the completion of Phase 5 (Knowledge & RAG with pgvector).
//
// Key Guarantees:
// 1. Non-Crashing Fallback: Never throws an unhandled error or crashes the turn.
// 2. Structured Response: Informs the LLM that grounded RAG is not yet enabled.
// 3. Graceful LLM Recovery: The LLM answers using general prompt instructions.
// ============================================================

import type { KnowledgeSearchInput } from './schemas'
import type { ToolExecutionResult } from '../types'

/**
 * Executes a controlled fallback for knowledge search prior to Phase 5.
 */
export async function executeKnowledgeSearchStub(
  params: KnowledgeSearchInput,
  toolCallId: string,
): Promise<ToolExecutionResult> {
  const startTime = performance.now()

  // Simulate a realistic sub-10ms stub retrieval
  const output = {
    status: 'unavailable',
    message:
      'Knowledge base retrieval (RAG) is not configured for this workspace yet. It will be enabled in Phase 5. Please answer using your system instructions and general knowledge.',
    query: params.query,
    results: [],
  }

  const latencyMs = Math.round(performance.now() - startTime)

  return {
    toolCallId,
    toolName: 'knowledge_search',
    success: false,
    unavailable: true,
    output,
    latencyMs,
  }
}

// Re-export production executeKnowledgeSearch for full backward compatibility
export { executeKnowledgeSearch } from './knowledge'


