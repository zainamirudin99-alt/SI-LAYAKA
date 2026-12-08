import { auth } from "@/auth";
import type { SilayakaSessionUser } from "@/types/next-auth";
import rpcHandler from "@/server/legacy-api/rpc.js";

export interface InitialSilayakaSession {
  token: string;
  user: SilayakaSessionUser;
  rememberMe: boolean;
  expires: string;
  provider: "next-auth";
}

interface RpcInternals {
  validateToken: (token: string) => Promise<{
    valid: boolean;
    user?: Partial<SilayakaSessionUser>;
  }>;
  signToken: (
    employee: Record<string, unknown>,
    role: string,
    subRole: string | null
  ) => string;
}

/**
 * Reads the encrypted HttpOnly NextAuth session on the server (shared automatically
 * across all browser tabs) and hydrates fresh role/unit/avatar data from Supabase.
 */
export async function getServerSilayakaSession(): Promise<InitialSilayakaSession | null> {
  try {
    const session = await auth();
    if (!session?.user?.nip || !session.rpcToken) {
      return null;
    }

    const internals = (rpcHandler as unknown as { _internals: RpcInternals })._internals;
    let activeToken = session.rpcToken;
    let freshUser: SilayakaSessionUser = {
      nip: session.user.nip,
      nama: session.user.nama || "",
      jabatan: session.user.jabatan || "",
      status_kepegawaian: session.user.status_kepegawaian || "",
      unitEsIi: session.user.unitEsIi || "",
      role: session.user.role || "normal",
      sub_role: session.user.sub_role ?? null,
      foto_url: session.user.foto_url ?? null,
      must_change_password: session.user.must_change_password,
      password_changed_at: session.user.password_changed_at ?? null,
    };

    try {
      let check = await internals.validateToken(activeToken);
      if (!check?.valid) {
        // Inner 6h RPC token expired while NextAuth Remember-Me session is still valid -> re-sign cleanly
        activeToken = internals.signToken(
          {
            nip: freshUser.nip,
            nama_lengkap: freshUser.nama,
            nama: freshUser.nama,
            jabatan: freshUser.jabatan,
            status_kepegawaian: freshUser.status_kepegawaian,
            unit_es_ii: freshUser.unitEsIi,
          },
          freshUser.role,
          freshUser.sub_role
        );
        check = await internals.validateToken(activeToken);
      }
      if (check?.valid && check.user?.nip) {
        freshUser = {
          nip: String(check.user.nip),
          nama: String(check.user.nama || freshUser.nama),
          jabatan: String(check.user.jabatan || freshUser.jabatan),
          status_kepegawaian: String(
            check.user.status_kepegawaian || freshUser.status_kepegawaian
          ),
          unitEsIi: String(check.user.unitEsIi || freshUser.unitEsIi),
          role: String(check.user.role || freshUser.role),
          sub_role: check.user.sub_role ?? freshUser.sub_role,
          foto_url: check.user.foto_url ?? freshUser.foto_url,
          must_change_password:
            typeof check.user.must_change_password === "boolean"
              ? check.user.must_change_password
              : freshUser.must_change_password,
          password_changed_at:
            check.user.password_changed_at !== undefined
              ? check.user.password_changed_at
              : freshUser.password_changed_at,
        };
        // Keep rpcToken role claim synced if Superadmin updated role in Supabase
        if (freshUser.role !== session.user.role || freshUser.sub_role !== session.user.sub_role) {
          activeToken = internals.signToken(
            {
              nip: freshUser.nip,
              nama_lengkap: freshUser.nama,
              nama: freshUser.nama,
              jabatan: freshUser.jabatan,
              status_kepegawaian: freshUser.status_kepegawaian,
              unit_es_ii: freshUser.unitEsIi,
            },
            freshUser.role,
            freshUser.sub_role
          );
        }
      }
    } catch {
      // Fallback to verified NextAuth JWT payload if Supabase is transiently unreachable
    }

    return {
      token: activeToken,
      user: freshUser,
      rememberMe: Boolean(session.rememberMe),
      expires:
        typeof session.expires === "string" && session.expires
          ? session.expires
          : new Date(Date.now() + (session.rememberMe ? 30 * 24 : 12) * 60 * 60 * 1000).toISOString(),
      provider: "next-auth",
    };
  } catch (err) {
    console.warn("[auth-session] Failed to read server session:", err);
    return null;
  }
}
