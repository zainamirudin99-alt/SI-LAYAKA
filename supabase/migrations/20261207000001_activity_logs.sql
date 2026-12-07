-- ============================================================================
-- MIGRATION: Log Aktivitas Terpusat SI-LAYAKA (Super Admin Only)
-- Tanggal   : 2026-12-07
-- Deskripsi : Menambahkan tabel si_layaka_activity_logs untuk merekam seluruh
--             aktivitas akses menu & pembuatan/perubahan/generate data dari
--             semua akun lintas role (normal, user, admin, super_admin).
--             Non-destruktif; tidak mengubah tabel yang sudah ada.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS si_layaka_activity_logs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actor_nip     TEXT NOT NULL,
  actor_nama    TEXT,
  actor_role    TEXT NOT NULL DEFAULT 'normal',
  actor_unit    TEXT,
  action_type   TEXT NOT NULL DEFAULT 'other',
  menu_key      TEXT NOT NULL DEFAULT 'sistem',
  menu_label    TEXT NOT NULL DEFAULT 'Sistem',
  route_path    TEXT,
  resource_type TEXT,
  resource_id   TEXT,
  summary       TEXT NOT NULL,
  details       JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_silayaka_activity_logs_created_at
  ON si_layaka_activity_logs(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_silayaka_activity_logs_role_created
  ON si_layaka_activity_logs(actor_role, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_silayaka_activity_logs_menu_created
  ON si_layaka_activity_logs(menu_key, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_silayaka_activity_logs_action_created
  ON si_layaka_activity_logs(action_type, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_silayaka_activity_logs_actor_nip
  ON si_layaka_activity_logs(actor_nip, created_at DESC);

ALTER TABLE si_layaka_activity_logs ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'si_layaka_activity_logs'
      AND policyname = 'deny_public_si_layaka_activity_logs'
  ) THEN
    CREATE POLICY "deny_public_si_layaka_activity_logs"
      ON si_layaka_activity_logs FOR ALL TO public USING (false);
  END IF;
END $$;
