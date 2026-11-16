'use client'

import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import {
  Sparkles,
  Zap,
  TrendingDown,
  Gauge,
  Award,
  Layers,
  Save,
  Play,
  RotateCcw,
  CheckCircle2,
  History,
  DollarSign,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import type {
  RoutingStrategy,
  RoutingDecision,
} from '@/lib/ai/routing/types'

const STRATEGIES: {
  id: RoutingStrategy
  title: string
  description: string
  icon: React.ComponentType<{ className?: string }>
  badge: string
}[] = [
  {
    id: 'lowest_cost',
    title: 'Lowest Cost',
    description: 'Always selects the most cost-effective capable model for each turn.',
    icon: TrendingDown,
    badge: 'Cost Saver',
  },
  {
    id: 'fastest_response',
    title: 'Fastest Response',
    description: 'Prioritizes ultra-low latency providers and lightweight inference engines.',
    icon: Zap,
    badge: 'Realtime',
  },
  {
    id: 'quality_preferred',
    title: 'Quality Preferred',
    description: 'Prioritizes high-tier frontier models for reasoning and precision.',
    icon: Award,
    badge: 'High Precision',
  },
  {
    id: 'balanced',
    title: 'Balanced (Recommended)',
    description: 'Optimal Pareto trade-off between price, quality, and latency.',
    icon: Gauge,
    badge: 'Default',
  },
  {
    id: 'task_specific',
    title: 'Task Specific',
    description: 'Dynamically adapts weights based on detected complexity (code, math, chat).',
    icon: Layers,
    badge: 'Adaptive',
  },
]

interface DecisionRecord {
  id: string
  created_at: string
  strategy: string
  task_type: string
  selected_model_id: string
  selected_provider: string
  decision_reason: string
  estimated_cost_usd: number
  latency_ms: number
  fallback_triggered: boolean
  fallback_chain: string[]
}

export function SmartRoutingConfig({ canAdmin }: { canAdmin: boolean }) {
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [strategy, setStrategy] = useState<RoutingStrategy>('balanced')
  const [budgetPerTurn, setBudgetPerTurn] = useState<number>(0.1)
  const [monthlyBudget, setMonthlyBudget] = useState<number>(100.0)
  const [fallbackEnabled, setFallbackEnabled] = useState<boolean>(true)

  // Simulation state
  const [testPrompt, setTestPrompt] = useState(
    'Write a SQL query to calculate 30-day customer retention rate.',
  )
  const [simulating, setSimulating] = useState(false)
  const [simulationResult, setSimulationResult] = useState<RoutingDecision | null>(null)

  // Audit Log State
  const [decisions, setDecisions] = useState<DecisionRecord[]>([])
  const [loadingDecisions, setLoadingDecisions] = useState(false)

  const loadPolicy = useCallback(async () => {
    try {
      setLoading(true)
      const res = await fetch('/api/ai/routing')
      if (!res.ok) throw new Error('Failed to load routing policy')
      const data = await res.json()
      if (data.policy) {
        setStrategy(data.policy.defaultStrategy || 'balanced')
        setBudgetPerTurn(data.policy.budgetLimitUsdPerTurn || 0.1)
        setMonthlyBudget(data.policy.monthlyBudgetUsd || 100.0)
        setFallbackEnabled(data.policy.fallbackEnabled ?? true)
      }
    } catch {
      toast.error('Failed to load routing policy configuration')
    } finally {
      setLoading(false)
    }
  }, [])

  const loadDecisions = useCallback(async () => {
    try {
      setLoadingDecisions(true)
      const res = await fetch('/api/ai/routing/decisions?limit=20')
      if (!res.ok) throw new Error('Failed to load decisions')
      const data = await res.json()
      setDecisions(data.decisions || [])
    } catch {
      // Non-critical
    } finally {
      setLoadingDecisions(false)
    }
  }, [])

  useEffect(() => {
    loadPolicy()
    loadDecisions()
  }, [loadPolicy, loadDecisions])

  const handleSavePolicy = async () => {
    if (!canAdmin) {
      toast.error('Admin permission required to update routing policy')
      return
    }

    try {
      setSaving(true)
      const res = await fetch('/api/ai/routing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          defaultStrategy: strategy,
          budgetLimitUsdPerTurn: budgetPerTurn,
          monthlyBudgetUsd: monthlyBudget,
          fallbackEnabled,
        }),
      })

      if (!res.ok) {
        const err = await res.json()
        throw new Error(err.error || 'Failed to update policy')
      }

      toast.success('Smart Model Routing policy updated successfully')
    } catch (err: unknown) {
      toast.error((err as Error).message || 'Failed to update policy')
    } finally {
      setSaving(false)
    }
  }

  const handleSimulate = async () => {
    if (!testPrompt.trim()) return

    try {
      setSimulating(true)
      const res = await fetch('/api/ai/routing/simulate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: testPrompt,
          strategyOverride: strategy,
          budgetLimitUsd: budgetPerTurn,
        }),
      })

      if (!res.ok) throw new Error('Simulation failed')
      const data = await res.json()
      setSimulationResult(data.decision)
    } catch {
      toast.error('Failed to run routing simulation')
    } finally {
      setSimulating(false)
    }
  }

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center text-sm text-muted-foreground">
        Loading smart routing configuration...
      </div>
    )
  }

  return (
    <div className="space-y-8">
      {/* 1. Policy Strategy Selection */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="flex items-center gap-2 text-xl font-semibold">
                <Sparkles className="h-5 w-5 text-primary" />
                Default Routing Strategy
              </CardTitle>
              <CardDescription>
                Governs how WACRM automatically selects the optimal AI model when
                agents specify &quot;Auto / Smart Routing&quot;.
              </CardDescription>
            </div>
            {canAdmin && (
              <Button onClick={handleSavePolicy} disabled={saving} className="gap-2">
                <Save className="h-4 w-4" />
                {saving ? 'Saving...' : 'Save Policy'}
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {STRATEGIES.map((strat) => {
              const Icon = strat.icon
              const isSelected = strategy === strat.id
              return (
                <div
                  key={strat.id}
                  onClick={() => canAdmin && setStrategy(strat.id)}
                  className={`relative flex cursor-pointer flex-col justify-between rounded-xl border p-4 transition-all hover:border-primary/60 ${
                    isSelected
                      ? 'border-primary bg-primary/5 shadow-sm'
                      : 'border-border bg-card'
                  }`}
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Icon className="h-5 w-5 text-primary" />
                        <span className="font-semibold">{strat.title}</span>
                      </div>
                      <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                        {strat.badge}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground">{strat.description}</p>
                  </div>
                  {isSelected && (
                    <div className="mt-3 flex items-center gap-1.5 text-xs font-medium text-primary">
                      <CheckCircle2 className="h-4 w-4" />
                      Active Strategy
                    </div>
                  )}
                </div>
              )
            })}
          </div>

          {/* Budget Limits & Safeguards */}
          <div className="grid grid-cols-1 gap-6 border-t pt-6 md:grid-cols-3">
            <div className="space-y-2">
              <Label htmlFor="budgetPerTurn" className="text-xs font-semibold">
                Max Cost Per Turn (USD)
              </Label>
              <div className="relative">
                <DollarSign className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  id="budgetPerTurn"
                  type="number"
                  step="0.01"
                  min="0.001"
                  value={budgetPerTurn}
                  onChange={(e) => setBudgetPerTurn(parseFloat(e.target.value) || 0.1)}
                  disabled={!canAdmin}
                  className="pl-8"
                />
              </div>
              <p className="text-[11px] text-muted-foreground">
                Models whose estimated cost exceeds this limit are rejected.
              </p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="monthlyBudget" className="text-xs font-semibold">
                Monthly AI Budget (USD)
              </Label>
              <div className="relative">
                <DollarSign className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  id="monthlyBudget"
                  type="number"
                  step="1"
                  min="1"
                  value={monthlyBudget}
                  onChange={(e) => setMonthlyBudget(parseFloat(e.target.value) || 100)}
                  disabled={!canAdmin}
                  className="pl-8"
                />
              </div>
              <p className="text-[11px] text-muted-foreground">
                Account safety cap to prevent unexpected runaway usage.
              </p>
            </div>

            <div className="space-y-2">
              <Label className="text-xs font-semibold">Automated Fallback</Label>
              <div className="flex h-10 items-center gap-3">
                <input
                  type="checkbox"
                  id="fallbackToggle"
                  checked={fallbackEnabled}
                  onChange={(e) => setFallbackEnabled(e.target.checked)}
                  disabled={!canAdmin}
                  className="h-4 w-4 rounded border-gray-300 text-primary focus:ring-primary"
                />
                <label
                  htmlFor="fallbackToggle"
                  className="cursor-pointer text-xs font-medium"
                >
                  Enable Multi-Provider Resilient Fallback
                </label>
              </div>
              <p className="text-[11px] text-muted-foreground">
                Automatically retries alternative providers on rate limits or outages.
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* 2. Interactive Routing Simulator */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg font-semibold">
            <Zap className="h-5 w-5 text-amber-500" />
            Live Routing Simulator
          </CardTitle>
          <CardDescription>
            Test how WACRM classifies task intent, evaluates connected models, and computes
            rankings in real-time without invoking external LLMs.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-col gap-3 md:flex-row">
            <Input
              value={testPrompt}
              onChange={(e) => setTestPrompt(e.target.value)}
              placeholder="Type a sample user turn or instruction..."
              className="flex-1"
            />
            <Button
              onClick={handleSimulate}
              disabled={simulating || !testPrompt.trim()}
              className="gap-2"
            >
              <Play className="h-4 w-4" />
              {simulating ? 'Evaluating...' : 'Simulate Routing'}
            </Button>
          </div>

          {simulationResult && (
            <div className="space-y-4 rounded-xl border bg-muted/30 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                    Task Detected:
                  </span>
                  <span className="rounded-md bg-primary/10 px-2 py-0.5 text-xs font-bold text-primary">
                    {simulationResult.taskType}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                    Selected Model:
                  </span>
                  <span className="rounded-md bg-emerald-500/10 px-2 py-0.5 text-xs font-bold text-emerald-600">
                    {simulationResult.selectedModelId}
                  </span>
                </div>
                <div className="flex items-center gap-3 text-xs text-muted-foreground">
                  <span>
                    Est. Cost: <strong>${simulationResult.estimatedCostUsd.toFixed(6)}</strong>
                  </span>
                  <span>
                    Est. Latency: <strong>{simulationResult.estimatedLatencyMs}ms</strong>
                  </span>
                </div>
              </div>

              <div className="text-xs text-muted-foreground">
                <p>
                  <strong>Selection Reason:</strong> {simulationResult.decisionReason}
                </p>
                {simulationResult.fallbackChain.length > 0 && (
                  <p className="mt-1">
                    <strong>Fallback Chain:</strong>{' '}
                    {simulationResult.fallbackChain.join(' → ')}
                  </p>
                )}
              </div>

              {/* Candidate Scoring Breakdown */}
              {simulationResult.candidatesEvaluated.length > 0 && (
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b text-muted-foreground">
                        <th className="pb-2 font-medium">Model</th>
                        <th className="pb-2 font-medium">Provider</th>
                        <th className="pb-2 font-medium">Quality</th>
                        <th className="pb-2 font-medium">Cost / Turn</th>
                        <th className="pb-2 font-medium">Latency</th>
                        <th className="pb-2 font-medium">Score</th>
                        <th className="pb-2 font-medium">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {simulationResult.candidatesEvaluated.map((cand) => (
                        <tr
                          key={cand.modelId}
                          className={
                            cand.modelId === simulationResult.selectedModelId
                              ? 'bg-emerald-500/5 font-semibold text-emerald-800 dark:text-emerald-300'
                              : 'text-muted-foreground'
                          }
                        >
                          <td className="py-2">{cand.modelName || cand.modelId}</td>
                          <td className="py-2 capitalize">{cand.providerKey}</td>
                          <td className="py-2">Tier {cand.qualityTier}</td>
                          <td className="py-2">${cand.estimatedCostUsd.toFixed(6)}</td>
                          <td className="py-2">{cand.estimatedLatencyMs}ms</td>
                          <td className="py-2">
                            {cand.totalScore > 0 ? cand.totalScore.toFixed(3) : '—'}
                          </td>
                          <td className="py-2">
                            {cand.satisfiesCapabilities && cand.isConnected ? (
                              <span className="text-emerald-600">Eligible</span>
                            ) : (
                              <span className="text-rose-500" title={cand.rejectionReason}>
                                Disqualified
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* 3. Decision Audit Log (ROUT-03) */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="flex items-center gap-2 text-lg font-semibold">
                <History className="h-5 w-5 text-primary" />
                Recent Routing Decisions Audit Log
              </CardTitle>
              <CardDescription>
                Auditable trace of automated model selections, latency benchmarks, and
                mathematical justifications.
              </CardDescription>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={loadDecisions}
              disabled={loadingDecisions}
              className="gap-1.5"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Refresh
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {decisions.length === 0 ? (
            <div className="py-8 text-center text-xs text-muted-foreground">
              No routing decisions logged yet. Turns handled with Smart Routing will appear here.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b text-muted-foreground">
                    <th className="pb-2 font-medium">Timestamp</th>
                    <th className="pb-2 font-medium">Strategy</th>
                    <th className="pb-2 font-medium">Task</th>
                    <th className="pb-2 font-medium">Model</th>
                    <th className="pb-2 font-medium">Cost (Est)</th>
                    <th className="pb-2 font-medium">Latency</th>
                    <th className="pb-2 font-medium">Fallback</th>
                    <th className="pb-2 font-medium">Rationale</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {decisions.map((dec) => (
                    <tr key={dec.id}>
                      <td className="py-2.5 whitespace-nowrap text-muted-foreground">
                        {new Date(dec.created_at).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        })}
                      </td>
                      <td className="py-2.5 capitalize">{dec.strategy.replace('_', ' ')}</td>
                      <td className="py-2.5">
                        <span className="rounded bg-muted px-1.5 py-0.5 font-medium">
                          {dec.task_type}
                        </span>
                      </td>
                      <td className="py-2.5 font-medium">{dec.selected_model_id}</td>
                      <td className="py-2.5">
                        ${dec.estimated_cost_usd ? dec.estimated_cost_usd.toFixed(6) : '0.000000'}
                      </td>
                      <td className="py-2.5">{dec.latency_ms ? `${dec.latency_ms}ms` : '—'}</td>
                      <td className="py-2.5">
                        {dec.fallback_triggered ? (
                          <span className="text-amber-500 font-medium">Triggered</span>
                        ) : (
                          <span className="text-muted-foreground">No</span>
                        )}
                      </td>
                      <td className="py-2.5 max-w-xs truncate text-muted-foreground" title={dec.decision_reason}>
                        {dec.decision_reason}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

