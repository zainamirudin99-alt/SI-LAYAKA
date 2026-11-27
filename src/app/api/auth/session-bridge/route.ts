import { NextResponse } from "next/server";
import { getServerSilayakaSession } from "@/server/auth-session";
import { AUTH_ERROR_MESSAGES } from "@/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
};

/**
 * Returns the active NextAuth + Supabase session for client hydration
 * (new tabs, tab focus sync, bfcache restore).
 */
export async function GET() {
  const session = await getServerSilayakaSession();
  if (!session) {
    return NextResponse.json(
      { authenticated: false, user: null, token: null, errorMessages: AUTH_ERROR_MESSAGES },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  }
  return NextResponse.json(
    {
      authenticated: true,
      provider: session.provider,
      rememberMe: session.rememberMe,
      token: session.token,
      user: session.user,
    },
    { status: 200, headers: NO_STORE_HEADERS }
  );
}
