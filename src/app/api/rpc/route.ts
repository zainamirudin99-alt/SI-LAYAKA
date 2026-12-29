import { after, NextRequest } from "next/server";
import rpcHandler from "@/server/legacy-api/rpc.js";
import { runLegacyApiHandler } from "@/server/vercel-adapter";
import { getServerSilayakaSession } from "@/server/auth-session";
import { getKp4Supabase } from "@/lib/kp4/db";
import { recordSystemActivity, TRACKED_RPC_METHODS } from "@/lib/logs/activity-log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const PUBLIC_RPC_METHODS = new Set([
  "login",
  "register",
  "logout",
  "getEligibilityFormOptions",
  "getDocGenFormOptions",
]);

function logTrackedRpcResponse(params: {
  method: string;
  rpcParams: unknown[];
  sessionUser: {
    nip?: string;
    nama?: string;
    role?: string;
    unit_es_ii?: string;
  } | null;
  response: Response;
}): void {
  const descriptor = TRACKED_RPC_METHODS[params.method];
  if (!descriptor || params.response.status >= 400) return;

  const clonedResponse = params.response.clone();
  const persistActivity = async () => {
    try {
      const payload = (await clonedResponse.json()) as Record<string, unknown> | null;
      if (!payload || payload.success === false) return;

      let actor = params.sessionUser;
      if (!actor?.nip && params.method === "login" && payload.user && typeof payload.user === "object") {
        const u = payload.user as Record<string, unknown>;
        actor = {
          nip: String(u.nip || ""),
          nama: String(u.nama_lengkap || u.nama || u.nip || ""),
          role: String(u.role || "normal"),
          unit_es_ii: String(u.unit_es_ii || ""),
        };
      }
      if (!actor?.nip && typeof params.rpcParams[0] === "string" && params.rpcParams[0]) {
        try {
          const decoded = (
            rpcHandler as {
              _internals?: { verifyToken?: (t: string) => Record<string, unknown> };
            }
          )._internals?.verifyToken?.(params.rpcParams[0]);
          if (decoded?.nip) {
            actor = {
              nip: String(decoded.nip),
              nama: String(decoded.nama_lengkap || decoded.nama || decoded.nip),
              role: String(decoded.role || "normal"),
              unit_es_ii: String(decoded.unit_es_ii || ""),
            };
          }
        } catch {
          // Abaikan token yang tidak valid
        }
      }
      if (!actor?.nip) return;

      const resourceId =
        typeof payload.id === "string"
          ? payload.id
          : typeof payload.fileId === "string"
            ? payload.fileId
            : typeof payload.jobId === "string"
              ? payload.jobId
              : null;

      await recordSystemActivity(getKp4Supabase(), {
        actor_nip: actor.nip,
        actor_nama: actor.nama || actor.nip,
        actor_role: actor.role || "normal",
        actor_unit: actor.unit_es_ii || null,
        action_type: descriptor.actionType,
        menu_key: descriptor.menuKey,
        menu_label: descriptor.menuLabel,
        resource_type: descriptor.resourceType,
        resource_id: resourceId,
        summary: descriptor.summary,
        details: { rpcMethod: params.method },
      });
    } catch {
      // Non-blocking: kegagalan logging tidak pernah mengganggu alur RPC utama
    }
  };

  try {
    after(persistActivity);
  } catch {
    void persistActivity();
  }
}

export async function POST(req: NextRequest) {
  const rawText = await req.text();
  let finalReq: NextRequest = req;
  let parsedMethod = "";
  let parsedParams: unknown[] = [];
  let cachedServerSession: Awaited<ReturnType<typeof getServerSilayakaSession>> = null;

  if (rawText.trim().length > 0) {
    try {
      const parsed = JSON.parse(rawText);
      const method = String(parsed?.method || "");
      const params = Array.isArray(parsed?.params) ? parsed.params : [];
      parsedMethod = method;
      parsedParams = params;

      // If client omitted token on a protected RPC call, hydrate transparently from NextAuth HttpOnly cookie
      if (method && !PUBLIC_RPC_METHODS.has(method) && (!params[0] || params[0] === "")) {
        cachedServerSession = await getServerSilayakaSession();
        if (cachedServerSession?.token) {
          const nextParams =
            params.length > 0
              ? [cachedServerSession.token, ...params.slice(1)]
              : [cachedServerSession.token];
          parsedParams = nextParams;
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

  const response = await runLegacyApiHandler(finalReq, rpcHandler);

  if (parsedMethod && parsedMethod in TRACKED_RPC_METHODS) {
    logTrackedRpcResponse({
      method: parsedMethod,
      rpcParams: parsedParams,
      sessionUser: cachedServerSession?.user
        ? {
            nip: cachedServerSession.user.nip,
            nama: cachedServerSession.user.nama,
            role: cachedServerSession.user.role,
            unit_es_ii: cachedServerSession.user.unitEsIi,
          }
        : null,
      response,
    });
  }

  return response;
}

export async function OPTIONS(req: NextRequest) {
  return runLegacyApiHandler(req, rpcHandler);
}

export async function GET(req: NextRequest) {
  return runLegacyApiHandler(req, rpcHandler);
}
