'use client'

import { useState, useTransition, useEffect } from 'react'
import Link from 'next/link'
import {
  Sparkles,
  Zap,
  Columns2,
  Square,
  Clock,
  DollarSign,
  Copy,
  Check,
  RotateCcw,
  AlertTriangle,
  ExternalLink,
  Sliders,
  ChevronDown,
  ChevronUp,
  Cpu,
  ArrowRight,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { toast } from 'sonner'
import type { CatalogModel } from '@/lib/ai/models/catalog'
import type { ComparisonResult, ModelExecutionResult } from '@/lib/ai/comparison'
import type { AiProviderKey } from '@/lib/ai/types'

export interface ModelComparisonPlaygroundProps {
  catalogModels: CatalogModel[]
  initialModelA?: string
  initialModelB?: string
  initialMode?: 'single' | 'comparison'
  onGoToProviders?: () => void
}

interface PresetPrompt {
  id: string
  label: string
  prompt: string
  systemPrompt?: string
}

const PRESET_PROMPTS: PresetPrompt[] = [
  {
    id: 'customer-faq',
    label: 'Customer FAQ',
    prompt:
      'A customer asks: "How do I cancel my subscription and get a refund if I was billed yesterday?" Write a polite, concise, and helpful response following customer-first best practices.',
    systemPrompt:
      'You are a professional, empathetic customer success representative for a SaaS platform.',
  },
  {
    id: 'json-extraction',
    label: 'JSON Extraction',
    prompt:
      'Extract the customer name, phone number, issue summary, and sentiment (positive/neutral/negative) from this transcript into valid JSON:\n\n"Hi, my name is Marcus Vance calling from +1-555-0199. I received my parcel yesterday but the package was crushed and the display was shattered. I need a replacement urgently!"',
    systemPrompt: 'You are an accurate data extraction assistant. Output only valid JSON.',
  },
  {
    id: 'tone-analysis',
    label: 'Tone Analysis',
    prompt:
      'Analyze the emotional tone, urgency score (1-10), and recommended response posture for this incoming WhatsApp message:\n\n"I have sent three follow-up messages over the last 48 hours and nobody has replied. If this is not resolved today I will be filing a dispute with my bank."',
  },
  {
    id: 'code-translation',
    label: 'Code Translation',
    prompt:
      'Translate this Python function into robust TypeScript with complete type definitions and JSDoc documentation:\n\ndef calculate_discount(price: float, discount_percent: float, max_discount: float = 50.0) -> float:\n    discount = price * (discount_percent / 100.0)\n    applied = min(discount, max_discount)\n    return round(price - applied, 2)',
  },
]

const PROVIDER_NAMES: Record<AiProviderKey, string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  google_gemini: 'Google Gemini',
  xai: 'xAI (Grok)',
  deepseek: 'DeepSeek',
  mistral: 'Mistral AI',
  groq: 'Groq',
  together: 'Together AI',
  ollama: 'Ollama (Local)',
}

