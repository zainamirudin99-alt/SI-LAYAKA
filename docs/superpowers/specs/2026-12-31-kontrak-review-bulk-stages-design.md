# Design Doc: Aksi Massal Bertahap pada Menu Kontrak — Review Usulan Unit

**Tanggal:** 2026-12-31  
**Status:** Menunggu Persetujuan Pengguna  
**Cakupan:** Menu `Kontrak` -> Sub-menu `Review Usulan Unit` (Role `admin` & `super_admin`)

---

## 1. Tujuan & Masalah yang Diselesaikan

Saat memproses ratusan usulan pembaruan kontrak (contoh: 141 usulan tahun 2026 untuk perpanjangan kontrak tahun 2027), Admin harus membuka setiap unit dan setiap pegawai satu per satu untuk:
1. Menyetujui lampiran awal usulan,
2. Memvalidasi usulan setelah penilaian atasan langsung sekaligus mengatur periode kontrak perpanjangan,
3. Menyetujui berkas kelengkapan lanjutan (final) setelah pengusul mengunggah berkas.

Fitur ini menambahkan **panel Aksi Massal Bertahap (3 tombol utama)** langsung pada **tampilan awal** sub-menu `Review Usulan Unit` agar Admin dapat mengeksekusi proses massal dengan aman, terukur, dan tervalidasi di server.

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- Menyediakan 3 tombol aksi massal bertahap di tampilan awal `Review Usulan Unit` (Tahap 1 Lampiran Awal, Tahap 3 Validasi + Setting Periode Kontrak, Tahap 4 Lampiran Lanjutan).
- Memastikan seluruh tombol memiliki gate aktif/nonaktif otomatis yang identik di UI dan server.
- Menjamin data/keputusan yang sudah ditetapkan per individu (disetujui, ditolak/minta reupload, maupun periode kontrak manual) **tidak pernah ditimpa** oleh aksi massal.
- Mempertahankan format periode kontrak identik dengan pengaturan individual (`TMT Bulan/Tahun` & `TST Bulan/Tahun` melalui `formatKontrakPeriodeRange_` / `formatPeriodeKontrakRange`).
- Mencatat setiap eksekusi massal ke log aktivitas sistem (`TRACKED_RPC_METHODS`).

### Non-Goals
- Tidak mengubah Tahap 2 (Penilaian Evaluasi Kinerja & SKP oleh Atasan Langsung).
- Tidak mengubah perilaku aksi individual di halaman detail usulan (`approveUsulanKontrakAttachment`, `approveAllUsulanKontrakAttachments`, `validasiUsulanKontrakTendik`, `updateUsulanKontrakPeriode`, `approveBerkasKelengkapanItem`).
- Tidak mengubah `getUsulanKontrakNotifikasiSummary` maupun alur menu/sub-menu lain.

### Anti-Goals (Hal yang Tidak Boleh Terjadi)
- Menimpa berkas yang sudah disetujui atau sudah ditolak (minta reupload) per individu.
- Menimpa `periode_kontrak` yang sudah diisi manual per individu.
- Meloloskan usulan berstatus `Tidak Direkomendasikan` (`evaluated_not_renewed`, `evaluated_not_extend`, atau `evaluasi_skor < 11`) ke tahap `validated_by_admin`.
- Mengaktifkan Tahap 3 atau Tahap 4 ketika masih ada usulan yang belum dinilai atasan atau belum mengunggah berkas lanjutan dalam cakupan aktif.
- Menjalankan aksi massal lintas seluruh tahun sekaligus (`Semua Tahun`).

## 3. Pendekatan yang Dipertimbangkan & Keputusan

