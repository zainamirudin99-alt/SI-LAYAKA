import type { SupabaseClient } from "@supabase/supabase-js";

export const LOGIN_REGISTER_SETTING_KEY = "LOGIN_REGISTER_ENABLED";

export interface LoginRegisterSettingState {
  enabled: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
}

/**
 * Parsing nilai boolean pengaturan `LOGIN_REGISTER_ENABLED`.
 * Default selalu `true` agar kompatibel penuh dengan perilaku login eksisting.
 */
export function parseLoginRegisterEnabled(raw: unknown): boolean {
  if (raw === undefined || raw === null || raw === "") return true;
  if (typeof raw === "boolean") return raw;
  const normalized = String(raw).trim().toLowerCase();
  if (
    normalized === "false" ||
    normalized === "0" ||
    normalized === "no" ||
    normalized === "off"
  ) {
    return false;
  }
  if (
    normalized === "true" ||
    normalized === "1" ||
    normalized === "yes" ||
    normalized === "on"
  ) {
    return true;
  }
  return true;
}

export async function getLoginRegisterSetting(
  db: SupabaseClient
): Promise<LoginRegisterSettingState> {
  try {
    const { data, error } = await db
      .from("system_settings")
      .select("value, diubah_oleh, tanggal_diubah")
      .eq("key", LOGIN_REGISTER_SETTING_KEY)
      .maybeSingle();

    if (error || !data) {
      return { enabled: true, updatedAt: null, updatedBy: null };
    }

    return {
      enabled: parseLoginRegisterEnabled(data.value),
      updatedAt: data.tanggal_diubah ? String(data.tanggal_diubah) : null,
      updatedBy: data.diubah_oleh ? String(data.diubah_oleh) : null,
    };
  } catch {
    return { enabled: true, updatedAt: null, updatedBy: null };
  }
}

export async function setLoginRegisterSetting(
  db: SupabaseClient,
  enabled: boolean,
  actorLabel: string
): Promise<LoginRegisterSettingState> {
  const strVal = enabled ? "true" : "false";
  const nowIso = new Date().toISOString();
  const cleanActor = String(actorLabel || "Super Admin").trim().slice(0, 160);

  const { data: existing, error: selErr } = await db
    .from("system_settings")
    .select("key")
    .eq("key", LOGIN_REGISTER_SETTING_KEY)
    .maybeSingle();

  if (selErr) {
    throw selErr;
  }

  if (existing) {
    const { error: updErr } = await db
      .from("system_settings")
      .update({
        value: strVal,
        diubah_oleh: cleanActor,
        tanggal_diubah: nowIso,
      })
      .eq("key", LOGIN_REGISTER_SETTING_KEY);
    if (updErr) throw updErr;
  } else {
    const { error: insErr } = await db.from("system_settings").insert({
      key: LOGIN_REGISTER_SETTING_KEY,
      value: strVal,
      diubah_oleh: cleanActor,
      tanggal_diubah: nowIso,
    });
    if (insErr) throw insErr;
  }

  return {
    enabled,
    updatedAt: nowIso,
    updatedBy: cleanActor,
  };
}
