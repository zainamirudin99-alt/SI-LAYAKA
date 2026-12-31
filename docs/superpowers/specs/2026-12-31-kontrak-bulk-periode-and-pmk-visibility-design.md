# Desain: Pemisahan Simpan Periode Kontrak Massal (Opsi 1A) & Pengaturan Visibilitas Menu Usul PMK & PG

**Tanggal:** 2026-12-31  
**Status:** Disetujui pengguna (Opsi 1A + Default PMK: User Tampil, Normal Sembunyi)

## Bagian 1 — Pemisahan & Optimasi Simpan Periode Kontrak Massal (Review Usulan Unit)
- **Masalah:** Pada panel Aksi Massal Bertahap, pengaturan periode kontrak menempel di Tahap 3 (`Validasi Admin & Periode Kontrak`). Saat Tahap 3 berstatus `Selesai` (`Siap validasi admin: 0 usulan`), tombol Tahap 3 terkunci sehingga usulan yang periodenya masih kosong atau butuh penyeragaman tidak bisa diproses massal. Selain itu, pembaruan ratusan baris + email dalam satu request rawan terpotong batas waktu.
- **Solusi:**
  - Tetap mempertahankan Tahap 1, Tahap 3 (`bulkValidasiDanSetPeriodeKontrak`), dan Tahap 4 secara utuh tanpa mengubah alur/logika lama.
  - Menambahkan kartu mandiri **Periode Kontrak Massal** (`#kontrakBulkCardPeriode`) di bawah grid 3 tahap pada panel Aksi Massal yang tetap aktif meski Tahap 3 sudah `Selesai`, menampilkan metrik **Sudah terisi periode** vs **Belum terisi periode**.
  - **Opsi 1A pada modal:** Default mode **"Hanya usulan yang periodenya masih kosong"** (mempertahankan periode yang sudah ada) + opsi **"Timpa semua pada cakupan ini (termasuk yang sudah terisi)"**. Usulan `Ditolak` dan `Tidak Direkomendasikan` selalu dilewati.
  - **Optimasi eksekusi:** RPC baru `bulkSetPeriodeKontrak` (tanpa beban email, `concurrency: 8`) memproses per batch (`batchSize: 40`, berbasis `remainingIds` / `targetIds` anti-offset-drift) dengan loop otomatis di klien dan indikator progres real-time hingga 100% tuntas tanpa timeout Vercel.

## Bagian 2 — Pengaturan Visibilitas Menu Usul PMK & PG & Batasan Role User/Normal
- **Solusi:**
  - Menambahkan 2 pengaturan di `system_settings` (tanpa migrasi DB):
    - `PMK_MENU_VISIBLE_USER` (default `'true'` — **Tampil**)
    - `PMK_MENU_VISIBLE_NORMAL` (default `'false'` — **Sembunyi**)
  - Menambahkan panel **Pengaturan Tampilan Menu Usul PMK & PG** di dalam sub menu **Dashboard Usulan** yang **hanya tampil dan dapat diubah oleh Admin & Super Admin** (`setPmkMenuVisibility` menegakkan RBAC `['admin', 'super_admin']`).
  - Menegakkan visibilitas secara berlapis di sidebar (`terapkanBatasanPeran_`), redirect deep-link `/pmk*`, dan backend RPC (`getPmkDashboardList`, `getUsulanPmkList`, `getUsulanPmkById`, `ajukanUsulanPmk`, `getPmkUploadUrl`).
  - Menguatkan `ajukanUsulanPmk` agar role `user` *fail-closed* berdasarkan `unit_es_ii` sendiri dan otomatis mencatat `status_dashboard = 'Diterima DOSDM'`, sedangkan Dashboard Usulan role `user` murni read-only hanya untuk `unit_es_ii` milik user tersebut (edit status hanya Admin/Super Admin).
