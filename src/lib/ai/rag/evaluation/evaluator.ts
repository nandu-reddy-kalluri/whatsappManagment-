// ============================================================
// RAG Evaluation & Benchmark Harness — Evaluator Engine
//
// Invariants:
// 1. Authoritative 36-triple ground-truth benchmark execution across 6 formats.
// 2. Strict deduplication of retrieved document IDs before metric evaluation.
// 3. Exact metric calculations:
//    - Recall@5: |D_q \cap R_q^(5)| / |D_q|
//    - Precision@5: |D_q \cap R_q^(5)| / min(5, max(1, |R_q^(5)|))
//    - Reciprocal Rank (RR): 1 / rank_q of first relevant document in top 5, or 0.
//    - Grounding: proportion of keyFacts covered by retrieved context.
// 4. Strict evaluation against BENCHMARK_TARGETS (Recall >= 85%, Precision >= 60%,
//    MRR >= 0.70, Grounding >= 95%).
// ============================================================

import benchmarkData from './benchmark-36-triples.json'
import {
  BENCHMARK_TARGETS,
  type EvaluationMetrics,
  type FormatMetrics,
  type QueryEvaluationResult,
  type RagEvaluationQuery,
  type RagGroundTruthDataset,
  type SupportedDocFormat,
} from './types'

export interface RetrievedChunkLike {
  id?: string
  document_id?: string
  documentId?: string
  content?: string
  similarity?: number
  [key: string]: unknown
}

export type BenchmarkRetrievalFunction = (
  query: string,
  format: SupportedDocFormat,
) => Promise<
  | { chunks: RetrievedChunkLike[] }
  | RetrievedChunkLike[]
>

export interface EvaluateRagBenchmarkOptions {
  /** Ground-truth dataset. Defaults to the authoritative 36-triple benchmark. */
  dataset?: RagGroundTruthDataset
  /** Retrieval engine function invoked per evaluation query. */
  retrieve: BenchmarkRetrievalFunction
  /** Number of results to evaluate (defaults to 5). */
  topK?: number
}

/**
 * Checks whether a key fact is covered in the retrieved text context.
 * Performs exact normalized substring matching with word-level fallback.
 */
