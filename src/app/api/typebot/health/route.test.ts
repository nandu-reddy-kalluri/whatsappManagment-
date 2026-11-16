import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { GET } from "./route";

describe("GET /api/typebot/health", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("returns ok: true when both builder and viewer are healthy", async () => {
    global.fetch = vi.fn().mockImplementation(() => {
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({ status: "ok", version: "3.19.1" }),
      } as unknown as Response);
    });

    const response = await GET();
    expect(response.status).toBe(200);

    const data = await response.json();
    expect(data.ok).toBe(true);
    expect(data.builder.status).toBe("ok");
    expect(data.viewer.status).toBe("ok");
    expect(data.builder.details).toEqual({ status: "ok", version: "3.19.1" });
    expect(response.headers.get("Cache-Control")).toBe("no-store, max-age=0");
  });

  it("returns ok: false when builder is unreachable", async () => {
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (typeof url === "string" && url.includes(":8080")) {
        return Promise.reject(new Error("Connection refused"));
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({ status: "ok" }),
      } as unknown as Response);
    });

    const response = await GET();
    expect(response.status).toBe(200);

    const data = await response.json();
    expect(data.ok).toBe(false);
    expect(data.builder.status).toBe("unreachable");
    expect(data.builder.error).toBe("Connection refused");
    expect(data.viewer.status).toBe("ok");
  });

  it("returns ok: false when viewer returns HTTP error", async () => {
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (typeof url === "string" && url.includes(":8081")) {
        return Promise.resolve({
          ok: false,
          status: 503,
          json: async () => ({}),
        } as unknown as Response);
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({ status: "ok" }),
      } as unknown as Response);
    });

    const response = await GET();
    const data = await response.json();
    expect(data.ok).toBe(false);
    expect(data.builder.status).toBe("ok");
    expect(data.viewer.status).toBe("error");
    expect(data.viewer.error).toBe("HTTP 503");
  });
});
