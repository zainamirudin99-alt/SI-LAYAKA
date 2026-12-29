const { describe, it } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL, fileURLToPath } = require("node:url");
const { registerHooks } = require("node:module");

// Node 24 native TS ESM resolver untuk import relatif tanpa ekstensi (seperti "./signer")
registerHooks({
  resolve(specifier, context, nextResolve) {
    if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const candidateTs = path.resolve(parentDir, `${specifier}.ts`);
      if (fs.existsSync(candidateTs)) {
        return { url: pathToFileURL(candidateTs).href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
});

const atasanChange = require("../src/lib/kp4/atasan-change.ts");
const signer = require("../src/lib/kp4/signer.ts");

function readRepoFile(relPath) {
  return fs.readFileSync(path.resolve(__dirname, "..", relPath), "utf8");
}

describe("KP4 Ubah Atasan Langsung — Pure State Machine & Helpers", () => {
  it("canRequestKp4AtasanChange hanya mengizinkan status sebelum dikirim ke atasan", () => {
    assert.strictEqual(atasanChange.canRequestKp4AtasanChange("draft"), true);
    assert.strictEqual(atasanChange.canRequestKp4AtasanChange("menunggu_ttd_pengusul"), true);
    assert.strictEqual(atasanChange.canRequestKp4AtasanChange("dikembalikan_perbaikan"), true);

    assert.strictEqual(atasanChange.canRequestKp4AtasanChange("menunggu_ttd_atasan"), false);
    assert.strictEqual(atasanChange.canRequestKp4AtasanChange("menunggu_review_atasan"), false);
    assert.strictEqual(atasanChange.canRequestKp4AtasanChange("disetujui"), false);
    assert.strictEqual(atasanChange.canRequestKp4AtasanChange("selesai"), false);
    assert.strictEqual(atasanChange.canRequestKp4AtasanChange(""), false);
  });

  it("extractKp4AtasanChangeRequest & status predicates membedakan in-progress vs awaiting-admin vs final", () => {
    assert.strictEqual(atasanChange.extractKp4AtasanChangeRequest(null), null);
    assert.strictEqual(atasanChange.extractKp4AtasanChangeRequest({}), null);
    assert.strictEqual(
      atasanChange.extractKp4AtasanChangeRequest({ ubah_atasan: { status: "unknown" } }),
      null
    );

    const stage1 = atasanChange.extractKp4AtasanChangeRequest({
      ubah_atasan: {
        id: "KP4-UA-1",
        status: "pending_edit_permission",
        alasan: "Atasan langsung mutasi",
        atasan_awal_nip: "198001012005011001",
        atasan_awal_nama: "Atasan Lama",
        requested_at: "2026-12-29T01:00:00Z",
      },
    });
    assert.ok(stage1);
    assert.strictEqual(stage1.status, "pending_edit_permission");
    assert.strictEqual(atasanChange.isKp4AtasanChangeInProgress(stage1), true);
    assert.strictEqual(atasanChange.isKp4AtasanChangeAwaitingAdmin(stage1), true);

    const permitted = atasanChange.extractKp4AtasanChangeRequest({
      ubah_atasan: { ...stage1, status: "edit_permitted" },
    });
    assert.strictEqual(atasanChange.isKp4AtasanChangeInProgress(permitted), true);
    assert.strictEqual(atasanChange.isKp4AtasanChangeAwaitingAdmin(permitted), false);

    const stage2 = atasanChange.extractKp4AtasanChangeRequest({
      ubah_atasan: {
        ...stage1,
        status: "pending_change_approval",
        atasan_baru_nip: "197901012005011002",
        atasan_baru_nama: "Atasan Baru",
      },
    });
    assert.strictEqual(atasanChange.isKp4AtasanChangeInProgress(stage2), true);
    assert.strictEqual(atasanChange.isKp4AtasanChangeAwaitingAdmin(stage2), true);

    const approved = atasanChange.extractKp4AtasanChangeRequest({
      ubah_atasan: {
        ...stage2,
        status: "approved",
        atasan_baru_tutam: "Kepala Bagian Umum",
        atasan_baru_unit: "Fakultas Teknik",
        atasan_baru_source: "atasan_langsung_tendik",
      },
    });
    assert.strictEqual(atasanChange.isKp4AtasanChangeInProgress(approved), false);
    assert.strictEqual(atasanChange.isKp4AtasanChangeAwaitingAdmin(approved), false);

    const rejected = atasanChange.extractKp4AtasanChangeRequest({
      ubah_atasan: { ...stage1, status: "rejected" },
    });
    assert.strictEqual(atasanChange.isKp4AtasanChangeInProgress(rejected), false);
    assert.strictEqual(atasanChange.isKp4AtasanChangeAwaitingAdmin(rejected), false);
  });

  it("resolveEffectiveKp4Signer mempertahankan signer otomatis jika belum approved dan menimpa jika sudah approved", () => {
    const failedAuto = {
      ok: false,
      code: "SIGNER_NOT_FOUND",
      message: "Tidak ditemukan",
      employeeCategory: "TENDIK",
      targetRoleLabel: "Supervisor",
      signer: null,
      candidates: [],
    };

    // Pending -> tetap pakai auto
    const pendingMeta = {
      ubah_atasan: {
        status: "pending_change_approval",
        atasan_baru_nip: "197901012005011002",
        atasan_baru_nama: "Atasan Baru",
      },
    };
    const resPending = atasanChange.resolveEffectiveKp4Signer(failedAuto, pendingMeta);
    assert.strictEqual(resPending.ok, false);
    assert.strictEqual(resPending.signer, null);

    // Approved -> override sukses walau auto signer semula gagal
    const approvedMeta = {
      ubah_atasan: {
        status: "approved",
        atasan_baru_nip: "197901012005011002",
        atasan_baru_nama: "Dr. Budi Santoso",
        atasan_baru_jabatan: "Wakil Dekan II",
        atasan_baru_tutam: "Wakil Dekan II",
        atasan_baru_unit: "Fakultas Teknik",
        atasan_baru_level: "WAKIL_DEKAN_II",
        atasan_baru_source: "atasan_langsung_dosen",
      },
    };
    const resApproved = atasanChange.resolveEffectiveKp4Signer(failedAuto, approvedMeta);
    assert.strictEqual(resApproved.ok, true);
    assert.strictEqual(resApproved.code, "OK");
    assert.strictEqual(resApproved.signer.nip, "197901012005011002");
    assert.strictEqual(resApproved.signer.nama_lengkap, "Dr. Budi Santoso");
    assert.strictEqual(resApproved.signer.tutam, "Wakil Dekan II");
    assert.strictEqual(resApproved.signer.source, "atasan_langsung_dosen");
  });

  it("buildNextResolutionMetaWithAtasanChange menjaga field meta lain dan menghapus ubah_atasan saat null", () => {
    const existing = { autoMethod: "tendik_supervisor", atasanTutam: "Supervisor Lama" };
    const reqApproved = atasanChange.extractKp4AtasanChangeRequest({
      ubah_atasan: {
        id: "KP4-UA-2",
        status: "approved",
        atasan_baru_nip: "197801012003011009",
        atasan_baru_nama: "Manajer Baru",
        atasan_baru_tutam: "Manajer Tata Usaha",
      },
    });
    const next = atasanChange.buildNextResolutionMetaWithAtasanChange(existing, reqApproved);
    assert.strictEqual(next.autoMethod, "tendik_supervisor");
    assert.strictEqual(next.atasanTutam, "Manajer Tata Usaha");
    assert.strictEqual(next.ubah_atasan.status, "approved");

    const cleared = atasanChange.buildNextResolutionMetaWithAtasanChange(next, null);
    assert.strictEqual(cleared.autoMethod, "tendik_supervisor");
    assert.strictEqual("ubah_atasan" in cleared, false);
  });
});

describe("KP4 Ubah Atasan Langsung — Unit Es. II Candidate Filtering", () => {
  it("listKp4AtasanCandidatesInUnitEs2FromData hanya menampilkan atasan aktif pada Unit Es. II pengusul, anti-self, dan bebas duplikat", () => {
    const emp = {
      nip: "199001012020011001",
      nama_lengkap: "Pengusul FT",
      unit_es_ii: "Fakultas Teknik",
      jenis_peg: "Tenaga Kependidikan",
    };

    const datasets = {
      tendikRows: [
        // Diri sendiri -> harus dikecualikan
        {
          nip: "199001012020011001",
          nama_lengkap: "Pengusul FT",
          detail_tutam: "Supervisor Bagian",
          jabatan_level: "SUPERVISOR",
          unit_es_ii: "Fakultas Teknik",
          unit_kerja: "Bagian Umum",
          aktif: true,
        },
        // Valid FT
        {
          nip: "198101012008012002",
          nama_lengkap: "Siti Rahayu, S.T.",
          detail_tutam: "Supervisor Akademik",
          jabatan_level: "SUPERVISOR",
          unit_es_ii: "Fakultas Teknik",
          unit_kerja: "Subbagian Akademik",
          aktif: true,
        },
        // Nonaktif (aktif: false) -> harus dikecualikan
        {
          nip: "197501012000011003",
          nama_lengkap: "Nonaktif FT",
          detail_tutam: "Manajer",
          jabatan_level: "MANAJER",
          unit_es_ii: "Fakultas Teknik",
          unit_kerja: "Bagian Tata Usaha",
          aktif: false,
        },
        // Unit lain -> harus dikecualikan
        {
          nip: "198202022009011004",
          nama_lengkap: "Supervisor Hukum",
          detail_tutam: "Supervisor",
          jabatan_level: "SUPERVISOR",
          unit_es_ii: "Fakultas Hukum",
          unit_kerja: "Subbagian Akademik",
          aktif: true,
        },
      ],
      dosenRows: [
        {
          nip: "197205051999031005",
          nama_lengkap: "Dr. Ir. Ahmad Fauzi",
          detail_tutam: "Wakil Dekan II",
          jabatan_level: "WAKIL_DEKAN",
          unit_es_ii: "Fakultas Teknik",
          prodi: "Teknik Sipil",
          aktif: true,
        },
        // Duplikat NIP dengan pimpinan -> hanya muncul sekali
        {
          nip: "196808081994031006",
          nama_lengkap: "Prof. Dr. Dekan FT",
          detail_tutam: "Dekan",
          jabatan_level: "DEKAN",
          unit_es_ii: "Fakultas Teknik",
          prodi: "Fakultas Teknik",
          aktif: true,
        },
      ],
      atasanRows: [
        {
          nip: "198404042010011007",
          nama_lengkap: "Bambang Wijaya, M.M.",
          jabatan: "Manajer Tata Usaha",
          detail_tutam: "Manajer Tata Usaha",
          unit_es_ii: "Fakultas Teknik",
          aktif: true,
        },
      ],
      pimpinanRows: [
        {
          nama_pimpinan: "Prof. Dr. Dekan FT",
          kategori_pimpinan: "DEKAN",
          unit_es_ii: "Fakultas Teknik",
        },
        {
          nama_pimpinan: "Prof. Dekan FH",
          kategori_pimpinan: "DEKAN",
          unit_es_ii: "Fakultas Hukum",
        },
      ],
      dataUtamaLookup: [
        {
          nip: "196808081994031006",
          nama_lengkap: "Prof. Dr. Dekan FT",
          jabatan: "Dekan Fakultas Teknik",
          unit_es_ii: "Fakultas Teknik",
        },
        {
          nip: "196501011990031008",
          nama_lengkap: "Prof. Dekan FH",
          jabatan: "Dekan Fakultas Hukum",
          unit_es_ii: "Fakultas Hukum",
        },
      ],
    };

    const result = signer.listKp4AtasanCandidatesInUnitEs2FromData(emp, datasets);
    const nips = result.map((r) => r.nip);
    assert.strictEqual(result.length, 4);
    assert.ok(!nips.includes("199001012020011001"), "Tidak boleh menyertakan NIP pengusul sendiri");
    assert.ok(!nips.includes("197501012000011003"), "Tidak boleh menyertakan atasan nonaktif");
    assert.ok(!nips.includes("198202022009011004"), "Tidak boleh menyertakan atasan dari Fakultas Hukum");
    assert.ok(!nips.includes("196501011990031008"), "Tidak boleh menyertakan pimpinan dari Fakultas Hukum");
    assert.strictEqual(new Set(nips).size, 4, "Tidak boleh ada duplikat NIP");
    // Terurut abjad A-Z
    assert.deepStrictEqual(
      result.map((r) => r.nama_lengkap),
      [
        "Bambang Wijaya, M.M.",
        "Dr. Ir. Ahmad Fauzi",
        "Prof. Dr. Dekan FT",
        "Siti Rahayu, S.T.",
      ]
    );
  });

  it("memprioritaskan kolom detail_tutam lengkap dari atasan_langsung saat atasan_langsung_tendik hanya menyimpan teks generik 'Manajer'", () => {
    const emp = {
      nip: "H.7.199803202024051001",
      nama_lengkap: "Rifki Rokhanudin, S.Si.",
      jenis_peg: "Tenaga Kependidikan",
      unit_es_ii: "Direktorat Organisasi dan Sumber Daya Manusia",
    };

    const datasets = {
      tendikRows: [
        {
          nip: "197610251999031004",
          nama_lengkap: "Srianto, S.H., M.Si.",
          jabatan: "Manajer",
          detail_tutam: "Manajer",
          jabatan_level: "MANAJER",
          unit_es_ii: "Direktorat Organisasi dan Sumber Daya Manusia",
          unit_kerja: "Direktorat Organisasi dan Sumber Daya Manusia",
          aktif: true,
        },
      ],
      dosenRows: [],
      atasanRows: [
        {
          nip: "197610251999031004",
          nama_lengkap: "Srianto, S.H., M.Si.",
          jabatan: "Manajer",
          detail_tutam: "Manajer Bagian Organisasi, Perencanaan dan Layanan Kepegawaian",
          unit_es_ii: "Direktorat Organisasi dan Sumber Daya Manusia",
          unit_es_iii: "Organisasi, Perencanaan dan Layanan Kepegawaian",
          aktif: true,
        },
      ],
      pimpinanRows: [],
    };

    const result = signer.listKp4AtasanCandidatesInUnitEs2FromData(emp, datasets);
    assert.strictEqual(result.length, 1);
    assert.strictEqual(
      result[0].tutam,
      "Manajer Bagian Organisasi, Perencanaan dan Layanan Kepegawaian"
    );
    assert.strictEqual(
      result[0].jabatan,
      "Manajer Bagian Organisasi, Perencanaan dan Layanan Kepegawaian"
    );
    assert.strictEqual(signer.isGenericAtasanRoleLabel("Manajer"), true);
    assert.strictEqual(
      signer.isGenericAtasanRoleLabel("Manajer Bagian Organisasi, Perencanaan dan Layanan Kepegawaian"),
      false
    );
  });
});

describe("KP4 Ubah Atasan Langsung — API Routes & UI Contract", () => {
  it("route pengusul /api/kp4/pengajuan/[id]/atasan-change menegakkan owner, edit_permitted, anti-self, dan Unit Es. II", () => {
    const src = readRepoFile("src/app/api/kp4/pengajuan/[id]/atasan-change/route.ts");
    assert.match(src, /canEditKp4Pengajuan\(user, existing\)/);
    assert.match(src, /canRequestKp4AtasanChange\(existing\.status\)/);
    assert.match(src, /currentReq\.status !== "edit_permitted"/);
    assert.match(src, /targetAtasanNip === cleanNip\(user\.nip\)/);
    assert.match(src, /listKp4AtasanCandidatesInUnitEs2FromDb\(db, employee\)/);
    assert.match(src, /atasan_change_permission_requested/);
    assert.match(src, /atasan_change_candidate_submitted/);
    assert.match(src, /atasan_change_cancelled/);
  });

  it("route admin /api/kp4/atasan-requests menegakkan user.isAdmin, 4 aksi validasi, update atasan_*, dan regenerasi dokumen", () => {
    const src = readRepoFile("src/app/api/kp4/atasan-requests/route.ts");
    assert.match(src, /if \(!user\.isAdmin\)/);
    assert.match(src, /approve_permission/);
    assert.match(src, /reject_permission/);
    assert.match(src, /approve_change/);
    assert.match(src, /reject_change/);
    assert.match(src, /atasan_nip:\s*currentReq\.atasan_baru_nip/);
    assert.match(src, /generateAndStoreKp4Document/);
  });

  it("route sign & PATCH menghormati override atasan yang disetujui Admin dan memblokir submit saat proses ubah berjalan", () => {
    const signSrc = readRepoFile("src/app/api/kp4/pengajuan/[id]/sign/route.ts");
    assert.match(signSrc, /isKp4AtasanChangeInProgress/);
    assert.match(signSrc, /resolveEffectiveKp4Signer/);

    const patchSrc = readRepoFile("src/app/api/kp4/pengajuan/[id]/route.ts");
    assert.match(patchSrc, /resolveEffectiveKp4Signer/);
    assert.match(patchSrc, /delete nextResolutionMeta\.ubah_atasan/);
  });

  it("UI Buat KP4 Step 3 menyediakan toggle Ubah Atasan Langsung dan Dashboard KP4 merender panel validasi Admin", () => {
    const step3Src = readRepoFile("src/components/kp4/Kp4PostGenerateSteps.tsx");
    assert.match(step3Src, /role="switch"/);
    assert.match(step3Src, /Ubah Atasan Langsung/);
    assert.match(step3Src, /\/atasan-change/);
    assert.match(step3Src, /Ajukan Izin Ubah Atasan Langsung/);
    assert.match(step3Src, /Ajukan Atasan Langsung Baru/);
    assert.match(step3Src, /!atasanChangeInProgress/);

    const dashSrc = readRepoFile("src/components/kp4/Kp4DashboardPanel.tsx");
    assert.match(dashSrc, /Kp4AtasanRequestsPanel/);

    const adminPanelSrc = readRepoFile("src/components/kp4/Kp4AtasanRequestsPanel.tsx");
    assert.match(adminPanelSrc, /\/api\/kp4\/atasan-requests/);
    assert.match(adminPanelSrc, /approve_permission/);
    assert.match(adminPanelSrc, /reject_permission/);
    assert.match(adminPanelSrc, /approve_change/);
    assert.match(adminPanelSrc, /reject_change/);
  });
});