export function isFactCovered(fact: string, context: string): boolean {
  if (!fact || !context) return false
  const lowerFact = fact.toLowerCase().trim()
  const lowerContext = context.toLowerCase()

  if (lowerContext.includes(lowerFact)) return true

  // Word token overlap check: if >= 80% of significant words (length > 2) are present
  const words = lowerFact
    .split(/[\s,.;:!?()"/]+/)
    .map((w) => w.trim())
    .filter((w) => w.length > 2)

  if (words.length === 0) return true

  const matched = words.filter((w) => lowerContext.includes(w)).length
  return matched / words.length >= 0.8
}

/**
 * Evaluates a single query triple against retrieved chunks.
 * Deduplicates retrieved document IDs before computing ranking metrics.
 */
export function evaluateQuery(
  query: RagEvaluationQuery,
  retrievedChunks: RetrievedChunkLike[],
  topK = 5,
): QueryEvaluationResult {
  // 1. Deduplicate retrieved document IDs preserving rank order
  const seenDocIds = new Set<string>()
  const deduplicatedDocIds: string[] = []
  const retrievedChunkIds: string[] = []

  for (const chunk of retrievedChunks) {
    if (chunk.id) {
      retrievedChunkIds.push(chunk.id)
    }
    const docId = chunk.document_id || chunk.documentId
    if (docId && !seenDocIds.has(docId)) {
      seenDocIds.add(docId)
      deduplicatedDocIds.push(docId)
    }
  }

  // R_q^(5): top 5 unique documents
  const topDocIds = deduplicatedDocIds.slice(0, topK)
  const expectedSet = new Set(query.expectedDocumentIds)

  // Intersection |D_q \cap R_q^(5)|
  const intersection = topDocIds.filter((id) => expectedSet.has(id))
  const intersectionCount = intersection.length

  // 1. Recall@5 = |D_q \cap R_q^(5)| / |D_q|
  const recallAt5 = expectedSet.size > 0 ? intersectionCount / expectedSet.size : 1.0

  // 2. Precision@5 = |D_q \cap R_q^(5)| / min(5, max(1, |R_q^(5)|))
  const precisionDenom = Math.min(topK, Math.max(1, topDocIds.length))
  const precisionAt5 = intersectionCount / precisionDenom

  // 3. Reciprocal Rank (RR) = 1 / rank_q of first relevant document in top 5, or 0 if not found
  let reciprocalRank = 0
  for (let rank = 0; rank < topDocIds.length; rank++) {
    const docId = topDocIds[rank]
    if (docId && expectedSet.has(docId)) {
      reciprocalRank = 1 / (rank + 1)
      break
    }
  }

  // 4. Grounding = proportion of keyFacts covered by retrieved context
  const combinedContext = retrievedChunks.map((c) => c.content || '').join('\n')
  let coveredFactsCount = 0
  const keyFacts = query.keyFacts || []
  for (const fact of keyFacts) {
    if (isFactCovered(fact, combinedContext)) {
      coveredFactsCount++
    }
  }
  const groundingScore = keyFacts.length > 0 ? coveredFactsCount / keyFacts.length : 1.0

  return {
    queryId: query.id,
    format: query.format,
    retrievedChunkIds: retrievedChunkIds.slice(0, topK),
    retrievedDocIds: topDocIds,
    recallAt5,
    precisionAt5,
    reciprocalRank,
    groundingScore,
  }
}

/**
 * Runs the complete RAG evaluation benchmark against the ground-truth dataset.
 */
export async function evaluateRagBenchmark(
  options: EvaluateRagBenchmarkOptions,
): Promise<EvaluationMetrics> {
  const dataset = (options.dataset || benchmarkData) as RagGroundTruthDataset
  const topK = options.topK ?? 5
  const queryResults: QueryEvaluationResult[] = []

  for (const query of dataset.triples) {
    const rawResult = await options.retrieve(query.query, query.format)
    const chunks = Array.isArray(rawResult) ? rawResult : rawResult.chunks || []
    const result = evaluateQuery(query, chunks, topK)
    queryResults.push(result)
  }

  const totalQueries = queryResults.length
  if (totalQueries === 0) {
    return {
      totalQueries: 0,
      recallAt5: 0,
      precisionAt5: 0,
      mrr: 0,
      groundingScore: 0,
      passed: false,
      formatBreakdown: {} as Record<SupportedDocFormat, FormatMetrics>,
      queryResults: [],
    }
  }

  const sumRecall = queryResults.reduce((acc, r) => acc + r.recallAt5, 0)
  const sumPrecision = queryResults.reduce((acc, r) => acc + r.precisionAt5, 0)
  const sumMrr = queryResults.reduce((acc, r) => acc + r.reciprocalRank, 0)
  const sumGrounding = queryResults.reduce((acc, r) => acc + r.groundingScore, 0)

  const recallAt5 = sumRecall / totalQueries
  const precisionAt5 = sumPrecision / totalQueries
  const mrr = sumMrr / totalQueries
  const groundingScore = sumGrounding / totalQueries

  // Compute format breakdown
  const formats: SupportedDocFormat[] = ['pdf', 'docx', 'csv', 'markdown', 'txt', 'crawl']
  const formatBreakdown = {} as Record<SupportedDocFormat, FormatMetrics>

  for (const format of formats) {
    const formatItems = queryResults.filter((r) => r.format === format)
    const count = formatItems.length
    if (count > 0) {
      formatBreakdown[format] = {
        count,
        recallAt5: formatItems.reduce((acc, r) => acc + r.recallAt5, 0) / count,
        precisionAt5: formatItems.reduce((acc, r) => acc + r.precisionAt5, 0) / count,
        mrr: formatItems.reduce((acc, r) => acc + r.reciprocalRank, 0) / count,
        groundingScore: formatItems.reduce((acc, r) => acc + r.groundingScore, 0) / count,
      }
    }
  }

  const passed =
    recallAt5 >= BENCHMARK_TARGETS.minRecallAt5 &&
    precisionAt5 >= BENCHMARK_TARGETS.minPrecisionAt5 &&
    mrr >= BENCHMARK_TARGETS.minMrr &&
    groundingScore >= BENCHMARK_TARGETS.minGrounding

  return {
    totalQueries,
    recallAt5,
    precisionAt5,
    mrr,
    groundingScore,
    passed,
    formatBreakdown,
    queryResults,
  }
}
