import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { UnauthorizedError, ForbiddenError } from "@/lib/auth/account";

const mockRequireRole = vi.fn();
vi.mock("@/lib/auth/account", async () => {
  const actual = await vi.importActual<typeof import("@/lib/auth/account")>(
    "@/lib/auth/account",
  );
  return {
    ...actual,
    requireRole: (role: string) => mockRequireRole(role),
  };
});

const mockGetSystemHealth = vi.fn();
vi.mock("@/lib/system/health", () => ({
  getSystemHealth: (supabase: unknown, accountId: string) =>
    mockGetSystemHealth(supabase, accountId),
}));

import { GET } from "./route";

describe("GET /api/system/health", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("returns 401 when caller is unauthenticated", async () => {
    mockRequireRole.mockRejectedValue(new UnauthorizedError("Unauthorized"));

    const req = new NextRequest("https://app.test/api/system/health", {
      headers: { "x-request-id": "req-unauth-123" },
    });

    const res = await GET(req);

    expect(res.status).toBe(401);
    expect(res.headers.get("x-request-id")).toBe("req-unauth-123");
  });

  it("returns 403 when caller is a viewer or agent", async () => {
    mockRequireRole.mockRejectedValue(new ForbiddenError("Insufficient role"));

    const req = new NextRequest("https://app.test/api/system/health", {
      headers: { "x-request-id": "req-agent-403" },
    });

    const res = await GET(req);

    expect(res.status).toBe(403);
    expect(res.headers.get("x-request-id")).toBe("req-agent-403");
  });

  it("returns 200 with diagnostics when caller is admin or owner", async () => {
    mockRequireRole.mockResolvedValue({
      userId: "user-admin",
      accountId: "acc-admin",
      role: "admin",
      supabase: {},
    });

    mockGetSystemHealth.mockResolvedValue({
      status: "healthy",
      timestamp: "2026-11-08T18:00:00Z",
      subsystems: {
        database: { config: "configured", connectivity: "connected", health: "healthy", latencyMs: 5 },
        whatsapp: { config: "configured", connectivity: "connected", health: "healthy" },
        ai: { config: "configured", connectivity: "connected", health: "healthy", provider: "openai" },
        server: { uptimeSeconds: 120, memoryMb: 85, nodeVersion: "v22.0.0" },
      },
    });

    const req = new NextRequest("https://app.test/api/system/health", {
      headers: { "x-request-id": "req-admin-200" },
    });

    const res = await GET(req);

    expect(res.status).toBe(200);
    expect(res.headers.get("x-request-id")).toBe("req-admin-200");
    expect(res.headers.get("Cache-Control")).toBe("no-store, max-age=0");

    const data = await res.json();
    expect(data.status).toBe("healthy");
    expect(data.subsystems.database.latencyMs).toBe(5);
  });
});