export function ModelComparisonPlayground({
  catalogModels,
  initialModelA,
  initialModelB,
  initialMode = 'comparison',
  onGoToProviders,
}: ModelComparisonPlaygroundProps) {
  // Mode: single (one model) or comparison (two models side-by-side)
  const [mode, setMode] = useState<'single' | 'comparison'>(initialMode)

  // Default models selection
  const defaultModelA =
    initialModelA ||
    catalogModels.find((m) => m.isConnected)?.id ||
    catalogModels[0]?.id ||
    'gpt-4o'

  const defaultModelB =
    initialModelB ||
    catalogModels.find((m) => m.isConnected && m.id !== defaultModelA)?.id ||
    catalogModels.find((m) => m.id !== defaultModelA)?.id ||
    'claude-3-5-sonnet'

  const [selectedModelA, setSelectedModelA] = useState<string | null>(null)
  const [selectedModelB, setSelectedModelB] = useState<string | null>(null)

  const modelA = selectedModelA ?? initialModelA ?? defaultModelA
  const modelB = selectedModelB ?? initialModelB ?? defaultModelB

  // Input State
  const [prompt, setPrompt] = useState('')
  const [systemPrompt, setSystemPrompt] = useState('')
  const [temperature, setTemperature] = useState(0.7)
  const [maxTokens, setMaxTokens] = useState(1024)
  const [showParameters, setShowParameters] = useState(false)

  // Execution State
  const [isPending, startTransition] = useTransition()
  const [comparisonResult, setComparisonResult] = useState<ComparisonResult | null>(null)
  const [elapsedSeconds, setElapsedSeconds] = useState(0)

  // Copied feedback state
  const [copiedKey, setCopiedKey] = useState<string | null>(null)

  // Timer while running
  useEffect(() => {
    if (!isPending) return
    const interval = setInterval(() => {
      setElapsedSeconds((sec) => sec + 1)
    }, 1000)
    return () => clearInterval(interval)
  }, [isPending])

  const selectedModelAObj = catalogModels.find((m) => m.id === modelA)
  const selectedModelBObj = catalogModels.find((m) => m.id === modelB)

  async function handleExecute() {
    if (!prompt.trim()) {
      toast.error('Please enter a prompt to execute')
      return
    }

    setElapsedSeconds(0)
    startTransition(async () => {
      try {
        const payload = {
          prompt: prompt.trim(),
          modelA,
          modelB: mode === 'comparison' ? modelB : undefined,
          parameters: {
            temperature,
            maxTokens,
            systemPrompt: systemPrompt.trim() || undefined,
          },
        }

        const res = await fetch('/api/ai/compare', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })

        if (!res.ok) {
          const err = await res.json().catch(() => ({}))
          toast.error(err.error || `Execution failed with HTTP ${res.status}`)
          return
        }

        const data = (await res.json()) as { comparison: ComparisonResult }
        setComparisonResult(data.comparison)

        if (data.comparison.mode === 'comparison') {
          const hasErrorA = Boolean(data.comparison.modelA.error)
          const hasErrorB = Boolean(data.comparison.modelB?.error)
          if (hasErrorA && hasErrorB) {
            toast.error('Both models encountered execution errors')
          } else if (hasErrorA || hasErrorB) {
            toast.warning('One model completed successfully; one model reported an error.')
          } else {
            toast.success('Side-by-side comparison completed')
          }
        } else {
          if (data.comparison.modelA.error) {
            toast.error(data.comparison.modelA.error.message || 'Model execution error')
          } else {
            toast.success('Model execution completed')
          }
        }
      } catch (err) {
        console.error('Playground execution error:', err)
        toast.error('Network error during model comparison')
      }
    })
  }

  function handleSelectPreset(preset: PresetPrompt) {
    setPrompt(preset.prompt)
    if (preset.systemPrompt) {
      setSystemPrompt(preset.systemPrompt)
      setShowParameters(true)
    }
  }

  function handleCopy(text: string, key: string) {
    if (!text) return
    navigator.clipboard.writeText(text)
    setCopiedKey(key)
    toast.success('Response copied to clipboard')
    setTimeout(() => setCopiedKey(null), 2000)
  }

  function handleClear() {
    setPrompt('')
    setComparisonResult(null)
  }

  return (
    <div className="space-y-6">
      {/* Top Control Bar: Mode & Model Pickers */}
      <div className="rounded-xl border border-border bg-card p-5 shadow-xs">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          {/* Mode Switcher */}
          <div>
            <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Evaluation Mode
            </span>
            <div className="mt-1.5 inline-flex rounded-lg border border-border bg-muted/50 p-1">
              <button
                type="button"
                onClick={() => setMode('single')}
                className={`flex items-center gap-2 rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors ${mode === 'single'
                    ? 'bg-background text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                  }`}
              >
                <Square className="h-3.5 w-3.5" />
                Single Model
              </button>
              <button
                type="button"
                onClick={() => setMode('comparison')}
                className={`flex items-center gap-2 rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors ${mode === 'comparison'
                    ? 'bg-background text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                  }`}
              >
                <Columns2 className="h-3.5 w-3.5 text-primary" />
                Side-by-Side (Comparison)
              </button>
            </div>
          </div>

          {/* Quick Info / Connected Indicator */}
          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
              Connected credentials active
            </span>
            <span>•</span>
            <span>Wall-clock latency & token pricing benchmarking</span>
          </div>
        </div>

        {/* Model Selectors Grid */}
        <div className="mt-5 grid gap-4 sm:grid-cols-1 md:grid-cols-2">
          {/* Model A Selector */}
          <div className="space-y-1.5">
            <label
              htmlFor="model-a-select"
              className="flex items-center justify-between text-xs font-medium text-foreground"
            >
              <span className="flex items-center gap-1.5">
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary/10 text-primary text-[11px] font-bold">
                  A
                </span>
                Primary Model (Model A)
              </span>
              {selectedModelAObj && (
                <span className="text-[11px] text-muted-foreground">
                  {PROVIDER_NAMES[selectedModelAObj.providerKey] || selectedModelAObj.providerKey}
                </span>
              )}
            </label>
            <select
              id="model-a-select"
              value={modelA}
              onChange={(e) => setSelectedModelA(e.target.value)}
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus:border-primary focus:outline-hidden focus:ring-1 focus:ring-primary"
            >
              {catalogModels.map((m) => (
                <option key={`a-${m.id}`} value={m.id}>
                  {m.modelName} ({PROVIDER_NAMES[m.providerKey] || m.providerKey})
                  {m.isConnected ? ' — Connected' : ' — (Setup Required)'}
                </option>
              ))}
            </select>
          </div>

          {/* Model B Selector (Comparison Mode Only) */}
          {mode === 'comparison' && (
            <div className="space-y-1.5">
              <label
                htmlFor="model-b-select"
                className="flex items-center justify-between text-xs font-medium text-foreground"
              >
                <span className="flex items-center gap-1.5">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-amber-500/10 text-amber-600 dark:text-amber-400 text-[11px] font-bold">
                    B
                  </span>
                  Comparison Model (Model B)
                </span>
                {selectedModelBObj && (
                  <span className="text-[11px] text-muted-foreground">
                    {PROVIDER_NAMES[selectedModelBObj.providerKey] || selectedModelBObj.providerKey}
                  </span>
                )}
              </label>
              <select
                id="model-b-select"
                value={modelB}
                onChange={(e) => setSelectedModelB(e.target.value)}
                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus:border-primary focus:outline-hidden focus:ring-1 focus:ring-primary"
              >
                {catalogModels.map((m) => (
                  <option key={`b-${m.id}`} value={m.id}>
                    {m.modelName} ({PROVIDER_NAMES[m.providerKey] || m.providerKey})
                    {m.isConnected ? ' — Connected' : ' — (Setup Required)'}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </div>

      {/* Preset Prompts Row */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-muted-foreground">
            Evaluation Presets:
          </span>
          <button
            type="button"
            onClick={() => setShowParameters((v) => !v)}
            className="flex items-center gap-1.5 text-xs text-primary hover:underline"
          >
            <Sliders className="h-3 w-3" />
            {showParameters ? 'Hide Parameters' : 'Generation Parameters'}
            {showParameters ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          </button>
        </div>
        <div className="flex flex-wrap gap-2">
          {PRESET_PROMPTS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => handleSelectPreset(preset)}
              className="rounded-lg border border-border bg-card px-3 py-1.5 text-xs text-foreground transition-all hover:border-primary/50 hover:bg-muted/50"
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>

      {/* Collapsible Parameters Panel */}
      {showParameters && (
        <div className="rounded-xl border border-border bg-muted/30 p-4 space-y-4">
          <div className="grid gap-4 sm:grid-cols-1 md:grid-cols-2">
            {/* Temperature Slider */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs font-medium">
                <span className="text-foreground">Temperature</span>
                <span className="font-mono text-muted-foreground">{temperature.toFixed(1)}</span>
              </div>
              <input
                type="range"
                min="0.0"
                max="2.0"
                step="0.1"
                value={temperature}
                onChange={(e) => setTemperature(parseFloat(e.target.value))}
                className="w-full accent-primary"
              />
              <div className="flex justify-between text-[10px] text-muted-foreground">
                <span>0.0 (Precise / Deterministic)</span>
                <span>1.0 (Balanced)</span>
                <span>2.0 (Creative)</span>
              </div>
            </div>

            {/* Max Output Tokens Slider */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs font-medium">
                <span className="text-foreground">Max Output Tokens</span>
                <span className="font-mono text-muted-foreground">{maxTokens}</span>
              </div>
              <input
                type="range"
                min="64"
                max="4096"
                step="64"
                value={maxTokens}
                onChange={(e) => setMaxTokens(parseInt(e.target.value, 10))}
                className="w-full accent-primary"
              />
              <div className="flex justify-between text-[10px] text-muted-foreground">
                <span>64 tokens</span>
                <span>2048</span>
                <span>4096 tokens</span>
              </div>
            </div>
          </div>

          {/* System Prompt Input */}
          <div className="space-y-1.5">
            <label
              htmlFor="system-prompt-input"
              className="text-xs font-medium text-foreground"
            >
              System Instructions (Optional)
            </label>
            <textarea
              id="system-prompt-input"
              rows={2}
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
              placeholder="e.g. You are a helpful assistant specialized in concise business communications."
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-hidden focus:ring-1 focus:ring-primary"
            />
          </div>
        </div>
      )}

      {/* Main Prompt Input Area */}
      <div className="rounded-xl border border-border bg-card p-4 shadow-xs space-y-3">
        <div className="flex items-center justify-between">
          <label htmlFor="prompt-input" className="text-xs font-semibold text-foreground">
            Prompt
          </label>
          <span className="text-[11px] font-mono text-muted-foreground">
            {prompt.length} / 8,000 characters
          </span>
        </div>

        <textarea
          id="prompt-input"
          rows={4}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Enter prompt to evaluate model responses, latency, token spend, and cost..."
          className="w-full resize-y rounded-lg border border-border bg-background p-3 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-hidden focus:ring-1 focus:ring-primary"
        />

        <div className="flex items-center justify-between pt-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={handleClear}
            disabled={!prompt && !comparisonResult}
            className="text-xs text-muted-foreground hover:text-foreground"
          >
            <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
            Clear
          </Button>

          <Button
            type="button"
            onClick={handleExecute}
            disabled={isPending || !prompt.trim()}
            className="gap-2"
          >
            {isPending ? (
              <>
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-background border-t-transparent" />
                Executing ({elapsedSeconds}s)...
              </>
            ) : mode === 'comparison' ? (
              <>
                <Zap className="h-4 w-4" />
                Run Side-by-Side Comparison
              </>
            ) : (
              <>
                <Zap className="h-4 w-4" />
                Run Model Execution
              </>
            )}
          </Button>
        </div>
      </div>

      {/* Comparison Deltas Banner (When comparison completed successfully) */}
      {comparisonResult?.deltas && (
        <div className="rounded-xl border border-primary/20 bg-primary/5 p-4">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-primary">
            <Sparkles className="h-4 w-4" />
            Comparison Insights
          </div>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            {/* Speed Delta */}
            <div className="flex items-center gap-2 text-sm text-foreground">
              <Clock className="h-4 w-4 text-blue-500 shrink-0" />
              <span>
                <strong>Model {comparisonResult.deltas.fasterModel}</strong> was{' '}
                <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                  {comparisonResult.deltas.latencyDeltaMs}ms faster
                </span>{' '}
                (-{comparisonResult.deltas.latencyPercent}%)
              </span>
            </div>

            {/* Cost Delta */}
            {comparisonResult.deltas.cheaperModel && (
              <div className="flex items-center gap-2 text-sm text-foreground">
                <DollarSign className="h-4 w-4 text-emerald-500 shrink-0" />
                <span>
                  <strong>Model {comparisonResult.deltas.cheaperModel}</strong> was{' '}
                  <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                    ${comparisonResult.deltas.costDeltaUsd?.toFixed(6)} cheaper
                  </span>{' '}
                  (-{comparisonResult.deltas.costPercent}%)
                </span>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Output Display */}
      {comparisonResult ? (
        <div
          className={`grid gap-5 ${comparisonResult.mode === 'comparison'
              ? 'grid-cols-1 lg:grid-cols-2'
              : 'grid-cols-1'
            }`}
        >
          {/* Card A */}
          <ResponseCard
            slotLabel="A"
            slotColor="primary"
            result={comparisonResult.modelA}
            onCopy={handleCopy}
            copiedKey={copiedKey}
            onGoToProviders={onGoToProviders}
          />

          {/* Card B (Comparison Mode) */}
          {comparisonResult.mode === 'comparison' && comparisonResult.modelB && (
            <ResponseCard
              slotLabel="B"
              slotColor="amber"
              result={comparisonResult.modelB}
              onCopy={handleCopy}
              copiedKey={copiedKey}
              onGoToProviders={onGoToProviders}
            />
          )}
        </div>
      ) : (
        /* Empty / Initial State */
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-card/50 p-12 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
            <Zap className="h-6 w-6" />
          </div>
          <h3 className="mt-3 text-base font-semibold text-foreground">
            {mode === 'comparison'
              ? 'Side-by-Side Model Comparison'
              : 'Interactive Model Playground'}
          </h3>
          <p className="mt-1.5 max-w-md text-xs text-muted-foreground">
            {mode === 'comparison'
              ? 'Select two models above and enter a prompt (or click an evaluation preset) to benchmark execution speed, token counts, and cost in real time.'
              : 'Select a model and test inference output, response latency, and pricing calculations directly from your connected provider credentials.'}
          </p>
        </div>
      )}
    </div>
  )
}

interface ResponseCardProps {
  slotLabel: 'A' | 'B'
  slotColor: 'primary' | 'amber'
  result: ModelExecutionResult
  onCopy: (text: string, key: string) => void
  copiedKey: string | null
  onGoToProviders?: () => void
}

function ResponseCard({
  slotLabel,
  slotColor,
  result,
  onCopy,
  copiedKey,
  onGoToProviders,
}: ResponseCardProps) {
  const isCopied = copiedKey === `slot-${slotLabel}`

  const badgeColorClass =
    slotColor === 'primary'
      ? 'bg-primary/10 text-primary border-primary/20'
      : 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20'

  return (
    <div className="flex flex-col rounded-xl border border-border bg-card shadow-xs overflow-hidden">
      {/* Card Header */}
      <div className="border-b border-border bg-muted/40 p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span
              className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold ${badgeColorClass}`}
            >
              {slotLabel}
            </span>
            <div>
              <h4 className="text-sm font-semibold text-foreground leading-tight">
                {result.modelName}
              </h4>
              <span className="text-[11px] text-muted-foreground">
                {PROVIDER_NAMES[result.providerKey] || result.providerKey} •{' '}
                <span className="font-mono">{result.modelId}</span>
              </span>
            </div>
          </div>

          {result.text && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onCopy(result.text, `slot-${slotLabel}`)}
              className="h-7 px-2.5 text-xs gap-1"
            >
              {isCopied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-500" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Copy
                </>
              )}
            </Button>
          )}
        </div>

        {/* Telemetry Chips (Latency, Tokens, Cost) */}
        {!result.error && (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
            {/* Latency */}
            <Badge variant="outline" className="gap-1 font-mono text-[11px]">
              <Clock className="h-3 w-3 text-blue-500" />
              {result.latencyMs} ms
            </Badge>

            {/* Tokens */}
            {result.usage && (
              <Badge variant="outline" className="gap-1 font-mono text-[11px]">
                <Cpu className="h-3 w-3 text-muted-foreground" />
                {result.usage.promptTokens} in / {result.usage.completionTokens} out (
                {result.usage.totalTokens} total)
              </Badge>
            )}

            {/* Cost */}
            {result.providerKey === 'ollama' ? (
              <Badge
                variant="outline"
                className="gap-1 bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-500/20 font-mono text-[11px]"
              >
                Free (Local Inference)
              </Badge>
            ) : result.estimatedCostUsd != null ? (
              <Badge
                variant="outline"
                className="gap-1 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20 font-mono text-[11px]"
              >
                ${result.estimatedCostUsd.toFixed(6)}
              </Badge>
            ) : (
              <Badge variant="outline" className="gap-1 text-muted-foreground text-[11px]">
                Pricing Unknown
              </Badge>
            )}
          </div>
        )}
      </div>

      {/* Card Body */}
      <div className="flex-1 p-4">
        {result.error ? (
          <div className="rounded-lg border border-red-500/20 bg-red-500/5 p-4 text-xs text-red-600 dark:text-red-400 space-y-2">
            <div className="flex items-center gap-1.5 font-semibold">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              Execution Failed ({result.error.code})
            </div>
            <p className="text-muted-foreground text-xs leading-relaxed">
              {result.error.message}
            </p>
            {result.error.code === 'missing_credentials' ||
              result.error.code === 'provider_disabled' ? (
              <div className="pt-2">
                {onGoToProviders ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={onGoToProviders}
                    className="text-xs gap-1.5"
                  >
                    Configure Provider Credentials
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Button>
                ) : (
                  <Link href="/settings">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="text-xs gap-1.5"
                    >
                      Configure Provider Credentials
                      <ExternalLink className="h-3.5 w-3.5" />
                    </Button>
                  </Link>
                )}
              </div>
            ) : null}
          </div>
        ) : (
          <div className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-foreground select-text">
            {result.text}
          </div>
        )}
      </div>
    </div>
  )
}

