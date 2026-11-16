// ============================================================
// Embeddings Generator — Boundary Types, Error Hierarchy & Constants
//
// Invariants:
// 1. Strict dimension validation: vectors must match collection
//    dimensions exactly. Zero-padding is strictly forbidden.
// 2. Ordered preservation: returned vectors must align 1:1 with input batch.
// ============================================================

export class EmbeddingError extends Error {
  readonly code: string

  constructor(message: string, code = 'embedding_error') {
    super(message)
    this.name = 'EmbeddingError'
    this.code = code
    Object.setPrototypeOf(this, new.target.prototype)
  }
}

export class EmbeddingDimensionMismatchError extends EmbeddingError {
  readonly expected: number
  readonly actual: number
  readonly model: string

  constructor(expected: number, actual: number, model: string) {
    const message = `Model "${model}" returned ${actual}-dim vector; collection expects ${expected}-dim. Never zero-pad — use a matching model.`
    super(message, 'dimension_mismatch')
    this.name = 'EmbeddingDimensionMismatchError'
    this.expected = expected
    this.actual = actual
    this.model = model
    Object.setPrototypeOf(this, new.target.prototype)
  }
}

export class EmbeddingCredentialMissingError extends EmbeddingError {
  constructor(message = 'Missing embedding API key or credentials') {
    super(message, 'credential_missing')
    this.name = 'EmbeddingCredentialMissingError'
    Object.setPrototypeOf(this, new.target.prototype)
  }
}

export class EmbeddingRateLimitError extends EmbeddingError {
  readonly retryAfterMs: number

  constructor(message: string, retryAfterMs = 1000) {
    super(message, 'rate_limit_exceeded')
    this.name = 'EmbeddingRateLimitError'
    this.retryAfterMs = retryAfterMs
    Object.setPrototypeOf(this, new.target.prototype)
  }
}

export const DEFAULT_EMBEDDING_DIMENSIONS = 1536
export const DEFAULT_EMBEDDING_MODEL = 'text-embedding-3-small'
export const EMBEDDING_BATCH_SIZE = 96

export interface EmbeddingRequest {
  texts: string[]
  model: string
  dimensions: number
  apiKey: string
  baseUrl?: string
}

export interface EmbeddingResult {
  embeddings: (number[] | null)[]
  model: string
  dimensions: number
  totalTokens: number
}

export interface ResolvedEmbeddingCredentials {
  apiKey: string
  baseUrl?: string
  model: string
  dimensions: number
}

export interface CollectionEmbeddingConfig {
  embedding_provider: string
  embedding_model: string
  embedding_dimensions: number
}
