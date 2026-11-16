import { describe, it, expect, vi } from "vitest";
import { executeSafeHttpFetch, MAX_HTTP_RESPONSE_BYTES } from "./safe-fetch";

describe("Safe HTTP Fetch SSRF & Security Engine (FLOW-03)", () => {
  it("blocks requests to loopback addresses (127.0.0.1)", async () => {
    await expect(
      executeSafeHttpFetch({ url: "http://127.0.0.1:8080/secret" }),
    ).rejects.toThrow(/SSRF blocked/i);
  });

  it("blocks requests to localhost hostnames", async () => {
    await expect(
      executeSafeHttpFetch({ url: "http://localhost:3000/api" }),
    ).rejects.toThrow(/SSRF blocked/i);
  });

  it("blocks requests to cloud metadata endpoint (169.254.169.254)", async () => {
    await expect(
      executeSafeHttpFetch({ url: "http://169.254.169.254/latest/meta-data/" }),
    ).rejects.toThrow(/SSRF blocked/i);
  });

  it("blocks requests to private RFC1918 addresses", async () => {
    await expect(
      executeSafeHttpFetch({ url: "http://10.0.0.5/admin" }),
    ).rejects.toThrow(/SSRF blocked/i);

    await expect(
      executeSafeHttpFetch({ url: "http://192.168.1.1/router" }),
    ).rejects.toThrow(/SSRF blocked/i);

    await expect(
      executeSafeHttpFetch({ url: "http://172.16.0.1/intranet" }),
    ).rejects.toThrow(/SSRF blocked/i);
  });

  it("interpolates variables in URL, headers, and body", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      status: 200,
      statusText: "OK",
      headers: new Headers({ "content-type": "application/json" }),
      body: null,
      text: async () => JSON.stringify({ success: true }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await executeSafeHttpFetch(
      {
        url: "https://api.example.com/users/{{vars.userId}}",
        method: "POST",
        headers: { "x-api-key": "{{vars.apiKey}}" },
        body: '{"name": "{{vars.userName}}"}',
        allowHosts: ["api.example.com"],
      },
      {
        userId: "usr_123",
        apiKey: "secret_abc",
        userName: "Alice",
      },
    );

    expect(result.status).toBe(200);
    expect(result.parsedJson).toEqual({ success: true });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.example.com/users/usr_123",
      expect.objectContaining({
        method: "POST",
        headers: { "x-api-key": "secret_abc" },
        body: '{"name": "Alice"}',
      }),
    );

    vi.unstubAllGlobals();
  });

  it("rejects redirect chains that pivot to a private IP", async () => {
    // First request returns 302 to metadata IP
    const fetchMock = vi.fn().mockResolvedValueOnce({
      status: 302,
      statusText: "Found",
      headers: new Headers({ location: "http://169.254.169.254/latest" }),
      body: null,
      text: async () => "",
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      executeSafeHttpFetch({
        url: "https://example.com/redirect-to-private",
        allowHosts: ["example.com"],
      }),
    ).rejects.toThrow(/SSRF blocked/i);

    vi.unstubAllGlobals();
  });

  it("enforces maximum response size limit (1MB)", async () => {
    // Construct readable stream that exceeds 1MB
    const oversizedChunk = new Uint8Array(MAX_HTTP_RESPONSE_BYTES + 100);
    const mockStream = new ReadableStream({
      start(controller) {
        controller.enqueue(oversizedChunk);
        controller.close();
      },
    });

    const fetchMock = vi.fn().mockResolvedValue({
      status: 200,
      statusText: "OK",
      headers: new Headers({ "content-type": "text/plain" }),
      body: mockStream,
      text: async () => "",
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      executeSafeHttpFetch({
        url: "https://example.com/large-data",
        allowHosts: ["example.com"],
      }),
    ).rejects.toThrow(/exceeded 1MB limit/i);

    vi.unstubAllGlobals();
  });
});
