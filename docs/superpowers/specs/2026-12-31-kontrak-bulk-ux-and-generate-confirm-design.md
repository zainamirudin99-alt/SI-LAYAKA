# Desain: Pop-up Daftar Pending, Tahap 4 Per Gelombang, Toggle Aksi Massal & Toggle "Sudah Generate Dokumen"

**Tanggal:** 2026-12-31  
**Status:** Disetujui pengguna (Opsi 1A + Opsi 2A)

## Ringkasan 4 Perubahan (Tanpa Mengubah Alur/Logika Lama & Tanpa Migrasi DB)

1. **Pop-up Daftar Pengusul Pending + Validasi Cepat (Tahap 1 & Tahap 4 — Opsi 2A):**
   - `computeBulkStageStatus` menyertakan `stage1.pendingItems` dan `stage4.pendingItems` (`id`, `nip`, `nama`, `unit`, `pendingKeys`, `pendingLabels`, `pendingFileCount`).
   - Dialog `#kontrakReviewBulkModal` menampilkan daftar pengusul yang belum divalidasi lengkap dengan kolom pencarian cepat, tombol **Detail**, tombol **Validasi** per orang (lewat `targetIds: [id]` sehingga tetap mempertahankan keputusan tolak individual), dan tombol **Setujui Semua**.
2. **Tahap 4 Per Gelombang (Optimal Batch, Tetap Ikuti Syarat Berlaku):**
   - Tombol Tahap 4 tidak lagi menunggu 100% pengusul melengkapi unggahan (`s4BelumMengisi === 0` dihapus dari syarat gerbang).
   - Syarat per individu diperketat agar aman: hanya usulan `validated_by_admin`, seluruh berkas wajib lanjutannya sudah diunggah lengkap (`hasUploadedAllRequired === true`, termasuk SIM A/B pengemudi & STR medis), tanpa lampiran awal ditolak, dan memiliki berkas pending.
   - `bulkApproveLampiranLanjutanKontrak` mendukung `batchSize` (default 35) & `targetIds` + `remainingIds` dengan loop batch otomatis dan progress bar di klien agar 108+ usulan (651 file) tuntas tanpa timeout dan tanpa email ganda.
3. **Panel Aksi Massal Disimpan ke dalam Toggle yang Mudah Dilihat:**
   - `#kontrakReviewBulkStagePanel` default tertutup dengan header bar toggle mencolok (`#btnToggleKontrakBulkPanel`, native `<button>` + `aria-expanded` + `aria-controls="kontrakReviewBulkBody"`) yang menampilkan indikator status siap-proses secara ringkas.
4. **Toggle "Sudah Generate Dokumen" di Formulir Pengusul & Review Admin (Opsi 1A):**
   - RPC baru `setKonfirmasiGenerateKontrakUser` (ketat anti-IDOR: pengusul hanya bisa mengubah usulannya sendiri setelah dokumen digenerate) menyimpan `pengusul_konfirmasi_generate` & `pengusul_konfirmasi_generate_at` di `usulan_kontrak.form_data`.
   - Di Formulir Perjanjian Kerja pengusul tampil kartu konfirmasi mencolok dengan toggle **"Sudah Generate Dokumen"** dan instruksi kirim berkas ke **Direktorat Sumber Daya Manusia (DOSDM)**, sementara tombol **Generate Ulang Dokumen Perjanjian Kerja** tetap aktif.
   - Di Review Usulan Unit (Admin/Super Admin — Opsi 1A): sebelum toggle dicentang tampil **"Menunggu Konfirmasi Generate Pengusul"**; setelah dicentang berubah tegas menjadi **"Sudah Generate Dokumen"**.
