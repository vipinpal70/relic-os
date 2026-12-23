import { NextResponse } from "next/server";
import { refreshSessionFromCookies } from "@/lib/auth";

export const dynamic = "force-dynamic";

// Behind nginx/PM2, request.url points at the internal server (e.g. localhost:4005).
// Build redirect URLs from the public host the browser actually used.
function publicUrl(path: string, request: Request): URL {
  const h = request.headers;
  const safePath = path.startsWith("/") && !path.startsWith("//") ? path : "/dashboard";
  const host = h.get("x-forwarded-host") || h.get("host");
  if (!host || /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) && !h.get("x-forwarded-host")) {
    return new URL(safePath, request.url);
  }
  const proto = h.get("x-forwarded-proto")?.split(",")[0].trim() || new URL(request.url).protocol.replace(":", "");
  return new URL(safePath, `${proto}://${host.split(",")[0].trim()}`);
}

function loginUrl(request: Request, redirectTo: string, reason?: string): URL {
  const params = new URLSearchParams();
  if (redirectTo && redirectTo !== "/dashboard") params.set("redirect", redirectTo);
  if (reason === "idle" || reason === "expired") params.set("expired", "1");
  const qs = params.toString();
  return publicUrl(`/login${qs ? `?${qs}` : ""}`, request);
}

/**
 * Full-page refresh: used by the dashboard layout when the access token has
 * expired. Refreshes the tokens and sends the browser back to the page it was on.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const redirectTo = searchParams.get("redirect_to") || "/dashboard";
  try {
    const result = await refreshSessionFromCookies();
    if (!result.ok) {
      return NextResponse.redirect(loginUrl(request, redirectTo, result.reason));
    }
    return NextResponse.redirect(publicUrl(redirectTo, request));
  } catch (error) {
    console.error("Token refresh route error:", error);
    return NextResponse.redirect(loginUrl(request, redirectTo));
  }
}

/**
 * Background refresh for client-side code (SessionGuard): renews the tokens
 * without a navigation. 200 on success, 401 when the user must sign in again.
 */
export async function POST() {
  try {
    const result = await refreshSessionFromCookies();
    if (!result.ok) {
      return NextResponse.json({ ok: false, reason: result.reason }, { status: 401 });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Token refresh (POST) error:", error);
    return NextResponse.json({ ok: false, reason: "error" }, { status: 401 });
  }
}
