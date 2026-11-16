"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { BudgetAlertItem } from "@/lib/analytics/types";

export function BudgetAlertBanner() {
  const [alerts, setAlerts] = useState<BudgetAlertItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    async function loadAlerts() {
      try {
        const res = await fetch("/api/analytics/alerts");
        if (res.ok) {
          const data = await res.json();
          if (!cancelled) {
            setAlerts(data.filter((a: BudgetAlertItem) => a.status === "active"));
          }
        }
      } catch {
        // Non-blocking
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    loadAlerts();
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleAcknowledge(id: string) {
    try {
      const res = await fetch(`/api/analytics/alerts/${id}/ack`, { method: "POST" });
      if (res.ok) {
        setAlerts((prev) => prev.filter((a) => a.id !== id));
      }
    } catch {
      // Non-blocking
    }
  }

  if (loading || alerts.length === 0) return null;

  return (
    <div className="space-y-3">
      {alerts.map((alert) => (
        <div
          key={alert.id}
          className="flex items-center justify-between gap-4 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-amber-600 dark:text-amber-400"
        >
          <div className="flex items-center gap-3">
            <AlertTriangle className="h-5 w-5 shrink-0 text-amber-500" />
            <div>
              <p className="text-sm font-semibold">
                Monthly AI Budget Alert: {alert.thresholdPercent}% Limit Reached
              </p>
              <p className="text-xs text-muted-foreground">
                Current month spend is ${alert.currentSpendUsd.toFixed(2)} of your ${alert.budgetLimitUsd.toFixed(2)} monthly budget policy.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              className="border-amber-500/30 text-xs hover:bg-amber-500/20"
              onClick={() => handleAcknowledge(alert.id)}
            >
              <CheckCircle className="mr-1.5 h-3.5 w-3.5" />
              Acknowledge
            </Button>
            <button
              onClick={() => handleAcknowledge(alert.id)}
              className="text-muted-foreground hover:text-foreground p-1"
              title="Dismiss"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

