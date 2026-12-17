-- ============================================================
-- Migrasi Terbatas: Pengalihan Atasan Langsung Dosen Fakultas Kedokteran
-- ke Wakil Dekan II Fakultas Kedokteran (Khusus Dosen FK & Belum Divalidasi)
--
-- CAKUPAN KETAT (ZERO SIDE-EFFECT KE UNIT/ALUR LAIN):
--   1. HANYA unit_es_ii = 'Fakultas Kedokteran' (cocok eksak, bukan parsial)
--   2. HANYA jenis pegawai = 'Dosen' (Kontrak Dosen; Tendik FK TIDAK diubah)
--   3. Untuk usulan berjalan di `usulan_kontrak`:
--      - HANYA status IN ('Diajukan', 'submitted_to_atasan', 'under_atasan_review')
--      - HANYA evaluasi_skor IS NULL dan perjanjian_dibuat = FALSE
--      - Status 'koreksi_atasan', 'perlu_perbaikan', dan seluruh usulan yang
--        sudah dinilai/divalidasi TETAP pada atasan langsung sebelumnya
--   4. Untuk Dosen FK yang BELUM mengusul:
--      - Mengaktifkan key `KONTRAK_ATASAN_DOSEN_UNIT_OVERRIDE` di `system_settings`
--      - Data Wakil Dekan II FK dibaca langsung dari tabel `atasan_langsung`
-- ============================================================

-- ============================================================
-- LANGKAH 1 (OPSIONAL — PREVIEW READ-ONLY DI SUPABASE SQL EDITOR)
-- Jalankan 2 query SELECT di bawah terlebih dahulu untuk memastikan
-- kandidat Wakil Dekan II FK & daftar baris target sudah 100% tepat.
-- ============================================================
/*
-- 1A. Cek profil Wakil Dekan II / Wakil Dekan Sumber Daya FK di tabel `atasan_langsung`
SELECT id, nip, nama_lengkap, jabatan, unit_es_ii, unit_es_ii_norm, detail_tutam, tutam_key, aktif
FROM atasan_langsung
WHERE LOWER(TRIM(COALESCE(NULLIF(unit_es_ii_norm, ''), unit_es_ii, ''))) = 'fakultas kedokteran'
  AND COALESCE(aktif, TRUE) = TRUE
  AND LOWER(COALESCE(jabatan, '') || ' ' || COALESCE(detail_tutam, '') || ' ' || COALESCE(tutam_key, ''))
      ~ '(^|[^a-z0-9])(wakil[[:space:]]+dekan[[:space:]]+(ii|2|sumber[[:space:]]*daya|bidang[[:space:]]+(keuangan[[:space:]]+dan[[:space:]]+)?sumber[[:space:]]*daya|keuangan[[:space:]]+dan[[:space:]]+sumber[[:space:]]*daya)|wadek[[:space:]]+(ii|2)|wd[[:space:]]+(ii|2))([^a-z0-9]|$)';

-- 1B. Preview usulan Dosen FK yang AKAN dipindah (belum divalidasi & bukan koreksi)
SELECT u.id, u.nip, u.nama, u.unit, u.layanan, u.status, u.evaluasi_skor, u.atasan_nip, u.atasan_nama, u.tahun
FROM usulan_kontrak u
WHERE LOWER(TRIM(COALESCE(u.unit, ''))) = 'fakultas kedokteran'
  AND COALESCE(u.layanan, '') <> 'Kontrak Tendik'
  AND (
    u.layanan = 'Kontrak Dosen'
    OR (
      COALESCE(u.form_data->>'jenis_pegawai', '') ~* '(^|[^a-z])dosen([^a-z]|$)'
      AND COALESCE(u.form_data->>'jenis_pegawai', '') !~* 'non[[:space:]-]*dosen'
    )
    OR EXISTS (
      SELECT 1 FROM data_utama d
      WHERE TRIM(d.nip) = TRIM(u.nip)
        AND COALESCE(d.jenis_peg, '') ~* '(^|[^a-z])dosen([^a-z]|$)'
        AND COALESCE(d.jenis_peg, '') !~* 'non[[:space:]-]*dosen'
    )
  )
  AND u.status IN ('Diajukan', 'submitted_to_atasan', 'under_atasan_review')
  AND u.evaluasi_skor IS NULL
  AND COALESCE(u.perjanjian_dibuat, FALSE) = FALSE
  AND COALESCE(u.tahun, '') NOT LIKE '%_arsip_%'
ORDER BY u.tanggal_diajukan DESC;
*/

-- ============================================================
-- LANGKAH 2: EKSEKUSI ATOMIK (AMAN & IDEMPOTEN)
-- ============================================================
DO $$
DECLARE
  v_wadek_count  INTEGER := 0;
  v_wadek_nip    TEXT := '';
  v_wadek_nama   TEXT := '';
  v_wadek_tutam  TEXT := '';
  v_setting_json TEXT := '';
  v_updated_rows INTEGER := 0;
