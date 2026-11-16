import { describe, expect, it } from "vitest";
import { getPathMatch } from "next/dist/shared/lib/router/utils/path-match";
import nextConfig from "../next.config";

async function cacheControlFor(pathname: string) {
  const rules = (await nextConfig.headers?.()) ?? [];
  const values = rules
    .filter((rule) => getPathMatch(rule.source, { strict: true })(pathname))
    .flatMap((rule) => rule.headers)
    .filter((header) => header.key.toLowerCase() === "cache-control")
    .map((header) => header.value);
  return values.at(-1);
}

describe("next.config Cache-Control", () => {
  it.each(["/", "/login", "/signup", "/dashboard", "/inbox/123", "/settings/team", "/join/abc"])(
    "keeps %s out of shared caches",
    async (pathname) => {
      const value = await cacheControlFor(pathname);
      expect(value).toBe("private, no-store");
      expect(value).not.toMatch(/public|s-maxage|stale-while-revalidate/);
    },
  );

  it("sends no-store on API routes", async () => {
    expect(await cacheControlFor("/api/whatsapp/templates")).toBe("no-store");
  });

  it.each(["/_next/static/chunks/app.js", "/_next/image"])(
    "leaves %s to Next's own caching",
    async (pathname) => {
      expect(await cacheControlFor(pathname)).toBeUndefined();
    },
  );

  it("configures Typebot builder and viewer reverse-proxy rewrites", async () => {
    const configWithRewrites = nextConfig as unknown as {
      rewrites?: () => Promise<Array<{ source: string; destination: string }>>;
    };
    const rewrites = (await configWithRewrites.rewrites?.()) ?? [];
    const sourcePatterns = rewrites.map((r) => r.source);
    expect(sourcePatterns).toContain("/typebot-app/:path*");
    expect(sourcePatterns).toContain("/typebot-viewer/:path*");

    const appRewrite = rewrites.find((r) => r.source === "/typebot-app/:path*");
    expect(appRewrite?.destination).toBe("http://localhost:8080/:path*");

    const viewerRewrite = rewrites.find((r) => r.source === "/typebot-viewer/:path*");
    expect(viewerRewrite?.destination).toBe("http://localhost:8081/:path*");
  });

  it("configures SAMEORIGIN and Typebot frame permissions in security headers", async () => {
    const rules = (await nextConfig.headers?.()) ?? [];
    const globalRule = rules.find((r) => r.source === "/:path*");
    expect(globalRule).toBeDefined();

    const xfo = globalRule?.headers.find((h) => h.key === "X-Frame-Options");
    expect(xfo?.value).toBe("SAMEORIGIN");

    const csp = globalRule?.headers.find((h) => h.key === "Content-Security-Policy-Report-Only");
    expect(csp?.value).toContain("frame-src 'self' http://localhost:8080 http://localhost:8081");
    expect(csp?.value).toContain("frame-ancestors 'self'");
  });
});
