import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

/**
 * Passes the requested page path to server components as `x-pathname`, so the
 * dashboard layout can send the user back to the same page after a token
 * refresh or a fresh login (instead of always landing on /dashboard).
 * No auth decisions are made here.
 */
export function proxy(request: NextRequest) {
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-pathname", request.nextUrl.pathname + request.nextUrl.search);
  return NextResponse.next({ request: { headers: requestHeaders } });
}

export const config = {
  // Pages only: skip API routes, Next internals, uploads and static files
  matcher: ["/((?!api|_next/static|_next/image|uploads|favicon.ico|.*\\.[a-zA-Z0-9]+$).*)"],
};
