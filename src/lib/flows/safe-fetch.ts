/**
 * SSRF-Hardened Safe HTTP Fetch for Flow Visual Workflows (FLOW-03, Phase 10)
 *
 * Guarantees:
 * 1. Pre-flight SSRF validation via `isDeliverableUrl` (blocks loopback, private,
 *    link-local, cloud metadata, and non-routable IPs).
 * 2. Strict redirect revalidation: Every 3xx hop is re-checked against SSRF rules.
 * 3. Memory exhaustion protection: Caps response payload reading at 1MB (1,048,576 bytes).
 * 4. Timeout enforcement: Hard 10,000ms ceiling using AbortSignal.
 * 5. Safe variable interpolation in URL, headers, and body.
 */

import { isDeliverableUrl } from "@/lib/webhooks/ssrf";
import { interpolateVariables } from "./variables";

export const MAX_HTTP_RESPONSE_BYTES = 1024 * 1024; // 1 MB limit
export const MAX_HTTP_REDIRECTS = 3;
export const HTTP_FETCH_TIMEOUT_MS = 10000;

export interface SafeHttpFetchConfig {
  url: string;
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  headers?: Record<string, string>;
  body?: string;
  allowHosts?: string[];
}

export interface SafeHttpFetchResult {
  status: number;
  statusText: string;
  headers: Record<string, string>;
  bodyText: string;
  parsedJson?: unknown;
}

export async function executeSafeHttpFetch(
  cfg: SafeHttpFetchConfig,
  vars: Record<string, unknown> = {},
): Promise<SafeHttpFetchResult> {
  let currentUrl = interpolateVariables(cfg.url, { vars }).trim();
  if (!currentUrl) {
    throw new Error("HTTP fetch failed: Empty URL after variable interpolation");
  }

  const method = cfg.method || "GET";
  let redirectCount = 0;
  let response: Response;

  while (true) {
    // 1. Pre-flight SSRF check
    const isDeliverable = await isDeliverableUrl(currentUrl, {
      allowPrivateHosts: cfg.allowHosts,
    });
    if (!isDeliverable) {
      throw new Error(`SSRF blocked request to non-public destination: ${currentUrl}`);
    }

    // 2. Interpolate headers
    const requestHeaders: Record<string, string> = {};
    if (cfg.headers) {
      for (const [k, v] of Object.entries(cfg.headers)) {
        // Disallow dangerous host override headers
        const lowerKey = k.toLowerCase();
        if (lowerKey === "host") continue;
        requestHeaders[k] = interpolateVariables(v, { vars });
      }
    }

    // 3. Interpolate body if applicable
    const requestBody =
      redirectCount === 0 && method !== "GET" && cfg.body
        ? interpolateVariables(cfg.body, { vars })
        : undefined;

    // 4. Execute fetch with manual redirect and strict timeout
    response = await fetch(currentUrl, {
      method: redirectCount === 0 ? method : "GET",
      headers: requestHeaders,
      body: requestBody,
      redirect: "manual",
      signal: AbortSignal.timeout(HTTP_FETCH_TIMEOUT_MS),
    });

    // 5. Handle redirects
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location) break;

      redirectCount += 1;
      if (redirectCount > MAX_HTTP_REDIRECTS) {
        throw new Error(`HTTP fetch failed: Exceeded maximum redirects (${MAX_HTTP_REDIRECTS})`);
      }

      // Resolve relative redirect against currentUrl
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }

    break;
  }

  // 6. Enforce response body size limit
  let bodyText = "";
  if (response.body) {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let receivedBytes = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        receivedBytes += value.length;
        if (receivedBytes > MAX_HTTP_RESPONSE_BYTES) {
          await reader.cancel("Response size exceeded maximum allowed limit (1MB)");
          throw new Error(`HTTP response size exceeded 1MB limit (${receivedBytes} bytes)`);
        }
        chunks.push(value);
      }
    }

    const merged = new Uint8Array(receivedBytes);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.length;
    }
    bodyText = new TextDecoder().decode(merged);
  } else {
    bodyText = await response.text();
  }

  // Double check payload ceiling
  if (bodyText.length > MAX_HTTP_RESPONSE_BYTES) {
    throw new Error(`Payload exceeds maximum allowed size (1MB limit exceeded: ${bodyText.length} bytes)`);
  }

  // 7. Extract response headers into plain record
  const responseHeaders: Record<string, string> = {};
  response.headers.forEach((val, key) => {
    responseHeaders[key] = val;
  });

  // 8. Attempt safe JSON parse if Content-Type indicates JSON
  let parsedJson: unknown | undefined;
  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("application/json") || bodyText.trim().startsWith("{") || bodyText.trim().startsWith("[")) {
    try {
      parsedJson = JSON.parse(bodyText);
    } catch {
      // Not valid JSON, keep as plain text
    }
  }

  return {
    status: response.status,
    statusText: response.statusText,
    headers: responseHeaders,
    bodyText,
    parsedJson,
  };
}
