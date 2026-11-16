import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";

// --- Scenario knobs the mock reads -----------------------------------------
let mockUser: { id: string } | null = null;
let refreshedCookies: Array<{
  name: string;
  value: string;
  options: Record<string, unknown>;
}> = [];

vi.mock("@supabase/ssr", () => ({
  createServerClient: (
    _url: string,
    _key: string,
    opts: {
      cookies: { setAll: (c: typeof refreshedCookies) => void };
    },
  ) => ({
    auth: {
      getUser: async () => {
        if (refreshedCookies.length) opts.cookies.setAll(refreshedCookies);
        return { data: { user: mockUser } };
      },
    },
  }),
}));

const { proxy } = await import("./proxy");

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://test.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
  mockUser = null;
  refreshedCookies = [];
});

afterEach(() => vi.clearAllMocks());

const ROTATED = {
  name: "sb-test-auth-token",
  value: "rotated-refresh-token",
  options: { path: "/", httpOnly: true },
};

describe("proxy — refreshed auth cookies survive redirects", () => {
  it("carries the rotated token when redirecting a signed-in user off /login", async () => {
    mockUser = { id: "user-1" };
    refreshedCookies = [ROTATED];

    const res = await proxy(new NextRequest("https://app.test/login"));

    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain("/dashboard");
    expect(res.cookies.get(ROTATED.name)?.value).toBe(ROTATED.value);
    expect(res.headers.get("x-request-id")).toBeDefined();
  });

  it("carries the rotated token when redirecting an unauth user to /login", async () => {
    mockUser = null;
    refreshedCookies = [{ ...ROTATED, value: "cleared" }];

    const res = await proxy(new NextRequest("https://app.test/dashboard"));

    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain("/login");
    expect(res.cookies.get(ROTATED.name)?.value).toBe("cleared");
    expect(res.headers.get("x-request-id")).toBeDefined();
  });

  it("redirects a signed-in user with an invite token to /join/<token>", async () => {
    mockUser = { id: "user-1" };
    refreshedCookies = [ROTATED];

    const res = await proxy(
      new NextRequest("https://app.test/login?invite=abc123"),
    );

    expect(res.headers.get("location")).toContain("/join/abc123");
    expect(res.cookies.get(ROTATED.name)?.value).toBe(ROTATED.value);
  });

  it("passes through (no redirect) for a signed-in user on a protected page", async () => {
    mockUser = { id: "user-1" };
    refreshedCookies = [ROTATED];

    const res = await proxy(new NextRequest("https://app.test/dashboard"));

    expect(res.headers.get("location")).toBeNull();
    expect(res.cookies.get(ROTATED.name)?.value).toBe(ROTATED.value);
    expect(res.headers.get("x-request-id")).toBeDefined();
  });
});

describe("proxy — request correlation with x-request-id", () => {
  it("preserves incoming x-request-id on downstream response", async () => {
    mockUser = { id: "user-1" };
    const req = new NextRequest("https://app.test/dashboard", {
      headers: { "x-request-id": "client-corr-id-999" },
    });

    const res = await proxy(req);

    expect(res.headers.get("x-request-id")).toBe("client-corr-id-999");
  });

  it("generates a valid UUID x-request-id when omitted by client", async () => {
    mockUser = { id: "user-1" };
    const req = new NextRequest("https://app.test/dashboard");

    const res = await proxy(req);
    const generatedId = res.headers.get("x-request-id");

    expect(generatedId).toBeDefined();
    expect(generatedId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
  });
});

describe("proxy — every dashboard route requires a session", () => {
  const dashboardRoutes = readdirSync(join(__dirname, "app", "(dashboard)"), {
    withFileTypes: true,
  })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `/${entry.name}`);

  it("finds the dashboard route group including new shell routes", () => {
    expect(dashboardRoutes).toContain("/dashboard");
    expect(dashboardRoutes).toContain("/models");
    expect(dashboardRoutes).toContain("/knowledge");
    expect(dashboardRoutes).toContain("/analytics");
  });

  it.each(dashboardRoutes)(
    "redirects a signed-out visitor from %s to /login",
    async (route) => {
      mockUser = null;

      const res = await proxy(new NextRequest(`https://app.test${route}`));

      expect(res.status).toBe(307);
      expect(new URL(res.headers.get("location")!).pathname).toBe("/login");
      expect(res.headers.get("x-request-id")).toBeDefined();
    },
  );
});

describe("proxy — bookings route specific protection", () => {
  it("redirects an unauthenticated visitor from /bookings to /login", async () => {
    mockUser = null;
    const res = await proxy(new NextRequest("https://app.test/bookings"));

    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/login");
    expect(res.headers.get("x-request-id")).toBeDefined();
  });

  it("redirects an unauthenticated visitor from nested /bookings/calendar to /login", async () => {
    mockUser = null;
    const res = await proxy(
      new NextRequest("https://app.test/bookings/calendar"),
    );

    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/login");
    expect(res.headers.get("x-request-id")).toBeDefined();
  });

  it("allows authenticated access to /bookings without redirection", async () => {
    mockUser = { id: "user-booking-manager" };
    refreshedCookies = [ROTATED];

    const res = await proxy(new NextRequest("https://app.test/bookings"));

    expect(res.headers.get("location")).toBeNull();
    expect(res.cookies.get(ROTATED.name)?.value).toBe(ROTATED.value);
    expect(res.headers.get("x-request-id")).toBeDefined();
  });

  it("allows unauthenticated visitors to access public auth pages without redirect", async () => {
    mockUser = null;

    const loginRes = await proxy(new NextRequest("https://app.test/login"));
    expect(loginRes.headers.get("location")).toBeNull();

    const signupRes = await proxy(new NextRequest("https://app.test/signup"));
    expect(signupRes.headers.get("location")).toBeNull();

    const forgotRes = await proxy(
      new NextRequest("https://app.test/forgot-password"),
    );
    expect(forgotRes.headers.get("location")).toBeNull();
  });

  it("preserves refreshed Supabase session cookies on unauthenticated /bookings redirect", async () => {
    mockUser = null;
    refreshedCookies = [{ ...ROTATED, value: "cleared-token" }];

    const res = await proxy(new NextRequest("https://app.test/bookings"));

    expect(res.status).toBe(307);
    expect(res.cookies.get(ROTATED.name)?.value).toBe("cleared-token");
    expect(res.headers.get("x-request-id")).toBeDefined();
  });
});

