import { describe, it, expect } from 'vitest'
import { chunkDocument, chunkSection } from './semantic-chunker'
import type { ParsedDocument } from '../extractors/types'

describe('Recursive Semantic Chunker', () => {
  it('chunks documents with heading preservation and boundary adherence', () => {
    const doc: ParsedDocument = {
      text: 'Section 1 text. Section 2 text.',
      sections: [
        {
          sectionIndex: 0,
          heading: 'Refund Policy',
          level: 1,
          content:
            'All digital service subscriptions are eligible for a full refund within 14 days of original purchase. Requests must be submitted via email or WhatsApp support. Once approved, funds return to the source payment method within 3 to 5 business days.',
        },
        {
          sectionIndex: 1,
          heading: 'Exclusions',
          level: 2,
          content:
            'Custom enterprise onboarding fees and dedicated server provisioning costs are non-refundable once infrastructure configuration has commenced. Third-party messaging provider pass-through charges cannot be refunded.',
        },
      ],
      metadata: {
        format: 'markdown',
        byteSize: 500,
        totalWords: 70,
        contentHash: 'abc123hash',
      },
    }

    const chunks = chunkDocument(doc, {
      targetChunkSize: 300,
      maxChunkSize: 500,
      overlapSize: 50,
      prependHeading: true,
    })

    expect(chunks.length).toBeGreaterThanOrEqual(2)
    expect(chunks[0].sectionHeading).toBe('Refund Policy')
    expect(chunks[0].content).toContain('[Section: Refund Policy]')
    expect(chunks[0].content).toContain('within 14 days')
    expect(chunks[0].tokenCount).toBeGreaterThan(0)
    expect(chunks[0].chunkIndex).toBe(0)

    const exclusionChunk = chunks.find((c) => c.sectionHeading === 'Exclusions')
    expect(exclusionChunk).toBeDefined()
    expect(exclusionChunk?.content).toContain('[Section: Exclusions]')
    expect(exclusionChunk?.content).toContain('onboarding fees')
  })

  it('implements sliding overlap across consecutive chunks', () => {
    // Generate a long paragraph that requires multiple chunks
    const longSentences = Array.from(
      { length: 15 },
      (_, i) => `Sentence number ${i + 1} contains important domain context for testing overlap behavior.`,
    ).join(' ')

    const section = {
      sectionIndex: 0,
      heading: 'Long Text',
      content: longSentences,
    }

    const chunks = chunkSection(section, {
      targetSize: 200,
      maxSize: 300,
      overlapSize: 60,
      prependHeading: false,
      startIndex: 0,
    })

    expect(chunks.length).toBeGreaterThan(1)

    // Verify chunk 1 has overlap with chunk 0
    const chunk0Content = chunks[0].content
    const chunk1Content = chunks[1].content

    // Some words from the tail of chunk 0 should appear in chunk 1
    const chunk0Words = chunk0Content.split(/\s+/).slice(-4)
    const hasOverlap = chunk0Words.some((w) => chunk1Content.includes(w))
    expect(hasOverlap).toBe(true)
  })

  it('handles empty documents and whitespace gracefully', () => {
    const emptyDoc: ParsedDocument = {
      text: '',
      sections: [],
      metadata: {
        format: 'txt',
        byteSize: 0,
        totalWords: 0,
        contentHash: 'empty',
      },
    }

    const chunks = chunkDocument(emptyDoc)
    expect(chunks).toEqual([])
  })

  it('is completely deterministic', () => {
    const doc: ParsedDocument = {
      text: 'Sample deterministic text across multiple runs.',
      sections: [
        {
          sectionIndex: 0,
          heading: 'Determinism Test',
          content: 'Alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron.',
        },
      ],
      metadata: {
        format: 'txt',
        byteSize: 100,
        totalWords: 15,
        contentHash: 'hash',
      },
    }

    const run1 = chunkDocument(doc, { targetChunkSize: 50, overlapSize: 15 })
    const run2 = chunkDocument(doc, { targetChunkSize: 50, overlapSize: 15 })

    expect(run1).toEqual(run2)
  })
})

