// ============================================================
// WACRM RAG Knowledge Base — Secure Website Crawler
// Phase 5 — Knowledge Base & RAG Foundations
//
// Governs URL ingestion with multi-layer SSRF defense:
// 1. Pre-request URL & DNS resolution validation against private/cloud IPs
// 2. Manual redirect following with per-hop SSRF re-validation (max 5 hops)
// 3. ETag (HTTP 304) and SHA-256 content hash incremental change detection
// 4. Robust boilerplate stripping (<nav>, <footer>, <script>, <style>, etc.)
// ============================================================

import { createHash } from 'crypto'
import { validateUrlSsrf } from '@/lib/ai/runtime/tools/executor'
import { SSRFAttemptBlockedError } from '@/lib/ai/runtime/types'
import {
  type CrawlRequest,
  type CrawlResult,
  DEFAULT_CRAWL_TIMEOUT_MS,
  DEFAULT_CRAWL_EXCLUDE_SELECTORS,
} from './types'

export { SSRFAttemptBlockedError }

const MAX_REDIRECT_HOPS = 5

/**
 * Decodes standard HTML entities into their plain-text equivalents.
 */
export function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
}

/**
 * Extracts and decodes the <title> tag text from HTML markup.
 */
export function extractTitle(html: string): string | null {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
  if (!match || !match[1]) return null
  const stripped = match[1].replace(/<[^>]+>/g, '').trim()
  const decoded = decodeHtmlEntities(stripped)
  return decoded.length > 0 ? decoded : null
}

/**
 * Strips HTML boilerplate elements, tags, and comments, collapsing whitespace.
 */
export function stripHtml(
  html: string,
  customExcludeSelectors?: string[],
): string {
  let cleaned = html

  // 1. Remove HTML comments
  cleaned = cleaned.replace(/<!--[\s\S]*?-->/g, '')

  // 2. Combine default and custom tags to strip with inner contents
  const tagsToStrip = [
    ...DEFAULT_CRAWL_EXCLUDE_SELECTORS,
    'noscript',
    'iframe',
    'svg',
    ...(customExcludeSelectors ?? []),
  ]

  const safeTags = Array.from(new Set(tagsToStrip))
    .map((t) => t.toLowerCase().trim().replace(/[^a-z0-9_-]/g, ''))
    .filter(Boolean)

  for (const tag of safeTags) {
    const pairRegex = new RegExp(`<${tag}[^>]*>[\\s\\S]*?<\\/${tag}>`, 'gi')
    cleaned = cleaned.replace(pairRegex, ' ')
    const selfClosingRegex = new RegExp(`<${tag}[^>]*\\/?>`, 'gi')
    cleaned = cleaned.replace(selfClosingRegex, ' ')
  }

  // 3. Strip all remaining HTML tags
  cleaned = cleaned.replace(/<[^>]+>/g, ' ')

  // 4. Decode HTML entities
  cleaned = decodeHtmlEntities(cleaned)

  // 5. Normalize and collapse whitespace
  cleaned = cleaned
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n\s*\n+/g, '\n\n')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

  return cleaned
}

/**
 * Crawls a single URL with strict anti-SSRF protections, manual redirect validation,
 * boilerplate HTML stripping, and ETag/SHA-256 change detection.
 */
export async function crawlUrl(
  request: CrawlRequest,
  existingEtag?: string | null,
  existingContentHash?: string | null,
): Promise<CrawlResult> {
  let currentUrl = request.url
  const timeoutMs = request.options?.timeoutMs ?? DEFAULT_CRAWL_TIMEOUT_MS
  let redirectHops = 0

  // Step 1: Pre-request SSRF validation on target URL
  currentUrl = await validateUrlSsrf(currentUrl)

  while (true) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)

    const headers: Record<string, string> = {
      'User-Agent':
        'WACRM-Knowledge-Crawler/1.0 (+https://github.com/ArnasDon/wacrm)',
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    }

    if (redirectHops === 0 && existingEtag) {
      headers['If-None-Match'] = existingEtag
    }

    let response: Response
    try {
      response = await fetch(currentUrl, {
        method: 'GET',
        headers,
        redirect: 'manual',
        signal: controller.signal,
      })
    } catch (err: unknown) {
      clearTimeout(timer)
      if (err instanceof SSRFAttemptBlockedError) throw err
      if (err instanceof Error && err.name === 'AbortError') {
        throw new Error(`Crawl timeout (${timeoutMs}ms) exceeded for ${currentUrl}`)
      }
      throw new Error(
        `Network error crawling ${currentUrl}: ${err instanceof Error ? err.message : String(err)}`,
      )
    } finally {
      clearTimeout(timer)
    }

    // Step 2: Handle manual redirects (301, 302, 303, 307, 308)
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      redirectHops++
      if (redirectHops > MAX_REDIRECT_HOPS) {
        throw new SSRFAttemptBlockedError(
          currentUrl,
          `Too many redirects (maximum ${MAX_REDIRECT_HOPS} exceeded)`,
        )
      }

      const location = response.headers.get('location')
      if (!location) {
        throw new Error(
          `Redirect response (${response.status}) missing Location header for ${currentUrl}`,
        )
      }

      const resolvedRedirectUrl = new URL(location, currentUrl).href

      // Defense-in-depth: Validate destination URL against SSRF and IP blocklist
      currentUrl = await validateUrlSsrf(resolvedRedirectUrl)
      continue
    }

    // Step 3: Handle ETag 304 Not Modified
    if (response.status === 304) {
      return {
        url: request.url,
        finalUrl: currentUrl,
        title: null,
        content: '',
        contentHash: existingContentHash ?? '',
        etag: response.headers.get('etag') || existingEtag || null,
        statusCode: 304,
        skipped: true,
        skipReason: 'etag_match',
        crawledAt: new Date().toISOString(),
      }
    }

    if (!response.ok) {
      throw new Error(
        `Failed to crawl ${currentUrl}: HTTP ${response.status} ${response.statusText}`,
      )
    }

    // Step 4: Extract and clean HTML content
    const rawHtml = await response.text()
    const etagHeader = response.headers.get('etag')
    const title = extractTitle(rawHtml)
    const content = stripHtml(rawHtml, request.options?.excludeSelectors)

    // Step 5: Content SHA-256 Hashing & Incremental Change Check
    const contentHash = createHash('sha256').update(content).digest('hex')

    if (existingContentHash && existingContentHash === contentHash) {
      return {
        url: request.url,
        finalUrl: currentUrl,
        title,
        content,
        contentHash,
        etag: etagHeader,
        statusCode: response.status,
        skipped: true,
        skipReason: 'content_hash_match',
        crawledAt: new Date().toISOString(),
      }
    }

    return {
      url: request.url,
      finalUrl: currentUrl,
      title,
      content,
      contentHash,
      etag: etagHeader,
      statusCode: response.status,
      skipped: false,
      crawledAt: new Date().toISOString(),
    }
  }
}

