-- ==============================================================================
-- MIGRATION: 20261203000003_atasan_langsung_unit_es_iii.sql
-- Tujuan   : Menambahkan kolom `unit_es_iii` & `unit_es_iii_norm` pada tabel
--            `atasan_langsung` agar pejabat tingkat Bagian / Departemen /
--            Bidang / Subdirektorat dapat dilacak secara presisi selain kolom
--            `prodi` / `unit_es_iv` / `subbagian`.
-- Catatan  : 100% aditif & non-destruktif.
-- ==============================================================================

ALTER TABLE atasan_langsung ADD COLUMN IF NOT EXISTS unit_es_iii      TEXT;
ALTER TABLE atasan_langsung ADD COLUMN IF NOT EXISTS unit_es_iii_norm TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_atasan_langsung_es_iii_norm
  ON atasan_langsung(unit_es_iii_norm) WHERE aktif = TRUE;
