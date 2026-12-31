# Desain: Pengaturan Isian Terkunci Formulir Perjanjian Kerja (Review Usulan Unit)

**Tanggal:** 2026-12-31  
**Status:** Disetujui pengguna (`lanjutkan`, tanpa kolom Upah di formulir pengaturan)

## Tujuan
Memungkinkan **Admin** dan **Super Admin** pada **Menu Kontrak > Review Usulan Unit (detail per individu)** untuk mengatur 7 isian yang terkunci (`readonly/disabled`) pada **Formulir Perjanjian Kerja** pengusul:
1. Nama Lengkap (`nama_lengkap`)
2. Tempat Lahir (`tmp_lhr`)
3. Tanggal Lahir (`tgl_lhr`)
4. Pendidikan (`pendidikan`)
5. Jurusan (`jurusan`)
6. Unit Kerja (`unit_es_ii`)
7. Jabatan (`jabatan`)

## Non-Goals & Batasan
- **Besaran Upah** tidak ditampilkan di formulir pengaturan Admin (mengikuti konfirmasi pengguna).
- **NIP/NPPU/NUPK** tetap read-only (kunci relasi akun pemilik usulan).
- **Tidak mengubah tabel master `data_utama`**, dan tidak memindahkan usulan dari folder unit review (`usulan_kontrak.unit` tetap utuh).
- **Tidak mengubah alur, logika, atau sistem yang sudah ada** (lampiran awal, evaluasi atasan, validasi admin, berkas lanjutan, periode kontrak TMT/TST, dan aksi massal tetap identik).
- **Tanpa migrasi tabel baru**: override disimpan pada kolom JSONB `usulan_kontrak.form_data.admin_perjanjian_overrides`.

## Pendekatan yang Dipilih
**Override eksplisit di `form_data.admin_perjanjian_overrides` + resolver tunggal `resolveKontrakPerjanjianFields(usulan, employee)`:**
- Alternatif lain (mengubah tabel `data_utama` atau menimpa langsung kolom `usulan_kontrak.unit`/`nama`) ditolak karena berdampak ke modul lain (KP4, KP, Pensiun, grouping Review Unit, dan Nota Dinas).
- Jika Admin tidak mengubah nilai (atau mereset kembali ke nilai Data Utama lalu menyimpan), resolver otomatis mengambil nilai live dari `data_utama`.
- Jika Admin mengubah lalu klik **Simpan Data Perjanjian Kerja**, override disimpan ke `form_data.admin_perjanjian_overrides` (disertai timestamp & nama penyimpan), langsung tampil pada **Formulir Perjanjian Kerja** pengusul (`getUsulanKontrakSaya`), dan dipakai prioritas utama pada `buildKontrakDataContext` saat generate DOCX maupun Google Docs.
- Pada `generateKontrakFromUsulanVercel`, role `normal`/`user` hanya diizinkan mengirim 4 field editable pengusul (`alamat`, `nomor_telepon`, `email`, `nomor_surat_perjanjian`) agar override Admin tidak dapat ditimpa dari sisi klien.
