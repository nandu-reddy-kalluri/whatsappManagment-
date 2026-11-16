"use client";

import { UserCheck, Users, HelpCircle } from "lucide-react";
import type { AgentPerformanceResult } from "@/lib/analytics/types";

interface AgentPerformanceTabProps {
  data: AgentPerformanceResult | null;
  loading: boolean;
}

export function AgentPerformanceTab({ data, loading }: AgentPerformanceTabProps) {
  if (loading) {
    return (
      <div className="grid gap-4 sm:grid-cols-3">
        {[...Array(3)].map((_, i) => (
          <div key={i} className="h-28 animate-pulse rounded-xl border border-border bg-muted/40 p-5" />
        ))}
      </div>
    );
  }

  if (!data) {
    return (
      <div className="rounded-xl border border-border bg-card p-12 text-center text-sm text-muted-foreground">
        No team performance metrics available for this period.
      </div>
    );
  }

  const totalAssigned = data.agents.reduce((sum, a) => sum + a.assignedConversations, 0);

  return (
    <div className="space-y-6">
      {/* Top Stat Cards */}
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-border bg-card p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Assigned Conversations
            </span>
            <Users className="h-4 w-4 text-primary" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-foreground">
              {totalAssigned.toLocaleString()}
            </span>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">Handled by human team members</p>
        </div>

        <div className="rounded-xl border border-border bg-card p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Unassigned Backlog
            </span>
            <HelpCircle className="h-4 w-4 text-amber-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-foreground">
              {data.unassignedConversations.toLocaleString()}
            </span>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">Pending manual agent assignment</p>
        </div>

        <div className="rounded-xl border border-border bg-card p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Human Handoff Events
            </span>
            <UserCheck className="h-4 w-4 text-orange-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-foreground">
              {data.totalHandoffs.toLocaleString()}
            </span>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">AI escalations to human operators</p>
        </div>
      </div>

      {/* Agents Performance Table */}
      <div className="rounded-xl border border-border bg-card p-6 shadow-xs">
        <h3 className="text-base font-semibold text-foreground">Team Member Performance</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Workload capacity, resolution velocity, and response times per team member
        </p>

        {data.agents.length > 0 ? (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="py-2.5 font-medium">Agent</th>
                  <th className="py-2.5 font-medium">Email</th>
                  <th className="py-2.5 font-medium">Assigned</th>
                  <th className="py-2.5 font-medium">Resolved</th>
                  <th className="py-2.5 font-medium">Avg First Response</th>
                  <th className="py-2.5 font-medium text-right">Avg Resolution</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {data.agents.map((a) => (
                  <tr key={a.agentId}>
                    <td className="py-3 font-medium text-foreground">{a.name}</td>
                    <td className="py-3 text-muted-foreground font-mono text-xs">{a.email}</td>
                    <td className="py-3 text-foreground">{a.assignedConversations}</td>
                    <td className="py-3 font-semibold text-emerald-500">{a.resolvedConversations}</td>
                    <td className="py-3 text-muted-foreground">
                      {a.avgFirstResponseSeconds > 60
                        ? `${Math.round(a.avgFirstResponseSeconds / 60)}m ${a.avgFirstResponseSeconds % 60}s`
                        : `${a.avgFirstResponseSeconds}s`}
                    </td>
                    <td className="py-3 text-muted-foreground text-right">
                      {a.avgResolutionMinutes > 60
                        ? `${(a.avgResolutionMinutes / 60).toFixed(1)}h`
                        : `${a.avgResolutionMinutes}m`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="py-8 text-center text-sm text-muted-foreground">
            No active team agents found in this account.
          </div>
        )}
      </div>
    </div>
  );
}
