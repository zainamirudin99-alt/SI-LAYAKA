-- ============================================================================
-- MIGRATION: Status Perubahan Password & Pengecualian Akses Mandiri Kontrak
-- Tanggal   : 2026-12-08
-- Deskripsi :
--   1. Tabel `user_password_status`: menyimpan hash password aman (scrypt,
--      TIDAK PERNAH plaintext), flag `must_change_password`, serta timestamp
--      `password_changed_at` dan metadata reset password oleh Super Admin.
--   2. Tabel `akses_kontrak_mandiri_override`: menyimpan pengecualian akses
--      mandiri kontrak per individu (`grant` / `revoke`) dengan prioritas
--      lebih tinggi daripada pengaturan akses kategori.
--   Non-destruktif; tidak mengubah atau menghapus tabel/kolom yang sudah ada.
-- ============================================================================

-- 1. TABEL STATUS PERUBAHAN PASSWORD PENGGUNA
CREATE TABLE IF NOT EXISTS user_password_status (
  nip                  TEXT PRIMARY KEY,
  password_hash        TEXT,
  must_change_password BOOLEAN NOT NULL DEFAULT TRUE,
  password_changed_at  TIMESTAMPTZ,
  password_changed_by  TEXT,
  reset_at             TIMESTAMPTZ,
  reset_by             TEXT,
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_password_status_must_change
  ON user_password_status(must_change_password, password_changed_at DESC);

CREATE INDEX IF NOT EXISTS idx_user_password_status_changed_at
  ON user_password_status(password_changed_at DESC NULLS LAST);

ALTER TABLE user_password_status ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'user_password_status'
      AND policyname = 'deny_public_user_password_status'
  ) THEN
    CREATE POLICY "deny_public_user_password_status"
      ON user_password_status FOR ALL TO public USING (false);
  END IF;
END $$;

-- Backfill aman (idempotent) dari system_settings USER_PASSWORD_HASH:<nip> yang sudah ada
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'system_settings'
  ) THEN
    INSERT INTO user_password_status (
      nip,
      password_hash,
      must_change_password,
      password_changed_at,
      password_changed_by,
      updated_at
    )
    SELECT
      TRIM(SUBSTRING(key FROM LENGTH('USER_PASSWORD_HASH:') + 1)) AS nip,
      CASE
        WHEN value LIKE '{%' THEN NULLIF(TRIM(COALESCE((value::jsonb)->>'hash', (value::jsonb)->>'password_hash', '')), '')
        ELSE NULLIF(TRIM(value), '')
      END AS password_hash,
      FALSE AS must_change_password,
      COALESCE(
        CASE
          WHEN value LIKE '{%' AND COALESCE((value::jsonb)->>'password_changed_at', (value::jsonb)->>'updated_at', '') <> ''
          THEN COALESCE((value::jsonb)->>'password_changed_at', (value::jsonb)->>'updated_at')::timestamptz
          ELSE NULL
        END,
        tanggal_diubah,
        NOW()
      ) AS password_changed_at,
      COALESCE(diubah_oleh, TRIM(SUBSTRING(key FROM LENGTH('USER_PASSWORD_HASH:') + 1))) AS password_changed_by,
      COALESCE(tanggal_diubah, NOW()) AS updated_at
    FROM system_settings
    WHERE key LIKE 'USER_PASSWORD_HASH:%'
      AND TRIM(SUBSTRING(key FROM LENGTH('USER_PASSWORD_HASH:') + 1)) <> ''
      AND value IS NOT NULL
      AND TRIM(value) <> ''
    ON CONFLICT (nip) DO NOTHING;
  END IF;
EXCEPTION WHEN OTHERS THEN
  -- Non-fatal: abaikan jika ada entri legacy non-JSON yang tidak valid
  NULL;
END $$;

-- 2. TABEL PENGECUALIAN AKSES MANDIRI KONTRAK PER INDIVIDU (OVERRIDE)
CREATE TABLE IF NOT EXISTS akses_kontrak_mandiri_override (
  nip                TEXT PRIMARY KEY,
  nama               TEXT,
  unit_es_ii         TEXT,
  jenis_peg          TEXT,
  status_kepegawaian TEXT,
  override_mode      TEXT NOT NULL CHECK (override_mode IN ('grant', 'revoke')),
  alasan             TEXT,
  diubah_oleh        TEXT NOT NULL,
  tanggal_diubah     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_akses_kontrak_override_mode
  ON akses_kontrak_mandiri_override(override_mode, tanggal_diubah DESC);

ALTER TABLE akses_kontrak_mandiri_override ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'akses_kontrak_mandiri_override'
      AND policyname = 'deny_public_akses_kontrak_mandiri_override'
  ) THEN
    CREATE POLICY "deny_public_akses_kontrak_mandiri_override"
      ON akses_kontrak_mandiri_override FOR ALL TO public USING (false);
  END IF;
END $$;
