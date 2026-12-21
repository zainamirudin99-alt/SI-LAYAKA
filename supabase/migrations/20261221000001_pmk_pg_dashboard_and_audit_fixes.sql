-- ============================================================
-- MIGRASI: Perbaikan Audit Usul PMK & PG + Submenu Dashboard Usulan
-- Sifat: ADDITIVE & NON-DESTRUKTIF (aman untuk data eksisting)
-- ============================================================

-- 1. Audit Fix #2: Pastikan kolom verifikasi dokumen ke-8 PMK tersedia
ALTER TABLE usulan_pmk
  ADD COLUMN IF NOT EXISTS file_melamar_cpns_approved BOOLEAN DEFAULT FALSE;

-- 2. Kolom Dashboard Usulan PMK & PG (terpisah dari kolom status verifikasi lama)
ALTER TABLE usulan_pmk
  ADD COLUMN IF NOT EXISTS status_dashboard TEXT DEFAULT 'Diterima DOSDM',
  ADD COLUMN IF NOT EXISTS bulan_usul INTEGER,
  ADD COLUMN IF NOT EXISTS tahun_usul INTEGER,
  ADD COLUMN IF NOT EXISTS sumber_input TEXT DEFAULT 'pengajuan',
  ADD COLUMN IF NOT EXISTS catatan_dashboard TEXT,
  ADD COLUMN IF NOT EXISTS status_dashboard_updated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS status_dashboard_updated_by TEXT;

-- 3. Backfill aman untuk seluruh usulan eksisting tanpa mengubah kolom status lama
UPDATE usulan_pmk
SET
  status_dashboard = COALESCE(NULLIF(TRIM(status_dashboard), ''), 'Diterima DOSDM'),
  sumber_input = COALESCE(NULLIF(TRIM(sumber_input), ''), 'pengajuan'),
  bulan_usul = COALESCE(bulan_usul, EXTRACT(MONTH FROM COALESCE(tanggal_diajukan, NOW()) AT TIME ZONE 'Asia/Jakarta')::INTEGER),
  tahun_usul = COALESCE(tahun_usul, EXTRACT(YEAR FROM COALESCE(tanggal_diajukan, NOW()) AT TIME ZONE 'Asia/Jakarta')::INTEGER)
WHERE
  status_dashboard IS NULL
  OR TRIM(status_dashboard) = ''
  OR sumber_input IS NULL
  OR TRIM(sumber_input) = ''
  OR bulan_usul IS NULL
  OR tahun_usul IS NULL;

-- 4. Index performa untuk filter & sort Dashboard Usulan PMK & PG
CREATE INDEX IF NOT EXISTS idx_usulan_pmk_status_dashboard ON usulan_pmk(status_dashboard);
CREATE INDEX IF NOT EXISTS idx_usulan_pmk_jenis_usulan     ON usulan_pmk(jenis_usulan);
CREATE INDEX IF NOT EXISTS idx_usulan_pmk_periode_usul     ON usulan_pmk(tahun_usul DESC, bulan_usul DESC);
CREATE INDEX IF NOT EXISTS idx_usulan_pmk_sumber_input     ON usulan_pmk(sumber_input);

-- 5. Pastikan RLS tetap aktif dan policy deny_public terjaga
ALTER TABLE usulan_pmk ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'usulan_pmk' AND policyname = 'deny_public_usulan_pmk'
  ) THEN
    CREATE POLICY "deny_public_usulan_pmk" ON usulan_pmk FOR ALL TO public USING (false);
  END IF;
END $$;
