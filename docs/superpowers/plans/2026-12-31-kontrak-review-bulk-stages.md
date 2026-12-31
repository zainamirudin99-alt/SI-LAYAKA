# Kontrak Review Bulk Stages Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a 3-stage bulk action panel and confirmation modal to the initial screen of Menu Kontrak -> Review Usulan Unit so Admin/Superadmin can safely execute bulk Stage 1 (Initial Attachments), Stage 3 (Admin Validation + Renewal Contract Period), and Stage 4 (Final Follow-up Attachments) without overwriting individual decisions or breaking existing workflows.

**Architecture:** Extract all pure scope filtering, stage gate evaluation, per-row preservation patching, and bounded-concurrency email dispatch into a dedicated CommonJS module `src/server/legacy-api/kontrak-review-bulk.js`. Expose 4 thin admin-only RPC methods in `src/server/legacy-api/rpc.js` (keeping `getUsulanKontrakNotifikasiSummary` untouched), register the 3 mutations in `src/lib/logs/activity-log.ts`, and add the initial-screen panel + confirmation modal in `Index v2.txt`, `Stylesheet v1.txt`, and `JavaScriptClient v2.txt` (regenerated via `npm run sync-ui`).

**Tech Stack:** Node.js (`node:test`, `node:assert/strict`), CommonJS server RPC (`src/server/legacy-api/`), TypeScript (`src/lib/logs/activity-log.ts`), vanilla client JS/HTML/CSS generated pipeline (`Index v2.txt`, `Stylesheet v1.txt`, `JavaScriptClient v2.txt` -> `npm run sync-ui`).

**Spec:** `docs/superpowers/specs/2026-12-31-kontrak-review-bulk-stages-design.md`

## Global Constraints

- Scope follows **Opsi B**: `tahun` MUST be a specific non-empty year (never `'Semua'`); optional filters `jenisPegawai`, `statusKepegawaian`, `umur` narrow the active scope identically to Review Usulan Unit.
- Preserve existing individual decisions strictly: never overwrite individually approved files, never overwrite or clear individually rejected files (`lampiran_awal_catatan` / `berkas_kelengkapan_data.catatan`), and never overwrite existing manual `periode_kontrak` values.
- Preserve existing contract renewal business workflow: never modify Stage 2 (supervisor evaluation/SKP), never alter individual RPC handlers or `getUsulanKontrakNotifikasiSummary`, and never allow `evaluated_not_renewed` / `evaluated_not_extend` / `evaluasi_skor < 11` rows to advance to `validated_by_admin`.
- Generated UI rule: edit only `Index v2.txt`, `Stylesheet v1.txt`, and `JavaScriptClient v2.txt`, then run `npm run sync-ui`; never edit `src/generated/*` or `public/si-layaka-client.js` directly.
- All 3 new bulk mutation RPCs MUST be registered in `TRACKED_RPC_METHODS` in `src/lib/logs/activity-log.ts`.

## Review Focus

1. Individually rejected attachment (`lampiran_awal_catatan[key]` or `berkas_kelengkapan_data.catatan[key]` non-empty): bulk Stage 1 and Stage 4 MUST skip that file, preserve the rejection note, and Stage 4 MUST keep `berkas_kelengkapan_status = 'revision_needed'` (never `'all_approved'`).
2. Existing manual `periode_kontrak` stored only in `form_data.periode_kontrak` (with empty top-level `periode_kontrak` column): Stage 3 MUST preserve it instead of overwriting with the bulk period, while still validating `status` to `'validated_by_admin'`.
3. Driver (`Pengemudi`/`Sopir`/`Driver`) or Medical (`Perawat`/`Dokter`/`Medis`/`Apoteker`/`Bidan`) applicant missing `sim_ab` or `str_aktif` while having all 6 base final files: Stage 4 MUST count them as `belumMengisi`, lock Stage 4, and reject execution server-side.
4. `tahun: 'Semua'` or empty year, and `evaluated_not_renewed` / `evaluasi_skor < 11` rows: `tahun: 'Semua'` MUST fail fast; non-recommended rows count as evaluated (do not block Stage 3), are skipped during Stage 3 validation, and are excluded from Stage 4 upload gate.
5. Stage 4 lock when ANY row in scope is still pending supervisor evaluation OR pending admin validation (even if all currently validated rows uploaded final files): Stage 4 MUST remain locked until `belumDinilaiAtasanCount === 0`, `eligibleValidateCount === 0`, and `belumMengisiCount === 0`.

---

### Task 1: Pure Bulk-Stage Engine & Unit Tests

**Files:**
- Create: `src/server/legacy-api/kontrak-review-bulk.js`
- Create: `test/kontrak-review-bulk-stages.test.js`

