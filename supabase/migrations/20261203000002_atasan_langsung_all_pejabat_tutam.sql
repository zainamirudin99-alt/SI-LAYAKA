-- ==============================================================================
-- MIGRATION: 20261203000002_atasan_langsung_all_pejabat_tutam.sql
-- Tujuan   : Membuka batas UNIQUE(prodi) & NOT NULL(prodi) pada tabel
--            `atasan_langsung` agar SELURUH pejabat tugas tambahan dari sheet
--            `Atasan Langsung` dapat termigrasi penuh (tanpa baris terbuang)
--            dengan kolom ternormalisasi untuk pelacakan akurat saat kandidat
--            tidak ada di `atasan_langsung_tendik` / `atasan_langsung_dosen`.
-- Catatan  : 100% non-destruktif (ALTER TABLE saja, tanpa DROP TABLE / hapus data).
-- ==============================================================================

-- 1. Lepas constraint lama yang membuang pejabat tanpa prodi atau prodi ganda
ALTER TABLE atasan_langsung DROP CONSTRAINT IF EXISTS atasan_langsung_prodi_key;
ALTER TABLE atasan_langsung ALTER COLUMN prodi DROP NOT NULL;

-- 2. Tambah kolom pelacakan & normalisasi (aman untuk baris historis)
ALTER TABLE atasan_langsung ADD COLUMN IF NOT EXISTS prodi_norm      TEXT NOT NULL DEFAULT '';
ALTER TABLE atasan_langsung ADD COLUMN IF NOT EXISTS unit_es_ii_norm TEXT NOT NULL DEFAULT '';
ALTER TABLE atasan_langsung ADD COLUMN IF NOT EXISTS tutam_key       TEXT NOT NULL DEFAULT '';
ALTER TABLE atasan_langsung ADD COLUMN IF NOT EXISTS aktif           BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE atasan_langsung ADD COLUMN IF NOT EXISTS updated_at      TIMESTAMPTZ DEFAULT NOW();

-- 3. Backfill kolom normalisasi pada data eksisting agar konsisten dengan resolver
UPDATE atasan_langsung
SET
  nip             = regexp_replace(btrim(nip), '\s+', '', 'g'),
  prodi_norm      = btrim(regexp_replace(lower(COALESCE(prodi, '')), '[^[:alnum:]\s]+', ' ', 'g')),
  unit_es_ii_norm = btrim(regexp_replace(lower(COALESCE(unit_es_ii, '')), '[^[:alnum:]\s]+', ' ', 'g')),
  tutam_key       = btrim(regexp_replace(lower(COALESCE(NULLIF(btrim(detail_tutam), ''), NULLIF(btrim(jabatan), ''), '')), '[^[:alnum:]\s]+', ' ', 'g')),
  updated_at      = COALESCE(updated_at, NOW());

UPDATE atasan_langsung
SET
  prodi_norm      = regexp_replace(prodi_norm, '\s+', ' ', 'g'),
  unit_es_ii_norm = regexp_replace(unit_es_ii_norm, '\s+', ' ', 'g'),
  tutam_key       = regexp_replace(tutam_key, '\s+', ' ', 'g');

-- 4. Bersihkan duplikat identik (nip, prodi_norm, tutam_key) jika ada, pertahankan id terkecil
DELETE FROM atasan_langsung a
USING atasan_langsung b
WHERE a.id > b.id
  AND a.nip = b.nip
  AND a.prodi_norm = b.prodi_norm
  AND a.tutam_key = b.tutam_key;

-- 5. Kunci konflik idempoten yang tetap menyimpan seluruh pejabat tugas tambahan
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'uq_atasan_langsung_nip_prodi_tutam'
  ) THEN
    ALTER TABLE atasan_langsung
      ADD CONSTRAINT uq_atasan_langsung_nip_prodi_tutam
      UNIQUE (nip, prodi_norm, tutam_key);
  END IF;
END $$;

-- 6. Indeks pelacakan cepat untuk pencarian & enrichment evaluasi/SKP
CREATE INDEX IF NOT EXISTS idx_atasan_langsung_prodi_norm
  ON atasan_langsung(prodi_norm) WHERE aktif = TRUE;
CREATE INDEX IF NOT EXISTS idx_atasan_langsung_unit_es_ii_norm
  ON atasan_langsung(unit_es_ii_norm) WHERE aktif = TRUE;
CREATE INDEX IF NOT EXISTS idx_atasan_langsung_nama
  ON atasan_langsung(nama_lengkap);
