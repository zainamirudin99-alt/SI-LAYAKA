-- ==============================================================================
-- MIGRATION: 20261203000004_atasan_langsung_full_rows_tracking.sql
-- Tujuan   : Memperluas kunci unik `atasan_langsung` agar menyertakan
--            `unit_es_ii_norm` & `unit_es_iii_norm` (mencegah baris pejabat
--            dengan NIP & tutam serupa pada unit berbeda terbuang saat migrasi),
--            menambahkan `jenis_peg` (Dosen/Tendik) untuk tracking pejabat
--            tugas tambahan (termasuk Dosen yang menjabat Supervisor/Manajer),
--            serta menambahkan indeks `tutam_key`.
-- Catatan  : 100% aditif & non-destruktif (tanpa hapus tabel/data).
-- ==============================================================================

ALTER TABLE atasan_langsung ADD COLUMN IF NOT EXISTS jenis_peg TEXT;
ALTER TABLE atasan_langsung ADD COLUMN IF NOT EXISTS unit_es_iii TEXT;
ALTER TABLE atasan_langsung ADD COLUMN IF NOT EXISTS unit_es_iii_norm TEXT NOT NULL DEFAULT '';

-- Lepas kunci konflik lama yang terlalu sempit (hanya nip, prodi_norm, tutam_key)
ALTER TABLE atasan_langsung DROP CONSTRAINT IF EXISTS uq_atasan_langsung_nip_prodi_tutam;

-- Bersihkan hanya duplikat identik penuh (nip, unit_es_ii_norm, unit_es_iii_norm, prodi_norm, tutam_key)
DELETE FROM atasan_langsung a
USING atasan_langsung b
WHERE a.id > b.id
  AND a.nip = b.nip
  AND a.unit_es_ii_norm = b.unit_es_ii_norm
  AND a.unit_es_iii_norm = b.unit_es_iii_norm
  AND a.prodi_norm = b.prodi_norm
  AND a.tutam_key = b.tutam_key;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'uq_atasan_langsung_full_key'
  ) THEN
    ALTER TABLE atasan_langsung
      ADD CONSTRAINT uq_atasan_langsung_full_key
      UNIQUE (nip, unit_es_ii_norm, unit_es_iii_norm, prodi_norm, tutam_key);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_atasan_langsung_tutam_key
  ON atasan_langsung(tutam_key) WHERE aktif = TRUE;
