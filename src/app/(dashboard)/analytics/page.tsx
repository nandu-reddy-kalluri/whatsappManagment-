"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  BarChart3,
  TrendingUp,
  Cpu,
  Workflow,
  Radio,
  Users,
  Activity,
  ShieldAlert,
  HeartPulse,
} from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { hasMinRole } from "@/lib/auth/roles";
import { Button } from "@/components/ui/button";
import { BudgetAlertBanner } from "@/components/analytics/budget-alert-banner";
import { ExportReportDialog } from "@/components/analytics/export-report-dialog";
import { AnalyticsOverviewTab } from "@/components/analytics/analytics-overview-tab";
import { AiUsageAnalyticsTab } from "@/components/analytics/ai-usage-analytics-tab";
import { WorkflowAnalyticsTab } from "@/components/analytics/workflow-analytics-tab";
import { ChannelAnalyticsTab } from "@/components/analytics/channel-analytics-tab";
import { AgentPerformanceTab } from "@/components/analytics/agent-performance-tab";
import { ExecutionTraceWaterfall } from "@/components/analytics/execution-trace-waterfall";
import { SystemHealthMonitor } from "@/components/analytics/system-health-monitor";
import type {
  AnalyticsOverview,
  AiUsageAnalyticsResult,
  WorkflowAnalyticsResult,
  ChannelAnalyticsResult,
  AgentPerformanceResult,
} from "@/lib/analytics/types";

type AnalyticsTab =
  | "overview"
  | "ai_usage"
  | "workflows"
  | "channels"
  | "agents"
  | "traces"
  | "health";

export default function AnalyticsPage() {
  const { accountRole, profileLoading } = useAuth();
  const [activeTab, setActiveTab] = useState<AnalyticsTab>("overview");
  const [days, setDays] = useState<number>(30);
  const [channel, setChannel] = useState<string>("all");

  const [overviewData, setOverviewData] = useState<AnalyticsOverview | null>(null);
  const [aiData, setAiData] = useState<AiUsageAnalyticsResult | null>(null);
  const [workflowData, setWorkflowData] = useState<WorkflowAnalyticsResult | null>(null);
  const [channelData, setChannelData] = useState<ChannelAnalyticsResult | null>(null);
  const [agentData, setAgentData] = useState<AgentPerformanceResult | null>(null);

  const [loading, setLoading] = useState(true);

  const isAdmin = accountRole ? hasMinRole(accountRole, "admin") : false;

  useEffect(() => {
    if (!isAdmin) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    async function loadTabData() {
      setLoading(true);
      const queryParams = `?days=${days}${channel !== "all" ? `&channel=${channel}` : ""}`;

      try {
        if (activeTab === "overview") {
          const res = await fetch(`/api/analytics/overview${queryParams}`);
          if (res.ok) {
            const data = await res.json();
            if (!cancelled) setOverviewData(data);
          }
        } else if (activeTab === "ai_usage") {
          const res = await fetch(`/api/analytics/ai-usage${queryParams}`);
          if (res.ok) {
            const data = await res.json();
            if (!cancelled) setAiData(data);
          }
        } else if (activeTab === "workflows") {
          const res = await fetch(`/api/analytics/workflows${queryParams}`);
          if (res.ok) {
            const data = await res.json();
            if (!cancelled) setWorkflowData(data);
          }
        } else if (activeTab === "channels") {
          const res = await fetch(`/api/analytics/channels${queryParams}`);
          if (res.ok) {
            const data = await res.json();
            if (!cancelled) setChannelData(data);
          }
        } else if (activeTab === "agents") {
          const res = await fetch(`/api/analytics/agents${queryParams}`);
          if (res.ok) {
            const data = await res.json();
            if (!cancelled) setAgentData(data);
          }
        }
      } catch (err) {
        console.error("Failed to fetch analytics tab data:", err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadTabData();
    return () => {
      cancelled = true;
    };
  }, [isAdmin, activeTab, days, channel]);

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
          Analytics and operational telemetry are restricted to administrators and account owners.
        </p>
        <div className="mt-6">
          <Link href="/dashboard">
            <Button variant="outline">Return to Dashboard</Button>
          </Link>
        </div>
      </div>
    );
  }

  const tabs: Array<{ id: AnalyticsTab; label: string; icon: React.ElementType }> = [
    { id: "overview", label: "Overview", icon: TrendingUp },
    { id: "ai_usage", label: "AI & Model Costs", icon: Cpu },
    { id: "workflows", label: "Workflows", icon: Workflow },
    { id: "channels", label: "Channels", icon: Radio },
    { id: "agents", label: "Team & Agents", icon: Users },
    { id: "traces", label: "Execution Traces", icon: Activity },
    { id: "health", label: "System Health", icon: HeartPulse },
  ];

  return (
    <div className="space-y-6">
      {/* Active Budget Threshold Warning Banner (ANLY-04) */}
      <BudgetAlertBanner />

      {/* Header & Controls */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <BarChart3 className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground">
              Analytics & Monitoring
            </h1>
            <p className="text-sm text-muted-foreground">
              Real-time operational metrics, AI financial accounting, and system health
            </p>
          </div>
        </div>

        {/* Filters & Export */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Days Filter */}
          <div className="flex items-center rounded-lg border border-border bg-card p-1">
            {[
              { label: "Today", value: 1 },
              { label: "7D", value: 7 },
              { label: "30D", value: 30 },
              { label: "90D", value: 90 },
            ].map((p) => (
              <button
                key={p.value}
                onClick={() => setDays(p.value)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  days === p.value
                    ? "bg-primary text-primary-foreground font-semibold"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {/* Channel Filter */}
          <select
            value={channel}
            onChange={(e) => setChannel(e.target.value)}
            className="rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs text-foreground font-medium outline-hidden"
          >
            <option value="all">All Channels</option>
            <option value="whatsapp">WhatsApp Cloud</option>
            <option value="telegram">Telegram</option>
            <option value="baileys">Baileys</option>
          </select>

          {/* Export Report Trigger */}
          <ExportReportDialog days={days} channel={channel} />
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex border-b border-border overflow-x-auto gap-1">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium transition-colors whitespace-nowrap ${
                isActive
                  ? "border-primary text-primary"
                  : "border-transparent text-muted-foreground hover:border-border hover:text-foreground"
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Tab Panels */}
      {activeTab === "overview" && (
        <AnalyticsOverviewTab data={overviewData} loading={loading} />
      )}
      {activeTab === "ai_usage" && (
        <AiUsageAnalyticsTab data={aiData} loading={loading} />
      )}
      {activeTab === "workflows" && (
        <WorkflowAnalyticsTab data={workflowData} loading={loading} />
      )}
      {activeTab === "channels" && (
        <ChannelAnalyticsTab data={channelData} loading={loading} />
      )}
      {activeTab === "agents" && (
        <AgentPerformanceTab data={agentData} loading={loading} />
      )}
      {activeTab === "traces" && <ExecutionTraceWaterfall />}
      {activeTab === "health" && <SystemHealthMonitor />}
    </div>
  );
}