BEGIN
  -- 1. Cari tepat 1 pejabat aktif Wakil Dekan II / Wakil Dekan Sumber Daya FK di tabel `atasan_langsung`
  WITH matched AS (
    SELECT DISTINCT ON (TRIM(nip))
      TRIM(nip) AS nip,
      TRIM(COALESCE(nama_lengkap, TRIM(nip))) AS nama_lengkap,
      TRIM(COALESCE(NULLIF(detail_tutam, ''), NULLIF(jabatan, ''), 'Wakil Dekan II Fakultas Kedokteran')) AS tutam_label
    FROM atasan_langsung
    WHERE LOWER(TRIM(COALESCE(NULLIF(unit_es_ii_norm, ''), unit_es_ii, ''))) = 'fakultas kedokteran'
      AND COALESCE(aktif, TRUE) = TRUE
      AND TRIM(COALESCE(nip, '')) <> ''
      AND LOWER(COALESCE(jabatan, '') || ' ' || COALESCE(detail_tutam, '') || ' ' || COALESCE(tutam_key, ''))
          ~ '(^|[^a-z0-9])(wakil[[:space:]]+dekan[[:space:]]+(ii|2|sumber[[:space:]]*daya|bidang[[:space:]]+(keuangan[[:space:]]+dan[[:space:]]+)?sumber[[:space:]]*daya|keuangan[[:space:]]+dan[[:space:]]+sumber[[:space:]]*daya)|wadek[[:space:]]+(ii|2)|wd[[:space:]]+(ii|2))([^a-z0-9]|$)'
      AND LOWER(COALESCE(jabatan, '') || ' ' || COALESCE(detail_tutam, ''))
          !~ '(^|[^a-z])(supervisor|manajer|manager)([^a-z]|$)'
    ORDER BY TRIM(nip), id ASC
  )
  SELECT COUNT(*), MIN(nip), MIN(nama_lengkap), MIN(tutam_label)
    INTO v_wadek_count, v_wadek_nip, v_wadek_nama, v_wadek_tutam
  FROM matched;

  IF v_wadek_count <> 1 OR COALESCE(v_wadek_nip, '') = '' THEN
    RAISE EXCEPTION
      'Migrasi dibatalkan secara aman: ditemukan % kandidat Wakil Dekan II Fakultas Kedokteran di tabel atasan_langsung (wajib tepat 1). Periksa baris Wakil Dekan II FK terlebih dahulu menggunakan Query 1A.',
      v_wadek_count;
  END IF;

  -- 2. Aktifkan konfigurasi auto-detect khusus Dosen Fakultas Kedokteran -> Wakil Dekan II FK di `system_settings`
  v_setting_json := jsonb_build_array(
    jsonb_build_object(
      'unit_es_ii', 'Fakultas Kedokteran',
      'jenis_pegawai', 'Dosen',
      'atasan_nip', v_wadek_nip,
      'atasan_role_patterns', jsonb_build_array(
        'wakil dekan ii',
        'wakil dekan 2',
        'wadek ii',
        'wadek 2',
        'wd ii',
        'wd 2',
        'wakil dekan sumber daya',
        'wakil dekan sumberdaya',
        'wakil dekan bidang sumber daya',
        'wakil dekan bidang sumberdaya',
        'wakil dekan bidang keuangan dan sumber daya',
        'wakil dekan keuangan dan sumber daya'
      ),
      'aktif', TRUE
    )
  )::TEXT;

  INSERT INTO system_settings (key, value, diubah_oleh, tanggal_diubah)
  VALUES ('KONTRAK_ATASAN_DOSEN_UNIT_OVERRIDE', v_setting_json, 'migration_fk_dosen_wadek2', NOW())
  ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value,
        diubah_oleh = EXCLUDED.diubah_oleh,
        tanggal_diubah = NOW();

  -- 3. Pindahkan HANYA usulan Dosen FK yang BELUM divalidasi & BUKAN koreksi ke Wakil Dekan II FK
  UPDATE usulan_kontrak u
     SET atasan_nip  = v_wadek_nip,
         atasan_nama = v_wadek_nama,
         form_data   = COALESCE(u.form_data, '{}'::jsonb) || jsonb_build_object(
                         'atasan_nip', v_wadek_nip,
                         'atasan_nama', v_wadek_nama,
                         'atasan_tutam', v_wadek_tutam
                       )
   WHERE LOWER(TRIM(COALESCE(u.unit, ''))) = 'fakultas kedokteran'
     AND COALESCE(u.layanan, '') <> 'Kontrak Tendik'
     AND (
       u.layanan = 'Kontrak Dosen'
       OR (
         COALESCE(u.form_data->>'jenis_pegawai', '') ~* '(^|[^a-z])dosen([^a-z]|$)'
         AND COALESCE(u.form_data->>'jenis_pegawai', '') !~* 'non[[:space:]-]*dosen'
       )
       OR EXISTS (
         SELECT 1 FROM data_utama d
         WHERE TRIM(d.nip) = TRIM(u.nip)
           AND COALESCE(d.jenis_peg, '') ~* '(^|[^a-z])dosen([^a-z]|$)'
           AND COALESCE(d.jenis_peg, '') !~* 'non[[:space:]-]*dosen'
       )
     )
     AND u.status IN ('Diajukan', 'submitted_to_atasan', 'under_atasan_review')
     AND u.evaluasi_skor IS NULL
     AND COALESCE(u.perjanjian_dibuat, FALSE) = FALSE
     AND COALESCE(u.tahun, '') NOT LIKE '%_arsip_%'
     AND (
       TRIM(COALESCE(u.atasan_nip, '')) <> v_wadek_nip
       OR TRIM(COALESCE(u.atasan_nama, '')) <> v_wadek_nama
       OR COALESCE(u.form_data->>'atasan_nip', '') <> v_wadek_nip
     );

  GET DIAGNOSTICS v_updated_rows = ROW_COUNT;
  RAISE NOTICE 'Sukses: Override Dosen FK aktif ke % (%) dan % baris usulan Dosen FK belum tervalidasi diperbarui.',
    v_wadek_nama, v_wadek_nip, v_updated_rows;
END $$;

-- ============================================================
-- CARA ROLLBACK / NONAKTIFKAN OVERRIDE KAPAN SAJA (OPSIONAL):
--   UPDATE system_settings
--      SET value = '[]', tanggal_diubah = NOW()
--    WHERE key = 'KONTRAK_ATASAN_DOSEN_UNIT_OVERRIDE';
-- ============================================================
