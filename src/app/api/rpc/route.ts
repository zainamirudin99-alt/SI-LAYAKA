import { NextRequest } from "next/server";
import rpcHandler from "@/server/legacy-api/rpc.js";
import { runLegacyApiHandler } from "@/server/vercel-adapter";
import { getServerSilayakaSession } from "@/server/auth-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const PUBLIC_RPC_METHODS = new Set([
  "login",
  "register",
  "logout",
  "getEligibilityFormOptions",
  "getDocGenFormOptions",
]);

export async function POST(req: NextRequest) {
  const rawText = await req.text();
  let finalReq: NextRequest = req;

  if (rawText.trim().length > 0) {
    try {
      const parsed = JSON.parse(rawText);
      const method = String(parsed?.method || "");
      const params = Array.isArray(parsed?.params) ? parsed.params : [];

      // If client omitted token on a protected RPC call, hydrate transparently from NextAuth HttpOnly cookie
      if (method && !PUBLIC_RPC_METHODS.has(method) && (!params[0] || params[0] === "")) {
        const serverSession = await getServerSilayakaSession();
        if (serverSession?.token) {
          const nextParams = params.length > 0 ? [serverSession.token, ...params.slice(1)] : [serverSession.token];
          finalReq = new NextRequest(req.url, {
            method: req.method,
            headers: req.headers,
            body: JSON.stringify({ ...parsed, params: nextParams }),
          });
        } else {
          finalReq = new NextRequest(req.url, {
            method: req.method,
            headers: req.headers,
            body: rawText,
          });
        }
      } else {
        finalReq = new NextRequest(req.url, {
          method: req.method,
          headers: req.headers,
          body: rawText,
        });
      }
    } catch {
      // Preserve raw invalid JSON string so rpc.js returns its exact parse error payload
      finalReq = new NextRequest(req.url, {
        method: req.method,
        headers: req.headers,
        body: rawText,
      });
    }
  }

  return runLegacyApiHandler(finalReq, rpcHandler);
}

export async function OPTIONS(req: NextRequest) {
  return runLegacyApiHandler(req, rpcHandler);
}

export async function GET(req: NextRequest) {
  return runLegacyApiHandler(req, rpcHandler);
}
