import { NextRequest } from "next/server";
import jasGoogleAuthHandler from "@/server/legacy-api/jas-google-auth.js";
import { runLegacyApiHandler } from "@/server/vercel-adapter";
import { getServerSilayakaSession } from "@/server/auth-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  const hasExplicitToken =
    Boolean(req.nextUrl.searchParams.get("token")) ||
    Boolean(req.headers.get("authorization"));

  if (!hasExplicitToken) {
    const serverSession = await getServerSilayakaSession();
    if (serverSession?.token) {
      const nextHeaders = new Headers(req.headers);
      nextHeaders.set("authorization", `Bearer ${serverSession.token}`);
      const authedReq = new NextRequest(req.url, {
        method: req.method,
        headers: nextHeaders,
      });
      return runLegacyApiHandler(authedReq, jasGoogleAuthHandler);
    }
  }

  return runLegacyApiHandler(req, jasGoogleAuthHandler);
}

export async function POST(req: NextRequest) {
  return runLegacyApiHandler(req, jasGoogleAuthHandler);
}
