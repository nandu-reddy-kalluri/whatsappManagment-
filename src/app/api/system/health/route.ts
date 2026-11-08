import { NextResponse, type NextRequest } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { getSystemHealth } from "@/lib/system/health";
import { logger } from "@/lib/logger";

export async function GET(request: NextRequest) {
  const requestId =
    request.headers.get("x-request-id") || crypto.randomUUID();

  try {
    const { supabase, accountId } = await requireRole("admin");
    const log = logger.withContext({
      requestId,
      accountId,
      module: "system-health",
    });

    log.info("Running system health diagnostics");
    const report = await getSystemHealth(supabase, accountId);
    log.info("System health diagnostics completed", {
      status: report.status,
    });

    return NextResponse.json(report, {
      headers: {
        "x-request-id": requestId,
        "Cache-Control": "no-store, max-age=0",
      },
    });
  } catch (err) {
    const res = toErrorResponse(err);
    res.headers.set("x-request-id", requestId);
    return res;
  }
}

