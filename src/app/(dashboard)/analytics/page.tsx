"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  BarChart3,
  TrendingUp,
  Cpu,
  Layers,
  ShieldAlert,
  ArrowRight,
  Activity,
  Zap,
} from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { hasMinRole } from "@/lib/auth/roles";
import { Button } from "@/components/ui/button";

interface UsageData {
  summary: {
    total_tokens: number;
    prompt_tokens: number;
    completion_tokens: number;
    total_calls: number;
    days: number;
    truncated: boolean;
  };
  by_model: Array<{
    model: string;
    provider: string;
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
    call_count: number;
  }>;
  by_mode: {
    auto_reply: { total_tokens: number; call_count: number };
    draft: { total_tokens: number; call_count: number };
  };
}

export default function AnalyticsPage() {
  const { accountRole, profileLoading } = useAuth();
  const [usage, setUsage] = useState<UsageData | null>(null);
  const [loading, setLoading] = useState(true);

  const isAdmin = accountRole ? hasMinRole(accountRole, "admin") : false;

  useEffect(() => {
    if (!isAdmin) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    async function loadUsage() {
      try {
        const res = await fetch("/api/ai/usage?days=30");
        if (res.ok) {
          const data = await res.json();
          if (!cancelled) setUsage(data);
        }
      } catch (err) {
        console.error("Failed to load AI usage analytics:", err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    loadUsage();
    return () => {
      cancelled = true;
    };
  }, [isAdmin]);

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
          Analytics and AI cost tracking are restricted to administrators and account owners.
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
            <BarChart3 className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground">
              Analytics & AI Usage
            </h1>
            <p className="text-sm text-muted-foreground">
              Monitor operational token consumption, provider utilization, and execution performance
            </p>
          </div>
        </div>
        <Link href="/system">
          <Button variant="outline" className="gap-2">
            System Health
            <ArrowRight className="h-4 w-4" />
          </Button>
        </Link>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-border bg-card p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Total Tokens (30d)
            </span>
            <TrendingUp className="h-4 w-4 text-primary" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-foreground">
              {loading ? "..." : (usage?.summary?.total_tokens ?? 0).toLocaleString()}
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Prompt Tokens
            </span>
            <Cpu className="h-4 w-4 text-blue-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-foreground">
              {loading ? "..." : (usage?.summary?.prompt_tokens ?? 0).toLocaleString()}
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Completion Tokens
            </span>
            <Zap className="h-4 w-4 text-emerald-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-foreground">
              {loading ? "..." : (usage?.summary?.completion_tokens ?? 0).toLocaleString()}
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Total Executions
            </span>
            <Activity className="h-4 w-4 text-purple-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-foreground">
              {loading ? "..." : (usage?.summary?.total_calls ?? 0).toLocaleString()}
            </span>
          </div>
        </div>
      </div>

      {/* Breakdown by Model */}
      <div className="rounded-xl border border-border bg-card p-6 shadow-xs">
        <h2 className="text-base font-semibold text-foreground">
          Model Utilization Breakdown
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Historical token consumption by provider model from ai_usage_log
        </p>

        {loading ? (
          <div className="py-8 flex justify-center items-center gap-2 text-sm text-muted-foreground">
            <div className="h-4 w-4 animate-spin rounded-full border-2 border-primary border-t-transparent" />
            Loading metrics...
          </div>
        ) : usage?.by_model && usage.by_model.length > 0 ? (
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
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {usage.by_model.map((m) => (
                  <tr key={`${m.provider}-${m.model}`}>
                    <td className="py-3 font-medium text-foreground">{m.model}</td>
                    <td className="py-3 text-muted-foreground capitalize">{m.provider}</td>
                    <td className="py-3 text-foreground">{m.call_count.toLocaleString()}</td>
                    <td className="py-3 text-muted-foreground">{m.prompt_tokens.toLocaleString()}</td>
                    <td className="py-3 text-muted-foreground">{m.completion_tokens.toLocaleString()}</td>
                    <td className="py-3 font-semibold text-foreground">{m.total_tokens.toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="py-10 text-center text-sm text-muted-foreground">
            No AI executions recorded yet in the last 30 days.
          </div>
        )}
      </div>

      {/* Phase 12 Roadmap Notice */}
      <div className="rounded-xl border border-primary/20 bg-primary/5 p-5">
        <div className="flex items-start gap-3">
          <Layers className="mt-0.5 h-5 w-5 text-primary shrink-0" />
          <div>
            <h4 className="text-sm font-semibold text-primary">
              Phase 12: Real-time Analytics & Cost Monitoring
            </h4>
            <p className="mt-1 text-sm text-muted-foreground">
              Phase 12 expands this surface to include conversation volume velocity, response latency heatmaps,
              CSAT feedback ratings, per-department budget alerts, and automated spend projections.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

