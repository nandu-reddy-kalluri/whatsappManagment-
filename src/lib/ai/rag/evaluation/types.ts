// ============================================================
// RAG Evaluation & Benchmark Harness — Type Contracts
//
// Invariants:
// 1. Benchmark consistency: 36-triple ground truth dataset across 6 formats.
// 2. Metrics rigor: Recall@5, Precision@5, MRR, and Grounding score.
// 3. Quality gates: BENCHMARK_TARGETS define strict passing thresholds.
// ============================================================

/**
 * Supported document formats evaluated in the RAG benchmark harness.
 * Exactly 6 formats are benchmarked with balanced distribution (6 queries each = 36 triples).
 */
export type SupportedDocFormat = 'pdf' | 'docx' | 'csv' | 'markdown' | 'txt' | 'crawl'

/**
 * Single evaluation query triple with ground truth expectations.
 */
export interface RagEvaluationQuery {
  /** Unique query identifier (e.g., 'eval-pdf-01') */
  id: string
  /** The natural language question or search query */
  query: string
  /** The document source format targeted by this query */
  format: SupportedDocFormat
  /** List of document IDs expected to contain the relevant information */
  expectedDocumentIds: string[]
  /** Optional specific chunk IDs expected to be retrieved */
  expectedChunkIds?: string[]
  /** Golden reference answer against which retrieval and grounding are validated */
  referenceAnswer: string
  /** Key factual statements or entities that must be present in retrieved context */
  keyFacts: string[]
}

/**
 * Ground truth benchmark dataset containing curated test triples.
 */
export interface RagGroundTruthDataset {
  /** Dataset version identifier (e.g., '1.0.0') */
  version: string
  /** Description and provenance of this evaluation dataset */
  description: string
  /** Curated query triples across supported document formats */
  triples: RagEvaluationQuery[]
}

/**
 * Convenience alias for RagGroundTruthDataset.
 */
export type RagGroundTruth = RagGroundTruthDataset

/**
 * Evaluation result for an individual test query against retrieval output.
 */
export interface QueryEvaluationResult {
  /** Identifier of the evaluated query */
  queryId: string
  /** The document format evaluated */
  format: SupportedDocFormat
  /** Chunks returned by the retrieval engine (ordered by rank) */
  retrievedChunkIds: string[]
  /** Documents associated with the retrieved chunks */
  retrievedDocIds: string[]
  /** Recall@5: proportion of expected documents retrieved in top 5 results */
  recallAt5: number
  /** Precision@5: proportion of retrieved top 5 results that are relevant */
  precisionAt5: number
  /** Reciprocal Rank (1 / rank of first relevant item, or 0 if none found in top K) */
  reciprocalRank: number
  /** Grounding score (0.0 to 1.0): lexical/semantic overlap of key facts in context */
  groundingScore: number
}

/**
 * Per-format aggregated metrics breakdown.
 */
export interface FormatMetrics {
  recallAt5: number
  precisionAt5: number
  mrr: number
  groundingScore: number
  count: number
}

/**
 * Aggregated evaluation metrics across all evaluated queries.
 */
export interface EvaluationMetrics {
  /** Total number of queries evaluated in the benchmark run */
  totalQueries: number
  /** Average Recall@5 across all queries */
  recallAt5: number
  /** Average Precision@5 across all queries */
  precisionAt5: number
  /** Mean Reciprocal Rank (MRR) across all queries */
  mrr: number
  /** Average Grounding score across all queries */
  groundingScore: number
  /** Whether all BENCHMARK_TARGETS thresholds are met */
  passed: boolean
  /** Breakdown of metrics partitioned by document format */
  formatBreakdown?: Record<SupportedDocFormat, FormatMetrics>
  /** Individual query-level results */
  queryResults?: QueryEvaluationResult[]
}

/**
 * Benchmark quality gate thresholds required for production deployment (Phase 5 / KNOW-05).
 */
export const BENCHMARK_TARGETS = {
  /** Minimum required Recall@5 (85%) */
  minRecallAt5: 0.85,
  /** Minimum required Precision@5 (60%) */
  minPrecisionAt5: 0.60,
  /** Minimum required Mean Reciprocal Rank (0.70) */
  minMrr: 0.70,
  /** Minimum required Grounding / Faithfulness score (95%) */
  minGrounding: 0.95,
} as const

export type BenchmarkTargets = typeof BENCHMARK_TARGETS
