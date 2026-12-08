import type { DefaultSession } from "next-auth";

export interface SilayakaSessionUser {
  nip: string;
  nama: string;
  jabatan: string;
  status_kepegawaian: string;
  unitEsIi: string;
  role: string;
  sub_role: string | null;
  foto_url: string | null;
  must_change_password?: boolean;
  password_changed_at?: string | null;
}

declare module "next-auth" {
  interface User extends SilayakaSessionUser {
    rpcToken?: string;
    rememberMe?: boolean;
  }

  interface Session {
    user: SilayakaSessionUser & DefaultSession["user"];
    rpcToken: string;
    rememberMe: boolean;
  }
}