| Pendekatan | Ringkasan | Trade-off | Keputusan |
|---|---|---|---|
| **Opsi A — Ketat 1 Tahun Saja** | Aksi massal selalu menargetkan seluruh usulan pada 1 Tahun Usulan, mengabaikan filter Jenis/Status/Umur. | Sederhana, tetapi tidak fleksibel jika periode kontrak Paruh Waktu / Dosen berbeda dari Penuh Waktu / Tendik. | Ditolak |
| **Opsi B — Mengikuti Filter Aktif dengan Tahun Wajib Spesifik** | Aksi massal mengikuti filter `Jenis Pegawai`, `Status Kepegawaian`, `Umur`, serta **wajib** 1 `Tahun Usulan` spesifik (bukan `Semua Tahun`). | Saat filter lain bernilai `Semua`, perilaku identik Opsi A; namun tetap mendukung pemisahan periode kontrak per kategori pegawai. Cakupan aktif ditampilkan eksplisit di panel dan modal konfirmasi. | **Dipilih pengguna** |

## 4. Aturan Bisnis & Spesifikasi Teknis

### 4.1 Cakupan Data (Filter Opsi B)
Populasi dasar pada cakupan aktif mengambil baris `usulan_kontrak` yang:
- Bukan baris pembuatan langsung oleh admin (`!isAdminDirectBuatKontrakRow(u)`),
- Bukan berstatus `'Ditolak'`,
- Memiliki `tahun` cocok dengan target `tahun` spesifik (wajib non-kosong dan `!== 'Semua'`),
- Cocok dengan filter opsional `jenisPegawai`, `statusKepegawaian`, dan `umur` (menggunakan klasifikasi identik dengan `getUsulanKontrakNotifikasiSummary` & `getUsulanKontrakListByUnit`).

### 4.2 Tahap 1 — Setujui Semua Lampiran Awal (`bulkApproveLampiranAwalKontrak`)
- **Lampiran yang diperiksa:**
  - Alur bertahap (`isUsulanKontrakAlurBertahap`): `surat_lamaran`, `hasil_kerja`.
  - Alur non-bertahap (legacy): 10 kunci lampiran standar (`ktp`, `kk`, `pas_foto`, `ijazah_transkrip`, `surat_pengantar`, `surat_lamaran`, `sim_ab`, `str_aktif`, `keterangan_sehat`, `hasil_kerja`).
- **Syarat Aktif:** `totalUsulan > 0` DAN `eligibleUsulanCount > 0` (terdapat minimal 1 usulan yang memiliki lampiran awal terunggah dan masih berstatus `pending`).
- **Aturan Preservasi:**
  - File dengan `*_approved === true` **dilewati**.
  - File dengan catatan penolakan aktif di `berkas_kelengkapan_data.lampiran_awal_catatan[key]` **dilewati** (tidak disetujui, catatan tidak dihapus).
  - Hanya file terunggah yang belum disetujui dan tidak ditolak (`pending`) yang diubah menjadi `*_approved = true`.
  - Usulan tanpa file pending **tidak di-update sama sekali** di database.
  - Pada alur bertahap, kolom `status` usulan tidak diubah. Pada alur non-bertahap legacy, `status` naik ke `'Disetujui'` hanya jika seluruh file terunggah pada baris tersebut telah disetujui dan tidak ada file ditolak.

### 4.3 Tahap 2 — Penilaian Evaluasi & SKP Atasan Langsung
- Tidak diubah. Status evaluasi pada cakupan dihitung sebagai indikator gate Tahap 3 & Tahap 4.

### 4.4 Tahap 3 — Validasi Semua Usulan & Setting Periode Kontrak (`bulkValidasiDanSetPeriodeKontrak`)
- **Klasifikasi Usulan Alur Bertahap:**
  - **Sudah Tervalidasi/Selesai:** `status` di `['validated_by_admin', 'contract_generated', 'Selesai', 'Disetujui']` -> dihitung selesai dinilai, dilewati saat eksekusi.
  - **Tidak Direkomendasikan:** `status` di `['evaluated_not_renewed', 'evaluated_not_extend', 'closed_not_renewed', 'closed_not_extended']` atau (`evaluasi_skor != null && Number(evaluasi_skor) < 11`) -> dihitung selesai dinilai, **tidak boleh lanjut**, dilewati saat eksekusi.
  - **Siap Validasi Admin (Direkomendasikan):** selain 2 kelompok di atas, yang berstatus `['validated_by_atasan', 'evaluated_renewed', 'evaluated_extend']` atau `Number(evaluasi_skor) > 10.5` atau `hasUsulanAtasanEvaluasiOrSkp(u)`.
  - **Belum Dinilai Atasan (Blocker):** sisa usulan alur bertahap dalam cakupan (misal `submitted_to_atasan`, `under_atasan_review`, `Diajukan` tanpa evaluasi/SKP, `perlu_perbaikan`, `koreksi_atasan`).
