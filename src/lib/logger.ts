export type LogLevel = "debug" | "info" | "warn" | "error";

export interface LogContext {
  requestId?: string;
  accountId?: string;
  module?: string;
  [key: string]: unknown;
}

const SENSITIVE_KEY_PATTERN = /(?:api_?key|access_?token|authorization|password|secret|bearer)/i;

/**
 * Deeply redacts sensitive keys (API keys, bearer tokens, passwords)
 * to prevent leaking secrets into structured logs or stdout.
 */
export function redactSensitiveData(data: unknown, depth = 0): unknown {
  if (depth > 5) return "[DEPTH_EXCEEDED]";
  if (data === null || data === undefined) return data;

  if (typeof data === "string") {
    // If a string itself looks like a bearer token or secret
    if (data.toLowerCase().startsWith("bearer ")) {
      return "Bearer [REDACTED]";
    }
    return data;
  }

  if (Array.isArray(data)) {
    return data.map((item) => redactSensitiveData(item, depth + 1));
  }

  if (typeof data === "object") {
    const copy: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        copy[key] = "[REDACTED]";
      } else {
        copy[key] = redactSensitiveData(value, depth + 1);
      }
    }
    return copy;
  }

  return data;
}

export class Logger {
  private context: LogContext;

  constructor(context: LogContext = {}) {
    this.context = context;
  }

  public withContext(additionalContext: LogContext): Logger {
    return new Logger({
      ...this.context,
      ...additionalContext,
    });
  }

  private write(
    level: LogLevel,
    message: string,
    meta?: Record<string, unknown>,
  ): Record<string, unknown> {
    const entry: Record<string, unknown> = {
      timestamp: new Date().toISOString(),
      level,
      message,
      ...this.context,
      ...(meta ? (redactSensitiveData(meta) as Record<string, unknown>) : {}),
    };

    const serialized = JSON.stringify(entry);

    switch (level) {
      case "error":
        console.error(serialized);
        break;
      case "warn":
        console.warn(serialized);
        break;
      case "debug":
        console.debug(serialized);
        break;
      case "info":
      default:
        console.log(serialized);
        break;
    }

    return entry;
  }

  public debug(message: string, meta?: Record<string, unknown>): Record<string, unknown> {
    return this.write("debug", message, meta);
  }

  public info(message: string, meta?: Record<string, unknown>): Record<string, unknown> {
    return this.write("info", message, meta);
  }

  public warn(message: string, meta?: Record<string, unknown>): Record<string, unknown> {
    return this.write("warn", message, meta);
  }

  public error(message: string, meta?: Record<string, unknown>): Record<string, unknown> {
    return this.write("error", message, meta);
  }
}

export const logger = new Logger();
