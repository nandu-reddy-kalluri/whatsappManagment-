import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import {
  AGENT_TEMPLATES,
  STANDARD_AGENT_TOOLS,
  resolveTemplateModel,
} from '@/lib/ai/agents/templates'
import { listCatalogModels } from '@/lib/ai/models/catalog'

export const dynamic = 'force-dynamic'

/**
 * GET /api/ai/agents/templates
 *
 * Any member of the account (viewer+) may discover pre-configured agent templates
 * and standard capability tool specifications.
 * Resolves each template's suggested model against the caller's active model catalog,
 * dynamically selecting available/connected models where appropriate.
 */
export async function GET() {
  try {
    const { supabase, accountId, userId } = await getCurrentAccount()

    const limit = checkRateLimit(`ai-agents-templates:${userId}`, RATE_LIMITS.publicApi)
    if (!limit.success) return rateLimitResponse(limit)

    // Retrieve active enabled provider keys for caller's account
    const { data: connectedProviders } = await supabase
      .from('ai_providers')
      .select('provider_key')
      .eq('account_id', accountId)
      .eq('is_enabled', true)

    const connectedKeys = new Set<string>(
      (connectedProviders || []).map((p: { provider_key: string }) => p.provider_key),
    )

    // Retrieve catalog models
    const catalogModels = await listCatalogModels(supabase, {}, connectedKeys)

    // Resolve template models against live catalog
    const resolvedTemplates = AGENT_TEMPLATES.map((tmpl) => ({
      ...tmpl,
      suggestedModelId: resolveTemplateModel(tmpl, catalogModels),
    }))

    return NextResponse.json({
      templates: resolvedTemplates,
      standardTools: STANDARD_AGENT_TOOLS,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

