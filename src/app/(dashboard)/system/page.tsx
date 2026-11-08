"use client";

import { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import {
  Activity,
  RefreshCw,
  Database,
  MessageSquare,
  Sparkles,
  Server,
  ShieldAlert,
  CheckCircle2,
  AlertTriangle,
  XCircle,
} from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { hasMinRole } from "@/lib/auth/roles";
import { Button } from "@/components/ui/button";
import { SystemHealthCard } from "@/components/system/system-health-card";
import { StateLoading } from "@/components/ui/state-loading";
import { StateError } from "@/components/ui/state-error";
import type { SystemHealthReport } from "@/lib/system/health";

export default function SystemHealthPage() {
  const { accountRole, profileLoading } = useAuth();
  const [report, setReport] = useState<SystemHealthReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [requestId, setRequestId] = useState<string | null>(null);

  const isAdmin = accountRole ? hasMinRole(accountRole, "admin") : false;

  const fetchHealth = useCallback(async (isManual = false) => {
    if (isManual) setRefreshing(true);
    else setLoading(true);
    setError(null);

    try {
      const res = await fetch("/api/system/health");
      const reqId = res.headers.get("x-request-id");
      if (reqId) setRequestId(reqId);

      if (!res.ok) {
        throw new Error(`Health check failed with HTTP ${res.status}`);
      }

      const data: SystemHealthReport = await res.json();
      setReport(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load system diagnostics");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (!isAdmin) {
      setLoading(false);
      return;
    }
    fetchHealth(false);
  }, [isAdmin, fetchHealth]);

  if (!profileLoading && !isAdmin) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-amber-500/10 text-amber-500">
          <ShieldAlert className="h-6 w-6" />
        </div>
        <h2 className="mt-4 text-lg font-semibold text-foreground">
          Access Restricted
        </h2>
        <p className="mt-1 max-w-sm text-sm text-muted-foreground">
          System health diagnostics and telemetry are restricted to administrators and account owners.
        </p>
        <div className="mt-6">
          <Link href="/dashboard">
            <Button variant="outline">Return to Dashboard</Button>
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <Activity className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground">
              System Health & Diagnostics
            </h1>
            <p className="text-sm text-muted-foreground">
              Real-time telemetry, connectivity diagnostics, and subsystem operational status
            </p>
          </div>
        </div>
        <Button
          variant="outline"
          className="gap-2 self-start sm:self-auto"
          onClick={() => fetchHealth(true)}
          disabled={loading || refreshing}
        >
          <RefreshCw
            className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`}
          />
          Refresh Diagnostics
        </Button>
      </div>

      {loading ? (
        <StateLoading title="Running system diagnostics..." description="Checking database, WhatsApp, and AI provider reachability" />
      ) : error ? (
        <StateError
          title="Diagnostic Run Failed"
          message={error}
          onRetry={() => fetchHealth(false)}
        />
      ) : report ? (
        <>
          {/* Overall Health Status Banner */}
          <div
            className={`rounded-xl border p-5 ${
              report.status === "healthy"
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300"
                : report.status === "degraded"
                  ? "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                  : "border-red-500/30 bg-red-500/10 text-red-800 dark:text-red-300"
            }`}
          >
            <div className="flex items-center gap-3">
              {report.status === "healthy" ? (
                <CheckCircle2 className="h-6 w-6 text-emerald-500 shrink-0" />
              ) : report.status === "degraded" ? (
                <AlertTriangle className="h-6 w-6 text-amber-500 shrink-0" />
              ) : (
                <XCircle className="h-6 w-6 text-red-500 shrink-0" />
              )}
              <div className="flex-1">
                <h2 className="text-base font-semibold">
                  {report.status === "healthy"
                    ? "All Systems Operational"
                    : report.status === "degraded"
                      ? "System Degraded — Some services may experience issues"
                      : "Critical Issues Detected — Core services unreachable"}
                </h2>
                <p className="text-xs opacity-80">
                  Last verified: {new Date(report.timestamp).toLocaleString()}
                </p>
              </div>
            </div>
          </div>

          {/* Subsystems Diagnostics Grid */}
          <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-4">
            {/* Database Card */}
            <SystemHealthCard
              title="PostgreSQL"
              icon={Database}
              health={report.subsystems.database.health}
              config={report.subsystems.database.config}
              connectivity={report.subsystems.database.connectivity}
              details={[
                {
                  label: "PostgREST Latency",
                  value: `${report.subsystems.database.latencyMs} ms`,
                },
                {
                  label: "Connection Pool",
                  value: "Active",
                },
              ]}
            />

            {/* WhatsApp Card */}
            <SystemHealthCard
              title="WhatsApp Cloud"
              icon={MessageSquare}
              health={report.subsystems.whatsapp.health}
              config={report.subsystems.whatsapp.config}
              connectivity={report.subsystems.whatsapp.connectivity}
              details={[
                {
                  label: "Connected Number",
                  value: report.subsystems.whatsapp.phone ?? "None",
                },
                {
                  label: "Quality Rating",
                  value: report.subsystems.whatsapp.quality ?? "N/A",
                },
              ]}
              error={report.subsystems.whatsapp.error}
            />

            {/* AI Provider Card */}
            <SystemHealthCard
              title="AI Intelligence"
              icon={Sparkles}
              health={report.subsystems.ai.health}
              config={report.subsystems.ai.config}
              connectivity={report.subsystems.ai.connectivity}
              details={[
                {
                  label: "Provider",
                  value: report.subsystems.ai.provider
                    ? report.subsystems.ai.provider.toUpperCase()
                    : "None",
                },
                {
                  label: "Model",
                  value: report.subsystems.ai.model ?? "None",
                },
                {
                  label: "Execution Flag",
                  value: report.subsystems.ai.isActive ? "Active" : "Disabled",
                },
              ]}
              error={report.subsystems.ai.error}
            />

            {/* Server Process Card */}
            <SystemHealthCard
              title="Server Process"
              icon={Server}
              health="healthy"
              config="configured"
              connectivity="connected"
              details={[
                {
                  label: "Node Version",
                  value: report.subsystems.server.nodeVersion,
                },
                {
                  label: "Heap Memory",
                  value: `${report.subsystems.server.memoryMb} MB`,
                },
                {
                  label: "Process Uptime",
                  value: `${Math.floor(report.subsystems.server.uptimeSeconds / 60)} mins`,
                },
              ]}
            />
          </div>

          {/* Observability & Request Correlation strip */}
          {requestId && (
            <div className="flex items-center justify-between rounded-lg border border-border/60 bg-muted/20 px-4 py-2 text-xs text-muted-foreground">
              <span>Request Correlation ID</span>
              <code className="font-mono text-[11px] text-foreground">{requestId}</code>
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}