**Interfaces:**
- Consumes: helper callbacks supplied by caller (`getLampiranUrl`, `parseJsonObjectSafe`, `isUsulanKontrakAlurBertahap`, `hasUsulanAtasanEvaluasiOrSkp`, `hasAllRequiredFinalBerkasApproved`, `getRejectedInitialAttachments`, `formatPeriodeKontrakRange`, `resolveUsulanStatusKepegawaian`, `hitungUmurDetail`, `isAdminDirectBuatKontrakRow`).
- Produces:
  - `normalizeBulkFilters(rawFilters)` -> `{ ok, message?, filters: { tahun, jenisPegawai, statusKepegawaian, umur } }`
  - `filterRowsByBulkScope(rows, filters, ctx)` -> filtered array of rows
  - `getInitialAttachmentKeysForRow(row, alurDosenAktif, helpers)` -> `string[]`
  - `getRequiredFinalAttachmentKeysForRow(row, helpers)` -> `string[]`
  - `computeBulkStageStatus(scopedRows, filters, alurDosenAktif, helpers)` -> `{ scope, totalUsulan, stage1, stage2, stage3, stage4 }`
  - `buildStage1RowPatch(row, alurDosenAktif, actorNip, helpers)` -> `{ updateFields, approvedKeys, becameReadyToGenerate } | null`
  - `buildStage3RowPatch(row, alurDosenAktif, actorNip, periodeSpec, helpers)` -> `{ updateFields, preservedExistingPeriode, appliedPeriode } | null`
  - `buildStage4RowPatch(row, alurDosenAktif, actorNip, helpers)` -> `{ updateFields, approvedKeys, newBerkasStatus, becameReadyToGenerate } | null`
  - `runBoundedEmailDispatch(items, sendFn, opts)` -> `Promise<{ sent, failed, skippedBudget }>`

- [ ] **Step 1: Write failing unit tests covering core rules and all 5 Review Focus edge cases**

Create `test/kontrak-review-bulk-stages.test.js` testing:
- `normalizeBulkFilters` rejects `'Semua'` and empty `tahun`, accepts `'2026'` + optional filters.
- `computeBulkStageStatus` & `buildStage1RowPatch`: approves only pending initial attachments; skips individually approved AND individually rejected (`lampiran_awal_catatan`) files; returns `null` for rows with 0 pending files; does not change `status` on staged rows.
- `computeBulkStageStatus` & `buildStage3RowPatch`: locks Stage 3 when any row is still pending supervisor evaluation; unlocks when `belumDinilaiAtasanCount === 0`; skips `evaluated_not_renewed` / `evaluasi_skor < 11` and already `validated_by_admin`; sets `periode_kontrak` + `form_data` on empty-period rows while preserving manual period (including when stored only in `form_data.periode_kontrak`).
- `computeBulkStageStatus` & `buildStage4RowPatch`: locks Stage 4 when any row is pending supervisor evaluation, pending admin validation, OR missing a required final attachment (including `sim_ab` for Pengemudi / `str_aktif` for Perawat); unlocks when 100% uploaded and at least 1 pending file; skips individually approved AND individually rejected (`berkas_kelengkapan_data.catatan`) files; sets `berkas_kelengkapan_status` to `'all_approved'` when complete vs `'revision_needed'` when any file remains rejected.
- `runBoundedEmailDispatch`: sends within concurrency/time budget and gracefully skips remainder when budget exceeded without throwing.

- [ ] **Step 2: Run test to verify failure**

Run: `node --test test/kontrak-review-bulk-stages.test.js`
Expected: FAIL (`Cannot find module '.../kontrak-review-bulk.js'`).

- [ ] **Step 3: Implement `src/server/legacy-api/kontrak-review-bulk.js`**

Implement all exported pure helpers matching exact signatures, status sets (`STAGED_FINAL_STATUSES`, `NOT_RENEWED_STATUSES`, `RECOMMENDED_STATUSES`), attachment alias resolution (`pas_foto`/`pasfoto`, `ijazah_transkrip`/`ijazah`, `keterangan_sehat`/`ket_sehat`, `berkas_kelengkapan_data`), driver/medis detection, and bounded email dispatch.

- [ ] **Step 4: Run test to verify pass**

Run: `node --test test/kontrak-review-bulk-stages.test.js`
Expected: PASS (all Task 1 tests green).

---

### Task 2: Server RPC Endpoints & Activity Log Registration

**Files:**
- Modify: `src/server/legacy-api/rpc.js` (import `./kontrak-review-bulk`, add shared scoped loader + 4 RPC methods, export internals)
- Modify: `src/lib/logs/activity-log.ts` (`TRACKED_RPC_METHODS`)
- Modify: `test/kontrak-review-bulk-stages.test.js` (add RPC contract & activity-log tests)

