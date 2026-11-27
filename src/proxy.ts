import { NextResponse, type NextRequest } from "next/server";
import { resolveRouteByPath } from "@/lib/routes";

/**
 * Next.js 16 Proxy: enforces genuine HTTP 404 for unknown application paths
 * without breaking dynamic SSR NextAuth cookie hydration on valid routes.
 */
export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (pathname === "/404" || pathname === "/_not-found") {
    return NextResponse.next();
  }
  if (!resolveRouteByPath(pathname)) {
    return NextResponse.rewrite(new URL("/404", req.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!api|_next|_not-found|404|.*\\..*).*)"],
};
