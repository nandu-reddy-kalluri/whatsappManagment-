"use client";

import { ShieldCheck } from "lucide-react";
import type { ChannelAnalyticsResult } from "@/lib/analytics/types";

interface ChannelAnalyticsTabProps {
  data: ChannelAnalyticsResult | null;
  loading: boolean;
}

export function ChannelAnalyticsTab({ data, loading }: ChannelAnalyticsTabProps) {
  if (loading) {
    return (
      <div className="grid gap-6 md:grid-cols-3">
        {[...Array(3)].map((_, i) => (
          <div key={i} className="h-48 animate-pulse rounded-xl border border-border bg-muted/40 p-5" />
        ))}
      </div>
    );
  }

  if (!data) {
    return (
      <div className="rounded-xl border border-border bg-card p-12 text-center text-sm text-muted-foreground">
        No channel messaging activity detected in this window.
      </div>
    );
  }

  const channels = [
    {
      id: "whatsapp",
      name: "WhatsApp Cloud API",
      subtitle: "Official Meta Graph API Webhooks",
      stats: data.whatsapp,
      badgeColor: "bg-emerald-500/10 text-emerald-500 border-emerald-500/20",
    },
    {
      id: "telegram",
      name: "Telegram Bot API",
      subtitle: "Official Telegram Bot Webhooks",
      stats: data.telegram,
      badgeColor: "bg-blue-500/10 text-blue-500 border-blue-500/20",
    },
    {
      id: "baileys",
      name: "Baileys WhatsApp Web",
      subtitle: "Experimental Multi-Device Worker",
      stats: data.baileys,
      badgeColor: "bg-amber-500/10 text-amber-500 border-amber-500/20",
    },
  ];

  return (
    <div className="space-y-6">
      {/* 3-Column Channel Comparison Grid */}
      <div className="grid gap-6 md:grid-cols-3">
        {channels.map((ch) => (
          <div key={ch.id} className="rounded-xl border border-border bg-card p-6 shadow-xs space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-semibold text-foreground">{ch.name}</h3>
                <p className="text-xs text-muted-foreground">{ch.subtitle}</p>
              </div>
              <span className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${ch.badgeColor}`}>
                Active
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-2">
              <div className="rounded-lg bg-muted/30 p-3">
                <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                  Inbound
                </span>
                <p className="mt-1 text-lg font-bold text-foreground">
                  {ch.stats.inboundMessages.toLocaleString()}
                </p>
              </div>

              <div className="rounded-lg bg-muted/30 p-3">
                <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                  Outbound
                </span>
                <p className="mt-1 text-lg font-bold text-foreground">
                  {ch.stats.outboundMessages.toLocaleString()}
                </p>
              </div>

              <div className="rounded-lg bg-muted/30 p-3">
                <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                  Active Convs
                </span>
                <p className="mt-1 text-lg font-bold text-foreground">
                  {ch.stats.activeConversations.toLocaleString()}
                </p>
              </div>

              <div className="rounded-lg bg-muted/30 p-3">
                <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                  Errors
                </span>
                <p className={`mt-1 text-lg font-bold ${ch.stats.errorCount > 0 ? "text-red-500" : "text-foreground"}`}>
                  {ch.stats.errorCount.toLocaleString()}
                </p>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Delivery Evidence Audit Notice */}
      <div className="rounded-xl border border-border bg-card p-5 shadow-xs">
        <div className="flex items-start gap-3">
          <ShieldCheck className="mt-0.5 h-5 w-5 text-emerald-500 shrink-0" />
          <div className="text-xs text-muted-foreground space-y-1">
            <p className="font-semibold text-foreground text-sm">
              Evidence-Backed Delivery Accounting
            </p>
            <p>
              WACRM enforces strict provider verification standards: message dispatch acceptance by Meta or Telegram is recorded as <code>sent</code>, but is never marked as confirmed <code>delivered</code> or <code>read</code> without cryptographic upstream webhook delivery receipts.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
