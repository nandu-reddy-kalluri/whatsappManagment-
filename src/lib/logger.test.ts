import { describe, it, expect, vi, beforeEach } from "vitest";
import { Logger, redactSensitiveData } from "./logger";

describe("Logger & Sensitive Data Redaction", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe("redactSensitiveData", () => {
    it("redacts keys containing sensitive keywords", () => {
      const input = {
        api_key: "sk-proj-1234567890",
        accessToken: "secret_token_abc",
        password: "super-secret-password",
        secret: "my-secret-value",
        authorization: "Bearer eyJhbGciOi...",
        normalField: "public-value",
        nested: {
          apiKey: "sk-another-one",
          clean: 123,
        },
      };

      const result = redactSensitiveData(input) as Record<string, unknown>;

      expect(result.api_key).toBe("[REDACTED]");
      expect(result.accessToken).toBe("[REDACTED]");
      expect(result.password).toBe("[REDACTED]");
      expect(result.secret).toBe("[REDACTED]");
      expect(result.authorization).toBe("[REDACTED]");
      expect(result.normalField).toBe("public-value");
      expect((result.nested as Record<string, unknown>).apiKey).toBe("[REDACTED]");
      expect((result.nested as Record<string, unknown>).clean).toBe(123);
    });

    it("redacts bearer strings in raw values", () => {
      expect(redactSensitiveData("Bearer abc.123.xyz")).toBe("Bearer [REDACTED]");
    });

    it("handles primitives, null, and undefined safely", () => {
      expect(redactSensitiveData(null)).toBeNull();
      expect(redactSensitiveData(undefined)).toBeUndefined();
      expect(redactSensitiveData(42)).toBe(42);
      expect(redactSensitiveData(true)).toBe(true);
    });
  });

  describe("Logger instance and context propagation", () => {
    it("outputs structured JSON with timestamp, level, and message", () => {
      const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
      const logger = new Logger();

      const entry = logger.info("Test message", { foo: "bar" });

      expect(logSpy).toHaveBeenCalledTimes(1);
      expect(entry.level).toBe("info");
      expect(entry.message).toBe("Test message");
      expect(entry.foo).toBe("bar");
      expect(entry.timestamp).toBeDefined();

      const parsed = JSON.parse(logSpy.mock.calls[0][0]);
      expect(parsed.level).toBe("info");
      expect(parsed.message).toBe("Test message");
      expect(parsed.foo).toBe("bar");
    });

    it("binds context via withContext()", () => {
      vi.spyOn(console, "log").mockImplementation(() => {});
      const rootLogger = new Logger();
      const scopedLogger = rootLogger.withContext({
        requestId: "req-abc-123",
        accountId: "acc-xyz-789",
        module: "system-health",
      });

      const entry = scopedLogger.info("Diagnostic completed", { durationMs: 42 });

      expect(entry.requestId).toBe("req-abc-123");
      expect(entry.accountId).toBe("acc-xyz-789");
      expect(entry.module).toBe("system-health");
      expect(entry.durationMs).toBe(42);
    });

    it("routes error level to console.error", () => {
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const logger = new Logger();

      logger.error("Database connection failed", { code: "ECONNREFUSED" });

      expect(errorSpy).toHaveBeenCalledTimes(1);
      const parsed = JSON.parse(errorSpy.mock.calls[0][0]);
      expect(parsed.level).toBe("error");
      expect(parsed.message).toBe("Database connection failed");
    });

    it("redacts sensitive metadata automatically", () => {
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      const logger = new Logger();

      logger.warn("Credential check", { api_key: "sk-leak-test" });

      expect(warnSpy).toHaveBeenCalledTimes(1);
      const parsed = JSON.parse(warnSpy.mock.calls[0][0]);
      expect(parsed.api_key).toBe("[REDACTED]");
    });
  });
});

