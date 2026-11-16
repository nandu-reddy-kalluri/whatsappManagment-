// ============================================================
// Embeddings Generator — Multi-tier Credential Resolution & Batched Embedding Generation
//
// Invariants:
// 1. Strict dimension validation: vectors MUST match target dimensions; zero-padding is forbidden.
// 2. Multi-tier resolution: Tier 1 (ai_configs) -> Tier 2 (ai_providers/credentials) -> Tier 3 (env).
// 3. Graceful degradation: returns null when unconfigured so retrieval can fall back to FTS.
// 4. Rate-limit resilience: handles HTTP 429 with Retry-After header and exponential backoff (up to 3 retries).
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'
import { loadAiConfig, loadEmbeddingsKey } from '@/lib/ai/config'
import { decrypt } from '@/lib/whatsapp/encryption'
import {
  DEFAULT_EMBEDDING_DIMENSIONS,
  DEFAULT_EMBEDDING_MODEL,
  EMBEDDING_BATCH_SIZE,
  EmbeddingDimensionMismatchError,
  EmbeddingError,
  EmbeddingRateLimitError,
  type CollectionEmbeddingConfig,
  type EmbeddingRequest,
  type EmbeddingResult,
  type ResolvedEmbeddingCredentials,
} from './types'

/**
 * Resolves embedding credentials for an account using a 3-tier precedence:
 * - Tier 1: Account-level embeddings_api_key in `ai_configs` (loadAiConfig with requireActive: false).
 * - Tier 2: Provider credential from `ai_providers` + `ai_provider_credentials` for the collection's provider.
 * - Tier 3: Platform environment variable OPENAI_API_KEY.
 *
 * Degrades gracefully by returning `null` if no credentials are configured (never throws).
 */
export async function resolveEmbeddingCredentials(
  supabase: SupabaseClient,
  accountId: string,
  collectionConfig?: CollectionEmbeddingConfig,
): Promise<ResolvedEmbeddingCredentials | null> {
  const model = collectionConfig?.embedding_model || DEFAULT_EMBEDDING_MODEL
  const dimensions = collectionConfig?.embedding_dimensions || DEFAULT_EMBEDDING_DIMENSIONS

  // Tier 1: Check ai_configs for account
  try {
    const aiConfig = await loadAiConfig(supabase, accountId, { requireActive: false }).catch(() => null)
    let tier1Key = aiConfig?.embeddingsApiKey
    if (!tier1Key) {
      const { key } = await loadEmbeddingsKey(supabase, accountId).catch(() => ({ key: null }))
      tier1Key = key
    }

    if (tier1Key) {
      return {
        apiKey: tier1Key,
        baseUrl: aiConfig?.baseUrl || undefined,
        model,
        dimensions,
      }
    }
  } catch {
    // Continue to Tier 2
  }

  // Tier 2: Query ai_providers and ai_provider_credentials
  try {
    const targetProviderKey = collectionConfig?.embedding_provider || 'openai'
    const { data: providerRecord } = await supabase
      .from('ai_providers')
      .select('id, base_url, is_enabled')
      .eq('account_id', accountId)
      .eq('provider_key', targetProviderKey)
      .maybeSingle()

    if (providerRecord && providerRecord.is_enabled) {
      const { data: credRecord } = await supabase
        .from('ai_provider_credentials')
        .select('encrypted_api_key')
        .eq('account_id', accountId)
        .eq('provider_id', providerRecord.id)
        .maybeSingle()

      if (credRecord?.encrypted_api_key) {
        try {
          const decryptedKey = decrypt(credRecord.encrypted_api_key)
          if (decryptedKey) {
            return {
              apiKey: decryptedKey,
              baseUrl: providerRecord.base_url || undefined,
              model,
              dimensions,
            }
          }
        } catch {
          // Decryption failed, proceed to Tier 3
        }
      }
    }
  } catch {
    // Continue to Tier 3
  }

  // Tier 3: Platform environment fallback
  if (process.env.OPENAI_API_KEY) {
    return {
      apiKey: process.env.OPENAI_API_KEY,
      baseUrl: undefined,
      model,
      dimensions,
    }
  }

  return null
}