- **Syarat Aktif (UI + Server):**
  - `totalUsulan > 0`,
  - `belumDinilaiAtasanCount === 0` (wajib 100% selesai dinilai atasan),
  - `eligibleValidateCount > 0` (ada minimal 1 usulan Direkomendasikan siap divalidasi).
- **Setting Periode Kontrak Massal:**
  - Modal konfirmasi memuat 4 dropdown identik dengan pengaturan individual: `TMT Bulan`, `TMT Tahun`, `TST Bulan`, `TST Tahun` (default cerdas: `Januari` s.d. `Desember` untuk `tahunUsulan + 1`, tetap dapat diubah Admin) beserta live preview dari `formatKontrakPeriodeRange_`.
  - **Preservasi Periode Individual:** usulan eligible yang sudah memiliki `periode_kontrak` non-kosong **dipertahankan (tidak ditimpa)**; hanya statusnya dinaikkan ke `validated_by_admin` (`notifikasi_kelayakan_dilihat = false`, `berkas_kelengkapan_status = 'pending'` bila kosong). Usulan eligible yang periode kontraknya masih kosong sekaligus diisi `periode_kontrak` dan `form_data.{periode_kontrak, tmt_bulan, tmt_tahun, tst_bulan, tst_tahun}`.
  - Pengiriman email `validated_by_admin` bersifat opsional (checkbox default aktif di modal) dengan eksekusi paralel terbatas (batch concurrency 8, budget waktu aman) agar tidak timeout di Vercel; kegagalan email tidak pernah membatalkan update DB.

### 4.5 Tahap 4 — Setujui Semua Lampiran Lanjutan (`bulkApproveLampiranLanjutanKontrak`)
- **Populasi Tahap 4:** usulan alur bertahap dalam cakupan yang berstatus `['validated_by_admin', 'contract_generated', 'Selesai']` (otomatis mengecualikan `Tidak Direkomendasikan` & `Ditolak`).
- **Definisi Berkas Wajib Terisi:**
  - Wajib semua: `pas_foto`, `ktp`, `kk`, `ijazah_transkrip`, `keterangan_sehat`, `surat_pengantar`.
  - Tambahan kondisional: `sim_ab` (Pengemudi/Sopir/Driver), `str_aktif` (Tenaga Medis: Perawat/Dokter/Medis/Apoteker/Bidan).
  - Usulan dianggap sudah mengisi jika seluruh berkas wajibnya memiliki URL file non-kosong.
- **Syarat Aktif (UI + Server):**
  - `belumDinilaiAtasanCount === 0` (terkunci jika masih ada yang belum dinilai atasan),
  - `eligibleValidateCount === 0` (terkunci jika masih ada usulan Direkomendasikan belum divalidasi admin),
  - `stage4.totalPopulasi > 0` DAN `stage4.belumMengisiCount === 0` (terkunci jika masih ada pengusul lolos validasi yang belum mengisi berkas lanjutan),
  - `stage4.eligibleApproveCount > 0` (ada minimal 1 usulan yang masih memiliki berkas lanjutan berstatus `pending`).
- **Aturan Preservasi:**
  - Berkas yang sudah `*_approved === true` **dilewati**.
  - Berkas yang sudah ditolak individual (`berkas_kelengkapan_data.catatan[key]` non-kosong) **dilewati** (tidak disetujui, catatan tetap utuh).
  - Hanya berkas lanjutan yang terunggah dan berstatus `pending` yang diubah menjadi `*_approved = true`.
  - Status `berkas_kelengkapan_status` dihitung ulang pasca-update: `'all_approved'` jika `hasAllRequiredFinalBerkasApproved(mergedState)` terpenuhi; `'revision_needed'` jika masih ada berkas ditolak individual; `'in_review'` selainnya.
  - Pengiriman email `ready_to_generate` untuk usulan yang baru mencapai `all_approved` (dan tanpa lampiran awal ditolak) memakai mekanisme batch paralel terbatas + opsi checkbox di modal.

