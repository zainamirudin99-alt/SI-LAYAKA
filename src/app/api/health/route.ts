import { NextRequest } from "next/server";
import healthHandler from "@/server/legacy-api/health.js";
import { runLegacyApiHandler } from "@/server/vercel-adapter";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 10;

export async function GET(req: NextRequest) {
  return runLegacyApiHandler(req, healthHandler);
}
