"use client";

import { useEffect, useState } from "react";
import { Clock, Shuffle, CheckCircle, AlertTriangle } from "lucide-react";
import type { ExecutionTraceItem } from "@/lib/analytics/types";

export function ExecutionTraceWaterfall() {
  const [traces, setTraces] = useState<ExecutionTraceItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    async function loadTraces() {
      try {
        const res = await fetch("/api/analytics/traces?limit=30");
        if (res.ok) {
          const data = await res.json();
          if (!cancelled) setTraces(data);
        }
      } catch (err) {
        console.error("Failed to load traces:", err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    loadTraces();
    return () => {
      cancelled = true;
    };
  }, []);

  if (loading) {
    return (
      <div className="space-y-3">
        {[...Array(5)].map((_, i) => (
          <div key={i} className="h-16 animate-pulse rounded-xl border border-border bg-muted/40 p-4" />
        ))}
      </div>
    );
  }

  if (traces.length === 0) {
    return (
      <div className="rounded-xl border border-border bg-card p-12 text-center text-sm text-muted-foreground">
        No execution traces recorded yet. Traces are automatically generated during Central Agent Runtime conversational turns.
      </div>
    );
  }

  const maxLatency = Math.max(...traces.map((t) => t.latencyMs), 1000);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-base font-semibold text-foreground">
            Central Agent Runtime Execution Waterfall
          </h3>
          <p className="text-xs text-muted-foreground">
            Granular execution lifecycle, prompt/completion tokens, and Smart Routing decision records
          </p>
        </div>
        <span className="text-xs font-mono text-muted-foreground">Showing {traces.length} recent executions</span>
      </div>

      <div className="space-y-3">
        {traces.map((t) => {
          const latencyPercent = Math.min(100, Math.max(5, (t.latencyMs / maxLatency) * 100));

          return (
            <div
              key={t.executionId}
              className="rounded-xl border border-border bg-card p-4 shadow-xs transition-colors hover:border-primary/40 space-y-3"
            >
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-semibold text-foreground">
                    {t.executionId.slice(0, 12)}...
                  </span>
                  {t.agentName && (
                    <span className="rounded-md bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                      {t.agentName}
                    </span>
                  )}
                  <span className="rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                    {t.modelId}
                  </span>
                </div>

                <div className="flex items-center gap-3 text-xs text-muted-foreground">
                  <span className="flex items-center gap-1 font-mono text-foreground font-medium">
                    <Clock className="h-3 w-3 text-primary" />
                    {t.latencyMs}ms
                  </span>
                  <span>•</span>
                  <span className="font-semibold text-emerald-500">
                    ${t.costUsd.toFixed(6)}
                  </span>
                  <span>•</span>
                  <span>
                    {t.promptTokens + t.completionTokens} tok
                  </span>
                </div>
              </div>

              {/* Latency Waterfall Bar */}
              <div className="space-y-1">
                <div className="h-2 w-full overflow-hidden rounded-full bg-muted/60">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      t.latencyMs > 2000
                        ? "bg-amber-500"
                        : t.latencyMs > 4000
                        ? "bg-red-500"
                        : "bg-primary"
                    }`}
                    style={{ width: `${latencyPercent}%` }}
                  />
                </div>
              </div>

              {/* Routing & Fallback Metadata */}
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                {t.routingStrategy && (
                  <span className="flex items-center gap-1 rounded bg-muted/50 px-2 py-0.5 capitalize">
                    <Shuffle className="h-3 w-3 text-primary" />
                    Policy: {t.routingStrategy.replace(/_/g, " ")}
                  </span>
                )}
                {t.taskType && (
                  <span className="rounded bg-muted/50 px-2 py-0.5 capitalize">
                    Task: {t.taskType.replace(/_/g, " ")}
                  </span>
                )}
                {t.fallbackApplied ? (
                  <span className="flex items-center gap-1 rounded bg-amber-500/10 px-2 py-0.5 text-amber-600 dark:text-amber-400 font-medium">
                    <AlertTriangle className="h-3 w-3" />
                    Fallback Rerouted
                  </span>
                ) : (
                  <span className="flex items-center gap-1 rounded bg-emerald-500/10 px-2 py-0.5 text-emerald-600 dark:text-emerald-400">
                    <CheckCircle className="h-3 w-3" />
                    Primary Route
                  </span>
                )}
                <span className="ml-auto text-[10px] text-muted-foreground/70">
                  {new Date(t.createdAt).toLocaleTimeString()}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
