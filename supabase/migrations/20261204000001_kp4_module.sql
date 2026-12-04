-- ============================================================================
-- MIGRATION: Modul KP4 SI-LAYAKA (Non-Destruktif & Terisolasi)
-- Tanggal   : 2026-12-04
-- Deskripsi : Menambahkan tabel khusus fitur KP4 beserta index, constraint,
--             Row Level Security (RLS), dan bucket private kp4-dokumen.
--             TIDAK mengubah tabel data_utama, atasan_langsung*, usulan_kontrak,
--             user_roles, atau tabel fitur lama lainnya.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Pengaturan Akses Menu KP4 (Role User & Akun Normal)
CREATE TABLE IF NOT EXISTS kp4_access_settings (
  role_key        TEXT PRIMARY KEY CHECK (role_key IN ('user', 'normal')),
  enabled         BOOLEAN NOT NULL DEFAULT FALSE,
  updated_by_nip  TEXT,
  updated_by_nama TEXT,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO kp4_access_settings (role_key, enabled)
VALUES
  ('user', FALSE),
  ('normal', FALSE)
ON CONFLICT (role_key) DO NOTHING;

-- 2. Konfigurasi Template Dokumen KP4 (PNS vs Pegawai Tetap Undip)
CREATE TABLE IF NOT EXISTS kp4_templates (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kategori        TEXT NOT NULL CHECK (kategori IN ('PNS', 'PTU')),
  nama            TEXT NOT NULL,
  tipe            TEXT NOT NULL DEFAULT 'builtin' CHECK (tipe IN ('builtin', 'docx', 'gdocs')),
  file_id         TEXT,
  storage_path    TEXT,
  placeholders    JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_active       BOOLEAN NOT NULL DEFAULT FALSE,
  updated_by_nip  TEXT,
  updated_by_nama TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_kp4_templates_kategori_active
  ON kp4_templates(kategori, is_active);

INSERT INTO kp4_templates (id, kategori, nama, tipe, placeholders, is_active)
VALUES
  (
    '00000000-0000-4000-8000-000000000001',
    'PNS',
    'Template Resmi KP4 PNS (Bawaan Sistem)',
    'builtin',
    '["nama_lengkap","nip","nik","tmp_lhr","tgl_lhr","jns_kel","agama","status_menikah","pangkat","golongan","jabatan","unit_es_ii","alamat","gaji_pokok","instansi","pasangan","anak","ttd_pengusul","ttd_atasan"]'::jsonb,
    TRUE
  ),
  (
    '00000000-0000-4000-8000-000000000002',
    'PTU',
    'Template Resmi KP4 Pegawai Tetap Undip (Bawaan Sistem)',
    'builtin',
    '["nama_lengkap","nip","nik","tmp_lhr","tgl_lhr","jns_kel","agama","status_menikah","pangkat","golongan","jabatan","unit_es_ii","alamat","gaji_pokok","instansi","pasangan","anak","ttd_pengusul","ttd_atasan"]'::jsonb,
    TRUE
  )
ON CONFLICT (id) DO NOTHING;

-- 3. Data Utama Pengajuan KP4
CREATE TABLE IF NOT EXISTS kp4_pengajuan (
  id                            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tahun                         INTEGER NOT NULL CHECK (tahun >= 2020 AND tahun <= 2100),
  nip                           TEXT NOT NULL,
  nama_lengkap                  TEXT NOT NULL,
  jns_kel                       TEXT,
  jenis_peg                     TEXT,
  status_kepegawaian            TEXT,
  kategori_template             TEXT NOT NULL CHECK (kategori_template IN ('PNS', 'PTU')),
  pangkat                       TEXT,
  golongan                      TEXT,
  jabatan                       TEXT,
  unit_es_ii                    TEXT,
  unit_es_iii                   TEXT,
  unit_es_iv                    TEXT,
  prodi                         TEXT,

  -- Formulir Tahap 1: Link Google Drive & Pertanyaan Prasyarat
  link_kp4_lama                 TEXT NOT NULL,
  perempuan_tanggung_suami_ortu BOOLEAN,
  link_cortex_pajak             TEXT,
  ada_perubahan_data            BOOLEAN NOT NULL DEFAULT FALSE,
  dokumen_pendukung             JSONB NOT NULL DEFAULT '{}'::jsonb,

  -- Formulir Tahap 2: Data Tambahan (hanya placeholder yang belum ada di data_utama)
  data_tambahan                 JSONB NOT NULL DEFAULT '{}'::jsonb,
  template_id                   UUID REFERENCES kp4_templates(id) ON DELETE SET NULL,
  template_nama                 TEXT,
  template_tipe                 TEXT,

  -- Penentuan Atasan & Penandatangan (Strict Unit Kerja)
  atasan_nip                    TEXT,
  atasan_nama                   TEXT,
  atasan_jabatan                TEXT,
  atasan_unit                   TEXT,
  atasan_level                  TEXT,
  atasan_source                 TEXT,
  atasan_resolution_meta        JSONB NOT NULL DEFAULT '{}'::jsonb,

  -- Alur Status Terstruktur (7 Status)
  status                        TEXT NOT NULL DEFAULT 'draft'
                                CHECK (status IN (
                                  'draft',
                                  'menunggu_ttd_pengusul',
                                  'menunggu_review_atasan',
                                  'dikembalikan_perbaikan',
                                  'menunggu_ttd_atasan',
                                  'disetujui',
                                  'selesai'
                                )),
  catatan_perbaikan             TEXT,
  submitted_at                  TIMESTAMPTZ,
  approved_at                   TIMESTAMPTZ,
  completed_at                  TIMESTAMPTZ,

  -- Metadata Hasil Generate Dokumen
  dokumen_filename_base         TEXT,
  dokumen_docx_path             TEXT,
  dokumen_pdf_path              TEXT,
  dokumen_gdocs_url             TEXT,
  dokumen_gdocs_id              TEXT,
  dokumen_sha256                TEXT,
  dokumen_generated_at          TIMESTAMPTZ,

  created_at                    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_kp4_pengajuan_nip_tahun
  ON kp4_pengajuan(nip, tahun DESC);
CREATE INDEX IF NOT EXISTS idx_kp4_pengajuan_atasan_status
  ON kp4_pengajuan(atasan_nip, status);
CREATE INDEX IF NOT EXISTS idx_kp4_pengajuan_tahun_unit
  ON kp4_pengajuan(tahun, unit_es_ii);
CREATE INDEX IF NOT EXISTS idx_kp4_pengajuan_status
  ON kp4_pengajuan(status);
CREATE INDEX IF NOT EXISTS idx_kp4_pengajuan_created_at
  ON kp4_pengajuan(created_at DESC);

-- 4. Rekaman Tanda Tangan Digital (Immutable per Event + Hash SHA-256)
CREATE TABLE IF NOT EXISTS kp4_signatures (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  pengajuan_id        UUID NOT NULL REFERENCES kp4_pengajuan(id) ON DELETE CASCADE,
  signer_role         TEXT NOT NULL CHECK (signer_role IN ('pengusul', 'atasan')),
  signer_nip          TEXT NOT NULL,
  signer_nama         TEXT NOT NULL,
  signer_jabatan      TEXT,
  signature_data_url  TEXT NOT NULL,
  ink_color           TEXT NOT NULL DEFAULT '#111827',
  stroke_width        NUMERIC(3,1) NOT NULL DEFAULT 2.5,
  signature_hash      TEXT NOT NULL,
  is_active           BOOLEAN NOT NULL DEFAULT TRUE,
  signed_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_kp4_signatures_pengajuan_role
  ON kp4_signatures(pengajuan_id, signer_role, is_active);

-- 5. Riwayat Perubahan Status Pengajuan KP4 (Audit Trail Wajib)
CREATE TABLE IF NOT EXISTS kp4_status_logs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  pengajuan_id  UUID NOT NULL REFERENCES kp4_pengajuan(id) ON DELETE CASCADE,
  from_status   TEXT,
  to_status     TEXT NOT NULL,
  actor_nip     TEXT NOT NULL,
  actor_nama    TEXT,
  actor_role    TEXT,
  catatan       TEXT,
  meta          JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_kp4_status_logs_pengajuan
  ON kp4_status_logs(pengajuan_id, created_at DESC);

-- 6. Riwayat Aktivitas & Audit Sistem KP4
CREATE TABLE IF NOT EXISTS kp4_activity_logs (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type  TEXT NOT NULL,
  actor_nip   TEXT,
  actor_nama  TEXT,
  actor_role  TEXT,
  target_id   TEXT,
  summary     TEXT,
  details     JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_kp4_activity_logs_event
  ON kp4_activity_logs(event_type, created_at DESC);

-- 7. Row Level Security (RLS) — Tolak akses publik/anonim langsung; semua akses
--    diverifikasi melalui Next.js server-side API (NextAuth JWT + service_role).
ALTER TABLE kp4_access_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE kp4_templates       ENABLE ROW LEVEL SECURITY;
ALTER TABLE kp4_pengajuan       ENABLE ROW LEVEL SECURITY;
ALTER TABLE kp4_signatures      ENABLE ROW LEVEL SECURITY;
ALTER TABLE kp4_status_logs     ENABLE ROW LEVEL SECURITY;
ALTER TABLE kp4_activity_logs   ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename='kp4_access_settings' AND policyname='deny_public_kp4_access_settings') THEN
    CREATE POLICY "deny_public_kp4_access_settings" ON kp4_access_settings FOR ALL TO public USING (false);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename='kp4_templates' AND policyname='deny_public_kp4_templates') THEN
    CREATE POLICY "deny_public_kp4_templates" ON kp4_templates FOR ALL TO public USING (false);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename='kp4_pengajuan' AND policyname='deny_public_kp4_pengajuan') THEN
    CREATE POLICY "deny_public_kp4_pengajuan" ON kp4_pengajuan FOR ALL TO public USING (false);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename='kp4_signatures' AND policyname='deny_public_kp4_signatures') THEN
    CREATE POLICY "deny_public_kp4_signatures" ON kp4_signatures FOR ALL TO public USING (false);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename='kp4_status_logs' AND policyname='deny_public_kp4_status_logs') THEN
    CREATE POLICY "deny_public_kp4_status_logs" ON kp4_status_logs FOR ALL TO public USING (false);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename='kp4_activity_logs' AND policyname='deny_public_kp4_activity_logs') THEN
    CREATE POLICY "deny_public_kp4_activity_logs" ON kp4_activity_logs FOR ALL TO public USING (false);
  END IF;
END $$;

-- 8. Storage Bucket Private untuk Template DOCX & Dokumen KP4 Ter-generate
INSERT INTO storage.buckets (id, name, public)
VALUES ('kp4-dokumen', 'kp4-dokumen', FALSE)
ON CONFLICT (id) DO NOTHING;
