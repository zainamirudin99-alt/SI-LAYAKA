# SI-LAYAKA — Next.js App Router Framework

Framework Next.js App Router (`nextjs-app/`) untuk **SI-LAYAKA (Sistem Layanan Administrasi Kepegawaian)** dengan arsitektur **Hybrid Zero-Regression**: seluruh 12 menu, DOM ID, state, kalkulasi, template DOCX/GDocs, integrasi Supabase, dan modul JAS berjalan 100% identik tanpa perubahan alur bisnis.

## Struktur Direktori

- `src/app/layout.tsx` — Root Layout Next.js (`next/font/google`, metadata PWA, resource hints, `color-scheme`).
- `src/app/page.tsx` — Server Component utama yang merender shell DOM SI-LAYAKA.
- `src/app/globals.css` — Cascade layers Tailwind CSS v4, token semantik Mecha (Light Gundam / Dark Kaiju), `@scope (.mecha-ui-scope)`, dan stylesheet asli SI-LAYAKA.
- `src/app/api/*/route.ts` — Route Handlers Next.js (`/api/rpc`, `/api/jas-google-auth`, `/api/jas-google-callback`, `/api/keep-alive`, `/api/health`).
- `src/server/vercel-adapter.ts` — Adapter `NextRequest` ke `(req, res)` Node/Vercel tanpa mengubah kode backend.
- `src/server/legacy-api/` — Hasil sinkronisasi otomatis dari `../api/*.js` via `scripts/sync-legacy.mjs`.
- `src/components/silayaka-app-shell.tsx` — Host DOM memoized bebas hydration conflict + pemuat script terdefer.
- `src/components/ui/mecha-primitives.tsx` — Primitif komponen React bergaya Mecha untuk pengembangan fitur React baru secara bertahap.
- `src/lib/rpc-client.ts` — Helper TypeScript `callSilayakaRpc()` untuk memanggil `/api/rpc` dari komponen React baru.
- `design-system/si-layaka/MASTER.md` — Spesifikasi token dan aturan UI/UX SI-LAYAKA.

## Menjalankan Secara Lokal

1. Salin variabel environment dari root `.env` atau `.env.example` ke `nextjs-app/.env.local`.
2. Install dependensi dan jalankan server development:
   ```bash
   cd nextjs-app
   npm install
   npm run dev
   ```
   Script `predev` dan `prebuild` otomatis menjalankan `node scripts/sync-legacy.mjs` untuk menyinkronkan perubahan terbaru dari `Index v2.txt`, `Stylesheet v1.txt`, `JavaScriptClient v2.txt`, `api/*.js`, `public/*`, dan `templates/*`.

## Pengujian & Build Produksi

```bash
npm test
npm run typecheck
npm run build
npm start
```

## Deploy ke Vercel

Pada pengaturan proyek Vercel, arahkan **Root Directory** ke `nextjs-app` (Framework Preset: **Next.js**), dengan environment variables yang sama (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `JWT_SECRET`, `GOOGLE_SCRIPT_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`).
