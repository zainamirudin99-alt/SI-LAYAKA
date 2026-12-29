import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let cachedClient: SupabaseClient | null = null;

export function getKp4Supabase(): SupabaseClient {
  if (cachedClient) return cachedClient;

  const url =
    process.env.SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    process.env.PUBLIC_SUPABASE_URL ||
    "";
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_KEY ||
    "";

  if (!url || !key || !url.startsWith("http")) {
    throw new Error(
      "Konfigurasi SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY belum tersedia di environment server."
    );
  }

  cachedClient = createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      headers: { "x-application-name": "si-layaka-kp4" },
    },
  });

  return cachedClient;
}

export function isMissingTableError(err: unknown): boolean {
  const msg = String((err as { message?: string; code?: string })?.message || "");
  const code = String((err as { code?: string })?.code || "");
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    /relation .* does not exist/i.test(msg) ||
    /could not find the table/i.test(msg)
  );
}

export async function logKp4Activity(
  db: SupabaseClient,
  entry: {
    event_type: string;
    actor_nip?: string | null;
    actor_nama?: string | null;
    actor_role?: string | null;
    target_id?: string | null;
    summary?: string | null;
    details?: Record<string, unknown>;
  }
): Promise<void> {
  try {
    await db.from("kp4_activity_logs").insert({
      event_type: entry.event_type,
      actor_nip: entry.actor_nip || null,
      actor_nama: entry.actor_nama || null,
      actor_role: entry.actor_role || null,
      target_id: entry.target_id || null,
      summary: entry.summary || null,
      details: entry.details || {},
    });
  } catch (err) {
    console.warn("[kp4_activity_logs] non-fatal logging warning:", err);
  }
}

export async function logKp4StatusChange(
  db: SupabaseClient,
  entry: {
    pengajuan_id: string;
    from_status: string | null;
    to_status: string;
    actor_nip: string;
    actor_nama?: string | null;
    actor_role?: string | null;
    catatan?: string | null;
    meta?: Record<string, unknown>;
  }
): Promise<void> {
  try {
    const { error } = await db.from("kp4_status_logs").insert({
      pengajuan_id: entry.pengajuan_id,
      from_status: entry.from_status,
      to_status: entry.to_status,
      actor_nip: entry.actor_nip,
      actor_nama: entry.actor_nama || null,
      actor_role: entry.actor_role || null,
      catatan: entry.catatan || null,
      meta: entry.meta || {},
    });
    if (error) {
      console.warn("[kp4_status_logs] insert warning:", error.message);
    }
  } catch (err) {
    console.warn("[kp4_status_logs] non-fatal logging warning:", err);
  }
}
