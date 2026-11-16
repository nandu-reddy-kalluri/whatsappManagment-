// ============================================================
// Unit Tests: RAG Evaluation Engine & Metrics Verification
//
// Invariants:
// 1. Rigorous verification of isFactCovered (exact match, word overlap, empty/edge cases).
// 2. Strict evaluation of evaluateQuery (deduplication, recall, precision, MRR, grounding).
// 3. Complete evaluateRagBenchmark workflow verification across targets and formats.
// 4. Zero explicit `any` and 100% deterministic test execution.
// ============================================================

import { describe, it, expect, vi } from 'vitest'
import {
  isFactCovered,
  evaluateQuery,
  evaluateRagBenchmark,
  type RetrievedChunkLike,
  type BenchmarkRetrievalFunction,
} from './evaluator'
import {
  BENCHMARK_TARGETS,
  type RagEvaluationQuery,
  type RagGroundTruthDataset,
  type SupportedDocFormat,
} from './types'

describe('RAG Evaluation Engine (evaluator.ts)', () => {
  describe('isFactCovered', () => {
    it('returns true for exact case-sensitive substring match', () => {
      const fact = '30-day return window'
      const context = 'All enterprise purchases include a 30-day return window from invoice date.'
      expect(isFactCovered(fact, context)).toBe(true)
    })

    it('returns true for exact case-insensitive substring match', () => {
      const fact = 'SOC 2 TYPE II'
      const context = 'The platform holds soc 2 type ii certification and ISO 27001.'
      expect(isFactCovered(fact, context)).toBe(true)
    })

    it('returns true when fact has leading or trailing whitespace', () => {
      const fact = '   HIPAA compliance   '
      const context = 'Our databases maintain hipaa compliance across all regions.'
      expect(isFactCovered(fact, context)).toBe(true)
    })

    it('returns true when word token overlap is >= 80% of significant words', () => {
      // Significant words (>2 chars): "automatic", "failover", "triggers", "within", "seconds" (5 words)
      // Context has 4 of 5 ("automatic", "failover", "triggers", "seconds" -> 4/5 = 80%)
      const fact = 'Automatic failover triggers within seconds'
      const context = 'In disaster recovery mode, automatic failover triggers after 60 seconds.'
      expect(isFactCovered(fact, context)).toBe(true)
    })

    it('returns false when word token overlap is below 80%', () => {
      // Significant words (>2 chars): "enterprise", "hardware", "replacement", "warranty", "period" (5 words)
      // Context has 3 of 5 ("enterprise", "hardware", "warranty" -> 3/5 = 60% < 80%)
      const fact = 'Enterprise hardware replacement warranty period'
      const context = 'The enterprise hardware standard warranty applies.'
      expect(isFactCovered(fact, context)).toBe(false)
    })

    it('returns false when fact is completely missing from context', () => {
      const fact = 'cryptographic erasure of backups'
      const context = 'Customer support is available 24/7 via phone and email.'
      expect(isFactCovered(fact, context)).toBe(false)
    })

    it('returns false when fact is empty string', () => {
      expect(isFactCovered('', 'Some retrieved context text')).toBe(false)
    })

    it('returns false when context is empty string', () => {
      expect(isFactCovered('SOC 2 certification', '')).toBe(false)
    })

    it('returns false when both fact and context are empty strings', () => {
      expect(isFactCovered('', '')).toBe(false)
    })

    it('handles facts with only short words (<= 2 characters)', () => {
      // Words with length <= 2 are filtered out; when empty, returns true
      const fact = 'in on at'
      const context = 'Any context here'
      expect(isFactCovered(fact, context)).toBe(true)
    })

    it('correctly parses punctuation delimiters when extracting words', () => {
      const fact = 'multi-region; database (failover) / disaster: recovery!'
      const context = 'The multi-region database failover disaster recovery procedures are tested.'
      expect(isFactCovered(fact, context)).toBe(true)
    })
  })

  describe('evaluateQuery', () => {
    const baseQuery: RagEvaluationQuery = {
      id: 'eval-test-01',
      query: 'What is the return window for hardware?',
      format: 'pdf',
      expectedDocumentIds: ['doc-warranty-policy'],
      referenceAnswer: 'The return window is 30 days.',
      keyFacts: ['30-day return window', 'replacement warranty'],
    }

    it('evaluates perfect rank 1 retrieval (recall=1, precision=1, mrr=1, grounding=1)', () => {
      const retrievedChunks: RetrievedChunkLike[] = [
        {
          id: 'chunk-1',
          documentId: 'doc-warranty-policy',
          content: 'We provide a 30-day return window and replacement warranty on all items.',
          similarity: 0.95,
        },
      ]

      const result = evaluateQuery(baseQuery, retrievedChunks, 5)

      expect(result.queryId).toBe('eval-test-01')
      expect(result.format).toBe('pdf')
      expect(result.retrievedChunkIds).toEqual(['chunk-1'])
      expect(result.retrievedDocIds).toEqual(['doc-warranty-policy'])
      expect(result.recallAt5).toBe(1.0)
      expect(result.precisionAt5).toBe(1.0)
      expect(result.reciprocalRank).toBe(1.0)
      expect(result.groundingScore).toBe(1.0)
    })

    it('deduplicates multiple chunks from the same document before metric evaluation', () => {
      // 5 chunks from only 2 distinct documents: doc-warranty-policy and doc-other
      const retrievedChunks: RetrievedChunkLike[] = [
        { id: 'c-1', documentId: 'doc-warranty-policy', content: '30-day return window.' },
        { id: 'c-2', documentId: 'doc-warranty-policy', content: 'replacement warranty.' },
        { id: 'c-3', documentId: 'doc-other', content: 'Other text.' },
        { id: 'c-4', documentId: 'doc-warranty-policy', content: 'More warranty details.' },
        { id: 'c-5', documentId: 'doc-other', content: 'Additional info.' },
      ]

      const result = evaluateQuery(baseQuery, retrievedChunks, 5)

      // Deduplicated unique documents in encounter order: ['doc-warranty-policy', 'doc-other']
      expect(result.retrievedDocIds).toEqual(['doc-warranty-policy', 'doc-other'])
      expect(result.retrievedChunkIds).toEqual(['c-1', 'c-2', 'c-3', 'c-4', 'c-5'])
      // Expected doc is doc-warranty-policy, found in top-2 unique docs
      // intersection = ['doc-warranty-policy'] (1)
      // recall = 1 / 1 = 1.0
      // precision = 1 / 2 = 0.5 (denominator is unique doc count = 2)
      // MRR = 1 / 1 = 1.0 (first doc is relevant)
      expect(result.recallAt5).toBe(1.0)
      expect(result.precisionAt5).toBe(0.5)
      expect(result.reciprocalRank).toBe(1.0)
      expect(result.groundingScore).toBe(1.0)
    })

    it('supports snake_case document_id fallback on retrieved chunks', () => {
      const retrievedChunks: RetrievedChunkLike[] = [
        {
          id: 'chunk-snake',
          document_id: 'doc-warranty-policy',
          content: '30-day return window and replacement warranty.',
        },
      ]

      const result = evaluateQuery(baseQuery, retrievedChunks, 5)

      expect(result.retrievedDocIds).toEqual(['doc-warranty-policy'])
      expect(result.recallAt5).toBe(1.0)
      expect(result.reciprocalRank).toBe(1.0)
    })

    it('evaluates degraded retrieval rank 3 (recall=1, precision=1/3, mrr=1/3)', () => {
      const retrievedChunks: RetrievedChunkLike[] = [
        { id: 'c-1', documentId: 'doc-unrelated-1', content: 'Unrelated content 1.' },
        { id: 'c-2', documentId: 'doc-unrelated-2', content: 'Unrelated content 2.' },
        {
          id: 'c-3',
          documentId: 'doc-warranty-policy',
          content: 'Enterprise hardware: 30-day return window and replacement warranty.',
        },
      ]

      const result = evaluateQuery(baseQuery, retrievedChunks, 5)

      expect(result.retrievedDocIds).toEqual([
        'doc-unrelated-1',
        'doc-unrelated-2',
        'doc-warranty-policy',
      ])
      expect(result.recallAt5).toBe(1.0)
      expect(result.precisionAt5).toBeCloseTo(1 / 3, 5)
      expect(result.reciprocalRank).toBeCloseTo(1 / 3, 5)
      expect(result.groundingScore).toBe(1.0)
    })

    it('evaluates empty retrieval results (0 chunks)', () => {
      const result = evaluateQuery(baseQuery, [], 5)

      expect(result.retrievedChunkIds).toEqual([])
      expect(result.retrievedDocIds).toEqual([])
      expect(result.recallAt5).toBe(0)
      expect(result.precisionAt5).toBe(0)
      expect(result.reciprocalRank).toBe(0)
      expect(result.groundingScore).toBe(0)
    })

    it('evaluates completely unrelated retrieval results', () => {
      const retrievedChunks: RetrievedChunkLike[] = [
        { id: 'c-1', documentId: 'doc-irrelevant-1', content: 'Irrelevant text 1.' },
        { id: 'c-2', documentId: 'doc-irrelevant-2', content: 'Irrelevant text 2.' },
      ]

      const result = evaluateQuery(baseQuery, retrievedChunks, 5)

      expect(result.recallAt5).toBe(0)
      expect(result.precisionAt5).toBe(0)
      expect(result.reciprocalRank).toBe(0)
      expect(result.groundingScore).toBe(0)
    })

    it('evaluates partial key fact grounding correctly', () => {
      // Base query requires 2 key facts: '30-day return window' and 'replacement warranty'
      // Context contains only '30-day return window'
      const retrievedChunks: RetrievedChunkLike[] = [
        {
          id: 'c-1',
          documentId: 'doc-warranty-policy',
          content: 'Customers receive a 30-day return window on all purchases.',
        },
      ]

      const result = evaluateQuery(baseQuery, retrievedChunks, 5)

      expect(result.recallAt5).toBe(1.0)
      expect(result.groundingScore).toBe(0.5)
    })

    it('handles queries with multiple expected documents', () => {
      const multiDocQuery: RagEvaluationQuery = {
        id: 'eval-multi-01',
        query: 'Compare policy Alpha and Beta',
        format: 'pdf',
        expectedDocumentIds: ['doc-A', 'doc-B'],
        referenceAnswer: 'Comparison answer for alpha and beta',
        keyFacts: ['Policy Alpha features', 'Policy Beta stipulations'],
      }

      // Retrieved doc-A and doc-C (1 of 2 expected documents retrieved)
      // Content contains Policy Alpha features, but completely lacks Policy Beta stipulations
      const retrievedChunks: RetrievedChunkLike[] = [
        { id: 'c-1', documentId: 'doc-A', content: 'Policy Alpha features details.' },
        { id: 'c-2', documentId: 'doc-C', content: 'Unrelated doc-C details.' },
      ]

      const result = evaluateQuery(multiDocQuery, retrievedChunks, 5)

      expect(result.recallAt5).toBe(0.5) // 1 found / 2 expected
      expect(result.precisionAt5).toBe(0.5) // 1 relevant / 2 retrieved
      expect(result.reciprocalRank).toBe(1.0) // doc-A is at rank 1
      expect(result.groundingScore).toBe(0.5) // Alpha covered, Beta missing
    })

    it('handles query with empty expectedDocumentIds edge case', () => {
      const emptyExpectedQuery: RagEvaluationQuery = {
        id: 'eval-empty-expected',
        query: 'General query with no specific doc expectation',
        format: 'txt',
        expectedDocumentIds: [],
        referenceAnswer: 'Answer text',
        keyFacts: ['Some fact'],
      }

      const retrievedChunks: RetrievedChunkLike[] = [
        { id: 'c-1', documentId: 'doc-any', content: 'Some fact mentioned.' },
      ]

      const result = evaluateQuery(emptyExpectedQuery, retrievedChunks, 5)

      // When expectedDocumentIds is empty, recall is 1.0 (expectedSet.size === 0)
      expect(result.recallAt5).toBe(1.0)
      // intersection with empty set is 0 -> precision is 0
      expect(result.precisionAt5).toBe(0.0)
      expect(result.reciprocalRank).toBe(0.0)
      expect(result.groundingScore).toBe(1.0)
    })

    it('handles query with empty keyFacts edge case', () => {
      const emptyFactsQuery: RagEvaluationQuery = {
        id: 'eval-empty-facts',
        query: 'Query without key facts',
        format: 'txt',
        expectedDocumentIds: ['doc-1'],
        referenceAnswer: 'Answer text',
        keyFacts: [],
      }

      const retrievedChunks: RetrievedChunkLike[] = [
        { id: 'c-1', documentId: 'doc-1', content: 'Some content.' },
      ]

      const result = evaluateQuery(emptyFactsQuery, retrievedChunks, 5)

      expect(result.groundingScore).toBe(1.0)
    })

    it('slices retrieved documents and chunk IDs to topK', () => {
      const chunks: RetrievedChunkLike[] = Array.from({ length: 8 }, (_, i) => ({
        id: `chunk-${i}`,
        documentId: `doc-${i}`,
        content: `Content ${i}`,
      }))

      const result = evaluateQuery(baseQuery, chunks, 3)

      expect(result.retrievedChunkIds).toHaveLength(3)
      expect(result.retrievedDocIds).toHaveLength(3)
      expect(result.retrievedDocIds).toEqual(['doc-0', 'doc-1', 'doc-2'])
    })

    it('handles chunks with null or undefined content safely', () => {
      const chunks: RetrievedChunkLike[] = [
        { id: 'c-1', documentId: 'doc-warranty-policy', content: undefined },
        { id: 'c-2', documentId: 'doc-warranty-policy' },
      ]

      expect(() => evaluateQuery(baseQuery, chunks, 5)).not.toThrow()
      const result = evaluateQuery(baseQuery, chunks, 5)
      expect(result.groundingScore).toBe(0)
    })
  })

  describe('evaluateRagBenchmark', () => {
    const mockDataset: RagGroundTruthDataset = {
      version: '1.0.0-test',
      description: 'Test synthetic dataset for benchmark runner',
      triples: [
        {
          id: 'test-pdf-1',
          query: 'Query PDF 1',
          format: 'pdf',
          expectedDocumentIds: ['doc-pdf-1'],
          referenceAnswer: 'Answer PDF 1',
          keyFacts: ['Fact PDF 1'],
        },
        {
          id: 'test-docx-1',
          query: 'Query DOCX 1',
          format: 'docx',
          expectedDocumentIds: ['doc-docx-1'],
          referenceAnswer: 'Answer DOCX 1',
          keyFacts: ['Fact DOCX 1'],
        },
        {
          id: 'test-csv-1',
          query: 'Query CSV 1',
          format: 'csv',
          expectedDocumentIds: ['doc-csv-1'],
          referenceAnswer: 'Answer CSV 1',
          keyFacts: ['Fact CSV 1'],
        },
        {
          id: 'test-markdown-1',
          query: 'Query MD 1',
          format: 'markdown',
          expectedDocumentIds: ['doc-md-1'],
          referenceAnswer: 'Answer MD 1',
          keyFacts: ['Fact MD 1'],
        },
        {
          id: 'test-txt-1',
          query: 'Query TXT 1',
          format: 'txt',
          expectedDocumentIds: ['doc-txt-1'],
          referenceAnswer: 'Answer TXT 1',
          keyFacts: ['Fact TXT 1'],
        },
        {
          id: 'test-crawl-1',
          query: 'Query Crawl 1',
          format: 'crawl',
          expectedDocumentIds: ['doc-crawl-1'],
          referenceAnswer: 'Answer Crawl 1',
          keyFacts: ['Fact Crawl 1'],
        },
      ],
    }

    it('evaluates benchmark with 100% passing metrics when retrieval is perfect', async () => {
      const mockRetrieve: BenchmarkRetrievalFunction = vi.fn(async (query, format) => {
        const triple = mockDataset.triples.find((t) => t.query === query && t.format === format)
        const docId = triple?.expectedDocumentIds[0] || 'doc-default'
        const fact = triple?.keyFacts[0] || 'Fact default'

        return {
          chunks: [
            {
              id: `chunk-${docId}`,
              documentId: docId,
              content: `Ground truth containing ${fact}.`,
              similarity: 0.99,
            },
          ],
        }
      })

      const metrics = await evaluateRagBenchmark({
        dataset: mockDataset,
        retrieve: mockRetrieve,
      })

      expect(metrics.totalQueries).toBe(6)
      expect(metrics.recallAt5).toBe(1.0)
      expect(metrics.precisionAt5).toBe(1.0)
      expect(metrics.mrr).toBe(1.0)
      expect(metrics.groundingScore).toBe(1.0)
      expect(metrics.passed).toBe(true)
      expect(mockRetrieve).toHaveBeenCalledTimes(6)

      // Format breakdown checks
      expect(metrics.formatBreakdown).toBeDefined()
      const formats: SupportedDocFormat[] = ['pdf', 'docx', 'csv', 'markdown', 'txt', 'crawl']
      for (const fmt of formats) {
        expect(metrics.formatBreakdown?.[fmt]).toBeDefined()
        expect(metrics.formatBreakdown?.[fmt].count).toBe(1)
        expect(metrics.formatBreakdown?.[fmt].recallAt5).toBe(1.0)
        expect(metrics.formatBreakdown?.[fmt].precisionAt5).toBe(1.0)
        expect(metrics.formatBreakdown?.[fmt].mrr).toBe(1.0)
        expect(metrics.formatBreakdown?.[fmt].groundingScore).toBe(1.0)
      }
    })

    it('supports direct array return type from retrieve function', async () => {
      const mockRetrieve: BenchmarkRetrievalFunction = vi.fn(async (query, format) => {
        const triple = mockDataset.triples.find((t) => t.query === query && t.format === format)
        return [
          {
            id: 'c-direct',
            documentId: triple?.expectedDocumentIds[0] || 'doc',
            content: triple?.keyFacts[0] || '',
          },
        ]
      })

      const metrics = await evaluateRagBenchmark({
        dataset: mockDataset,
        retrieve: mockRetrieve,
      })

      expect(metrics.totalQueries).toBe(6)
      expect(metrics.passed).toBe(true)
      expect(metrics.recallAt5).toBe(1.0)
    })

    it('reports passed: false when Recall@5 is below threshold', async () => {
      // 0.85 threshold: 5 of 6 queries succeed -> 5/6 = 0.833 < 0.85 -> fails
      let callCount = 0
      const mockRetrieve: BenchmarkRetrievalFunction = vi.fn(async () => {
        callCount++
        if (callCount === 6) {
          // 6th query returns empty chunks
          return { chunks: [] }
        }
        const triple = mockDataset.triples[callCount - 1]
        return {
          chunks: [
            {
              id: `chunk-${triple.id}`,
              documentId: triple.expectedDocumentIds[0],
              content: triple.keyFacts.join(' '),
            },
          ],
        }
      })

      const metrics = await evaluateRagBenchmark({
        dataset: mockDataset,
        retrieve: mockRetrieve,
      })

      expect(metrics.recallAt5).toBeCloseTo(5 / 6, 4)
      expect(metrics.recallAt5).toBeLessThan(BENCHMARK_TARGETS.minRecallAt5)
      expect(metrics.passed).toBe(false)
    })

    it('reports passed: false when Precision@5 is below threshold (0.60)', async () => {
      // Retrieve 1 relevant document and 4 irrelevant documents for every query
      // Precision for each query = 1 / 5 = 0.20 < 0.60
      const mockRetrieve: BenchmarkRetrievalFunction = vi.fn(async (query, format) => {
        const triple = mockDataset.triples.find((t) => t.query === query && t.format === format)
        const relevantDoc = triple?.expectedDocumentIds[0] || 'doc-relevant'
        return {
          chunks: [
            {
              id: 'c-rel',
              documentId: relevantDoc,
              content: triple?.keyFacts.join(' ') || '',
            },
            { id: 'c-irrel-1', documentId: 'irrelevant-1', content: 'Noise 1' },
            { id: 'c-irrel-2', documentId: 'irrelevant-2', content: 'Noise 2' },
            { id: 'c-irrel-3', documentId: 'irrelevant-3', content: 'Noise 3' },
            { id: 'c-irrel-4', documentId: 'irrelevant-4', content: 'Noise 4' },
          ],
        }
      })

      const metrics = await evaluateRagBenchmark({
        dataset: mockDataset,
        retrieve: mockRetrieve,
      })

      expect(metrics.recallAt5).toBe(1.0)
      expect(metrics.precisionAt5).toBeCloseTo(0.2, 4)
      expect(metrics.precisionAt5).toBeLessThan(BENCHMARK_TARGETS.minPrecisionAt5)
      expect(metrics.passed).toBe(false)
    })

    it('reports passed: false when Grounding score is below threshold (0.95)', async () => {
      // Relevant docs retrieved at rank 1, but chunks contain no text or missing key facts
      const mockRetrieve: BenchmarkRetrievalFunction = vi.fn(async (query, format) => {
        const triple = mockDataset.triples.find((t) => t.query === query && t.format === format)
        return {
          chunks: [
            {
              id: 'c-rel',
              documentId: triple?.expectedDocumentIds[0] || 'doc',
              content: 'Completely ungrounded hallucination context without required entities.',
            },
          ],
        }
      })

      const metrics = await evaluateRagBenchmark({
        dataset: mockDataset,
        retrieve: mockRetrieve,
      })

      expect(metrics.recallAt5).toBe(1.0)
      expect(metrics.precisionAt5).toBe(1.0)
      expect(metrics.mrr).toBe(1.0)
      expect(metrics.groundingScore).toBe(0.0)
      expect(metrics.groundingScore).toBeLessThan(BENCHMARK_TARGETS.minGrounding)
      expect(metrics.passed).toBe(false)
    })

    it('handles empty dataset gracefully without crashing', async () => {
      const emptyDataset: RagGroundTruthDataset = {
        version: 'empty-1.0',
        description: 'Empty dataset',
        triples: [],
      }

      const mockRetrieve: BenchmarkRetrievalFunction = vi.fn()

      const metrics = await evaluateRagBenchmark({
        dataset: emptyDataset,
        retrieve: mockRetrieve,
      })

      expect(metrics.totalQueries).toBe(0)
      expect(metrics.recallAt5).toBe(0)
      expect(metrics.precisionAt5).toBe(0)
      expect(metrics.mrr).toBe(0)
      expect(metrics.groundingScore).toBe(0)
      expect(metrics.passed).toBe(false)
      expect(metrics.queryResults).toEqual([])
      expect(mockRetrieve).not.toHaveBeenCalled()
    })
  })
})
