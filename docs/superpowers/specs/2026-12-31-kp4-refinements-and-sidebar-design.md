# Design Doc: Penyempurnaan KP4 (Buat KP4 + TTD Hitam + `{{unit_es_ii}}`) & Sidebar Default Terbuka

**Tanggal:** 2026-12-31  
**Status:** Disetujui Pengguna (`lanjutkan`)

## 1. Ringkasan Perubahan

### A. Menu KP4 & Sub-menu Buat KP4
1. **Surat Cerai (Opsional) saat `Ada Perubahan` (Tahap 1):**
   - Menambahkan `surat_cerai_url?: string` di `Kp4SupportingLinks` (`src/lib/kp4/constants.ts`), validasi opsional Google Drive file URL di `validateKp4SubmissionPayload` (`src/lib/kp4/validation.ts`), input Google Drive di `Kp4BuatWizard.tsx` (Tahap 1 saat `Ada Perubahan`), serta tampilan tautan di `Kp4ReviewPanel.tsx` dan `extractKp4CollectedDriveLinks` (`src/lib/kp4/dashboard.ts`).
2. **Keterangan SK KGB / KP Terakhir pada Gaji Pokok & MKG (Tahap 2):**
   - Menambahkan keterangan jelas *"Berdasarkan SK KGB atau SK Kenaikan Pangkat (KP) terakhir."* pada input `Masa Kerja Golongan (MKG)` dan `Gaji Pokok Terakhir` di `Kp4BuatWizard.tsx` dan deskripsi `detectMissingKp4Fields` di `constants.ts`.
3. **Keterangan Domisili pada Alamat Tempat Tinggal (Tahap 2):**
   - Memperbarui label menjadi `Alamat Tempat Tinggal Lengkap (Domisili)` dan menambahkan helper domisili saat ini di `Kp4BuatWizard.tsx`.
4. **Pertanyaan Pengusul Perempuan (Tahap 1):**
   - Mengubah `KP4_FEMALE_QUESTION` di `src/lib/kp4/constants.ts` menjadi tepat: `"Apakah Anda sudah menikah dan menanggung suami/anak/orangtua?"` tanpa mengubah kolom DB (`perempuan_tanggung_suami_ortu`) maupun logika wajib Profil Cortex / pajak.
5. **Tinta Hitam Saja pada Setiap Tanda Tangan:**
   - Mengunci `KP4_ALLOWED_INK_COLORS` hanya `[{ value: "#111827", label: "Hitam" }]` (berlaku untuk UI pengusul, UI atasan, dan validasi server `sign/route.ts` + `review/route.ts`).
   - Menyederhanakan toolbar `Kp4SignaturePad.tsx` agar hanya menampilkan indikator `Tinta: Hitam` (tanpa pilihan biru/merah). Signature pad Kontrak (`kontrakUserTtdPad` & `evalTkkSignaturePad`) sudah terkunci `#000000`.
6. **Placeholder `{{unit_es_ii}}` Otomatis dari `data_utama` & Tidak Muncul Sebagai Input di Tahap 2 (Pilihan a):**
   - Menambahkan `unit_es_ii`, `unit_es_iii`, `unit_es_iv` ke `Kp4EmployeeExtraProfile` (`buildKp4ExtraProfile`) agar `buildKp4DocumentModel` selalu memiliki fallback aktual `record.unit_es_ii || extraProfile?.unit_es_ii`.
   - Menyegarkan `unit_es_ii`, `unit_es_iii`, `unit_es_iv` pada `PATCH /api/kp4/pengajuan/[id]` (termasuk non-remake).
   - Menormalkan karakter tak terlihat (zero-width / NBSP) saat memindai tag template dan membersihkan XML Word; mendaftarkan seluruh variasi/case `unit_es_ii` & alias unit kerja di `KNOWN_KP4_AUTO_OR_STANDARD_KEYS` dan `placeholders`; melarang `custom_placeholders` menimpa key otomatis Data Utama (`unit_es_ii`, dll.); serta memperbaiki payload fallback GAS `scanTemplateFormulas`.
   - Kartu ringkasan read-only Data Utama di bagian atas Tahap 2 tetap tampil (Pilihan a), sedangkan kotak input editable Unit Kerja tidak pernah muncul di form Tahap 2.

### B. Di Luar KP4 — Sidebar Default Terbuka (Opsi A)
- **Desktop (`> 768px`):** Sidebar menempel (docked) dan **terbuka secara default** saat masuk aplikasi tanpa backdrop gelap menutupi konten; `.main-content` bergeser rapi di sebelahnya dengan transisi halus. Pengguna dapat menutup dan membuka kembali sidebar kapan saja melalui tombol `✕` di sidebar atau tombol `☰` di Topbar (`body.sidebar-desktop-collapsed`). Klik menu/sub-menu di desktop tidak menutup sidebar.
- **Mobile (`<= 768px`):** Tetap off-canvas drawer default tertutup dengan backdrop saat dibuka, dan otomatis tertutup setelah memilih menu.
- Seluruh invariant 3-zone flex dan zoom safety pada `test/responsive-layout.test.js` dipertahankan utuh.