**Interfaces:**
- Consumes: `kontrakReviewBulk` exports from Task 1 + existing `rpc.js` helpers (`requireRole`, `getDb`, `fetchAllPaginated`, `getSystemSetting`, `fetchEmployeeReviewMetaMapByNips`, `buildEmployeeNameHintsMap`, `resolveEmployeeReviewMetaFromMap`, `resolveUsulanStatusKepegawaian`, `hitungUmurDetail`, `isAdminDirectBuatKontrakRow`, `isUsulanKontrakAlurBertahap`, `hasUsulanAtasanEvaluasiOrSkp`, `hasAllRequiredFinalBerkasApproved`, `getRejectedInitialAttachments`, `formatPeriodeKontrakRange`, `sendUsulanKontrakEmailSafe`).
- Produces:
  - RPC `getKontrakReviewBulkStageStatus([token, rawFilters])` -> `{ success, status, daftarTahun, ... }`
  - RPC `bulkApproveLampiranAwalKontrak([token, rawFilters])` -> `{ success, message, summary, status }`
  - RPC `bulkValidasiDanSetPeriodeKontrak([token, rawFilters, periodeInput, options])` -> `{ success, message, summary, status }`
  - RPC `bulkApproveLampiranLanjutanKontrak([token, rawFilters, options])` -> `{ success, message, summary, status }`
  - Activity-log entries for `bulkApproveLampiranAwalKontrak`, `bulkValidasiDanSetPeriodeKontrak`, `bulkApproveLampiranLanjutanKontrak`.

- [ ] **Step 1: Write failing tests for RPC contracts & `TRACKED_RPC_METHODS`**

Extend `test/kontrak-review-bulk-stages.test.js` to assert:
- All 4 RPC methods exist on `rpcHandler` (via mock request or `_internals`) and reject non-admin role (`normal` / `user`) with auth failure.
- `bulkValidasiDanSetPeriodeKontrak` and `bulkApproveLampiranLanjutanKontrak` enforce server-side gate and reject `tahun: 'Semua'`.
- `src/lib/logs/activity-log.ts` registers `bulkApproveLampiranAwalKontrak`, `bulkValidasiDanSetPeriodeKontrak`, and `bulkApproveLampiranLanjutanKontrak` in `TRACKED_RPC_METHODS`.

- [ ] **Step 2: Run test to verify failure**

Run: `node --test test/kontrak-review-bulk-stages.test.js`
Expected: FAIL on missing RPC exports and activity-log entries.

- [ ] **Step 3: Implement RPC methods in `src/server/legacy-api/rpc.js` and register in `src/lib/logs/activity-log.ts`**

- Import `kontrakReviewBulk = require('./kontrak-review-bulk')`.
- Add helper `loadScopedUsulanRowsForBulk_(db, rawFilters)` fetching active non-rejected rows with pagination, filtering out `isAdminDirectBuatKontrakRow`, enriching employee meta for `statusKepegawaian` & `umur` only when needed (or consistently via `fetchEmployeeReviewMetaMapByNips`), and returning `{ scopedRows, alurDosenAktif, filters, daftarTahun }`.
- Implement the 4 RPC methods using `requireRole(token, ['admin', 'super_admin'])`, enforcing server-side gates before mutating, running per-row DB updates only for non-null patches, returning refreshed `status` payload + transparent summary counts (`updatedCount`, `skippedApprovedOrRejectedCount`, `skippedNotRenewedCount`, `preservedPeriodeCount`, `appliedPeriodeCount`, `emailStats`), and handling `periode_kontrak` column fallback cleanly just like `updateUsulanKontrakPeriode`.
- Expose `kontrakReviewBulk` in `rpcHandler._internals`.
- Register the 3 mutation RPC methods in `TRACKED_RPC_METHODS` in `src/lib/logs/activity-log.ts`.

- [ ] **Step 4: Run tests to verify pass**

Run: `node --test test/kontrak-review-bulk-stages.test.js test/activity-logs.test.js`
Expected: PASS.

---

### Task 3: Initial-Screen Bulk Panel & Confirmation Modal UI (`Index v2.txt`, `Stylesheet v1.txt`, `JavaScriptClient v2.txt`)

**Files:**
- Modify: `Index v2.txt` (add `#kontrakReviewBulkStagePanel` in `#kontrakReviewUnitListState` and `#kontrakReviewBulkModal` overlay)
- Modify: `Stylesheet v1.txt` (add `.kontrak-bulk-*` light & dark mode responsive styles)
- Modify: `JavaScriptClient v2.txt` (add bulk panel state, RPC loader, renderer, filter sync, modal flow, and submit handler)
- Regenerate: `npm run sync-ui` (updates `src/generated/*` and `public/si-layaka-client.js`)
- Modify: `test/kontrak-review-bulk-stages.test.js` (add UI markup/wiring/syntax tests)

