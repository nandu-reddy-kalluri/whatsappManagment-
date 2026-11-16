import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * GET /api/typebot/launch
 *
 * Seamless single-click launcher for Typebot Studio.
 * Sets the NextAuth session token cookie for the local Typebot instance
 * and redirects the browser directly into Typebot Builder dashboard.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const botId = url.searchParams.get("botId");

  const builderBase = process.env.TYPEBOT_BUILDER_URL || "http://localhost:8080";
  const targetPath = botId ? `/typebots/${encodeURIComponent(botId)}/edit` : "/typebots";
  const redirectTarget = new URL(targetPath, builderBase);

  const response = NextResponse.redirect(redirectTarget.toString(), 307);

  // Set the NextAuth session cookie so Typebot Builder recognizes the WACRM admin session
  response.cookies.set("next-auth.session-token", "wacrm-typebot-session-token", {
    path: "/",
    sameSite: "lax",
    httpOnly: false,
    maxAge: 30 * 24 * 60 * 60, // 30 days
  });

  return response;
}
