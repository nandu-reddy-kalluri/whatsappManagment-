'use client'

import {
  ExternalLink,
  ShieldCheck,
  AlertTriangle,
  Cpu,
  Eye,
  Wrench,
  Zap,
  Code2,
  CheckCircle2,
  HardDrive,
  ArrowRight,
  Info,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { StateEmpty } from '@/components/ui/state-empty'
import type { CatalogModel } from '@/lib/ai/models/catalog'
import type { AiProviderKey } from '@/lib/ai/types'

export interface ModelCatalogGridProps {
  models: CatalogModel[]
  loading?: boolean
  onOpenPlayground?: (modelId: string) => void
  onClearFilters?: () => void
}

const PROVIDER_THEMES: Record<
  AiProviderKey,
  { label: string; badgeClass: string }
> = {
  openai: {
    label: 'OpenAI',
    badgeClass: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20',
  },
  anthropic: {
    label: 'Anthropic',
    badgeClass: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20',
  },
  google_gemini: {
    label: 'Google Gemini',
    badgeClass: 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20',
  },
  xai: {
    label: 'xAI (Grok)',
    badgeClass: 'bg-zinc-700/10 text-zinc-800 dark:text-zinc-200 border-zinc-500/30',
  },
  deepseek: {
    label: 'DeepSeek',
    badgeClass: 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-500/20',
  },
  mistral: {
    label: 'Mistral AI',
    badgeClass: 'bg-orange-500/10 text-orange-600 dark:text-orange-400 border-orange-500/20',
  },
  groq: {
    label: 'Groq',
    badgeClass: 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20',
  },
  together: {
    label: 'Together AI',
    badgeClass: 'bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 border-cyan-500/20',
  },
  ollama: {
    label: 'Ollama (Local)',
    badgeClass: 'bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-500/20',
  },
}

const CATEGORY_LABELS: Record<string, string> = {
  general_chat: 'General Chat',
  reasoning: 'Reasoning',
  fast_lightweight: 'Fast & Lightweight',
  coding: 'Coding',
  embedding: 'Embedding',
}

function formatContext(tokens: number): string {
  if (tokens >= 1_000_000) {
    const m = tokens / 1_000_000
    return `${Number(m.toFixed(1))}M ctx`
  }
  if (tokens >= 1_000) {
    const k = Math.round(tokens / 1_000)
    return `${k}k ctx`
  }
  return `${tokens} ctx`
}

export function ModelCatalogGrid({
  models,
  loading = false,
  onOpenPlayground,
  onClearFilters,
}: ModelCatalogGridProps) {
  if (loading) {
    return (
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <div
            key={i}
            className="flex h-72 animate-pulse flex-col justify-between rounded-xl border border-border bg-card p-5"
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="h-5 w-20 rounded-md bg-muted" />
                <div className="h-5 w-16 rounded-md bg-muted" />
              </div>
              <div className="h-6 w-3/4 rounded-md bg-muted" />
              <div className="h-4 w-1/2 rounded-md bg-muted" />
            </div>
            <div className="space-y-2 border-t border-border/60 pt-4">
              <div className="h-4 w-full rounded-md bg-muted" />
              <div className="h-8 w-full rounded-md bg-muted" />
            </div>
          </div>
        ))}
      </div>
    )
  }

  if (models.length === 0) {
    return (
      <StateEmpty
        title="No Models Found"
        description="No models match your current filter criteria. Try adjusting your search query, selecting different categories, or clearing active filters."
        action={
          onClearFilters ? (
            <Button variant="outline" size="sm" onClick={onClearFilters}>
              Reset All Filters
            </Button>
          ) : undefined
        }
      />
    )
  }

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
      {models.map((model) => {
        const theme = PROVIDER_THEMES[model.providerKey] || {
          label: model.providerKey,
          badgeClass: 'bg-muted text-foreground border-border',
        }
        const pricing = model.pricing
        const isLocal = model.providerKey === 'ollama' || pricing?.pricingTier === 'local_inference'

        return (
          <div
            key={model.id}
            className={`group relative flex flex-col justify-between rounded-xl border bg-card p-5 shadow-xs transition-all hover:border-primary/40 hover:shadow-md ${
              model.isConnected
                ? 'border-border'
                : 'border-border/60 opacity-90 hover:opacity-100'
            }`}
          >
            <div>
              {/* Header: Provider Badge & Connection Indicator */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <Badge variant="outline" className={`text-[11px] font-semibold ${theme.badgeClass}`}>
                    {theme.label}
                  </Badge>
                  <span className="rounded-md bg-muted/60 px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                    {CATEGORY_LABELS[model.category] || model.category || 'General'}
                  </span>
                  {model.isDiscovered && (
                    <Badge variant="outline" className="text-[10px] font-semibold bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30">
                      Discovered
                    </Badge>
                  )}
                </div>

                {model.isConnected ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-full">
                    <CheckCircle2 className="h-3 w-3" />
                    Connected
                  </span>
                ) : (
                  <span className="text-[11px] text-muted-foreground bg-muted/40 px-2 py-0.5 rounded-full">
                    Available
                  </span>
                )}
              </div>

              {/* Model Title and Technical ID */}
              <div className="mt-3">
                <h3 className="text-base font-semibold text-foreground group-hover:text-primary transition-colors">
                  {model.modelName}
                </h3>
                <p className="mt-0.5 font-mono text-xs text-muted-foreground truncate" title={model.id}>
                  {model.id}
                </p>
              </div>

              {/* Context Limit & Capability Badges */}
              <div className="mt-4 flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
                  <Cpu className="h-3 w-3" />
                  {model.contextWindow > 0 ? formatContext(model.contextWindow) : 'Dynamic ctx'}
                </span>

                {model.maxOutputTokens > 0 && (
                  <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                    {formatContext(model.maxOutputTokens)} max out
                  </span>
                )}

                {/* Capability Icons */}
                <div className="flex items-center gap-1 ml-auto text-muted-foreground">
                  {model.supportsTools && (
                    <span title="Supports function calling / tools">
                      <Wrench className="h-3.5 w-3.5 text-primary" />
                    </span>
                  )}
                  {model.supportsVision && (
                    <span title="Multimodal vision input supported">
                      <Eye className="h-3.5 w-3.5 text-blue-500" />
                    </span>
                  )}
                  {model.supportsStreaming && (
                    <span title="Streaming supported">
                      <Zap className="h-3.5 w-3.5 text-amber-500" />
                    </span>
                  )}
                  {model.supportsStructuredOutput && (
                    <span title="Strict JSON structured output supported">
                      <Code2 className="h-3.5 w-3.5 text-emerald-500" />
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Pricing Provenance & Cost Breakdown */}
            <div className="mt-5 border-t border-border/50 pt-4">
              {isLocal ? (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-muted-foreground">Inference Rate:</span>
                    <span className="font-mono text-xs font-semibold text-foreground">
                      $0.00 / 1M tokens
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 rounded-md bg-muted/50 p-2 text-[11px] text-muted-foreground">
                    <HardDrive className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                    <span>
                      Self-hosted local inference. Host compute & hardware infrastructure expenses apply.
                    </span>
                  </div>
                </div>
              ) : pricing ? (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <span className="text-muted-foreground block text-[11px]">Input Tokens:</span>
                      <span className="font-mono font-semibold text-foreground">
                        ${pricing.inputPricePerMillion.toFixed(2)}
                      </span>
                      <span className="text-[10px] text-muted-foreground"> / 1M</span>
                    </div>
                    <div>
                      <span className="text-muted-foreground block text-[11px]">Output Tokens:</span>
                      <span className="font-mono font-semibold text-foreground">
                        ${pricing.outputPricePerMillion.toFixed(2)}
                      </span>
                      <span className="text-[10px] text-muted-foreground"> / 1M</span>
                    </div>
                  </div>

                  {pricing.cachedInputPricePerMillion != null && (
                    <div className="text-[11px] text-muted-foreground">
                      Prompt cache: <span className="font-mono text-foreground font-medium">${pricing.cachedInputPricePerMillion.toFixed(2)}</span> / 1M
                    </div>
                  )}

                  {/* Provenance Tag with Link */}
                  <div className="flex items-center justify-between pt-1 text-[11px]">
                    {pricing.verificationStatus === 'current' ? (
                      <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                        <ShieldCheck className="h-3 w-3" />
                        Verified Pricing
                      </span>
                    ) : pricing.verificationStatus === 'stale' ? (
                      <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
                        <AlertTriangle className="h-3 w-3" />
                        Stale (&gt;180d)
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-muted-foreground">
                        <Info className="h-3 w-3" />
                        Unverified
                      </span>
                    )}

                    {pricing.sourceUrl && (
                      <a
                        href={pricing.sourceUrl}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="inline-flex items-center gap-1 text-primary hover:underline"
                        title="View official provider pricing source"
                      >
                        Source
                        <ExternalLink className="h-2.5 w-2.5" />
                      </a>
                    )}
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-between text-xs text-muted-foreground py-1">
                  <span>Pricing:</span>
                  <span className="italic">Unavailable</span>
                </div>
              )}

              {/* Action Button: Open in Playground */}
              <div className="mt-4 pt-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full justify-between group/btn hover:bg-primary hover:text-primary-foreground transition-all"
                  onClick={() => onOpenPlayground?.(model.id)}
                >
                  <span>Test in Playground</span>
                  <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover/btn:translate-x-1" />
                </Button>
              </div>
            </div>
          </div>
        )
      })}
    </div>
  )
}

