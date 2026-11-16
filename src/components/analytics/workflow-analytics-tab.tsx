"use client";

import { Workflow, CheckCircle, XCircle, Clock, AlertTriangle } from "lucide-react";
import type { WorkflowAnalyticsResult } from "@/lib/analytics/types";

interface WorkflowAnalyticsTabProps {
  data: WorkflowAnalyticsResult | null;
  loading: boolean;
}

export function WorkflowAnalyticsTab({ data, loading }: WorkflowAnalyticsTabProps) {
  if (loading) {
    return (
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[...Array(4)].map((_, i) => (
          <div key={i} className="h-28 animate-pulse rounded-xl border border-border bg-muted/40 p-5" />
        ))}
      </div>
    );
  }

  if (!data) {
    return (
      <div className="rounded-xl border border-border bg-card p-12 text-center text-sm text-muted-foreground">
        No workflow execution data found for this window.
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
              Total Executions
            </span>
            <Workflow className="h-4 w-4 text-primary" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-foreground">
              {data.totalRuns.toLocaleString()}
            </span>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">Visual workflow runs</p>
        </div>

        <div className="rounded-xl border border-border bg-card p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Success Rate
            </span>
            <CheckCircle className="h-4 w-4 text-emerald-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-foreground">
              {data.successRatePercent}%
            </span>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            {data.completedRuns} completed • {data.failedRuns} failed
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Avg Execution Duration
            </span>
            <Clock className="h-4 w-4 text-blue-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-foreground">
              {data.avgDurationSeconds}s
            </span>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">End-to-end execution latency</p>
        </div>

        <div className="rounded-xl border border-border bg-card p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Active / Waiting
            </span>
            <AlertTriangle className="h-4 w-4 text-amber-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-foreground">
              {data.waitingRuns + data.runningRuns}
            </span>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            {data.waitingRuns} waiting (delay) • {data.runningRuns} running
          </p>
        </div>
      </div>

      {/* Per-Workflow Performance Table */}
      <div className="rounded-xl border border-border bg-card p-6 shadow-xs">
        <h3 className="text-base font-semibold text-foreground">Workflow Performance</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Historical execution reliability and completion velocities per flow
        </p>

        {data.byWorkflow.length > 0 ? (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="py-2.5 font-medium">Flow Name</th>
                  <th className="py-2.5 font-medium">Flow ID</th>
                  <th className="py-2.5 font-medium">Total Runs</th>
                  <th className="py-2.5 font-medium">Success Rate</th>
                  <th className="py-2.5 font-medium text-right">Avg Duration</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {data.byWorkflow.map((w) => (
                  <tr key={w.flowId}>
                    <td className="py-3 font-medium text-foreground">{w.flowName}</td>
                    <td className="py-3 font-mono text-xs text-muted-foreground">{w.flowId.slice(0, 8)}...</td>
                    <td className="py-3 text-foreground">{w.runs.toLocaleString()}</td>
                    <td className="py-3 font-semibold text-emerald-500">{w.successRate}%</td>
                    <td className="py-3 text-muted-foreground text-right">{w.avgDurationSeconds}s</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="py-8 text-center text-sm text-muted-foreground">
            No workflows executed during this period.
          </div>
        )}
      </div>

      {/* Node Failure Bottlenecks Table */}
      {data.nodeFailures.length > 0 && (
        <div className="rounded-xl border border-border bg-card p-6 shadow-xs">
          <div className="flex items-center gap-2">
            <XCircle className="h-4 w-4 text-red-500" />
            <h3 className="text-base font-semibold text-foreground">
              Node-Level Failure Bottlenecks
            </h3>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Nodes that encountered exceptions or API timeouts during graph progression
          </p>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="py-2.5 font-medium">Node Key</th>
                  <th className="py-2.5 font-medium">Node Type</th>
                  <th className="py-2.5 font-medium text-right">Failure Count</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {data.nodeFailures.map((nf) => (
                  <tr key={nf.nodeKey}>
                    <td className="py-3 font-mono text-xs text-foreground">{nf.nodeKey}</td>
                    <td className="py-3 text-muted-foreground capitalize">{nf.nodeType}</td>
                    <td className="py-3 font-bold text-red-500 text-right">{nf.failureCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

