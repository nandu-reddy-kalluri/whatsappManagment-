"use client";

import { useState } from "react";
import { Download, FileSpreadsheet, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { ExportReportType } from "@/lib/analytics/export";

interface ExportReportDialogProps {
  days: number;
  channel?: string;
}

export function ExportReportDialog({ days, channel }: ExportReportDialogProps) {
  const [open, setOpen] = useState(false);
  const [reportType, setReportType] = useState<ExportReportType>("conversations");
  const [downloading, setDownloading] = useState(false);

  async function handleDownload() {
    setDownloading(true);
    try {
      const url = `/api/analytics/export?type=${reportType}&days=${days}${channel && channel !== "all" ? `&channel=${channel}` : ""}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error("Export failed");

      const blob = await res.blob();
      const disposition = res.headers.get("Content-Disposition");
      let filename = `${reportType}_report.csv`;
      if (disposition && disposition.includes("filename=")) {
        const match = disposition.match(/filename="?([^"]+)"?/);
        if (match?.[1]) filename = match[1];
      }

      const downloadUrl = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = downloadUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(downloadUrl);
      setOpen(false);
    } catch (err) {
      console.error("CSV export failed:", err);
    } finally {
      setDownloading(false);
    }
  }

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className="gap-2"
        onClick={() => setOpen(true)}
      >
        <Download className="h-4 w-4" />
        Export CSV
      </Button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-xl border border-border bg-card p-6 shadow-xl space-y-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <FileSpreadsheet className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-base font-semibold text-foreground">
                  Export Analytics Report
                </h3>
                <p className="text-xs text-muted-foreground">
                  Generate an account-isolated, filter-scoped CSV dataset.
                </p>
              </div>
            </div>

            <div className="space-y-3 pt-2">
              <label className="text-xs font-medium text-foreground">Select Report Type</label>
              <div className="grid grid-cols-1 gap-2">
                {[
                  { id: "conversations", label: "Conversation Volume & Message Rates" },
                  { id: "ai_usage", label: "AI Model Costs & Token Consumption" },
                  { id: "workflows", label: "Workflow Runs & Execution Reliability" },
                  { id: "channels", label: "Multi-Channel Delivery & Throughput" },
                  { id: "agents", label: "Team Workload & Resolution Velocities" },
                ].map((item) => (
                  <button
                    key={item.id}
                    onClick={() => setReportType(item.id as ExportReportType)}
                    className={`flex items-center justify-between rounded-lg border p-3 text-left text-sm transition-colors ${
                      reportType === item.id
                        ? "border-primary bg-primary/5 text-foreground font-medium"
                        : "border-border/80 text-muted-foreground hover:bg-muted/50"
                    }`}
                  >
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-muted-foreground">
                Export will cover the currently active window ({days} days) for your account. Raw message text and PII are excluded.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-border">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setOpen(false)}
                disabled={downloading}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                onClick={handleDownload}
                disabled={downloading}
                className="gap-2"
              >
                {downloading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Generating...
                  </>
                ) : (
                  <>
                    <Download className="h-4 w-4" />
                    Download CSV
                  </>
                )}
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

