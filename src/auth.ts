import NextAuth, { CredentialsSignin } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import type { SilayakaSessionUser } from "@/types/next-auth";
import { AUTH_ERROR_MESSAGES, mapLoginErrorToCode } from "@/lib/auth-errors";
import rpcHandler from "@/server/legacy-api/rpc.js";

export { AUTH_ERROR_MESSAGES };

const DEFAULT_SESSION_TTL_SEC = 12 * 60 * 60; // 12 hours when Remember Me is unchecked
const REMEMBER_ME_TTL_SEC = 30 * 24 * 60 * 60; // 30 days when Remember Me is checked

class SilayakaAuthError extends CredentialsSignin {
  constructor(code: string) {
    super();
    this.code = code;
  }
}

interface RpcInternals {
  authenticate: (
    nip: string,
    password: string
  ) => Promise<{
    success: boolean;
    message?: string;
    token?: string;
    user?: Partial<SilayakaSessionUser>;
  }>;
  validateToken: (token: string) => Promise<{
    valid: boolean;
    message?: string;
    user?: Partial<SilayakaSessionUser>;
  }>;
  signToken: (
    employee: Record<string, unknown>,
    role: string,
    subRole: string | null
  ) => string;
  verifyToken: (token: string) => { exp?: number; nip?: string };
}

function getRpcInternals(): RpcInternals {
  return (rpcHandler as unknown as { _internals: RpcInternals })._internals;
}

function normalizeUser(raw: Partial<SilayakaSessionUser> | undefined): SilayakaSessionUser {
  return {
    nip: String(raw?.nip || ""),
    nama: String(raw?.nama || ""),
    jabatan: String(raw?.jabatan || ""),
    status_kepegawaian: String(raw?.status_kepegawaian || ""),
    unitEsIi: String(raw?.unitEsIi || ""),
    role: String(raw?.role || "normal"),
    sub_role: raw?.sub_role ?? null,
    foto_url: raw?.foto_url ?? null,
    must_change_password:
      typeof raw?.must_change_password === "boolean" ? raw.must_change_password : undefined,
    password_changed_at: raw?.password_changed_at ?? null,
  };
}

function resolveAuthSecret(): string {
  const configured =
    process.env.AUTH_SECRET ||
    process.env.NEXTAUTH_SECRET ||
    process.env.JWT_SECRET ||
    "";
  if (configured) return configured;

  const isProdRuntime =
    process.env.NODE_ENV === "production" &&
    process.env.NEXT_PHASE !== "phase-production-build" &&
    !String(process.env.npm_lifecycle_event || "").includes("build");
  if (isProdRuntime) {
    throw new Error(
      "Konfigurasi server tidak lengkap: AUTH_SECRET, NEXTAUTH_SECRET, atau JWT_SECRET wajib diset di environment produksi."
    );
  }
  return "simpeg-secret-change-me-in-env";
}

export const authSecret = resolveAuthSecret();