function resolveEmbeddingsEndpoint(baseUrl?: string): string {
  const base = (baseUrl?.trim() || 'https://api.openai.com').replace(/\/+$/, '')
  return base.endsWith('/v1') ? `${base}/embeddings` : `${base}/v1/embeddings`
}

/**
 * Generates vector embeddings for a list of input texts.
 * Batched in chunks of 96 texts max, sorting returned vectors by index to preserve order.
 * Strictly verifies vector dimensions against requested dimensions (throws EmbeddingDimensionMismatchError).
 * Retries on HTTP 429 up to 3 times before throwing EmbeddingRateLimitError.
 */
export async function generateEmbeddings(request: EmbeddingRequest): Promise<EmbeddingResult> {
  const { texts, model, dimensions, apiKey, baseUrl } = request

  if (texts.length === 0) {
    return {
      embeddings: [],
      model,
      dimensions,
      totalTokens: 0,
    }
  }

  const endpoint = resolveEmbeddingsEndpoint(baseUrl)
  const allEmbeddings: number[][] = []
  let totalTokens = 0

  for (let i = 0; i < texts.length; i += EMBEDDING_BATCH_SIZE) {
    const batch = texts.slice(i, i + EMBEDDING_BATCH_SIZE)
    const MAX_RETRIES = 3
    let attempt = 0
    let success = false

    while (!success) {
      let res: Response
      try {
        const bodyPayload: Record<string, unknown> = {
          model,
          input: batch,
        }
        if (dimensions && model.startsWith('text-embedding-3')) {
          bodyPayload.dimensions = dimensions
        }

        res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(bodyPayload),
        })
      } catch (err) {
        if (err instanceof EmbeddingError) throw err
        throw new EmbeddingError(
          `Failed to reach embedding endpoint: ${err instanceof Error ? err.message : String(err)}`,
          'network_error',
        )
      }

      if (res.status === 429) {
        const retryAfterHeader = res.headers?.get('retry-after')
        let retryAfterMs = 500 * Math.pow(2, attempt)
        if (retryAfterHeader) {
          const parsed = Number.parseInt(retryAfterHeader, 10)
          if (!Number.isNaN(parsed) && parsed > 0) {
            retryAfterMs = parsed * 1000
          }
        }

        if (attempt >= MAX_RETRIES) {
          throw new EmbeddingRateLimitError(
            `Embedding API rate limit exceeded after ${MAX_RETRIES} retries`,
            retryAfterMs,
          )
        }

        attempt++
        await new Promise((resolve) => setTimeout(resolve, retryAfterMs))
        continue
      }

      if (!res.ok) {
        const errorText = await res.text().catch(() => '')
        throw new EmbeddingError(
          `Embedding API error (HTTP ${res.status}): ${errorText}`,
          `http_${res.status}`,
        )
      }

      const data = (await res.json().catch(() => null)) as {
        data?: { embedding?: number[]; index?: number }[]
        usage?: { total_tokens?: number; prompt_tokens?: number }
      } | null

      if (!data || !Array.isArray(data.data) || data.data.length !== batch.length) {
        throw new EmbeddingError('Embedding API returned malformed response', 'malformed_response')
      }

      // Sort returned vectors by index field to preserve original input order
      const items = [...data.data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
      for (const item of items) {
        const vec = item.embedding
        if (!Array.isArray(vec)) {
          throw new EmbeddingError('Missing vector in embedding response', 'missing_vector')
        }
        if (vec.length !== dimensions) {
          throw new EmbeddingDimensionMismatchError(dimensions, vec.length, model)
        }
        allEmbeddings.push(vec)
      }

      totalTokens += data.usage?.total_tokens ?? data.usage?.prompt_tokens ?? 0
      success = true
    }
  }

  return {
    embeddings: allEmbeddings,
    model,
    dimensions,
    totalTokens,
  }
}

/**
 * Generates embeddings with graceful degradation for missing credentials.
 * If request is null, returns an array of nulls with length textCount.
 */
export async function generateEmbeddingsWithFallback(
  request: EmbeddingRequest | null,
  textCount: number,
): Promise<(number[] | null)[]> {
  if (!request) {
    return new Array(textCount).fill(null)
  }
  const result = await generateEmbeddings(request)
  return result.embeddings
}
