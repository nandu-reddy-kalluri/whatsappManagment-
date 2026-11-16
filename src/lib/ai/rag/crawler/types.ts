// ============================================================
// Crawler Subsystem Boundary Types & Contracts
//
// Governs URL ingestion, anti-SSRF crawling, HTML extraction,
// and deduplication hashing for WACRM RAG Knowledge Bases.
// ============================================================

/**
 * Options governing single or multi-page crawling operations.
 */
export interface CrawlOptions {
  /** Maximum recursion depth for link discovery. Default 0 (single page). */
  maxDepth?: number
  /** Maximum total pages to crawl across all discovered links. Default 1. */
  maxPages?: number
  /** Request timeout per page in milliseconds. Default 10000 (10s). */
  timeoutMs?: number
  /** Optional CSS selectors to restrict content extraction (e.g., 'main', 'article'). */
  includeSelectors?: string[]
  /** CSS selectors to strip before text extraction. Defaults to standard boilerplate elements. */
  excludeSelectors?: string[]
}

/**
 * Default selectors to strip from HTML documents prior to text chunking.
 */
export const DEFAULT_CRAWL_EXCLUDE_SELECTORS = [
  'nav',
  'footer',
  'script',
  'style',
  'aside',
  'header',
] as const

export const DEFAULT_CRAWL_MAX_DEPTH = 0
export const DEFAULT_CRAWL_MAX_PAGES = 1
export const DEFAULT_CRAWL_TIMEOUT_MS = 10000

/**
 * Request payload to crawl a target URL into a specific tenant RAG collection.
 */
export interface CrawlRequest {
  /** Target web address to crawl (must pass SSRF and protocol validations). */
  url: string
  /** Target knowledge base collection UUID. */
  collectionId: string
  /** CRM tenant account UUID strictly isolating the resource. */
  accountId: string
  /** Crawling and extraction configuration overrides. */
  options?: CrawlOptions
}

/**
 * Reason indicating why a crawled URL was skipped from re-indexing.
 */
export type CrawlSkipReason = 'etag_match' | 'content_hash_match'

/**
 * Result of a single page crawl execution.
 */
export interface CrawlResult {
  /** Original requested URL. */
  url: string
  /** Final URL after following all SSRF-validated manual HTTP redirects. */
  finalUrl: string
  /** Extracted page title, or null if missing/empty. */
  title: string | null
  /** Extracted clean text content (boilerplate elements stripped). */
  content: string
  /** Hex-encoded SHA-256 hash of the extracted text content. */
  contentHash: string
  /** HTTP ETag header value from response, if present. */
  etag: string | null
  /** HTTP response status code (e.g. 200, 304). */
  statusCode: number
  /** True if indexing was bypassed due to unchanged content (ETag or SHA-256 match). */
  skipped: boolean
  /** Specific cause when skipped is true. */
  skipReason?: CrawlSkipReason
  /** ISO 8601 UTC timestamp of crawl execution. */
  crawledAt: string
}

