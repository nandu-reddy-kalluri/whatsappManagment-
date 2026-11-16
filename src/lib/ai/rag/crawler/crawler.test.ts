import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'crypto'
import { crawlUrl, stripHtml } from './crawler'
import { SSRFAttemptBlockedError } from '@/lib/ai/runtime/types'
import type { CrawlRequest } from './types'

describe('crawler', () => {
  const baseRequest: CrawlRequest = {
    url: 'https://example.com/docs',
    collectionId: 'c0000000-0000-0000-0000-000000000001',
    accountId: 'acc-test',
  }

  const originalFetch = global.fetch

  beforeEach(() => {
    vi.restoreAllMocks()
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  describe('SSRF Protection Vectors', () => {
    it('blocks loopback IP address (127.0.0.1)', async () => {
      await expect(
        crawlUrl({ ...baseRequest, url: 'http://127.0.0.1/admin' }),
      ).rejects.toThrowError(SSRFAttemptBlockedError)
    })

    it('blocks RFC 1918 private IP address (192.168.1.1)', async () => {
      await expect(
        crawlUrl({ ...baseRequest, url: 'https://192.168.1.1/internal' }),
      ).rejects.toThrowError(SSRFAttemptBlockedError)
    })

    it('blocks cloud metadata endpoint (169.254.169.254)', async () => {
      await expect(
        crawlUrl({ ...baseRequest, url: 'http://169.254.169.254/latest/meta-data' }),
      ).rejects.toThrowError(SSRFAttemptBlockedError)
    })

    it('blocks redirect that pivots to a prohibited private IP', async () => {
      global.fetch = vi.fn().mockResolvedValueOnce({
        status: 302,
        headers: new Headers({
          location: 'http://169.254.169.254/latest/user-data',
        }),
      } as Response)

      await expect(crawlUrl(baseRequest)).rejects.toThrowError(
        SSRFAttemptBlockedError,
      )
    })

    it('blocks excessive redirect chains exceeding max 5 hops', async () => {
      let hop = 0
      global.fetch = vi.fn().mockImplementation(() => {
        hop++
        return Promise.resolve({
          status: 302,
          headers: new Headers({
            location: `https://example.com/step-${hop}`,
          }),
        } as Response)
      })

      await expect(crawlUrl(baseRequest)).rejects.toThrowError(
        /Too many redirects \(maximum 5 exceeded\)/,
      )
    })
  })

  describe('Incremental Change Detection', () => {
    it('returns skipped: true on HTTP 304 ETag match', async () => {
      global.fetch = vi.fn().mockResolvedValueOnce({
        status: 304,
        headers: new Headers({ etag: '"etag-12345"' }),
      } as Response)

      const result = await crawlUrl(
        baseRequest,
        '"etag-12345"',
        'existing-sha256-hash',
      )

      expect(result.skipped).toBe(true)
      expect(result.skipReason).toBe('etag_match')
      expect(result.statusCode).toBe(304)
      expect(result.content).toBe('')
      expect(result.contentHash).toBe('existing-sha256-hash')
      expect(result.etag).toBe('"etag-12345"')
    })

    it('returns skipped: true on content SHA-256 hash match', async () => {
      const html = '<html><body><h1>Docs</h1><p>Stable content</p></body></html>'
      global.fetch = vi.fn().mockResolvedValueOnce({
        status: 200,
        ok: true,
        headers: new Headers({ etag: '"new-etag"' }),
        text: () => Promise.resolve(html),
      } as Response)

      const cleanedContent = stripHtml(html)
      const expectedHash = createHash('sha256').update(cleanedContent).digest('hex')

      const result = await crawlUrl(baseRequest, null, expectedHash)

      expect(result.skipped).toBe(true)
      expect(result.skipReason).toBe('content_hash_match')
      expect(result.contentHash).toBe(expectedHash)
    })
  })

  describe('Content Extraction and Boilerplate Stripping', () => {
    it('strips nav, footer, script, style, aside, header, and decodes HTML entities', async () => {
      const complexHtml = `
        <!DOCTYPE html>
        <html>
          <head>
            <title>Test Page &amp; Guide</title>
            <style>body { font-size: 14px; }</style>
            <script>console.log("analytics");</script>
          </head>
          <body>
            <header><div class="logo">Company</div></header>
            <nav><a href="/home">Home</a></nav>
            <main>
              <h1>Main Headline</h1>
              <p>WACRM enables secure AI integrations &lt;v1.0&gt;.</p>
            </main>
            <aside>Related articles</aside>
            <footer>Copyright 2026</footer>
          </body>
        </html>
      `

      global.fetch = vi.fn().mockResolvedValueOnce({
        status: 200,
        ok: true,
        headers: new Headers({ etag: '"etag-999"' }),
        text: () => Promise.resolve(complexHtml),
      } as Response)

      const result = await crawlUrl(baseRequest)

      expect(result.skipped).toBe(false)
      expect(result.title).toBe('Test Page & Guide')
      expect(result.content).toContain('Main Headline')
      expect(result.content).toContain('WACRM enables secure AI integrations <v1.0>.')
      expect(result.content).not.toContain('Company')
      expect(result.content).not.toContain('Home')
      expect(result.content).not.toContain('Related articles')
      expect(result.content).not.toContain('Copyright 2026')
      expect(result.content).not.toContain('analytics')
      expect(result.content).not.toContain('font-size')
      expect(result.contentHash).toBe(
        createHash('sha256').update(result.content).digest('hex'),
      )
    })
  })
})

