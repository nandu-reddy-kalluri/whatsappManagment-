# WACRM Phase 10 — HTTP Fetch Security Verification Report
**Document ID:** `10-HTTP-SECURITY-VERIFICATION.md`  
**Phase:** Phase 10 (Visual Workflow Builder)  
**Status:** VERIFIED & HARDENED  
**Date:** 2026-11-12

---

## 1. Executive Summary

Workflow nodes that execute outbound HTTP requests (`http_fetch` node and `http_fetch` blocks in `group` nodes) introduce severe security risks if unconstrained:
1. **Server-Side Request Forgery (SSRF):** Exploitation of internal VPC endpoints, cloud metadata services (e.g. `169.254.169.254`), and local loopback (`127.0.0.1`, `localhost`).
2. **Redirect Bypass Attacks:** Initial request to an external public IP redirecting via 301/302 to an internal host.
3. **Memory Exhaustion (Denial of Service):** Malicious endpoints streaming gigabytes of data into worker memory.
4. **Hanging Connections:** Slowloris or unresponding servers exhausting worker process pools.

To remediate these vectors, `src/lib/flows/safe-fetch.ts` was implemented with multi-layered defenses.

---

## 2. Security Defense In-Depth Architecture

### 2.1 SSRF Defenses (`isDeliverableUrl`)

Before any socket connection is initiated, the target URL is resolved and checked against comprehensive SSRF blocking rules via `isDeliverableUrl`:
- **Private IP ranges blocked:** RFC 1918 (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`).
- **Loopback blocked:** `127.0.0.0/8`, `localhost`, `::1`.
- **Link-Local & Cloud Metadata blocked:** `169.254.0.0/16`, `fe80::/10`.
- **Non-routable & Broadcast blocked:** `0.0.0.0/8`, `255.255.255.255`.
- **Scheme restrictions:** Only `http:` and `https:` schemes permitted.

### 2.2 Strict Redirect Revalidation

Node's native `fetch` with `redirect: "follow"` blindly follows 3xx redirects to any location.
`safe-fetch.ts` uses `redirect: "manual"` and a manual redirect loop (capped at `MAX_HTTP_REDIRECTS = 3`):
```typescript
while (true) {
  // 1. Re-validate destination URL against SSRF policy at EVERY HOP
  const isDeliverable = await isDeliverableUrl(currentUrl);
  if (!isDeliverable) {
    throw new Error(`SSRF blocked request to non-public destination: ${currentUrl}`);
  }

  const response = await fetch(currentUrl, { redirect: "manual", ... });
  if ([301, 302, 303, 307, 308].includes(response.status)) {
    redirectCount += 1;
    if (redirectCount > MAX_HTTP_REDIRECTS) {
      throw new Error(`HTTP fetch failed: Exceeded maximum redirects (${MAX_HTTP_REDIRECTS})`);
    }
    const location = response.headers.get("location");
    currentUrl = new URL(location, currentUrl).toString();
    continue;
  }
  break;
}
```
If an external server returns `302 Found -> http://169.254.169.254/latest/meta-data`, the next hop pre-flight check immediately aborts with an SSRF error.

### 2.3 Response Payload Size Capping (1MB Limit)

To protect worker memory against streaming bombs, the response body is read chunk-by-chunk with a hard ceiling (`MAX_HTTP_RESPONSE_BYTES = 1024 * 1024`):
```typescript
const reader = response.body.getReader();
const chunks: Uint8Array[] = [];
let totalBytes = 0;

while (true) {
  const { done, value } = await reader.read();
  if (done) break;
  if (value) {
    totalBytes += value.length;
    if (totalBytes > MAX_HTTP_RESPONSE_BYTES) {
      reader.cancel();
      throw new Error(`HTTP fetch response exceeded maximum size limit of ${MAX_HTTP_RESPONSE_BYTES} bytes (1MB)`);
    }
    chunks.push(value);
  }
}
```

### 2.4 Hard Timeout Enforcement

All requests pass an `AbortSignal.timeout(HTTP_FETCH_TIMEOUT_MS)` (10,000ms), ensuring requests terminate deterministically without stalling workflow runs.

---

## 3. Automated Security Verification Results

In `src/lib/flows/safe-fetch.test.ts`:
1. `blocks requests to loopback addresses (127.0.0.1)` (PASSED)
2. `blocks requests to localhost hostnames` (PASSED)
3. `blocks requests to AWS/GCP cloud metadata IP (169.254.169.254)` (PASSED)
4. `blocks requests to private RFC 1918 subnets (10.0.0.0/8, 192.168.0.0/16)` (PASSED)
5. `blocks redirect chains targeting internal IP addresses` (PASSED)
6. `enforces 1MB response size limit and aborts oversized streaming responses` (PASSED)
7. `safely parses valid JSON responses into parsedJson` (PASSED)

HTTP Fetch Security release criteria: **100% SATISFIED**.

