"use client";

import { Cpu, Zap, DollarSign, Clock, Layers, Shuffle, AlertCircle } from "lucide-react";
import type { AiUsageAnalyticsResult } from "@/lib/analytics/types";

interface AiUsageAnalyticsTabProps {
  data: AiUsageAnalyticsResult | null;
  loading: boolean;
}

export function AiUsageAnalyticsTab({ data, loading }: AiUsageAnalyticsTabProps) {
  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[...Array(4)].map((_, i) => (
            <div key={i} className="h-28 animate-pulse rounded-xl border border-border bg-muted/40 p-5" />
          ))}
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="rounded-xl border border-border bg-card p-12 text-center text-sm text-muted-foreground">
        No AI usage data recorded for the selected window.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-border bg-card p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Total AI Requests
            </span>
            <Cpu className="h-4 w-4 text-primary" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-foreground">
              {data.totalRequests.toLocaleString()}
            </span>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">Executed model invocations</p>
        </div>

        <div className="rounded-xl border border-border bg-card p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Total Tokens
            </span>
            <Zap className="h-4 w-4 text-amber-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-foreground">
              {data.totalTokens.toLocaleString()}
            </span>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            {data.promptTokens.toLocaleString()} in • {data.completionTokens.toLocaleString()} out
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Financial Cost (USD)
            </span>
            <DollarSign className="h-4 w-4 text-emerald-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-foreground">
              ${data.reconciledCostUsd.toFixed(4)}
            </span>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">Reconciled token execution spend</p>
        </div>

        <div className="rounded-xl border border-border bg-card p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Average Latency
            </span>
            <Clock className="h-4 w-4 text-purple-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-foreground">
              {data.avgLatencyMs}ms
            </span>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">Provider generation latency</p>
        </div>
      </div>

      {/* Model Utilization Breakdown Table */}
      <div className="rounded-xl border border-border bg-card p-6 shadow-xs">
        <h3 className="text-base font-semibold text-foreground">Model Utilization & Cost Breakdown</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Detailed accounting per LLM model and provider from ai_usage_log
        </p>

        {data.byModel.length > 0 ? (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="py-2.5 font-medium">Model</th>
                  <th className="py-2.5 font-medium">Provider</th>
                  <th className="py-2.5 font-medium">Calls</th>
                  <th className="py-2.5 font-medium">Prompt Tokens</th>
                  <th className="py-2.5 font-medium">Completion Tokens</th>
                  <th className="py-2.5 font-medium">Total Tokens</th>
                  <th className="py-2.5 font-medium">Avg Latency</th>
                  <th className="py-2.5 font-medium text-right">Cost (USD)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {data.byModel.map((m) => (
                  <tr key={`${m.providerKey}-${m.modelId}`}>
                    <td className="py-3 font-medium text-foreground">{m.modelId}</td>
                    <td className="py-3 text-muted-foreground capitalize">{m.providerKey}</td>
                    <td className="py-3 text-foreground">{m.calls.toLocaleString()}</td>
                    <td className="py-3 text-muted-foreground">{m.promptTokens.toLocaleString()}</td>
                    <td className="py-3 text-muted-foreground">{m.completionTokens.toLocaleString()}</td>
                    <td className="py-3 text-foreground">{m.totalTokens.toLocaleString()}</td>
                    <td className="py-3 text-muted-foreground">{m.avgLatencyMs}ms</td>
                    <td className="py-3 font-semibold text-foreground text-right">
                      ${m.costUsd.toFixed(6)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="py-8 text-center text-sm text-muted-foreground">
            No models executed during this period.
          </div>
        )}
      </div>

      {/* Smart Model Routing Insights */}
      <div className="grid gap-6 md:grid-cols-2">
        {/* Strategy Breakdown */}
        <div className="rounded-xl border border-border bg-card p-6 shadow-xs">
          <div className="flex items-center gap-2">
            <Shuffle className="h-4 w-4 text-primary" />
            <h3 className="text-base font-semibold text-foreground">
              Smart Routing Strategies
            </h3>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Distribution of policy strategies selected by the Phase 11 Router
          </p>

          <div className="mt-4 space-y-3">
            {Object.keys(data.routingStrategyBreakdown).length > 0 ? (
              Object.entries(data.routingStrategyBreakdown).map(([strategy, count]) => (
                <div key={strategy} className="flex items-center justify-between text-sm">
                  <span className="capitalize text-foreground font-medium">
                    {strategy.replace(/_/g, " ")}
                  </span>
                  <span className="text-muted-foreground">{count} decisions</span>
                </div>
              ))
            ) : (
              <p className="text-xs text-muted-foreground py-4 text-center">
                No routing decisions recorded yet in this period.
              </p>
            )}
          </div>
        </div>

        {/* Task Classification Complexity */}
        <div className="rounded-xl border border-border bg-card p-6 shadow-xs">
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-blue-500" />
            <h3 className="text-base font-semibold text-foreground">
              Task Complexity Breakdown
            </h3>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Zero-eval heuristic classifications evaluated across customer prompts
          </p>

          <div className="mt-4 space-y-3">
            {Object.keys(data.taskClassificationBreakdown).length > 0 ? (
              Object.entries(data.taskClassificationBreakdown).map(([taskType, count]) => (
                <div key={taskType} className="flex items-center justify-between text-sm">
                  <span className="capitalize text-foreground font-medium">
                    {taskType.replace(/_/g, " ")}
                  </span>
                  <span className="text-muted-foreground">{count} tasks</span>
                </div>
              ))
            ) : (
              <p className="text-xs text-muted-foreground py-4 text-center">
                No task classifications recorded yet in this period.
              </p>
            )}
          </div>

          {data.fallbackCount > 0 && (
            <div className="mt-4 flex items-center gap-2 rounded-lg bg-amber-500/10 p-2.5 text-xs text-amber-600 dark:text-amber-400">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>
                {data.fallbackCount} automatic failover event(s) triggered due to upstream 429/5xx provider outages.
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