**Interfaces:**
- Consumes: the 4 RPC methods from Task 2, existing `formatKontrakPeriodeRange_`, `escapeHtml`, `showToast`, `setBtnLoading`, `loadKontrakReviewUnits`, `filterKontrakReviewUnits`, and main filter dropdown IDs (`kontrakReviewFilterTahun`, `kontrakReviewFilterJenisPegawai`, `kontrakReviewFilterStatusKepegawaian`, `kontrakReviewFilterUmur`).
- Produces:
  - Panel `#kontrakReviewBulkStagePanel` with target year `<select id="kontrakBulkTargetTahun">`, active scope summary, 3 stage cards (`#btnBulkStage1LampiranAwal`, `#btnBulkStage3ValidasiPeriode`, `#btnBulkStage4LampiranLanjutan`), and accessible status text.
  - Modal `#kontrakReviewBulkModal` with scope badge, summary breakdown, Stage 3 4-dropdown TMT/TST form + live preview, Stage 3/4 optional email checkbox, and confirm action.

- [ ] **Step 1: Add UI wiring & contract tests to `test/kontrak-review-bulk-stages.test.js`**

Assert:
- `Index v2.txt` contains `#kontrakReviewBulkStagePanel`, `#kontrakBulkTargetTahun`, `#btnBulkStage1LampiranAwal`, `#btnBulkStage3ValidasiPeriode`, `#btnBulkStage4LampiranLanjutan`, and `#kontrakReviewBulkModal` (`role="dialog"`, `aria-modal="true"`).
- `Stylesheet v1.txt` contains `.kontrak-bulk-panel` and `body.theme-dark .kontrak-bulk-panel`.
- `JavaScriptClient v2.txt` defines `loadKontrakReviewBulkStageStatus`, `renderKontrakReviewBulkStagePanel`, `openKontrakReviewBulkModal`, `submitKontrakReviewBulkAction` and invokes `loadKontrakReviewBulkStageStatus` from both `handleKontrakReviewSummarySuccess` and `filterKontrakReviewUnits`.

- [ ] **Step 2: Run test to verify failure**

Run: `node --test test/kontrak-review-bulk-stages.test.js`
Expected: FAIL on missing UI anchors/functions.

- [ ] **Step 3: Implement HTML, CSS, and Client JS, then run `npm run sync-ui`**

- Add `#kontrakReviewBulkStagePanel` right after `#adminBatasWaktuPanel` in `Index v2.txt`, and `#kontrakReviewBulkModal` next to `#kontrakReviewInfoModal`.
- Add clean, responsive light/dark styles in `Stylesheet v1.txt` matching `.atasan-admin-panel` and `.kontrak-info-modal-box` design tokens, WCAG AA contrast, clear disabled state styling, and mobile stacking.
- Add client JS functions in `JavaScriptClient v2.txt`:
  - Sync target year cleanly: if main `#kontrakReviewFilterTahun` is a specific year, mirror it into `#kontrakBulkTargetTahun`; if main filter is `'Semua'`, keep user's chosen bulk year or default to newest year in `daftarTahun`.
  - Use request sequence token so fast filter clicks never show stale counts.
  - Stage 3 modal pre-suggests TMT = `Januari (tahun + 1)` and TST = `Desember (tahun + 1)` with editable 4 dropdowns + live preview via `formatKontrakPeriodeRange_`.
  - On confirm, call matching RPC, show detailed toast summary, close modal, and refresh both `loadKontrakReviewUnits()` and `loadKontrakReviewBulkStageStatus()`.
- Run `npm run sync-ui` and `node --check public/si-layaka-client.js`.

- [ ] **Step 4: Run tests to verify pass**

Run: `node --test test/kontrak-review-bulk-stages.test.js`
Expected: PASS.

---

### Task 4: Full Verification Gate & Non-Regression Check

**Files:**
- Verify all modified/created files and generated outputs (`src/generated/*`, `public/si-layaka-client.js`).

- [ ] **Step 1: Run full verification suite**

Run:
1. `npm run sync-ui`
2. `node --check public/si-layaka-client.js`
3. `node --check src/server/legacy-api/kontrak-review-bulk.js`
4. `node --check src/server/legacy-api/rpc.js`
5. `npm run typecheck`
6. `npm run lint`
7. `npm test`

Expected: ALL exit code 0, zero TypeScript errors, zero ESLint errors, all tests PASS including all existing contract & KP4 suites.
