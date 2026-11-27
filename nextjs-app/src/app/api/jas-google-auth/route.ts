import { NextRequest } from "next/server";
import jasGoogleAuthHandler from "@/server/legacy-api/jas-google-auth.js";
import { runLegacyApiHandler } from "@/server/vercel-adapter";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  return runLegacyApiHandler(req, jasGoogleAuthHandler);
}

export async function POST(req: NextRequest) {
  return runLegacyApiHandler(req, jasGoogleAuthHandler);
}
