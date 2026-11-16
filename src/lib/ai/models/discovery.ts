// ============================================================
// Server-side Dynamic Model Discovery
//
// Live zero-generation-token model discovery from connected providers.
// Enforces 4-second timeout, SSRF prevention, and redirect blocking.
// ============================================================

import type { AiProviderKey } from '../types'
import { getProviderAdapter } from '../providers/service'
import { validateProviderBaseUrl } from '../providers/registry'
import type { DiscoveredModelSummary } from './catalog'

/**
 * Dynamic Model Discovery: Queries a provider's metadata endpoint without generating tokens.
 * Enforces 4-second timeout, SSRF prevention, and redirect blocking.
 */
export async function discoverProviderModels(
  providerKey: AiProviderKey,
  apiKey?: string,
  baseUrl?: string,
): Promise<DiscoveredModelSummary[]> {
  const adapter = getProviderAdapter(providerKey)
  const effectiveBaseUrl = baseUrl?.trim() || adapter.defaultBaseUrl

  if (effectiveBaseUrl) {
    const urlCheck = await validateProviderBaseUrl(providerKey, effectiveBaseUrl)
    if (!urlCheck.valid) {
      throw new Error(`SSRF blocked: ${urlCheck.error}`)
    }
  }

  return adapter.discoverModels(apiKey, effectiveBaseUrl)
}