export const { handlers, auth, signIn, signOut } = NextAuth({
  trustHost: true,
  secret: authSecret,
  session: {
    strategy: "jwt",
    maxAge: REMEMBER_ME_TTL_SEC,
    updateAge: 60 * 60,
  },
  cookies: {
    sessionToken: {
      options: {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
      },
    },
  },
  pages: {
    signIn: "/",
    error: "/",
  },
  providers: [
    Credentials({
      id: "silayaka-credentials",
      name: "SI-LAYAKA Supabase Credentials",
      credentials: {
        nip: { label: "NIP", type: "text" },
        password: { label: "Password", type: "password" },
        rememberMe: { label: "Ingat Saya", type: "text" },
        rpcToken: { label: "RPC Token", type: "text" },
      },
      async authorize(credentials) {
        const internals = getRpcInternals();
        const rememberMe =
          credentials?.rememberMe === "true" || credentials?.rememberMe === true;
        const handoffToken = String(credentials?.rpcToken || "").trim();

        // Flow A: Post-register verified JWT handoff into encrypted NextAuth HttpOnly session
        if (handoffToken) {
          const check = await internals.validateToken(handoffToken);
          if (!check || !check.valid || !check.user?.nip) {
            throw new SilayakaAuthError("INVALID_TOKEN");
          }
          const user = normalizeUser(check.user);
          return {
            id: user.nip,
            name: user.nama,
            ...user,
            rpcToken: handoffToken,
            rememberMe,
          };
        }

        // Flow B: Standard NIP + Password login verified directly against Supabase (data_utama + user_roles)
        const nip = String(credentials?.nip || "").trim();
        const password = String(credentials?.password || "").trim();
        if (!nip || !password) {
          throw new SilayakaAuthError("MISSING_FIELDS");
        }

        const loginRes = await internals.authenticate(nip, password);
        if (!loginRes || !loginRes.success || !loginRes.token || !loginRes.user?.nip) {
          throw new SilayakaAuthError(mapLoginErrorToCode(loginRes?.message || ""));
        }

        const user = normalizeUser(loginRes.user);
        return {
          id: user.nip,
          name: user.nama,
          ...user,
          rpcToken: loginRes.token,
          rememberMe,
        };
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      const nowSec = Math.floor(Date.now() / 1000);

      if (user) {
        const u = user as unknown as SilayakaSessionUser & {
          rpcToken: string;
          rememberMe?: boolean;
        };
        const rememberMe = Boolean(u.rememberMe);
        token.nip = u.nip;
        token.nama = u.nama;
        token.jabatan = u.jabatan;
        token.status_kepegawaian = u.status_kepegawaian;
        token.unitEsIi = u.unitEsIi;
        token.role = u.role;
        token.sub_role = u.sub_role;
        token.foto_url = u.foto_url;
        token.must_change_password = u.must_change_password;
        token.password_changed_at = u.password_changed_at ?? null;
        token.rpcToken = u.rpcToken;
        token.rememberMe = rememberMe;
        token.absExp = nowSec + (rememberMe ? REMEMBER_ME_TTL_SEC : DEFAULT_SESSION_TTL_SEC);
        return token;
      }

      // Enforce per-session Remember-Me expiration
      const absExp = typeof token.absExp === "number" ? token.absExp : 0;
      if (absExp > 0 && nowSec > absExp) {
        return null;
      }

      // Auto-renew inner SI-LAYAKA RPC JWT when within 60 minutes of expiring
      const currentRpcToken = typeof token.rpcToken === "string" ? token.rpcToken : "";
      if (token.nip && currentRpcToken) {
        try {
          const internals = getRpcInternals();
          let needsRefresh = false;
          try {
            const decoded = internals.verifyToken(currentRpcToken);
            if (!decoded?.exp || decoded.exp - nowSec < 3600) {
              needsRefresh = true;
            }
          } catch {
            needsRefresh = true;
          }

          if (needsRefresh) {
            token.rpcToken = internals.signToken(
              {
                nip: String(token.nip),
                nama_lengkap: String(token.nama || ""),
                nama: String(token.nama || ""),
                jabatan: String(token.jabatan || ""),
                status_kepegawaian: String(token.status_kepegawaian || ""),
                unit_es_ii: String(token.unitEsIi || ""),
              },
              String(token.role || "normal"),
              (token.sub_role as string | null) ?? null
            );
          }
        } catch {
          // Keep existing token if refresh fails transiently
        }
      }

      return token;
    },
    async session({ session, token }) {
      if (!token || !token.nip) {
        return session;
      }
      session.user = {
        ...session.user,
        nip: String(token.nip),
        nama: String(token.nama || ""),
        name: String(token.nama || ""),
        jabatan: String(token.jabatan || ""),
        status_kepegawaian: String(token.status_kepegawaian || ""),
        unitEsIi: String(token.unitEsIi || ""),
        role: String(token.role || "normal"),
        sub_role: (token.sub_role as string | null) ?? null,
        foto_url: (token.foto_url as string | null) ?? null,
        must_change_password:
          typeof token.must_change_password === "boolean"
            ? token.must_change_password
            : undefined,
        password_changed_at: (token.password_changed_at as string | null) ?? null,
      };
      session.rpcToken = String(token.rpcToken || "");
      session.rememberMe = Boolean(token.rememberMe);
      return session;
    },
  },
});
