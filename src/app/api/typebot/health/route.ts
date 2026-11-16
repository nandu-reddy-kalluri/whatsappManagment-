import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

interface ServiceHealth {
  status: "ok" | "unreachable" | "error";
  url: string;
  latencyMs: number;
  details?: Record<string, unknown>;
  error?: string;
}

async function probeHealth(
  baseUrl: string,
  probePath: string = "/api/healthz",
  method: string = "GET",
  body?: string
): Promise<ServiceHealth> {
  const start = performance.now();
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2500);

    const headers: Record<string, string> = {};
    if (body) {
      headers["Content-Type"] = "application/json";
    }

    const res = await fetch(`${baseUrl}${probePath}`, {
      method,
      headers,
      body,
      cache: "no-store",
      signal: controller.signal,
    });
    clearTimeout(timeout);

    const latencyMs = Math.round(performance.now() - start);

    if (res.ok) {
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      return {
        status: "ok",
        url: baseUrl,
        latencyMs,
        details: data,
      };
    }

    return {
      status: "error",
      url: baseUrl,
      latencyMs,
      error: `HTTP ${res.status}`,
    };
  } catch (err) {
    const latencyMs = Math.round(performance.now() - start);
    return {
      status: "unreachable",
      url: baseUrl,
      latencyMs,
      error: err instanceof Error ? err.message : "Service unreachable",
    };
  }
}

export async function GET() {
  const builderUrl = process.env.TYPEBOT_BUILDER_INTERNAL_URL || "http://localhost:8080";
  const viewerUrl = process.env.TYPEBOT_VIEWER_INTERNAL_URL || "http://localhost:8081";

  const [builder, viewer] = await Promise.all([
    probeHealth(builderUrl, "/api/orpc/healthz", "POST", "{}"),
    probeHealth(viewerUrl, "/api/healthz", "GET"),
  ]);

  const allHealthy = builder.status === "ok" && viewer.status === "ok";

  return NextResponse.json(
    {
      ok: allHealthy,
      builder,
      viewer,
      timestamp: new Date().toISOString(),
    },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store, max-age=0",
      },
    }
  );
}
