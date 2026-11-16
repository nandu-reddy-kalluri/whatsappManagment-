// ============================================================
// Integration Tests: RAG Standardized 36-Triple Benchmark Runner
//
// Invariants:
// 1. Authoritative 36-triple ground-truth dataset integrity (exactly 6 triples across 6 formats).
// 2. High-fidelity synthetic oracle passes all BENCHMARK_TARGETS quality gates:
//    - Recall@5 >= 0.85
//    - Precision@5 >= 0.60
//    - MRR >= 0.70
//    - Grounding >= 0.95
// 3. Degraded/noisy retrieval simulations guarantee that failing thresholds are NOT falsely reported as passed.
// 4. Repeated chunk deduplication, missing documents, and deny-by-default collection scoping edge cases.
// ============================================================

import { describe, it, expect, vi } from 'vitest'
import benchmarkDataset from './benchmark-36-triples.json'
import {
  evaluateRagBenchmark,
  type BenchmarkRetrievalFunction,
  type RetrievedChunkLike,
} from './evaluator'
import {
  BENCHMARK_TARGETS,
  type RagGroundTruthDataset,
  type SupportedDocFormat,
} from './types'

describe('Standardized 36-Triple RAG Benchmark Runner (KNOW-05)', () => {
  const dataset = benchmarkDataset as RagGroundTruthDataset
  const supportedFormats: SupportedDocFormat[] = [
    'pdf',
    'docx',
    'csv',
    'markdown',
    'txt',
    'crawl',
  ]

  describe('Ground-Truth Benchmark Dataset Schema Integrity', () => {
    it('contains version string and description metadata', () => {
      expect(typeof dataset.version).toBe('string')
      expect(dataset.version.length).toBeGreaterThan(0)
      expect(typeof dataset.description).toBe('string')
      expect(dataset.description.length).toBeGreaterThan(0)
    })

    it('contains exactly 36 curated evaluation triples', () => {
      expect(dataset.triples).toHaveLength(36)
    })

    it('contains exactly 6 balanced evaluation triples per supported format', () => {
      const formatCounts: Record<string, number> = {}

      for (const triple of dataset.triples) {
        formatCounts[triple.format] = (formatCounts[triple.format] || 0) + 1
      }

      for (const format of supportedFormats) {
        expect(
          formatCounts[format],
          `Format '${format}' must have exactly 6 triples in ground truth dataset`,
        ).toBe(6)
      }

      expect(Object.keys(formatCounts)).toHaveLength(6)
    })

    it('guarantees unique and non-empty identifiers for all 36 triples', () => {
      const idSet = new Set<string>()

      for (const triple of dataset.triples) {
        expect(triple.id).toBeTruthy()
        expect(typeof triple.id).toBe('string')
        expect(idSet.has(triple.id)).toBe(false)
        idSet.add(triple.id)
      }

      expect(idSet.size).toBe(36)
    })

    it('guarantees valid queries, reference answers, expected documents, and key facts', () => {
      for (const triple of dataset.triples) {
        // Query must be non-empty and reasonably descriptive
        expect(typeof triple.query).toBe('string')
        expect(triple.query.trim().length).toBeGreaterThan(10)

        // Format must be one of the 6 supported formats
        expect(supportedFormats).toContain(triple.format)

        // Expected documents must have at least one valid docId
        expect(Array.isArray(triple.expectedDocumentIds)).toBe(true)
        expect(triple.expectedDocumentIds.length).toBeGreaterThanOrEqual(1)
        for (const docId of triple.expectedDocumentIds) {
          expect(typeof docId).toBe('string')
          expect(docId.trim().length).toBeGreaterThan(0)
        }

        // Reference answer must be non-empty
        expect(typeof triple.referenceAnswer).toBe('string')
        expect(triple.referenceAnswer.trim().length).toBeGreaterThan(15)

        // Key facts must have at least one factual statement
        expect(Array.isArray(triple.keyFacts)).toBe(true)
        expect(triple.keyFacts.length).toBeGreaterThanOrEqual(1)
        for (const fact of triple.keyFacts) {
          expect(typeof fact).toBe('string')
          expect(fact.trim().length).toBeGreaterThan(2)
        }
      }
    })
  })

  describe('Full 36-Triple Executable Benchmark Simulation', () => {
    it('executes full 36-query suite with golden retrieval oracle meeting all quality gates', async () => {
      // Golden oracle simulates ideal retrieval: returns expected documents and chunk text with key facts
      const goldenOracle: BenchmarkRetrievalFunction = vi.fn(async (query, format) => {
        const triple = dataset.triples.find(
          (t) => t.query === query && t.format === format,
        )
        if (!triple) {
          throw new Error(`Triple not found for query: ${query}`)
        }

        const chunks: RetrievedChunkLike[] = triple.expectedDocumentIds.map((docId, index) => ({
          id: `chunk-${triple.id}-${index + 1}`,
          documentId: docId,
          content: `${triple.referenceAnswer} ${triple.keyFacts.join('. ')}`,
          similarity: 0.95 - index * 0.05,
        }))

        return { chunks }
      })

      const benchmarkMetrics = await evaluateRagBenchmark({
        dataset,
        retrieve: goldenOracle,
        topK: 5,
      })

      expect(benchmarkMetrics.totalQueries).toBe(36)
      expect(goldenOracle).toHaveBeenCalledTimes(36)

      // Quality gate assertions against BENCHMARK_TARGETS
      expect(benchmarkMetrics.recallAt5).toBeGreaterThanOrEqual(BENCHMARK_TARGETS.minRecallAt5)
      expect(benchmarkMetrics.precisionAt5).toBeGreaterThanOrEqual(BENCHMARK_TARGETS.minPrecisionAt5)
      expect(benchmarkMetrics.mrr).toBeGreaterThanOrEqual(BENCHMARK_TARGETS.minMrr)
      expect(benchmarkMetrics.groundingScore).toBeGreaterThanOrEqual(BENCHMARK_TARGETS.minGrounding)
      expect(benchmarkMetrics.passed).toBe(true)

      // Exact golden metrics
      expect(benchmarkMetrics.recallAt5).toBe(1.0)
      expect(benchmarkMetrics.precisionAt5).toBe(1.0)
      expect(benchmarkMetrics.mrr).toBe(1.0)
      expect(benchmarkMetrics.groundingScore).toBe(1.0)

      // Format breakdown assertions across all 6 formats
      expect(benchmarkMetrics.formatBreakdown).toBeDefined()
      for (const format of supportedFormats) {
        const formatStat = benchmarkMetrics.formatBreakdown?.[format]
        expect(formatStat, `Missing format breakdown for ${format}`).toBeDefined()
        expect(formatStat?.count).toBe(6)
        expect(formatStat?.recallAt5).toBe(1.0)
        expect(formatStat?.precisionAt5).toBe(1.0)
        expect(formatStat?.mrr).toBe(1.0)
        expect(formatStat?.groundingScore).toBe(1.0)
      }
    })

    it('asserts passed === false when retrieval returns empty results for all queries', async () => {
      const emptyRetrieval: BenchmarkRetrievalFunction = vi.fn(async () => ({ chunks: [] }))

      const benchmarkMetrics = await evaluateRagBenchmark({
        dataset,
        retrieve: emptyRetrieval,
      })

      expect(benchmarkMetrics.totalQueries).toBe(36)
      expect(benchmarkMetrics.recallAt5).toBe(0)
      expect(benchmarkMetrics.precisionAt5).toBe(0)
      expect(benchmarkMetrics.mrr).toBe(0)
      expect(benchmarkMetrics.groundingScore).toBe(0)
      expect(benchmarkMetrics.passed).toBe(false)
    })

    it('isolates degraded format in formatBreakdown and fails quality gates', async () => {
      // Simulate crawl format crawler failure (returns empty chunks) while all other formats succeed
      const degradedCrawlRetrieval: BenchmarkRetrievalFunction = vi.fn(async (query, format) => {
        if (format === 'crawl') {
          return { chunks: [] }
        }

        const triple = dataset.triples.find(
          (t) => t.query === query && t.format === format,
        )
        return {
          chunks: [
            {
              id: `chunk-${triple?.id}`,
              documentId: triple?.expectedDocumentIds[0] || 'doc',
              content: triple?.keyFacts.join('. ') || '',
            },
          ],
        }
      })

      const metrics = await evaluateRagBenchmark({
        dataset,
        retrieve: degradedCrawlRetrieval,
      })

      expect(metrics.totalQueries).toBe(36)

      // 30 out of 36 queries succeeded -> 30/36 = 0.8333 < 0.85 (minRecallAt5)
      expect(metrics.recallAt5).toBeCloseTo(30 / 36, 4)
      expect(metrics.recallAt5).toBeLessThan(BENCHMARK_TARGETS.minRecallAt5)
      expect(metrics.passed).toBe(false)

      // Format breakdown check: crawl format is exposed with 0s
      expect(metrics.formatBreakdown?.crawl.count).toBe(6)
      expect(metrics.formatBreakdown?.crawl.recallAt5).toBe(0)
      expect(metrics.formatBreakdown?.crawl.precisionAt5).toBe(0)
      expect(metrics.formatBreakdown?.crawl.mrr).toBe(0)
      expect(metrics.formatBreakdown?.crawl.groundingScore).toBe(0)

      // Other formats maintained 1.0
      expect(metrics.formatBreakdown?.pdf.recallAt5).toBe(1.0)
      expect(metrics.formatBreakdown?.docx.recallAt5).toBe(1.0)
      expect(metrics.formatBreakdown?.csv.recallAt5).toBe(1.0)
      expect(metrics.formatBreakdown?.markdown.recallAt5).toBe(1.0)
      expect(metrics.formatBreakdown?.txt.recallAt5).toBe(1.0)
    })

    it('asserts passed === false when ungrounded chunks cause grounding score to fail (< 0.95)', async () => {
      // Retrieval finds the correct document IDs, but content is hallucinated / lacks key facts
      const ungroundedRetrieval: BenchmarkRetrievalFunction = vi.fn(async (query, format) => {
        const triple = dataset.triples.find(
          (t) => t.query === query && t.format === format,
        )
        return {
          chunks: [
            {
              id: `chunk-${triple?.id}`,
              documentId: triple?.expectedDocumentIds[0] || 'doc',
              content: 'Unrelated background text without any of the golden key entities.',
            },
          ],
        }
      })

      const metrics = await evaluateRagBenchmark({
        dataset,
        retrieve: ungroundedRetrieval,
      })

      expect(metrics.recallAt5).toBe(1.0)
      expect(metrics.precisionAt5).toBe(1.0)
      expect(metrics.mrr).toBe(1.0)
      expect(metrics.groundingScore).toBe(0.0)
      expect(metrics.groundingScore).toBeLessThan(BENCHMARK_TARGETS.minGrounding)
      expect(metrics.passed).toBe(false)
    })

    it('asserts passed === false when noisy distractors depress Precision@5 (< 0.60)', async () => {
      // 1 relevant chunk + 4 distractor chunks per query -> precision = 1/5 = 0.20
      const noisyRetrieval: BenchmarkRetrievalFunction = vi.fn(async (query, format) => {
        const triple = dataset.triples.find(
          (t) => t.query === query && t.format === format,
        )
        return {
          chunks: [
            {
              id: 'c-rel',
              documentId: triple?.expectedDocumentIds[0] || 'doc-rel',
              content: triple?.keyFacts.join(' ') || '',
            },
            { id: 'c-noise-1', documentId: 'distractor-1', content: 'Noise 1' },
            { id: 'c-noise-2', documentId: 'distractor-2', content: 'Noise 2' },
            { id: 'c-noise-3', documentId: 'distractor-3', content: 'Noise 3' },
            { id: 'c-noise-4', documentId: 'distractor-4', content: 'Noise 4' },
          ],
        }
      })

      const metrics = await evaluateRagBenchmark({
        dataset,
        retrieve: noisyRetrieval,
      })

      expect(metrics.recallAt5).toBe(1.0)
      expect(metrics.precisionAt5).toBeCloseTo(0.2, 4)
      expect(metrics.precisionAt5).toBeLessThan(BENCHMARK_TARGETS.minPrecisionAt5)
      expect(metrics.passed).toBe(false)
    })
  })

  describe('Deduplication & Scoping Invariant Verification', () => {
    it('verifies that repeated document chunks do not distort ranking or inflate precision', async () => {
      // Return 5 chunks belonging to the exact same document ID
      const singleTripleDataset: RagGroundTruthDataset = {
        version: '1.0.0-test',
        description: 'Single query duplicate chunk test',
        triples: [dataset.triples[0]],
      }

      const repeatedChunkRetrieval: BenchmarkRetrievalFunction = vi.fn(async () => ({
        chunks: [
          { id: 'c1', documentId: 'doc-pdf-warranty-policy', content: '30-day return window' },
          { id: 'c2', documentId: 'doc-pdf-warranty-policy', content: '1-year standard replacement warranty' },
          { id: 'c3', documentId: 'doc-pdf-warranty-policy', content: 'Hardware warranty terms' },
          { id: 'c4', documentId: 'doc-pdf-warranty-policy', content: 'Replacement criteria' },
          { id: 'c5', documentId: 'doc-pdf-warranty-policy', content: 'Warranty claim submission' },
        ],
      }))

      const metrics = await evaluateRagBenchmark({
        dataset: singleTripleDataset,
        retrieve: repeatedChunkRetrieval,
      })

      // After deduplication, topDocIds has 1 document: 'doc-pdf-warranty-policy'
      // precisionDenom = min(5, max(1, 1)) = 1
      // intersection = 1
      // precision = 1 / 1 = 1.0
      expect(metrics.recallAt5).toBe(1.0)
      expect(metrics.precisionAt5).toBe(1.0)
      expect(metrics.mrr).toBe(1.0)
      expect(metrics.groundingScore).toBe(1.0)
      expect(metrics.queryResults?.[0].retrievedDocIds).toEqual(['doc-pdf-warranty-policy'])
      expect(metrics.queryResults?.[0].retrievedChunkIds).toEqual(['c1', 'c2', 'c3', 'c4', 'c5'])
    })

    it('simulates deny-by-default collection restriction: unconfigured agent gets 0 results and fails benchmark', async () => {
      // Simulating tenant sandbox where an agent has NO collections configured (deny-by-default)
      const denyByDefaultScopedRetrieval: BenchmarkRetrievalFunction = vi.fn(async () => {
        // Agent tool settings has empty collectionIds -> returns empty results
        return { chunks: [] }
      })

      const metrics = await evaluateRagBenchmark({
        dataset,
        retrieve: denyByDefaultScopedRetrieval,
      })

      expect(metrics.passed).toBe(false)
      expect(metrics.recallAt5).toBe(0)
      expect(metrics.groundingScore).toBe(0)
    })
  })
})
