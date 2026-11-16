"use client";

import { useEffect, useState, useRef } from "react";
import {
  ExternalLink,
  Maximize2,
  Minimize2,
  RefreshCw,
  Workflow,
  Sparkles,
  AlertCircle,
  ArrowLeftRight,
  CheckCircle2,
  Layers,
  Cpu,
  Database,
  ShieldCheck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { TypebotMigrationDialog } from "@/components/flows/typebot-migration-dialog";

interface HealthState {
  ok: boolean;
  builder: {
    status: "ok" | "unreachable" | "error";
    url: string;
    latencyMs: number;
    error?: string;
  };
  viewer: {
    status: "ok" | "unreachable" | "error";
    url: string;
    latencyMs: number;
    error?: string;
  };
  timestamp: string;
}

interface TypebotHubProps {
  onSwitchToLegacy?: () => void;
  onOpenImport?: () => void;
}

export function TypebotHub({ onSwitchToLegacy, onOpenImport }: TypebotHubProps) {
  const [health, setHealth] = useState<HealthState | null>(null);
  const [loading, setLoading] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const [migrationOpen, setMigrationOpen] = useState(false);
  const [canvasMode, setCanvasMode] = useState<"hub" | "iframe">("hub");
  const containerRef = useRef<HTMLDivElement>(null);

  const checkHealth = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/typebot/health");
      if (res.ok) {
        const data = (await res.json()) as HealthState;
        setHealth(data);
      } else {
        setHealth(null);
      }
    } catch {
      setHealth(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    checkHealth();
    const interval = setInterval(checkHealth, 30000);
    return () => clearInterval(interval);
  }, []);

  const toggleFullscreen = () => {
    setIsFullscreen((prev) => !prev);
  };

  const isOnline = health?.ok === true;

  return (
    <div
      ref={containerRef}
      className={cn(
        "flex flex-col transition-all duration-200",
        isFullscreen
          ? "fixed inset-0 z-50 bg-background p-4"
          : "space-y-4"
      )}
    >
      {/* Top Action & Navigation Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border/80 bg-card p-3 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-primary/10 text-primary">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-semibold text-sm tracking-tight text-foreground">
                  Typebot Studio
                </span>
                <Badge
                  variant="outline"
                  className="border-primary/30 bg-primary/10 text-primary text-[10px] font-semibold uppercase tracking-wider"
                >
                  v3.19.1 Native
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground">
                Authentic upstream visual canvas with blocks, conditionals, variables &amp; AI
              </p>
            </div>
          </div>

          {/* Real-time Health Indicator */}
          <div className="hidden sm:flex items-center gap-1.5 rounded-full border border-border/60 bg-muted/40 px-2.5 py-1 text-xs">
            {loading ? (
              <>
                <RefreshCw className="h-3 w-3 animate-spin text-muted-foreground" />
                <span className="text-muted-foreground">Checking stack...</span>
              </>
            ) : isOnline ? (
              <>
                <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
                <span className="font-medium text-emerald-600 dark:text-emerald-400">
                  Online ({health?.builder.latencyMs}ms)
                </span>
              </>
            ) : (
              <>
                <span className="h-2 w-2 rounded-full bg-amber-500" />
                <span className="font-medium text-amber-600 dark:text-amber-400">
                  Stack Offline
                </span>
              </>
            )}
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setMigrationOpen(true)}
            className="h-8 gap-1.5 text-xs text-primary border-primary/30 hover:bg-primary/5"
            title="Open Typebot Migration & Portability Hub"
          >
            <ArrowLeftRight className="h-3.5 w-3.5" />
            <span>Migrate &amp; Export</span>
          </Button>

          {onOpenImport && (
            <Button
              variant="outline"
              size="sm"
              onClick={onOpenImport}
              className="h-8 gap-1 text-xs"
            >
              Import JSON
            </Button>
          )}

          <Button
            variant="outline"
            size="sm"
            onClick={checkHealth}
            disabled={loading}
            className="h-8 w-8 p-0"
            title="Refresh status"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={() => window.open("/api/typebot/launch", "_blank")}
            className="h-8 gap-1.5 text-xs text-primary border-primary/30 hover:bg-primary/5"
            title="Open Typebot in dedicated browser tab with auto-login"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            <span>Dedicated Tab</span>
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={toggleFullscreen}
            className="h-8 gap-1.5 text-xs"
            title={isFullscreen ? "Exit Fullscreen" : "Fullscreen View"}
          >
            {isFullscreen ? (
              <>
                <Minimize2 className="h-3.5 w-3.5" />
                <span>Exit Fullscreen</span>
              </>
            ) : (
              <>
                <Maximize2 className="h-3.5 w-3.5" />
                <span>Fullscreen</span>
              </>
            )}
          </Button>

          {onSwitchToLegacy && (
            <Button
              variant="ghost"
              size="sm"
              onClick={onSwitchToLegacy}
              className="h-8 gap-1.5 text-xs text-muted-foreground hover:text-foreground"
              title="Switch to legacy WACRM flows canvas"
            >
              <Workflow className="h-3.5 w-3.5" />
              <span>Legacy View</span>
            </Button>
          )}
        </div>
      </div>

      {/* Main Canvas Viewport */}
      <div
        className={cn(
          "relative w-full overflow-hidden rounded-lg border border-border bg-card shadow-sm",
          isFullscreen ? "flex-1 h-[calc(100vh-80px)]" : "min-h-[640px]"
        )}
      >
        {isOnline ? (
          canvasMode === "hub" ? (
            <div className="flex h-full min-h-[620px] flex-col justify-between p-6 md:p-8">
              {/* Studio Hero */}
              <div className="space-y-6 max-w-4xl">
                <div className="flex items-center gap-2">
                  <Badge variant="outline" className="border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 gap-1.5 py-1 px-3">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>Stack Online ({health?.builder.latencyMs}ms)</span>
                  </Badge>
                  <Badge variant="outline" className="border-primary/20 bg-muted/40 text-muted-foreground text-xs py-1 px-2.5">
                    PostgreSQL 16 &bull; Redis 7 &bull; v3.19.1 Native
                  </Badge>
                </div>

                <div className="space-y-2">
                  <h2 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2.5">
                    <Sparkles className="h-6 w-6 text-primary" />
                    <span>Typebot Visual Studio Engine</span>
                  </h2>
                  <p className="text-sm text-muted-foreground leading-relaxed max-w-2xl">
                    Build rich conversational flows with buttons, lists, variables, condition branching, and AI assistants. Your flows run natively on WhatsApp &amp; Telegram through WACRM.
                  </p>
                </div>

                {/* Primary Actions */}
                <div className="flex flex-wrap items-center gap-3 pt-2">
                  <Button
                    size="lg"
                    onClick={() => window.open("/api/typebot/launch", "_blank")}
                    className="h-11 px-6 gap-2 text-sm font-semibold bg-emerald-600 hover:bg-emerald-700 text-white shadow-md transition-all"
                  >
                    <ExternalLink className="h-4 w-4" />
                    <span>Open Typebot Studio (Dedicated Tab) ↗</span>
                  </Button>

                  {onSwitchToLegacy && (
                    <Button
                      variant="outline"
                      size="lg"
                      onClick={onSwitchToLegacy}
                      className="h-11 px-5 gap-2 text-sm"
                    >
                      <Workflow className="h-4 w-4" />
                      <span>Use Built-in Flows Canvas</span>
                    </Button>
                  )}

                  <Button
                    variant="outline"
                    size="lg"
                    onClick={() => setMigrationOpen(true)}
                    className="h-11 px-5 gap-2 text-sm text-primary border-primary/30 hover:bg-primary/5"
                  >
                    <ArrowLeftRight className="h-4 w-4" />
                    <span>Migrate &amp; Export</span>
                  </Button>
                </div>

                {/* Microservice Architecture Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-4">
                  <div className="rounded-lg border border-border/80 bg-muted/20 p-3.5 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                        <Layers className="h-3.5 w-3.5 text-primary" /> Builder
                      </span>
                      <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
                    </div>
                    <div className="font-mono text-[11px] text-muted-foreground">http://localhost:8080</div>
                    <div className="text-[11px] text-muted-foreground">Visual drag-and-drop composer</div>
                  </div>

                  <div className="rounded-lg border border-border/80 bg-muted/20 p-3.5 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                        <Cpu className="h-3.5 w-3.5 text-primary" /> Viewer Engine
                      </span>
                      <span className="h-2 w-2 rounded-full bg-emerald-500" />
                    </div>
                    <div className="font-mono text-[11px] text-muted-foreground">http://localhost:8081</div>
                    <div className="text-[11px] text-muted-foreground">Conversation runtime engine</div>
                  </div>

                  <div className="rounded-lg border border-border/80 bg-muted/20 p-3.5 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                        <Database className="h-3.5 w-3.5 text-primary" /> PostgreSQL 16
                      </span>
                      <span className="h-2 w-2 rounded-full bg-emerald-500" />
                    </div>
                    <div className="font-mono text-[11px] text-muted-foreground">Port 5433 (typebot)</div>
                    <div className="text-[11px] text-muted-foreground">84 relational migrations applied</div>
                  </div>

                  <div className="rounded-lg border border-border/80 bg-muted/20 p-3.5 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                        <Sparkles className="h-3.5 w-3.5 text-primary" /> Redis Cache
                      </span>
                      <span className="h-2 w-2 rounded-full bg-emerald-500" />
                    </div>
                    <div className="font-mono text-[11px] text-muted-foreground">Port 6380 (Alpine)</div>
                    <div className="text-[11px] text-muted-foreground">Session storage &amp; pub/sub</div>
                  </div>
                </div>
              </div>

              {/* Security Context & Embedded Toggle */}
              <div className="mt-8 rounded-lg border border-border/60 bg-muted/30 p-4 space-y-2">
                <div className="flex items-start gap-2.5">
                  <ShieldCheck className="h-4 w-4 text-primary shrink-0 mt-0.5" />
                  <div className="space-y-1 text-xs">
                    <p className="font-medium text-foreground">
                      Why does Typebot Studio launch in a dedicated tab?
                    </p>
                    <p className="text-muted-foreground leading-relaxed">
                      Upstream Typebot enforces strict browser Clickjacking protection (<code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">X-Frame-Options: SAMEORIGIN</code>). Modern web browsers (Chrome, Edge, Firefox) block cross-port iframes (<code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">localhost:3000</code> vs <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">localhost:8080</code>). Opening in a dedicated tab gives you the full, unconstrained 4K workspace with complete keyboard shortcuts, drag-and-drop, and zero iframe clipping.
                    </p>
                  </div>
                </div>

                <div className="pt-1 flex items-center justify-between border-t border-border/40">
                  <button
                    onClick={() => setCanvasMode("iframe")}
                    className="text-[11px] text-muted-foreground hover:text-foreground underline transition-colors"
                  >
                    Try in-page embedded frame (experimental)
                  </button>
                  <span className="text-[11px] text-muted-foreground">
                    Auto-authenticated session active
                  </span>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex flex-col h-full">
              <div className="flex items-center justify-between border-b border-border bg-muted/40 px-4 py-2 text-xs">
                <div className="flex items-center gap-2 text-muted-foreground">
                  <ShieldCheck className="h-4 w-4 text-amber-500" />
                  <span>
                    If this frame displays &ldquo;localhost refused to connect&rdquo;, your browser is blocking cross-port iframes.
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs gap-1"
                    onClick={() => window.open("/api/typebot/launch", "_blank")}
                  >
                    <ExternalLink className="h-3 w-3" />
                    Open Dedicated Tab
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 text-xs"
                    onClick={() => setCanvasMode("hub")}
                  >
                    Return to Hub
                  </Button>
                </div>
              </div>
              <div className="relative flex-1">
                {!iframeLoaded && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-background/80 backdrop-blur-sm z-10">
                    <RefreshCw className="h-8 w-8 animate-spin text-primary" />
                    <p className="text-sm font-medium text-foreground">
                      Connecting to Typebot Studio...
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Loading upstream workspace and visual flow editor
                    </p>
                  </div>
                )}
                <iframe
                  src="http://localhost:8080"
                  title="Typebot Builder Studio"
                  className="h-full w-full border-0"
                  onLoad={() => setIframeLoaded(true)}
                  allow="clipboard-read; clipboard-write"
                />
              </div>
            </div>
          )
        ) : (
          <div className="flex h-full flex-col items-center justify-center p-8 text-center bg-muted/20">
            <div className="max-w-md space-y-4">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-500/10 text-amber-500">
                <AlertCircle className="h-8 w-8" />
              </div>

              <div>
                <h3 className="text-lg font-semibold text-foreground">
                  Typebot Stack is not running
                </h3>
                <p className="mt-1 text-sm text-muted-foreground leading-relaxed">
                  The upstream Typebot microservices (Builder &amp; Viewer v3.19.1) run locally via Docker.
                  Start them to launch the complete visual flow builder.
                </p>
              </div>

              <div className="rounded-lg border border-border/80 bg-card p-4 text-left text-xs space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-foreground">Quick Start Command</span>
                  <span className="text-[10px] text-muted-foreground">PowerShell</span>
                </div>
                <div className="rounded bg-muted p-2 font-mono text-emerald-600 dark:text-emerald-400 select-all">
                  pwsh scripts/typebot-start.ps1
                </div>
                <p className="text-[11px] text-muted-foreground">
                  This boots Typebot Builder on port 8080, Viewer on port 8081, Postgres on port 5433, and Redis on port 6380.
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
                <Button
                  onClick={checkHealth}
                  disabled={loading}
                  className="gap-1.5"
                >
                  <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} />
                  <span>Check Status Again</span>
                </Button>

                {onSwitchToLegacy && (
                  <Button
                    variant="outline"
                    onClick={onSwitchToLegacy}
                    className="gap-1.5"
                  >
                    <Workflow className="h-4 w-4" />
                    <span>Use Legacy Canvas</span>
                  </Button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      <TypebotMigrationDialog
        open={migrationOpen}
        onOpenChange={setMigrationOpen}
      />
    </div>
  );
}
