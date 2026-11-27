import { NextRequest } from "next/server";
import keepAliveHandler from "@/server/legacy-api/keep-alive.js";
import { runLegacyApiHandler } from "@/server/vercel-adapter";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 10;

export async function GET(req: NextRequest) {
  return runLegacyApiHandler(req, keepAliveHandler);
}
