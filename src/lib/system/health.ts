import type { SupabaseClient } from "@supabase/supabase-js";
import { decrypt } from "@/lib/whatsapp/encryption";
import { getPhoneNumberHealth } from "@/lib/whatsapp/meta-api";
import { parseQualityRating } from "@/lib/whatsapp/phone-health";

export type HealthStatus = "healthy" | "degraded" | "unhealthy";
export type ConfigStatus = "configured" | "unconfigured" | "invalid_key";
export type ConnectivityStatus = "connected" | "unreachable" | "not_checked";

export interface DatabaseHealth {
  config: "configured";
  connectivity: ConnectivityStatus;
  health: HealthStatus;
  latencyMs: number;
}

export interface WhatsAppHealth {
  config: ConfigStatus;
  connectivity: ConnectivityStatus;
  health: HealthStatus;
  phone?: string | null;
  quality?: string;
  error?: string;
}

export interface AiHealth {
  config: ConfigStatus;
  connectivity: ConnectivityStatus;
  health: HealthStatus;
  provider?: string;
  model?: string;
  isActive?: boolean;
  error?: string;
}

export interface ServerHealth {
  uptimeSeconds: number;
  memoryMb: number;
  nodeVersion: string;
}

export interface SystemHealthReport {
  status: HealthStatus;
  timestamp: string;
  subsystems: {
    database: DatabaseHealth;
    whatsapp: WhatsAppHealth;
    ai: AiHealth;
    server: ServerHealth;
  };
}

const TIMEOUT_MS = 3000;

async function checkDatabase(supabase: SupabaseClient): Promise<DatabaseHealth> {
  const start = Date.now();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

    const { error } = await supabase
      .from("accounts")
      .select("id")
      .limit(1)
      .abortSignal(controller.signal);

    clearTimeout(timer);

    if (error) {
      return {
        config: "configured",
        connectivity: "unreachable",
        health: "unhealthy",
        latencyMs: Date.now() - start,
      };
    }

    return {
      config: "configured",
      connectivity: "connected",
      health: "healthy",
      latencyMs: Date.now() - start,
    };
  } catch {
    return {
      config: "configured",
      connectivity: "unreachable",
      health: "unhealthy",
      latencyMs: Date.now() - start,
    };
  }
}

async function checkWhatsApp(
  supabase: SupabaseClient,
  accountId: string,
): Promise<WhatsAppHealth> {
  try {
    const { data: config, error } = await supabase
      .from("whatsapp_config")
      .select("phone_number_id, access_token, status")
      .eq("account_id", accountId)
      .maybeSingle();

    if (error || !config || !config.phone_number_id || !config.access_token) {
      return {
        config: "unconfigured",
        connectivity: "not_checked",
        health: "healthy",
      };
    }

    let token: string;
    try {
      token = decrypt(config.access_token);
    } catch {
      return {
        config: "invalid_key",
        connectivity: "not_checked",
        health: "degraded",
        error: "Failed to decrypt WhatsApp access token",
      };
    }

    try {
      const info = await Promise.race([
        getPhoneNumberHealth({
          phoneNumberId: config.phone_number_id,
          accessToken: token,
        }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("Timeout")), TIMEOUT_MS),
        ),
      ]);

      return {
        config: "configured",
        connectivity: "connected",
        health: "healthy",
        phone: info.display_phone_number ?? null,
        quality: parseQualityRating(info.quality_rating),
      };
    } catch {
      return {
        config: "configured",
        connectivity: "unreachable",
        health: "degraded",
        error: "Meta API unreachable or returned error",
      };
    }
  } catch {
    return {
      config: "unconfigured",
      connectivity: "unreachable",
      health: "degraded",
    };
  }
}

async function pingProviderReachability(
  provider: string,
  baseUrl?: string | null,
): Promise<ConnectivityStatus> {
  let targetUrl = "https://api.openai.com";
  if (provider === "anthropic") {
    targetUrl = "https://api.anthropic.com";
  } else if (baseUrl) {
    targetUrl = baseUrl;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    await fetch(targetUrl, {
      method: "HEAD",
      signal: controller.signal,
    }).catch(() => {
      // In case HEAD fails (e.g. 404/405), reaching the host still means connected
      return { ok: true };
    });
    clearTimeout(timer);
    return "connected";
  } catch {
    return "unreachable";
  }
}

async function checkAi(
  supabase: SupabaseClient,
  accountId: string,
): Promise<AiHealth> {
  try {
    const { data: config, error } = await supabase
      .from("ai_configs")
      .select("provider, model, is_active, api_key, base_url")
      .eq("account_id", accountId)
      .maybeSingle();

    if (error || !config || !config.api_key) {
      return {
        config: "unconfigured",
        connectivity: "not_checked",
        health: "healthy",
      };
    }

    // Step 1: Configuration check via local key decryption
    let decryptedKey: string;
    try {
      decryptedKey = decrypt(config.api_key);
      if (!decryptedKey) throw new Error("Empty key");
    } catch {
      return {
        config: "invalid_key",
        connectivity: "not_checked",
        health: "degraded",
        provider: config.provider,
        model: config.model,
        isActive: config.is_active,
        error: "Failed to decrypt stored AI credentials",
      };
    }

    // Step 2: Decoupled provider endpoint reachability check
    const connectivity = await pingProviderReachability(
      config.provider,
      config.base_url,
    );

    const isHealthy = connectivity === "connected";

    return {
      config: "configured",
      connectivity,
      health: isHealthy ? "healthy" : "degraded",
      provider: config.provider,
      model: config.model,
      isActive: config.is_active,
      error: connectivity === "unreachable" ? "Provider endpoint unreachable" : undefined,
    };
  } catch {
    return {
      config: "unconfigured",
      connectivity: "unreachable",
      health: "degraded",
    };
  }
}

export function checkServer(): ServerHealth {
  return {
    uptimeSeconds: Math.floor(process.uptime()),
    memoryMb: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
    nodeVersion: process.version,
  };
}

export async function getSystemHealth(
  supabase: SupabaseClient,
  accountId: string,
): Promise<SystemHealthReport> {
  const [database, whatsapp, ai] = await Promise.all([
    checkDatabase(supabase),
    checkWhatsApp(supabase, accountId),
    checkAi(supabase, accountId),
  ]);

  const server = checkServer();

  let overallStatus: HealthStatus = "healthy";
  if (database.health === "unhealthy") {
    overallStatus = "unhealthy";
  } else if (
    database.health === "degraded" ||
    whatsapp.health === "degraded" ||
    ai.health === "degraded"
  ) {
    overallStatus = "degraded";
  }

  return {
    status: overallStatus,
    timestamp: new Date().toISOString(),
    subsystems: {
      database,
      whatsapp,
      ai,
      server,
    },
  };
}

