"use client";

import { useEffect, useState } from "react";
import {
  Activity,
  Database,
  RefreshCw,
  Cpu,
  Bot,
  Workflow,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  HelpCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import type { HealthState, SystemHealthReport } from "@/lib/analytics/types";

export function SystemHealthMonitor() {
  const [report, setReport] = useState<SystemHealthReport | null>(null);
  const [loading, setLoading] = useState(true);

  async function loadHealth() {
    setLoading(true);
    try {
      const res = await fetch("/api/analytics/health");
      if (res.ok) {
        const data = await res.json();
        setReport(data);
      }
    } catch (err) {
      console.error("Failed to load system health:", err);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadHealth();
  }, []);

  function renderStatusBadge(status: HealthState) {
    switch (status) {
      case "healthy":
        return (
          <span className="flex items-center gap-1.5 rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-semibold text-emerald-500">
            <CheckCircle2 className="h-3 w-3" />
            Healthy
          </span>
        );
      case "degraded":
        return (
          <span className="flex items-center gap-1.5 rounded-full border border-amber-500/20 bg-amber-500/10 px-2.5 py-0.5 text-xs font-semibold text-amber-500">
            <AlertTriangle className="h-3 w-3" />
            Degraded
          </span>
        );
      case "unavailable":
      case "unhealthy":
        return (
          <span className="flex items-center gap-1.5 rounded-full border border-red-500/20 bg-red-500/10 px-2.5 py-0.5 text-xs font-semibold text-red-500">
            <XCircle className="h-3 w-3" />
            {status === "unhealthy" ? "Unhealthy" : "Unavailable"}
          </span>
        );
      default:
        return (
          <span className="flex items-center gap-1.5 rounded-full border border-muted bg-muted/30 px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
            <HelpCircle className="h-3 w-3" />
            Unknown
          </span>
        );
    }
  }

  if (loading && !report) {
    return (
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {[...Array(6)].map((_, i) => (
          <div key={i} className="h-32 animate-pulse rounded-xl border border-border bg-muted/40 p-5" />
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-base font-semibold text-foreground">
            Operational Subsystem Health
          </h3>
          <p className="text-xs text-muted-foreground">
            Live diagnostic telemetry across database, communication webhooks, AI circuits, and workflow schedulers
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          className="gap-2"
          onClick={loadHealth}
          disabled={loading}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh Status
        </Button>
      </div>

      {report && (
        <>
          {/* Subsystems Matrix */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {/* Database */}
            <div className="rounded-xl border border-border bg-card p-5 shadow-xs space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Database className="h-4 w-4 text-primary" />
                  <span className="font-semibold text-sm text-foreground">PostgreSQL Database</span>
                </div>
                {renderStatusBadge(report.subsystems.database.status)}
              </div>
              <p className="text-xs text-muted-foreground">
                Roundtrip latency: <span className="font-mono text-foreground font-medium">{report.subsystems.database.latencyMs}ms</span>
              </p>
              {report.subsystems.database.error && (
                <p className="text-xs text-red-500 font-mono">{report.subsystems.database.error}</p>
              )}
            </div>

            {/* WhatsApp Cloud API */}
            <div className="rounded-xl border border-border bg-card p-5 shadow-xs space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Activity className="h-4 w-4 text-emerald-500" />
                  <span className="font-semibold text-sm text-foreground">WhatsApp Cloud API</span>
                </div>
                {renderStatusBadge(report.subsystems.whatsapp.status)}
              </div>
              <p className="text-xs text-muted-foreground">
                Phone: <span className="font-mono text-foreground">{report.subsystems.whatsapp.phone || "Not connected"}</span>
              </p>
            </div>

            {/* Telegram Bot */}
            <div className="rounded-xl border border-border bg-card p-5 shadow-xs space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Bot className="h-4 w-4 text-blue-500" />
                  <span className="font-semibold text-sm text-foreground">Telegram Bot</span>
                </div>
                {renderStatusBadge(report.subsystems.telegram.status)}
              </div>
              <p className="text-xs text-muted-foreground">
                Webhook: <span className="text-foreground">{report.subsystems.telegram.botConfigured ? "Active" : "Unconfigured"}</span>
              </p>
            </div>

            {/* Baileys Experimental Worker */}
            <div className="rounded-xl border border-border bg-card p-5 shadow-xs space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Activity className="h-4 w-4 text-amber-500" />
                  <span className="font-semibold text-sm text-foreground">Baileys Worker</span>
                </div>
                {renderStatusBadge(report.subsystems.baileys.status)}
              </div>
              <p className="text-xs text-muted-foreground">
                Session socket: <span className="text-foreground">{report.subsystems.baileys.sessionActive ? "Connected" : "Disconnected"}</span>
              </p>
            </div>

            {/* Workflow Scheduler */}
            <div className="rounded-xl border border-border bg-card p-5 shadow-xs space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Workflow className="h-4 w-4 text-indigo-500" />
                  <span className="font-semibold text-sm text-foreground">Workflow Scheduler</span>
                </div>
                {renderStatusBadge(report.subsystems.workflowScheduler.status)}
              </div>
              <p className="text-xs text-muted-foreground">
                Due delayed runs: <span className="font-mono text-foreground font-semibold">{report.subsystems.workflowScheduler.pendingWaitingRuns}</span>
              </p>
            </div>

            {/* Overall Health Signal */}
            <div className="rounded-xl border border-border bg-card p-5 shadow-xs space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-primary" />
                  <span className="font-semibold text-sm text-foreground">Overall Platform</span>
                </div>
                {renderStatusBadge(report.status)}
              </div>
              <p className="text-xs text-muted-foreground">
                Last checked: <span className="text-foreground">{new Date(report.timestamp).toLocaleTimeString()}</span>
              </p>
            </div>
          </div>

          {/* AI Providers Circuit Breaker Grid */}
          <div className="rounded-xl border border-border bg-card p-6 shadow-xs space-y-4">
            <div className="flex items-center gap-2">
              <Cpu className="h-4 w-4 text-primary" />
              <h4 className="font-semibold text-sm text-foreground">AI Provider Circuit Breaker Status</h4>
            </div>

            {report.subsystems.aiProviders.length > 0 ? (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {report.subsystems.aiProviders.map((p) => (
                  <div key={p.providerKey} className="rounded-lg border border-border bg-muted/20 p-3.5 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-xs capitalize text-foreground">{p.providerKey}</span>
                      {renderStatusBadge(p.status)}
                    </div>
                    <div className="flex items-center justify-between text-xs text-muted-foreground">
                      <span>EMA Latency</span>
                      <span className="font-mono text-foreground">{p.avgLatencyMs}ms</span>
                    </div>
                    {p.circuitOpen && (
                      <span className="block text-[11px] font-medium text-red-500">
                        Circuit Open (Cooling Down)
                      </span>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground py-2">
                No external provider circuit records recorded yet. Providers are tracked autonomously during runtime turns.
              </p>
            )}
          </div>
        </>
      )}
    </div>
  );
}
