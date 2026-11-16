"use client";

import {
  MessageSquare,
  TrendingUp,
  Clock,
  CheckCircle2,
  Bot,
  UserCheck,
  Workflow,
  DollarSign,
  ArrowDownLeft,
  ArrowUpRight,
} from "lucide-react";
import type { AnalyticsOverview } from "@/lib/analytics/types";

interface AnalyticsOverviewTabProps {
  data: AnalyticsOverview | null;
  loading: boolean;
}

export function AnalyticsOverviewTab({ data, loading }: AnalyticsOverviewTabProps) {
  if (loading) {
    return (
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[...Array(8)].map((_, i) => (
          <div key={i} className="h-28 animate-pulse rounded-xl border border-border bg-muted/40 p-5" />
        ))}
      </div>
    );
  }

  if (!data) {
    return (
      <div className="rounded-xl border border-border bg-card p-12 text-center text-sm text-muted-foreground">
        No analytics data available for the selected period.
      </div>
    );
  }

  const aiHandledPercent =
    data.totalConversations > 0
      ? Math.round((data.aiHandledConversations / data.totalConversations) * 100)
      : 0;

  return (
    <div className="space-y-6">
      {/* 8 High-Impact KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {/* Total Conversations */}
        <div className="rounded-xl border border-border bg-card p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Total Conversations
            </span>
            <MessageSquare className="h-4 w-4 text-primary" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-foreground">
              {data.totalConversations.toLocaleString()}
            </span>
          </div>
          <div className="mt-2 flex items-center gap-3 text-xs text-muted-foreground">
            <span className="text-emerald-500 font-medium">{data.openConversations} Open</span>
            <span>•</span>
            <span className="text-blue-500 font-medium">{data.resolvedConversations} Resolved</span>
          </div>
        </div>

        {/* Total Messages */}
        <div className="rounded-xl border border-border bg-card p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Total Messages
            </span>
            <TrendingUp className="h-4 w-4 text-blue-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-foreground">
              {data.totalMessages.toLocaleString()}
            </span>
          </div>
          <div className="mt-2 flex items-center gap-3 text-xs text-muted-foreground">
            <span className="flex items-center gap-1">
              <ArrowDownLeft className="h-3 w-3 text-emerald-500" />
              {data.inboundMessages.toLocaleString()} in
            </span>
            <span>•</span>
            <span className="flex items-center gap-1">
              <ArrowUpRight className="h-3 w-3 text-blue-500" />
              {data.outboundMessages.toLocaleString()} out
            </span>
          </div>
        </div>

        {/* Avg First Response Time */}
        <div className="rounded-xl border border-border bg-card p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Avg First Response
            </span>
            <Clock className="h-4 w-4 text-amber-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-foreground">
              {data.avgFirstResponseTimeSeconds > 60
                ? `${Math.round(data.avgFirstResponseTimeSeconds / 60)}m ${data.avgFirstResponseTimeSeconds % 60}s`
                : `${data.avgFirstResponseTimeSeconds}s`}
            </span>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">Customer wait time before first reply</p>
        </div>

        {/* Avg Resolution Time */}
        <div className="rounded-xl border border-border bg-card p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Avg Resolution Time
            </span>
            <CheckCircle2 className="h-4 w-4 text-emerald-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-foreground">
              {data.avgResolutionTimeMinutes > 60
                ? `${(data.avgResolutionTimeMinutes / 60).toFixed(1)}h`
                : `${data.avgResolutionTimeMinutes}m`}
            </span>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">From inception to resolved status</p>
        </div>

        {/* AI Autoreply Coverage */}
        <div className="rounded-xl border border-border bg-card p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              AI Handling Share
            </span>
            <Bot className="h-4 w-4 text-purple-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-foreground">{aiHandledPercent}%</span>
            <span className="text-xs text-muted-foreground">
              ({data.aiHandledConversations} convs)
            </span>
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-purple-500 transition-all duration-500"
              style={{ width: `${Math.min(100, aiHandledPercent)}%` }}
            />
          </div>
        </div>

        {/* Human Handoffs */}
        <div className="rounded-xl border border-border bg-card p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Human Handoffs
            </span>
            <UserCheck className="h-4 w-4 text-orange-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-foreground">
              {data.humanHandoffs.toLocaleString()}
            </span>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">Escalated to human operator</p>
        </div>

        {/* Workflow Executions */}
        <div className="rounded-xl border border-border bg-card p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Workflow Runs
            </span>
            <Workflow className="h-4 w-4 text-indigo-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-foreground">
              {data.workflowExecutions.toLocaleString()}
            </span>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">Automated visual flow executions</p>
        </div>

        {/* Total AI Cost */}
        <div className="rounded-xl border border-border bg-card p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Total AI Spend
            </span>
            <DollarSign className="h-4 w-4 text-emerald-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-foreground">
              ${data.totalAiCostUsd.toFixed(4)}
            </span>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            Across {data.totalAiTokens.toLocaleString()} tokens
          </p>
        </div>
      </div>

      {/* Daily Activity Ledger */}
      <div className="rounded-xl border border-border bg-card p-6 shadow-xs">
        <h3 className="text-base font-semibold text-foreground">Daily Activity & Spend Trend</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Historical breakdown of messages and AI execution costs by date
        </p>

        {data.dailyTrend.length > 0 ? (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="py-2.5 font-medium">Date</th>
                  <th className="py-2.5 font-medium">Messages</th>
                  <th className="py-2.5 font-medium text-right">AI Cost</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {data.dailyTrend.map((d) => (
                  <tr key={d.date}>
                    <td className="py-3 font-medium text-foreground">{d.date}</td>
                    <td className="py-3 text-muted-foreground">{d.messages.toLocaleString()}</td>
                    <td className="py-3 font-semibold text-foreground text-right">
                      ${d.aiCost.toFixed(4)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="py-8 text-center text-sm text-muted-foreground">
            No activity recorded during this date window.
          </div>
        )}
      </div>
    </div>
  );
}

