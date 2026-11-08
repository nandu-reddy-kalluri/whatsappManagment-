import * as React from "react";
import { cn } from "@/lib/utils";
import {
  CheckCircle2,
  AlertTriangle,
  XCircle,
  HelpCircle,
  Radio,
  KeyRound,
} from "lucide-react";
import type { HealthStatus, ConfigStatus, ConnectivityStatus } from "@/lib/system/health";

export interface SystemHealthCardProps {
  title: string;
  icon: React.ComponentType<{ className?: string }>;
  health: HealthStatus;
  config: ConfigStatus;
  connectivity: ConnectivityStatus;
  details?: Array<{ label: string; value: React.ReactNode }>;
  error?: string;
  className?: string;
}

export function SystemHealthCard({
  title,
  icon: Icon,
  health,
  config,
  connectivity,
  details = [],
  error,
  className,
}: SystemHealthCardProps) {
  const getHealthBadge = () => {
    switch (health) {
      case "healthy":
        return (
          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
            <CheckCircle2 className="h-3 w-3" />
            Healthy
          </span>
        );
      case "degraded":
        return (
          <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-xs font-medium text-amber-600 dark:text-amber-400">
            <AlertTriangle className="h-3 w-3" />
            Degraded
          </span>
        );
      case "unhealthy":
        return (
          <span className="inline-flex items-center gap-1 rounded-full border border-red-500/30 bg-red-500/10 px-2 py-0.5 text-xs font-medium text-red-600 dark:text-red-400">
            <XCircle className="h-3 w-3" />
            Unhealthy
          </span>
        );
      case "unconfigured":
        return (
          <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/60 px-2 py-0.5 text-xs font-medium text-muted-foreground">
            <HelpCircle className="h-3 w-3" />
            Not Configured
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
            <HelpCircle className="h-3 w-3" />
            Unknown
          </span>
        );
    }
  };

  const getConfigBadge = () => {
    switch (config) {
      case "configured":
        return (
          <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
            Configured
          </span>
        );
      case "invalid_key":
        return (
          <span className="text-xs font-medium text-red-600 dark:text-red-400">
            Invalid Decryption
          </span>
        );
      case "unconfigured":
      default:
        return (
          <span className="text-xs font-medium text-muted-foreground">
            Not Configured
          </span>
        );
    }
  };

  const getConnectivityBadge = () => {
    switch (connectivity) {
      case "connected":
        return (
          <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
            Reachable
          </span>
        );
      case "unreachable":
        return (
          <span className="text-xs font-medium text-red-600 dark:text-red-400">
            Unreachable
          </span>
        );
      case "unconfigured":
        return (
          <span className="text-xs font-medium text-muted-foreground">
            Not Configured
          </span>
        );
      case "not_checked":
      default:
        return (
          <span className="text-xs font-medium text-muted-foreground">
            Not Tested
          </span>
        );
    }
  };

  return (
    <div
      className={cn(
        "flex flex-col justify-between rounded-xl border border-border bg-card p-5 shadow-xs transition-shadow hover:shadow-sm",
        className,
      )}
    >
      <div>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Icon className="h-5 w-5" />
            </div>
            <h3 className="font-semibold text-foreground">{title}</h3>
          </div>
          {getHealthBadge()}
        </div>

        {/* Tri-state status breakdown */}
        <div className="mt-4 grid grid-cols-2 gap-2 rounded-lg border border-border/60 bg-muted/30 p-2.5">
          <div className="flex items-center gap-2">
            <KeyRound className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
            <div className="min-w-0">
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                Config
              </p>
              <p className="truncate">{getConfigBadge()}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Radio className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
            <div className="min-w-0">
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                Network
              </p>
              <p className="truncate">{getConnectivityBadge()}</p>
            </div>
          </div>
        </div>

        {/* Additional diagnostic details */}
        {details.length > 0 && (
          <ul className="mt-4 divide-y divide-border/60 text-xs">
            {details.map((d, i) => (
              <li key={i} className="flex items-center justify-between py-2">
                <span className="text-muted-foreground">{d.label}</span>
                <span className="font-medium text-foreground">{d.value}</span>
              </li>
            ))}
          </ul>
        )}

        {/* Error notice if present */}
        {error && (
          <div className="mt-4 rounded-md border border-destructive/20 bg-destructive/10 p-2.5 text-xs text-destructive">
            {error}
          </div>
        )}
      </div>
    </div>
  );
}

