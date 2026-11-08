import { describe, it, expect, vi, beforeEach } from "vitest";
import { getSystemHealth, checkServer } from "./health";
import type { SupabaseClient } from "@supabase/supabase-js";

// Mock decryption
vi.mock("@/lib/whatsapp/encryption", () => ({
  decrypt: vi.fn((val: string) => {
    if (val === "invalid-key") throw new Error("Decryption failed");
    return "decrypted-token-123";
  }),
}));

// Mock meta API
const mockGetPhoneNumberHealth = vi.fn();
vi.mock("@/lib/whatsapp/meta-api", () => ({
  getPhoneNumberHealth: (args: unknown) => mockGetPhoneNumberHealth(args),
}));

describe("System Health Diagnostic Runner", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("reports healthy when all subsystems are operational", async () => {
    mockGetPhoneNumberHealth.mockResolvedValue({
      display_phone_number: "+1234567890",
      quality_rating: "GREEN",
    });

    // Mock global fetch for provider reachability
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 200 }));

    const mockSupabase = {
      from: vi.fn((table: string) => {
        if (table === "accounts") {
          return {
            select: vi.fn().mockReturnThis(),
            limit: vi.fn().mockReturnThis(),
            abortSignal: vi.fn().mockResolvedValue({ error: null, data: [{ id: "acc-1" }] }),
          };
        }
        if (table === "whatsapp_config") {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({
              data: {
                phone_number_id: "phone-123",
                access_token: "encrypted-token",
                status: "connected",
              },
              error: null,
            }),
          };
        }
        if (table === "ai_configs") {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({
              data: {
                provider: "openai",
                model: "gpt-4o-mini",
                is_active: true,
                api_key: "encrypted-key",
              },
              error: null,
            }),
          };
        }
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        };
      }),
    } as unknown as SupabaseClient;

    const report = await getSystemHealth(mockSupabase, "acc-1");

    expect(report.status).toBe("healthy");
    expect(report.subsystems.database.connectivity).toBe("connected");
    expect(report.subsystems.database.health).toBe("healthy");
    expect(report.subsystems.whatsapp.connectivity).toBe("connected");
    expect(report.subsystems.whatsapp.phone).toBe("+1234567890");
    expect(report.subsystems.ai.config).toBe("configured");
    expect(report.subsystems.ai.connectivity).toBe("connected");
    expect(report.subsystems.ai.provider).toBe("openai");
    expect(report.subsystems.server.nodeVersion).toBeDefined();
    expect(report.subsystems.server.memoryMb).toBeGreaterThan(0);
  });

  it("decouples AI decryption failure from provider connectivity", async () => {
    const mockSupabase = {
      from: vi.fn((table: string) => {
        if (table === "accounts") {
          return {
            select: vi.fn().mockReturnThis(),
            limit: vi.fn().mockReturnThis(),
            abortSignal: vi.fn().mockResolvedValue({ error: null, data: [{ id: "acc-1" }] }),
          };
        }
        if (table === "whatsapp_config") {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          };
        }
        if (table === "ai_configs") {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({
              data: {
                provider: "openai",
                model: "gpt-4o-mini",
                is_active: true,
                api_key: "invalid-key", // Will trigger decryption error in mock
              },
              error: null,
            }),
          };
        }
        return { select: vi.fn().mockReturnThis() };
      }),
    } as unknown as SupabaseClient;

    const report = await getSystemHealth(mockSupabase, "acc-1");

    expect(report.subsystems.ai.config).toBe("invalid_key");
    expect(report.subsystems.ai.connectivity).toBe("not_checked");
    expect(report.subsystems.ai.health).toBe("degraded");
    expect(report.status).toBe("degraded");
  });

  it("flags database failure as unhealthy overall status", async () => {
    const mockSupabase = {
      from: vi.fn((table: string) => {
        if (table === "accounts") {
          return {
            select: vi.fn().mockReturnThis(),
            limit: vi.fn().mockReturnThis(),
            abortSignal: vi.fn().mockResolvedValue({
              error: { message: "Database connection failed" },
              data: null,
            }),
          };
        }
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        };
      }),
    } as unknown as SupabaseClient;

    const report = await getSystemHealth(mockSupabase, "acc-1");

    expect(report.subsystems.database.health).toBe("unhealthy");
    expect(report.subsystems.database.connectivity).toBe("unreachable");
    expect(report.status).toBe("unhealthy");
  });

  it("accurately reports unconfigured subsystems without representing them as healthy", async () => {
    const mockSupabase = {
      from: vi.fn((table: string) => {
        if (table === "accounts") {
          return {
            select: vi.fn().mockReturnThis(),
            limit: vi.fn().mockReturnThis(),
            abortSignal: vi.fn().mockResolvedValue({ error: null, data: [{ id: "acc-1" }] }),
          };
        }
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        };
      }),
    } as unknown as SupabaseClient;

    const report = await getSystemHealth(mockSupabase, "acc-1");

    expect(report.subsystems.whatsapp.config).toBe("unconfigured");
    expect(report.subsystems.whatsapp.connectivity).toBe("unconfigured");
    expect(report.subsystems.whatsapp.health).toBe("unconfigured");
    expect(report.subsystems.ai.config).toBe("unconfigured");
    expect(report.subsystems.ai.connectivity).toBe("unconfigured");
    expect(report.subsystems.ai.health).toBe("unconfigured");
    expect(report.status).toBe("healthy");
  });

  it("reports degraded overall status when configured connectivity fails", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Network timeout"));

    const mockSupabase = {
      from: vi.fn((table: string) => {
        if (table === "accounts") {
          return {
            select: vi.fn().mockReturnThis(),
            limit: vi.fn().mockReturnThis(),
            abortSignal: vi.fn().mockResolvedValue({ error: null, data: [{ id: "acc-1" }] }),
          };
        }
        if (table === "ai_configs") {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({
              data: {
                provider: "openai",
                model: "gpt-4o-mini",
                is_active: true,
                api_key: "valid-key",
              },
              error: null,
            }),
          };
        }
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        };
      }),
    } as unknown as SupabaseClient;

    const report = await getSystemHealth(mockSupabase, "acc-1");

    expect(report.subsystems.ai.config).toBe("configured");
    expect(report.subsystems.ai.connectivity).toBe("unreachable");
    expect(report.subsystems.ai.health).toBe("degraded");
    expect(report.status).toBe("degraded");
  });

  it("checks server process properties", () => {
    const server = checkServer();
    expect(server.uptimeSeconds).toBeGreaterThanOrEqual(0);
    expect(server.memoryMb).toBeGreaterThan(0);
    expect(server.nodeVersion.startsWith("v")).toBe(true);
  });
});