## 5. Rancangan Arsitektur & File yang Disentuh

1. **`src/server/legacy-api/kontrak-review-bulk.js` (Baru — Modul Pure Logic + Helpers):**
   - Helper murni yang mudah diuji unit-test: pencocokan cakupan filter, klasifikasi progres Tahap 1/3/4, penghitungan patch preservasi per baris (Tahap 1, Tahap 3, Tahap 4), validasi gate server-side, dan helper batch email ber-budget waktu.
2. **`src/server/legacy-api/rpc.js`:**
   - Menambahkan 4 RPC baru (hanya role `admin` & `super_admin`):
     - `getKontrakReviewBulkStageStatus` (read-only status & angka progres cakupan aktif; tidak mengubah `getUsulanKontrakNotifikasiSummary`),
     - `bulkApproveLampiranAwalKontrak`,
     - `bulkValidasiDanSetPeriodeKontrak`,
     - `bulkApproveLampiranLanjutanKontrak`.
3. **`src/lib/logs/activity-log.ts`:**
   - Mendaftarkan 3 RPC mutasi massal di `TRACKED_RPC_METHODS` (kategori `review`, menu `Kontrak · Review Usulan Unit`).
4. **`Index v2.txt` + `Stylesheet v1.txt` + `JavaScriptClient v2.txt` (+ `npm run sync-ui`):**
   - Menambahkan 1 panel **Aksi Massal Bertahap** di tampilan awal `#kontrakReviewUnitListState` tepat di bawah panel Batas Waktu Penilaian Kinerja, menampilkan:
     - Pemilih Target Tahun (sinkron dengan dropdown filter `Tahun`, default tahun terbaru saat filter `Semua Tahun`) + ringkasan filter aktif (`Jenis`, `Status`, `Umur`),
     - 3 kartu tahap responsif (desktop 3 kolom, mobile 1 kolom, dukungan light & dark mode, semantic HTML + `aria-live` + status terkunci/alasan terbaca langsung).
   - Menambahkan 1 modal konfirmasi reusable (`#kontrakReviewBulkModal`) untuk preview hitungan target vs dilewati, form 4 dropdown TMT/TST khusus Tahap 3, opsi kirim email, tombol eksekusi dengan loading state, dan ringkasan hasil.
5. **Pengujian Otomatis (`tests/unit/kontrak-review-bulk.test.ts`):**
   - Unit test komprehensif untuk semua skenario gate, preservasi file approved/rejected, preservasi periode manual, pengecualian `Tidak Direkomendasikan`, filter Opsi B, deteksi Pengemudi/Medis, dan guard `tahun === 'Semua'`.

## 6. Keputusan Teknis yang Ditetapkan Builder

- **RPC Terpisah untuk Progres Massal (`getKontrakReviewBulkStageStatus`):** dipilih agar `getUsulanKontrakNotifikasiSummary` (yang juga memicu badge sidebar di seluruh aplikasi) tetap ringan dan bebas risiko regresi.
- **Sync Filter Tahun Cerdas:** saat filter utama `Tahun` masih `Semua Tahun`, panel Aksi Massal otomatis memilih tahun terbaru yang tersedia (misal `2026`) pada dropdown target tahunnya sendiri, sehingga tombol tetap mudah digunakan tanpa memaksa admin mengubah tampilan daftar unit—dan otomatis tersinkron saat admin mengganti filter `Tahun` utama.
- **Modal Konfirmasi Wajib:** seluruh eksekusi massal melalui dialog konfirmasi yang menampilkan rincian pasti (jumlah diproses vs dilewati) dan tidak pernah dieksekusi langsung satu klik tanpa konfirmasi.
