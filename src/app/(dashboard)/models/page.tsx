"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  Sparkles,
  Cpu,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
  Layers,
  Zap,
  DollarSign,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { AiProvidersManager } from "@/components/settings/ai-providers-manager";

interface AiConfigData {
  configured: boolean;
  provider?: string;
  model?: string;
  is_active?: boolean;
  auto_reply_enabled?: boolean;
  has_key?: boolean;
}

export default function ModelsPage() {
  const [config, setConfig] = useState<AiConfigData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    async function loadConfig() {
      try {
        const res = await fetch("/api/ai/config");
        if (res.ok) {
          const data = await res.json();
          if (!cancelled) setConfig(data);
        }
      } catch (err) {
        console.error("Failed to load AI config:", err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    loadConfig();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <Sparkles className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground">
              Model Hub
            </h1>
            <p className="text-sm text-muted-foreground">
              Explore, compare, and configure AI models across multi-provider integrations
            </p>
          </div>
        </div>
        <Link href="/agents">
          <Button variant="outline" className="gap-2">
            Configure Agent
            <ArrowRight className="h-4 w-4" />
          </Button>
        </Link>
      </div>

      {/* Multi-Provider Connections & Credentials */}
      <AiProvidersManager />

      {/* Active Provider Status Card */}
      <div className="rounded-xl border border-border bg-card p-6 shadow-xs">
        <h2 className="text-base font-semibold text-foreground">
          Active Provider Status
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Real-time configuration loaded from your account settings
        </p>

        {loading ? (
          <div className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
            <div className="h-4 w-4 animate-spin rounded-full border-2 border-primary border-t-transparent" />
            Loading configuration...
          </div>
        ) : config?.configured ? (
          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-border/60 bg-muted/30 p-3">
              <span className="text-xs font-medium text-muted-foreground uppercase">
                Provider
              </span>
              <p className="mt-1 text-lg font-semibold text-foreground capitalize">
                {config.provider ?? "Custom"}
              </p>
            </div>
            <div className="rounded-lg border border-border/60 bg-muted/30 p-3">
              <span className="text-xs font-medium text-muted-foreground uppercase">
                Active Model
              </span>
              <p className="mt-1 text-lg font-semibold text-foreground">
                {config.model ?? "Default"}
              </p>
            </div>
            <div className="rounded-lg border border-border/60 bg-muted/30 p-3">
              <span className="text-xs font-medium text-muted-foreground uppercase">
                Agent Status
              </span>
              <div className="mt-1 flex items-center gap-1.5">
                {config.is_active ? (
                  <>
                    <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                    <span className="text-sm font-medium text-emerald-600 dark:text-emerald-400">
                      Active
                    </span>
                  </>
                ) : (
                  <>
                    <AlertCircle className="h-4 w-4 text-amber-500" />
                    <span className="text-sm font-medium text-amber-600 dark:text-amber-400">
                      Inactive
                    </span>
                  </>
                )}
              </div>
            </div>
            <div className="rounded-lg border border-border/60 bg-muted/30 p-3">
              <span className="text-xs font-medium text-muted-foreground uppercase">
                Auto-Reply Mode
              </span>
              <div className="mt-1 flex items-center gap-1.5">
                <span className="text-sm font-medium text-foreground">
                  {config.auto_reply_enabled ? "Auto-Reply On" : "Draft Only"}
                </span>
              </div>
            </div>
          </div>
        ) : (
          <div className="mt-4 flex items-center justify-between rounded-lg border border-dashed border-border p-4">
            <div className="flex items-center gap-3">
              <AlertCircle className="h-5 w-5 text-muted-foreground" />
              <div>
                <p className="text-sm font-medium text-foreground">
                  No AI Provider Configured
                </p>
                <p className="text-xs text-muted-foreground">
                  Connect your OpenAI, Anthropic, or OpenAI-compatible key in Agent Setup
                </p>
              </div>
            </div>
            <Link href="/agents">
              <Button size="sm">Connect Provider</Button>
            </Link>
          </div>
        )}
      </div>

      {/* Model Capabilities & Comparison Tier Preview */}
      <div className="grid gap-6 md:grid-cols-3">
        <div className="rounded-xl border border-border bg-card p-5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-500/10 text-blue-500">
            <Zap className="h-5 w-5" />
          </div>
          <h3 className="mt-3 text-base font-semibold text-foreground">
            Fast & Efficient Tiers
          </h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Sub-second latency for high-throughput customer inquiry routing and draft suggestions.
          </p>
          <div className="mt-4 flex flex-wrap gap-1.5">
            <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
              GPT-4o mini
            </span>
            <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
              Claude 3.5 Haiku
            </span>
            <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
              Gemini 2.0 Flash
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card p-5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-purple-500/10 text-purple-500">
            <Cpu className="h-5 w-5" />
          </div>
          <h3 className="mt-3 text-base font-semibold text-foreground">
            Reasoning & Complex Tasks
          </h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Deep contextual understanding, function-calling precision, and CRM pipeline automation.
          </p>
          <div className="mt-4 flex flex-wrap gap-1.5">
            <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
              GPT-4o
            </span>
            <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
              Claude 3.7 Sonnet
            </span>
            <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
              DeepSeek R1
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card p-5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-500">
            <DollarSign className="h-5 w-5" />
          </div>
          <h3 className="mt-3 text-base font-semibold text-foreground">
            Cost & Spend Optimization
          </h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Transparent per-token pricing comparison and automatic fallback to economical providers.
          </p>
          <div className="mt-4 flex flex-wrap gap-1.5">
            <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
              OpenRouter
            </span>
            <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
              Groq Cloud
            </span>
            <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
              Local Ollama
            </span>
          </div>
        </div>
      </div>

      {/* Phase 2 Architecture Notice */}
      <div className="rounded-xl border border-primary/20 bg-primary/5 p-5">
        <div className="flex items-start gap-3">
          <Layers className="mt-0.5 h-5 w-5 text-primary shrink-0" />
          <div>
            <h4 className="text-sm font-semibold text-primary">
              Phase 2: Multi-Provider Management & Model Hub
            </h4>
            <p className="mt-1 text-sm text-muted-foreground">
              In Phase 2, this Hub will provide an interactive model catalog, direct provider credential testing,
              pricing benchmarking, side-by-side prompt comparisons, and dynamic model routing.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

