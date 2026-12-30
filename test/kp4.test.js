const { describe, it } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL, fileURLToPath } = require("node:url");
const { registerHooks } = require("node:module");
const zlib = require("node:zlib");
const PizZip = require("pizzip");

// Node 24 native TS ESM resolver untuk import relatif tanpa ekstensi (seperti "./constants")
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

const routes = require("../src/lib/routes.ts");
const constants = require("../src/lib/kp4/constants.ts");
const currency = require("../src/lib/kp4/currency.ts");
const drive = require("../src/lib/kp4/drive.ts");
const kp4Auth = require("../src/lib/kp4/permissions.ts");
const signer = require("../src/lib/kp4/signer.ts");
const docLib = require("../src/lib/kp4/document.ts");
const dashLib = require("../src/lib/kp4/dashboard.ts");
const apiHelpers = require("../src/lib/kp4/validation.ts");

/**
 * Helper: membangun data URL PNG 8-bit RGBA valid (16x16) untuk uji tanda tangan & embedding DOCX/PDF.
 */
function makeValidTestPngDataUrl() {
  const width = 16;
  const height = 16;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter None
    for (let x = 0; x < width; x++) {
      const idx = y * (stride + 1) + 1 + x * 4;
      raw[idx] = 17;
      raw[idx + 1] = 24;
      raw[idx + 2] = 39;
      raw[idx + 3] = x === y ? 255 : 0;
    }
  }
  const idat = zlib.deflateSync(raw);

  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const typeBuf = Buffer.from(type, "ascii");
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
  };

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString("base64")}`;
}

describe("KP4 — Routing, Sidebar Placement & RBAC Access Control", () => {
  it("semua 4 rute kanonis KP4 terdaftar, /kp4/pengaturan dihapus, dan breadcrumb 3 level akurat", () => {
    const paths = ["/kp4", "/kp4/buat", "/kp4/review", "/kp4/dashboard"];
    for (const p of paths) {
      const r = routes.resolveRouteByPath(p);
      assert.ok(r, `Route ${p} harus terdaftar`);
      assert.strictEqual(r.view, "kp4");
      assert.strictEqual(r.subType, "kp4");
    }

    assert.strictEqual(routes.resolveRouteByPath("/kp4/pengaturan"), null);

    const crumbs = routes.buildBreadcrumbs(routes.resolveRouteByPath("/kp4/dashboard"));
    assert.deepStrictEqual(crumbs, [
      { label: "SI-LAYAKA", href: "/profil", current: false },
      { label: "KP4", href: "/kp4", current: false },
      { label: "Dashboard dan Pengaturan KP4", href: "/kp4/dashboard", current: true },
    ]);

    assert.strictEqual(
      routes.canAccessRoute(routes.resolveRouteByPath("/kp4/dashboard"), { role: "user" }),
      false
    );
    assert.strictEqual(
      routes.canAccessRoute(routes.resolveRouteByPath("/kp4/dashboard"), { role: "normal" }),
      false
    );
    assert.strictEqual(
      routes.canAccessRoute(routes.resolveRouteByPath("/kp4/dashboard"), { role: "admin" }),
      true
    );
    assert.strictEqual(
      routes.canAccessRoute(routes.resolveRouteByPath("/kp4/dashboard"), { role: "super_admin" }),
      true
    );
  });

  it("menu KP4 pada SidebarNav ditempatkan tepat di bawah menu Kontrak dengan tepat 3 sub-menu (tanpa Pengaturan Admin)", () => {
    const sidebarSrc = fs.readFileSync(
      path.resolve(__dirname, "..", "src", "components", "layout", "SidebarNav.tsx"),
      "utf8"
    );
    const idxKontrak = sidebarSrc.indexOf('id="navGroupKontrak"');
    const idxKp4 = sidebarSrc.indexOf('id="navGroupKp4"');
    const idxPmk = sidebarSrc.indexOf('id="navPmk"');

    assert.ok(idxKontrak > 0 && idxKp4 > idxKontrak && idxPmk > idxKp4);
    assert.match(sidebarSrc, /id="navSubKp4Buat"/);
    assert.match(sidebarSrc, /id="navSubKp4Review"/);
    assert.match(sidebarSrc, /id="navSubKp4Dashboard"/);
    assert.match(sidebarSrc, /Dashboard dan Pengaturan KP4/);
    assert.ok(!sidebarSrc.includes("navSubKp4Pengaturan"), "Sub-menu Pengaturan Admin harus dihapus");
  });

  it("Kp4Workspace tanpa duplikat header/tab bar, Kontrol Akses dipindah ke Dashboard, dan Template KP4 terintegrasi di Menu Template", () => {
    const workspaceSrc = fs.readFileSync(
      path.resolve(__dirname, "..", "src", "components", "kp4", "Kp4Workspace.tsx"),
      "utf8"
    );
    const dashPanelSrc = fs.readFileSync(
      path.resolve(__dirname, "..", "src", "components", "kp4", "Kp4DashboardPanel.tsx"),
      "utf8"
    );
    const rpcSrc = fs.readFileSync(
      path.resolve(__dirname, "..", "src", "server", "legacy-api", "rpc.js"),
      "utf8"
    );
    const tplViewSrc = fs.readFileSync(
      path.resolve(__dirname, "..", "src", "generated", "views", "view-template.html"),
      "utf8"
    );

    assert.ok(!workspaceSrc.includes("kp4-hero"), "Header duplikat kp4-hero harus dihapus");
    assert.ok(!workspaceSrc.includes("kp4-tabs"), "Tab bar duplikat kp4-tabs harus dihapus");
    assert.ok(
      !fs.existsSync(path.resolve(__dirname, "..", "src", "components", "kp4", "Kp4AdminSettingsPanel.tsx")),
      "Kp4AdminSettingsPanel.tsx harus sudah dihapus"
    );

    // Toggle kontrol akses berpindah ke Dashboard KP4
    assert.match(dashPanelSrc, /Kontrol Akses Menu KP4/);
    assert.match(dashPanelSrc, /role="switch"/);
    assert.match(dashPanelSrc, /\/api\/kp4\/settings/);

    // Template KP4 (PNS & Pegawai Tetap Undip Non ASN) terintegrasi pada Menu Template
    assert.match(rpcSrc, /'KP4':\['PNS','Pegawai Tetap Undip Non ASN'\]/);
    assert.match(tplViewSrc, /<option value="KP4">KP4<\/option>/);

    // Pemetaan sub_menu Menu Template ke kategori PNS vs PTU ketat
    assert.strictEqual(constants.matchMenuTemplateCategory("PNS", "PNS"), true);
    assert.strictEqual(constants.matchMenuTemplateCategory("PNS", "PTU"), false);
    assert.strictEqual(constants.matchMenuTemplateCategory("Pegawai Tetap Undip Non ASN", "PTU"), true);
    assert.strictEqual(constants.matchMenuTemplateCategory("Pegawai Tetap Undip Non ASN", "PNS"), false);
  });

  it("evaluateKp4Access menegakkan hak akses Admin, Super Admin, User, Akun Normal, dan Atasan", () => {
    // Admin & Super Admin tetap penuh meski kedua toggle mati
    const admin = kp4Auth.evaluateKp4Access({
      role: "admin",
      userToggleEnabled: false,
      normalToggleEnabled: false,
      incomingReviewCount: 0,
      pendingReviewCount: 0,
    });
    assert.strictEqual(admin.canBuat, true);
    assert.strictEqual(admin.canReview, true);
    assert.strictEqual(admin.canDashboard, true);
    assert.strictEqual(admin.canPengaturan, true);

    const superAdmin = kp4Auth.evaluateKp4Access({
      role: "super_admin",
      userToggleEnabled: false,
      normalToggleEnabled: false,
      incomingReviewCount: 0,
      pendingReviewCount: 0,
    });
    assert.strictEqual(superAdmin.canPengaturan, true);
    assert.strictEqual(superAdmin.canDashboard, true);

    // Role User saat toggle OFF vs ON
    const userOff = kp4Auth.evaluateKp4Access({
      role: "user",
      userToggleEnabled: false,
      normalToggleEnabled: true,
      incomingReviewCount: 0,
      pendingReviewCount: 0,
    });
    assert.strictEqual(userOff.canBuat, false);
    assert.strictEqual(userOff.canSeeMenu, false);
    assert.strictEqual(userOff.canDashboard, false);

    const userOn = kp4Auth.evaluateKp4Access({
      role: "user",
      userToggleEnabled: true,
      normalToggleEnabled: false,
      incomingReviewCount: 0,
      pendingReviewCount: 0,
    });
    assert.strictEqual(userOn.canBuat, true);
    assert.strictEqual(userOn.canSeeMenu, true);
    assert.strictEqual(userOn.canDashboard, false);
    assert.strictEqual(userOn.canPengaturan, false);

    // Akun Normal saat toggle OFF vs ON
    const normalOff = kp4Auth.evaluateKp4Access({
      role: "normal",
      userToggleEnabled: true,
      normalToggleEnabled: false,
      incomingReviewCount: 0,
      pendingReviewCount: 0,
    });
    assert.strictEqual(normalOff.canSeeMenu, false);

    const normalOn = kp4Auth.evaluateKp4Access({
      role: "normal",
      userToggleEnabled: false,
      normalToggleEnabled: true,
      incomingReviewCount: 0,
      pendingReviewCount: 0,
    });
    assert.strictEqual(normalOn.canBuat, true);
    assert.strictEqual(normalOn.canSeeMainDashboardKp4, false);

    // Atasan dengan pengajuan bawahan tetap mendapat akses Review KP4 meski toggle OFF
    const atasanWithIncoming = kp4Auth.evaluateKp4Access({
      role: "normal",
      userToggleEnabled: false,
      normalToggleEnabled: false,
      incomingReviewCount: 2,
      pendingReviewCount: 1,
    });
    assert.strictEqual(atasanWithIncoming.canSeeMenu, true);
    assert.strictEqual(atasanWithIncoming.canReview, true);
    assert.strictEqual(atasanWithIncoming.canBuat, false);
  });

  it("guard anti-IDOR mencegah akses lintas pengguna, manipulasi TTD atasan, dan self-approval", () => {
    const rec = {
      nip: "199001012015011001",
      atasan_nip: "197501012000011001",
      status: "menunggu_review_atasan",
    };

    assert.strictEqual(kp4Auth.canReadKp4Pengajuan({ nip: "199001012015011001", role: "normal" }, rec), true);
    assert.strictEqual(kp4Auth.canReadKp4Pengajuan({ nip: "197501012000011001", role: "normal" }, rec), true);
    assert.strictEqual(kp4Auth.canReadKp4Pengajuan({ nip: "199999999999999999", role: "normal" }, rec), false);
    assert.strictEqual(kp4Auth.canReadKp4Pengajuan({ nip: "198888888888888888", role: "admin" }, rec), true);

    // Pengusul tidak bisa review/menyetujui miliknya sendiri & atasan lain ditolak
    assert.strictEqual(kp4Auth.canReviewKp4Pengajuan({ nip: "199001012015011001", role: "admin" }, rec), false);
    assert.strictEqual(kp4Auth.canReviewKp4Pengajuan({ nip: "197777777777777777", role: "admin" }, rec), false);
    assert.strictEqual(kp4Auth.canReviewKp4Pengajuan({ nip: "197501012000011001", role: "normal" }, rec), true);

    // Self-assigned edge case tetap ditolak
    assert.strictEqual(
      kp4Auth.canReviewKp4Pengajuan(
        { nip: "197501012000011001", role: "super_admin" },
        { nip: "197501012000011001", atasan_nip: "197501012000011001", status: "menunggu_review_atasan" }
      ),
      false
    );

    // Atasan tidak dapat mengintip draft yang belum dikirim
    assert.strictEqual(
      kp4Auth.canReadKp4Pengajuan(
        { nip: "197501012000011001", role: "normal" },
        { nip: "199001012015011001", atasan_nip: "197501012000011001", status: "draft" }
      ),
      false
    );
  });
});

describe("KP4 — Penentuan Atasan & Penandatangan Otomatis (6 Tier Tendik & Dosen + Anti Lintas Unit)", () => {
  const datasets = {
    tendikRows: [
      {
        nip: "198101012005011001",
        nama_lengkap: "Budi Supervisor SDM",
        jabatan: "Supervisor Subbagian Kepegawaian",
        jabatan_level: "SUPERVISOR",
        unit_es_ii: "Direktorat Organisasi dan SDM",
        unit_kerja: "Subbagian Kepegawaian",
        unit_norm: "kepegawaian",
        aktif: true,
      },
      {
        nip: "198202022005012002",
        nama_lengkap: "Sari Supervisor Keuangan",
        jabatan: "Supervisor Subbagian Kepegawaian",
        jabatan_level: "SUPERVISOR",
        unit_es_ii: "Fakultas Teknik",
        unit_kerja: "Subbagian Kepegawaian",
        unit_norm: "kepegawaian",
        aktif: true,
      },
      {
        nip: "197503032000011003",
        nama_lengkap: "Andi Manajer SDM",
        jabatan: "Manajer Bagian Tata Usaha",
        jabatan_level: "MANAJER",
        unit_es_ii: "Direktorat Organisasi dan SDM",
        unit_kerja: "Bagian Tata Usaha",
        unit_norm: "tata usaha",
        aktif: true,
      },
      {
        nip: "197604042001012004",
        nama_lengkap: "Rina Manajer Teknik",
        jabatan: "Manajer Bagian Tata Usaha",
        jabatan_level: "MANAJER",
        unit_es_ii: "Fakultas Teknik",
        unit_kerja: "Bagian Tata Usaha",
        unit_norm: "tata usaha",
        aktif: true,
      },
    ],
    dosenRows: [
      {
        nip: "197805052002121005",
        nama_lengkap: "Dr. Eko Kaprodi Informatika",
        jabatan: "Ketua Program Studi S1 Informatika",
        jabatan_level: "KETUA_PRODI",
        unit_es_ii: "Fakultas Sains dan Matematika",
        prodi: "S1 Informatika",
        prodi_norm: "s1 informatika",
        aktif: true,
      },
      {
        nip: "197906062003122006",
        nama_lengkap: "Dr. Nia Kaprodi Fisika",
        jabatan: "Ketua Program Studi S1 Fisika",
        jabatan_level: "KETUA_PRODI",
        unit_es_ii: "Fakultas Sains dan Matematika",
        prodi: "S1 Fisika",
        prodi_norm: "s1 fisika",
        aktif: true,
      },
    ],
    atasanRows: [
      {
        nip: "197001011995011010",
        nama_lengkap: "Prof. Dr. Direktur SDM",
        detail_tutam: "Direktur Direktorat Organisasi dan SDM",
        unit_es_ii: "Direktorat Organisasi dan SDM",
        unit_es_ii_norm: "direktorat organisasi dan sdm",
        aktif: true,
      },
      {
        nip: "196802021993011011",
        nama_lengkap: "Prof. Dr. Dekan FSM",
        detail_tutam: "Dekan Fakultas Sains dan Matematika",
        unit_es_ii: "Fakultas Sains dan Matematika",
        unit_es_ii_norm: "fakultas sains dan matematika",
        aktif: true,
      },
      {
        nip: "196903031994011012",
        nama_lengkap: "Prof. Dr. Dekan Teknik",
        detail_tutam: "Dekan Fakultas Teknik",
        unit_es_ii: "Fakultas Teknik",
        unit_es_ii_norm: "fakultas teknik",
        aktif: true,
      },
      {
        nip: "196504041990011099",
        nama_lengkap: "Prof. Dr. Suharnomo, S.E., M.Si.",
        detail_tutam: "Rektor Universitas Diponegoro",
        unit_es_ii: "Universitas Diponegoro",
        unit_es_ii_norm: "universitas diponegoro",
        aktif: true,
      },
      {
        nip: "196605051991011088",
        nama_lengkap: "Prof. Dr. Wakil Rektor",
        detail_tutam: "Wakil Rektor Sumber Daya",
        unit_es_ii: "Universitas Diponegoro",
        unit_es_ii_norm: "universitas diponegoro",
        aktif: true,
      },
    ],
    pimpinanRows: [],
  };

  it("1) Tendik Staff -> Supervisor yang cocok unit_es_ii & unit_es_iv (tidak pernah lintas unit)", () => {
    const res = signer.resolveKp4SignerFromData(
      {
        nip: "199508102022011001",
        nama_lengkap: "Dimas Staff",
        jenis_peg: "Tendik",
        jabatan: "Pengadministrasi Umum",
        unit_es_ii: "Direktorat Organisasi dan SDM",
        unit_es_iii: "Bagian Tata Usaha",
        unit_es_iv: "Subbagian Kepegawaian",
      },
      datasets
    );
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.employeeTier, "TENDIK_STAFF");
    assert.strictEqual(res.signer.nip, "198101012005011001");
  });

  it("2) Tendik Supervisor -> Manajer di unit kerja yang sama", () => {
    const res = signer.resolveKp4SignerFromData(
      {
        nip: "198101012005011001",
        nama_lengkap: "Budi Supervisor SDM",
        jenis_peg: "Tendik",
        jabatan: "Supervisor",
        unit_es_ii: "Direktorat Organisasi dan SDM",
        unit_es_iii: "Bagian Tata Usaha",
        unit_es_iv: "Subbagian Kepegawaian",
      },
      datasets
    );
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.employeeTier, "TENDIK_SUPERVISOR");
    assert.strictEqual(res.signer.nip, "197503032000011003");
  });

  it("3) Tendik Manajer -> Direktur / Dekan / Kepala / Wakil Direktur di unit kerja yang sama", () => {
    const resSdm = signer.resolveKp4SignerFromData(
      {
        nip: "197503032000011003",
        nama_lengkap: "Andi Manajer SDM",
        jenis_peg: "Tendik",
        jabatan: "Manajer",
        unit_es_ii: "Direktorat Organisasi dan SDM",
        unit_es_iii: "Bagian Tata Usaha",
      },
      datasets
    );
    assert.strictEqual(resSdm.ok, true);
    assert.strictEqual(resSdm.employeeTier, "TENDIK_MANAJER");
    assert.strictEqual(resSdm.signer.nip, "197001011995011010");

    const resTeknik = signer.resolveKp4SignerFromData(
      {
        nip: "197604042001012004",
        nama_lengkap: "Rina Manajer Teknik",
        jenis_peg: "Tendik",
        jabatan: "Manajer",
        unit_es_ii: "Fakultas Teknik",
        unit_es_iii: "Bagian Tata Usaha",
      },
      datasets
    );
    assert.strictEqual(resTeknik.ok, true);
    assert.strictEqual(resTeknik.signer.nip, "196903031994011012");
  });

  it("4) Dosen Biasa -> Ketua Program Studi sesuai prodi & fakultas", () => {
    const res = signer.resolveKp4SignerFromData(
      {
        nip: "199007072019031007",
        nama_lengkap: "Dr. Adi Dosen Informatika",
        jenis_peg: "Dosen",
        jabatan: "Lektor",
        unit_es_ii: "Fakultas Sains dan Matematika",
        unit_es_iv: "S1 Informatika",
      },
      datasets
    );
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.employeeTier, "DOSEN_BIASA");
    assert.strictEqual(res.signer.nip, "197805052002121005");
  });

  it("5) Ketua Program Studi -> Dekan pada Fakultas yang sama", () => {
    const res = signer.resolveKp4SignerFromData(
      {
        nip: "197805052002121005",
        nama_lengkap: "Dr. Eko Kaprodi Informatika",
        jenis_peg: "Dosen",
        jabatan: "Lektor Kepala",
        unit_es_ii: "Fakultas Sains dan Matematika",
        unit_es_iv: "S1 Informatika",
      },
      datasets
    );
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.employeeTier, "DOSEN_KAPRODI");
    assert.strictEqual(res.signer.nip, "196802021993011011");
  });

  it("6) Dekan -> Rektor (bukan Wakil Rektor)", () => {
    const res = signer.resolveKp4SignerFromData(
      {
        nip: "196802021993011011",
        nama_lengkap: "Prof. Dr. Dekan FSM",
        jenis_peg: "Dosen",
        jabatan: "Guru Besar",
        unit_es_ii: "Fakultas Sains dan Matematika",
      },
      datasets
    );
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.employeeTier, "DOSEN_DEKAN");
    assert.strictEqual(res.signer.nip, "196504041990011099");
  });

  it("memblokir pengajuan saat atasan tidak ditemukan atau ambigu (>1 kandidat)", () => {
    const notFound = signer.resolveKp4SignerFromData(
      {
        nip: "199601012023011001",
        nama_lengkap: "Staff Unit Lain",
        jenis_peg: "Tendik",
        jabatan: "Pengadministrasi Umum",
        unit_es_ii: "Fakultas Hukum",
        unit_es_iv: "Subbagian Kepegawaian",
      },
      datasets
    );
    assert.strictEqual(notFound.ok, false);
    assert.strictEqual(notFound.code, "NOT_FOUND");
    assert.strictEqual(notFound.signer, null);

    const ambiguousDatasets = {
      ...datasets,
      tendikRows: [
        ...datasets.tendikRows,
        {
          nip: "198309092008011099",
          nama_lengkap: "Supervisor Duplikat SDM",
          jabatan: "Supervisor Subbagian Kepegawaian",
          jabatan_level: "SUPERVISOR",
          unit_es_ii: "Direktorat Organisasi dan SDM",
          unit_kerja: "Subbagian Kepegawaian",
          unit_norm: "kepegawaian",
          aktif: true,
        },
      ],
    };
    const ambig = signer.resolveKp4SignerFromData(
      {
        nip: "199508102022011001",
        nama_lengkap: "Dimas Staff",
        jenis_peg: "Tendik",
        jabatan: "Pengadministrasi Umum",
        unit_es_ii: "Direktorat Organisasi dan SDM",
        unit_es_iv: "Subbagian Kepegawaian",
      },
      ambiguousDatasets
    );
    assert.strictEqual(ambig.ok, false);
    assert.strictEqual(ambig.code, "AMBIGUOUS");
    assert.strictEqual(ambig.candidates.length, 2);
  });

  it("Tenaga Kependidikan tidak pernah salah terdeteksi sebagai Dosen (Kaprodi) & menghormati fallback Manajer unit sama", () => {
    // Regresi bug substring "kependidikan" mengandung "pendidik"
    assert.strictEqual(
      signer.detectEmployeeCategory({
        nip: "H.7.199505032024052001",
        jenis_peg: "Tenaga Kependidikan",
        status_kepegawaian: "Pegawai Undip Non ASN",
        jabatan: "Pengadministrasi Data dan Informasi",
      }),
      "TENDIK"
    );
    assert.strictEqual(
      signer.detectEmployeeCategory({
        nip: "199001012018011001",
        jenis_peg: "Tenaga Pendidik",
        status_kepegawaian: "PNS",
        jabatan: "Lektor",
      }),
      "DOSEN"
    );

    const ds = {
      tendikRows: [
        {
          nip: "198201012006012001",
          nama_lengkap: "Siti Supervisor Pengembangan Kompetensi",
          jabatan: "Supervisor Pengembangan Kompetensi",
          jabatan_level: "SUPERVISOR",
          unit_es_ii: "Direktorat Organisasi dan Sumber Daya Manusia",
          unit_kerja: "Pengembangan Kompetensi",
          unit_norm: "pengembangan kompetensi",
          aktif: true,
        },
        {
          nip: "197701012002011001",
          nama_lengkap: "Hendra Manajer Evaluasi",
          jabatan: "Manajer Evaluasi dan Pengembangan Karier",
          jabatan_level: "MANAJER",
          unit_es_ii: "Direktorat Organisasi dan Sumber Daya Manusia",
          unit_kerja: "Evaluasi dan Pengembangan Karier",
          unit_norm: "evaluasi dan pengembangan karier",
          aktif: true,
        },
      ],
      dosenRows: [],
      atasanRows: [],
      pimpinanRows: [],
    };

    const resSup = signer.resolveKp4SignerFromData(
      {
        nip: "H.7.199505032024052001",
        nama_lengkap: "Hikmia Rahadini Pradipta, S.I.P.",
        jenis_peg: "Tenaga Kependidikan",
        status_kepegawaian: "Pegawai Undip Non ASN",
        jabatan: "Pengadministrasi Data dan Informasi",
        unit_es_ii: "Direktorat Organisasi dan Sumber Daya Manusia",
        unit_es_iii: "Evaluasi dan Pengembangan Karier",
        unit_es_iv: "Pengembangan Kompetensi",
      },
      ds
    );
    assert.strictEqual(resSup.ok, true);
    assert.strictEqual(resSup.employeeCategory, "TENDIK");
    assert.strictEqual(resSup.employeeTier, "TENDIK_STAFF");
    assert.strictEqual(resSup.targetRoleLabel, "Supervisor");
    assert.strictEqual(resSup.signer.nip, "198201012006012001");

    // Jika subbagian tidak punya Supervisor, fallback ke Manajer di unit_es_ii + unit_es_iii yang sama
    const resMgr = signer.resolveKp4SignerFromData(
      {
        nip: "H.7.199901012025011001",
        nama_lengkap: "Staff Tanpa Supervisor",
        jenis_peg: "Tenaga Kependidikan",
        status_kepegawaian: "Calon Pegawai Tetap Undip NON ASN",
        jabatan: "Pengadministrasi Umum",
        unit_es_ii: "Direktorat Organisasi dan Sumber Daya Manusia",
        unit_es_iii: "Evaluasi dan Pengembangan Karier",
        unit_es_iv: "Subbagian Tanpa Supervisor",
      },
      ds
    );
    assert.strictEqual(resMgr.ok, true);
    assert.strictEqual(resMgr.employeeCategory, "TENDIK");
    assert.strictEqual(resMgr.targetRoleLabel, "Manajer");
    assert.strictEqual(resMgr.signer.nip, "197701012002011001");
  });
});

describe("KP4 — Validasi Form Gender, Perubahan Data, Google Drive & Template PNS/PTU", () => {
  const femaleEmp = {
    nip: "199101012018012001",
    nama_lengkap: "Dewi Lestari",
    jns_kel: "Perempuan",
    status_kepegawaian: "PNS",
    alamat: "Jl. Tembalang No. 1",
    status_menikah: "Kawin",
  };
  const maleEmp = {
    nip: "199101012018011002",
    nama_lengkap: "Agus Pratama",
    jns_kel: "Laki-laki",
    status_kepegawaian: "Pegawai Tetap Undip",
    alamat: "Jl. Tembalang No. 2",
    status_menikah: "Kawin",
  };

  it("validasi URL Google Drive menolak folder, domain non-Google, dan protokol non-HTTPS", () => {
    assert.strictEqual(
      drive.validateGoogleDriveFileUrl("https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrS/view").valid,
      true
    );
    assert.strictEqual(
      drive.validateGoogleDriveFileUrl("https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrS").valid,
      false
    );
    assert.strictEqual(
      drive.validateGoogleDriveFileUrl("https://evil.example.com/file/d/1AbCdEfGhIjKlMnOpQrS").valid,
      false
    );
    assert.strictEqual(
      drive.validateGoogleDriveFileUrl("http://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrS/view").valid,
      false
    );
    assert.strictEqual(
      drive.validateGoogleDriveFileUrl("javascript:alert(1)").valid,
      false
    );
  });

  it("pertanyaan khusus perempuan dikontrol ketat oleh data_utama.jns_kel", () => {
    const baseDocs = {
      ktp_url: "https://drive.google.com/file/d/1KtpDocId1234567890abc/view",
    };

    // Perempuan memilih Ya tanpa link Cortex -> DITOLAK
    const fYesNoLink = apiHelpers.validateKp4SubmissionPayload(
      {
        tahun: 2026,
        link_kp4_lama: "https://drive.google.com/file/d/1Kp4Lama1234567890abc/view",
        perempuan_tanggung_suami_ortu: true,
        link_cortex_pajak: "",
        ada_perubahan_data: false,
        dokumen_pendukung: baseDocs,
        data_tambahan: {
          nik: "3374010101910001",
        },
      },
      femaleEmp
    );
    assert.strictEqual(fYesNoLink.ok, false);

    // Input NIK kosong / bukan 16 digit (meski Tidak Ada Perubahan) -> DITOLAK
    const invalidNikSubmit = apiHelpers.validateKp4SubmissionPayload(
      {
        tahun: 2026,
        link_kp4_lama: "https://drive.google.com/file/d/1Kp4Lama1234567890abc/view",
        perempuan_tanggung_suami_ortu: false,
        ada_perubahan_data: false,
        dokumen_pendukung: baseDocs,
        data_tambahan: {
          nik: "https://drive.google.com/file/d/1NikWrongLink/view",
        },
      },
      femaleEmp
    );
    assert.strictEqual(invalidNikSubmit.ok, false);

    // Perempuan memilih Ya dengan link Cortex valid & NIK 16 digit (tanpa nik_url) -> DITERIMA
    const fYesValid = apiHelpers.validateKp4SubmissionPayload(
      {
        tahun: 2026,
        link_kp4_lama: "https://drive.google.com/file/d/1Kp4Lama1234567890abc/view",
        perempuan_tanggung_suami_ortu: true,
        link_cortex_pajak: "https://drive.google.com/file/d/1CortexTax1234567890a/view",
        ada_perubahan_data: false,
        dokumen_pendukung: baseDocs,
        data_tambahan: {
          nik: "3374010101910001",
          gaji_pokok: "4150000",
        },
      },
      femaleEmp
    );
    assert.strictEqual(fYesValid.ok, true);
    assert.strictEqual(fYesValid.data.perempuan_tanggung_suami_ortu, true);
    assert.strictEqual(fYesValid.data.data_tambahan.gaji_pokok, "Rp 4.150.000");

    // Laki-laki -> pertanyaan & link cortex diabaikan meski client mencoba manipulasi
    const mSubmit = apiHelpers.validateKp4SubmissionPayload(
      {
        tahun: 2026,
        link_kp4_lama: "https://drive.google.com/file/d/1Kp4Lama1234567890abc/view",
        perempuan_tanggung_suami_ortu: true,
        ada_perubahan_data: true,
        dokumen_pendukung: {
          ...baseDocs,
          kk_url: "https://drive.google.com/file/d/1KkBaruId1234567890abc/view",
        },
        data_tambahan: {
          nik: "3374010101910002",
          alamat: "Jl. Tembalang No. 2",
          status_perkawinan: "Kawin",
          gaji_pokok: "Rp 5.250.000,00",
          penghasilan_sampingan: "1500000",
          gaji_pensiun: "",
          pasangan: {
            nama: "Rina",
            penghasilan: "2000000",
          },
        },
      },
      maleEmp
    );
    assert.strictEqual(mSubmit.ok, true);
    assert.strictEqual(mSubmit.data.perempuan_tanggung_suami_ortu, null);
    assert.strictEqual(mSubmit.data.link_cortex_pajak, null);
    assert.strictEqual(mSubmit.data.data_tambahan.gaji_pokok, "Rp 5.250.000");
    assert.strictEqual(mSubmit.data.data_tambahan.penghasilan_sampingan, "Rp 1.500.000");
    assert.strictEqual(mSubmit.data.data_tambahan.gaji_pensiun, undefined);
    assert.strictEqual(mSubmit.data.data_tambahan.pasangan.penghasilan, "Rp 2.000.000");
  });

  it("validasi penghasilan (gaji_pokok wajib, penghasilan_sampingan & gaji_pensiun opsional) & format Rupiah akurat", () => {
    // Format Rupiah helper tidak memotong/merusak angka termasuk desimal ,00
    assert.strictEqual(currency.formatRupiahDisplay("4150000"), "Rp 4.150.000");
    assert.strictEqual(currency.formatRupiahDisplay("Rp 4.150.000,00"), "Rp 4.150.000");
    assert.strictEqual(currency.formatRupiahDisplay("123456789012"), "Rp 123.456.789.012");
    assert.strictEqual(currency.formatRupiahForDocument(""), "-");
    assert.strictEqual(currency.formatOptionalMixedIncome("2000000"), "Rp 2.000.000");
    assert.strictEqual(
      currency.formatOptionalMixedIncome("Tidak Berpenghasilan"),
      "Tidak Berpenghasilan"
    );

    const basePayload = {
      tahun: 2026,
      link_kp4_lama: "https://drive.google.com/file/d/1Kp4Lama1234567890abc/view",
      ada_perubahan_data: false,
      dokumen_pendukung: {
        ktp_url: "https://drive.google.com/file/d/1KtpDocId1234567890abc/view",
      },
    };

    // Gaji pokok kosong -> DITOLAK saat non-draft
    const missingGaji = apiHelpers.validateKp4SubmissionPayload(
      {
        ...basePayload,
        data_tambahan: { nik: "3374010101910002", gaji_pokok: "" },
      },
      maleEmp
    );
    assert.strictEqual(missingGaji.ok, false);

    // Gaji pokok 0 -> DITOLAK
    const zeroGaji = apiHelpers.validateKp4SubmissionPayload(
      {
        ...basePayload,
        data_tambahan: { nik: "3374010101910002", gaji_pokok: "0" },
      },
      maleEmp
    );
    assert.strictEqual(zeroGaji.ok, false);

    // Penghasilan sampingan non-angka -> DITOLAK
    const badSideIncome = apiHelpers.validateKp4SubmissionPayload(
      {
        ...basePayload,
        data_tambahan: {
          nik: "3374010101910002",
          gaji_pokok: "4000000",
          penghasilan_sampingan: "tidak valid",
        },
      },
      maleEmp
    );
    assert.strictEqual(badSideIncome.ok, false);

    // Gaji pokok terisi, penghasilan_sampingan & gaji_pensiun kosong -> DITERIMA
    const validOptionalEmpty = apiHelpers.validateKp4SubmissionPayload(
      {
        ...basePayload,
        data_tambahan: {
          nik: "3374010101910002",
          gaji_pokok: "3850000",
          penghasilan_sampingan: "",
          gaji_pensiun: "",
        },
      },
      maleEmp
    );
    assert.strictEqual(validOptionalEmpty.ok, true);
    assert.strictEqual(validOptionalEmpty.data.data_tambahan.gaji_pokok, "Rp 3.850.000");
    assert.strictEqual(validOptionalEmpty.data.data_tambahan.penghasilan_sampingan, undefined);
    assert.strictEqual(validOptionalEmpty.data.data_tambahan.gaji_pensiun, undefined);

    // Draft tetap diizinkan dengan gaji_pokok kosong
    const draftOk = apiHelpers.validateKp4SubmissionPayload(
      {
        ...basePayload,
        data_tambahan: { nik: "3374010101910002", gaji_pokok: "" },
      },
      maleEmp,
      { allowIncompleteDraft: true }
    );
    assert.strictEqual(draftOk.ok, true);
  });

  it("klasifikasi template PNS vs Pegawai Tetap Undip ketat dan tidak pernah tertukar", () => {
    assert.strictEqual(constants.classifyKp4TemplateCategory("PNS"), "PNS");
    assert.strictEqual(constants.classifyKp4TemplateCategory("CPNS"), "PNS");
    assert.strictEqual(constants.classifyKp4TemplateCategory("Pegawai Tetap Undip"), "PTU");
    assert.strictEqual(constants.classifyKp4TemplateCategory("Pegawai Tetap NonASN"), "PTU");
    assert.strictEqual(constants.classifyKp4TemplateCategory("Pegawai Undip Non ASN"), "PTU");
    assert.strictEqual(constants.classifyKp4TemplateCategory("Calon Pegawai Tetap Undip NON ASN"), "PTU");
    assert.strictEqual(constants.classifyKp4TemplateCategory("Calon Pegawai Tetap Undip NON ANS"), "PTU");
    assert.strictEqual(constants.classifyKp4TemplateCategory(""), null);
  });
});

describe("KP4 — Dokumen DOCX, PDF, Tanda Tangan PNG, Anti-XSS Preview & Nama File", () => {
  const pngSig = makeValidTestPngDataUrl();
  const sampleRec = {
    id: "11111111-1111-4111-8111-111111111111",
    tahun: 2026,
    nip: "199001012015011001",
    nama_lengkap: "Budi Santoso, S.Kom.",
    jns_kel: "Laki-laki",
    jenis_peg: "Tendik",
    status_kepegawaian: "PNS",
    kategori_template: "PNS",
    pangkat: "Penata Muda Tk. I",
    golongan: "III/b",
    jabatan: "Pranata Komputer",
    unit_es_ii: "Direktorat Organisasi dan SDM",
    atasan_nip: "198101012005011001",
    atasan_nama: "Andi Supervisor",
    atasan_jabatan: "Supervisor Kepegawaian",
    atasan_unit: "Subbagian Kepegawaian",
    status: "disetujui",
    data_tambahan: {
      nik: "3374010101900001",
      alamat: "Jl. Prof. Soedarto Semarang",
      status_perkawinan: "Kawin",
      pasangan: {
        nama: "Siti Aminah",
        tmp_lhr: "Semarang",
        tgl_lhr: "1992-05-10",
        pekerjaan: "Ibu Rumah Tangga",
        penghasilan: "-",
        tgl_menikah: "2018-08-12",
      },
      anak: [
        {
          nama: "Raka Pratama",
          tmp_lhr: "Semarang",
          tgl_lhr: "2020-03-04",
          status_anak: "Anak Kandung",
          pendidikan_atau_pekerjaan: "TK",
          ditanggung: true,
        },
      ],
    },
  };

  it("buildKp4FilenameBase membentuk format KP4-NAMA-NIP-TAHUN aman", () => {
    assert.strictEqual(
      constants.buildKp4FilenameBase("Budi Santoso, S.Kom.", "199001012015011001", 2026),
      "KP4-BUDI_SANTOSO_S.KOM-199001012015011001-2026"
    );
    const traversal = constants.buildKp4FilenameBase("../../etc/passwd", "12345", 2026);
    assert.ok(!traversal.includes("..") && !traversal.includes("/"));
  });

  it("menghasilkan DOCX valid dengan TTD pengusul & atasan tertanam pada word/media/", async () => {
    const out = await docLib.generateKp4DocxBuffer({
      record: sampleRec,
      signatures: { pengusulDataUrl: pngSig, atasanDataUrl: pngSig },
    });
    assert.strictEqual(out.filename, "KP4-BUDI_SANTOSO_S.KOM-199001012015011001-2026.docx");
    assert.strictEqual(out.buffer[0], 0x50);
    assert.strictEqual(out.buffer[1], 0x4b);

    const zip = new PizZip(out.buffer);
    const docXml = zip.file("word/document.xml").asText();
    assert.ok(docXml.includes("Budi Santoso, S.Kom."));
    assert.ok(docXml.includes("PEGAWAI NEGERI SIPIL"));
    assert.ok(zip.file("word/media/kp4_ttd_pengusul.png"));
    assert.ok(zip.file("word/media/kp4_ttd_atasan.png"));
  });

  it("menghasilkan PDF 1.4 biner valid dengan gambar TTD pengusul & atasan", () => {
    const out = docLib.generateKp4PdfDocument({
      record: { ...sampleRec, kategori_template: "PTU", status_kepegawaian: "Pegawai Tetap Undip" },
      signatures: { pengusulDataUrl: pngSig, atasanDataUrl: pngSig },
    });
    assert.ok(out.filename.endsWith(".pdf"));
    const head = out.buffer.subarray(0, 8).toString("ascii");
    const bodyStr = out.buffer.toString("latin1");
    assert.strictEqual(head, "%PDF-1.4");
    assert.ok(bodyStr.includes("/ImPengusul"));
    assert.ok(bodyStr.includes("/ImAtasan"));
    assert.ok(bodyStr.includes("PEGAWAI TETAP UNIVERSITAS DIPONEGORO"));
    assert.ok(bodyStr.trim().endsWith("%%EOF"));
  });

  it("preview HTML menangkis injeksi XSS pada nama/alamat/catatan", () => {
    const html = docLib.renderKp4PreviewHtml({
      record: {
        ...sampleRec,
        nama_lengkap: '<script>alert("xss")</script>Budi',
      },
      signatures: { pengusulDataUrl: pngSig, atasanDataUrl: null },
    });
    assert.ok(!html.includes('<script>alert("xss")</script>'));
    assert.ok(html.includes("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;"));
  });

  it("validateSignatureDataUrl menolak format bukan PNG & menghitung hash SHA-256 deterministik", () => {
    assert.strictEqual(docLib.validateSignatureDataUrl(pngSig).valid, true);
    assert.strictEqual(docLib.validateSignatureDataUrl("data:image/svg+xml;base64,PHN2Zz4=").valid, false);
    const h1 = docLib.computeSignatureHash({
      pengajuanId: sampleRec.id,
      signerRole: "pengusul",
      signerNip: sampleRec.nip,
      signedAt: "2026-05-01T00:00:00Z",
      signatureDataUrl: pngSig,
    });
    assert.strictEqual(h1.length, 64);
  });

  it("model dokumen & preview memformat Rupiah, tanggal Indonesia, PNS vs PTU, dan bebas undefined/null", () => {
    const ptuModel = docLib.buildKp4DocumentModel(
      {
        ...sampleRec,
        kategori_template: "PTU",
        status_kepegawaian: "Pegawai Undip Non ASN",
        nip: "H.7.199505032024052001",
        data_tambahan: {
          ...sampleRec.data_tambahan,
          gaji_pokok: "4150000",
          penghasilan_sampingan: "",
          gaji_pensiun: "1250000",
          pasangan: {
            ...sampleRec.data_tambahan.pasangan,
            penghasilan: "2000000",
          },
        },
      },
      { pengusulDataUrl: null, atasanDataUrl: null },
      { tmp_lhr: "Semarang", tgl_lhr: "1995-05-03", agama: "Islam" }
    );

    assert.strictEqual(ptuModel.placeholders.gaji_pokok, "Rp 4.150.000");
    assert.strictEqual(ptuModel.placeholders.penghasilan_sampingan, "-");
    assert.strictEqual(ptuModel.placeholders.gaji_pensiun, "Rp 1.250.000");
    assert.strictEqual(ptuModel.placeholders.penghasilan_pasangan, "Rp 2.000.000");
    assert.strictEqual(ptuModel.placeholders.nppu, "H.7.199505032024052001");
    assert.strictEqual(ptuModel.placeholders.kategori_template, "Pegawai Tetap Undip Non ASN");
    assert.ok(String(ptuModel.placeholders.tgl_lhr).includes("1995"));
    assert.ok(!String(ptuModel.placeholders.tgl_lhr).includes("1995-05-03"));
    assert.strictEqual(ptuModel.placeholders.ttd_pengusul, "");
    assert.strictEqual(ptuModel.placeholders.ttd_atasan, "");

    const html = docLib.renderKp4PreviewHtml({
      record: {
        ...sampleRec,
        kategori_template: "PTU",
        data_tambahan: {
          ...sampleRec.data_tambahan,
          gaji_pokok: "4150000",
          penghasilan_sampingan: undefined,
          gaji_pensiun: undefined,
        },
      },
      signatures: { pengusulDataUrl: null, atasanDataUrl: null },
    });
    assert.ok(html.includes("Rp 4.150.000"));
    assert.ok(html.includes("12. Penghasilan Sampingan"));
    assert.ok(html.includes("13. Gaji Pensiun"));
    assert.ok(html.includes("Pangkat / Golongan Setara (PTU)"));
    assert.ok(!html.includes("undefined"));
    assert.ok(!html.includes("{{"));
  });

  it("alur pasca Step 2 mendukung generate dokumen, TTD pengusul, Jalur A (Lanjut TTD Atasan) & Jalur B (Hardfile)", () => {
    assert.strictEqual(constants.isValidKp4Transition("menunggu_ttd_pengusul", "menunggu_ttd_atasan"), true);
    assert.strictEqual(constants.isValidKp4Transition("menunggu_ttd_pengusul", "selesai"), true);

    const withHardfile = dashLib.extractKp4CollectedDriveLinks({
      ada_perubahan_data: false,
      dokumen_pendukung: {
        ktp_url: "https://drive.google.com/file/d/1ktp123456789/view",
        hardfile_signed_url: "https://drive.google.com/file/d/1hardfileSigned12345/view",
      },
    });
    assert.deepStrictEqual(
      withHardfile.map((d) => d.shortLabel),
      ["KTP", "KP4 Hardfile"]
    );

    const signRouteSrc = fs.readFileSync(
      path.resolve(__dirname, "..", "src", "app", "api", "kp4", "pengajuan", "[id]", "sign", "route.ts"),
      "utf8"
    );
    const postStepsSrc = fs.readFileSync(
      path.resolve(__dirname, "..", "src", "components", "kp4", "Kp4PostGenerateSteps.tsx"),
      "utf8"
    );
    const wizardSrc = fs.readFileSync(
      path.resolve(__dirname, "..", "src", "components", "kp4", "Kp4BuatWizard.tsx"),
      "utf8"
    );

    assert.match(signRouteSrc, /sign_only/);
    assert.match(signRouteSrc, /submit_atasan/);
    assert.match(signRouteSrc, /submit_hardfile/);
    assert.match(signRouteSrc, /checkGoogleDriveAccessibility/);
    assert.match(signRouteSrc, /hardfile_signed_url/);
    assert.match(postStepsSrc, /Lanjut TTD Atasan Langsung/);
    assert.match(postStepsSrc, /<span>Simpan<\/span>/);
    assert.match(postStepsSrc, /Menunggu Tanda Tangan Atasan Langsung/);
    assert.match(wizardSrc, /kp4PenghasilanSampingan/);
    assert.match(wizardSrc, /kp4GajiPensiun/);
    assert.match(wizardSrc, /handleGenerateDocument/);
  });

  it("integrasi template Google Docs yang diunggah di Menu Template memakai GAS generateDocument, iframe preview, dan ekspor PDF/DOCX asli", () => {
    assert.strictEqual(
      docLib.extractCleanGoogleFileId("https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUv/edit"),
      "1AbCdEfGhIjKlMnOpQrStUv"
    );
    assert.strictEqual(
      docLib.extractCleanGoogleFileId("1AbCdEfGhIjKlMnOpQrStUv"),
      "1AbCdEfGhIjKlMnOpQrStUv"
    );
    assert.strictEqual(docLib.extractCleanGoogleFileId("short"), null);

    const docLibSrc = fs.readFileSync(
      path.resolve(__dirname, "..", "src", "lib", "kp4", "document.ts"),
      "utf8"
    );
    const docRouteSrc = fs.readFileSync(
      path.resolve(__dirname, "..", "src", "app", "api", "kp4", "pengajuan", "[id]", "document", "route.ts"),
      "utf8"
    );
    const pengajuanRouteSrc = fs.readFileSync(
      path.resolve(__dirname, "..", "src", "app", "api", "kp4", "pengajuan", "route.ts"),
      "utf8"
    );
    const previewModalSrc = fs.readFileSync(
      path.resolve(__dirname, "..", "src", "components", "kp4", "Kp4DocumentPreviewModal.tsx"),
      "utf8"
    );

    assert.match(docLibSrc, /method:\s*"generateDocument"/);
    assert.doesNotMatch(docLibSrc, /generateKontrakFromUsulan/);
    assert.match(docLibSrc, /exportGoogleDocBinary/);
    assert.match(pengajuanRouteSrc, /dokumen_gdocs_id/);
    assert.match(docRouteSrc, /gdocsPreviewUrl/);
    assert.match(docRouteSrc, /exportGoogleDocBinary\(activeGdocsId,\s*"pdf"(?:,|\))/);
    assert.match(docRouteSrc, /exportGoogleDocBinary\(activeGdocsId,\s*"docx"(?:,|\))/);
    assert.match(previewModalSrc, /kp4-doc-iframe/);
    assert.match(previewModalSrc, /gdocsPreviewUrl/);
  });
});

describe("KP4 — Dashboard Analytics, Diagram Penyelesaian Non-Tumpang Tindih & Ekspor Excel/CSV", () => {
  const rows = [
    {
      id: "1",
      tahun: 2026,
      nip: "199001",
      nama_lengkap: "=CMD|' /C calc'!A0",
      unit_es_ii: "Fakultas Teknik",
      jabatan: "Dosen",
      kategori_template: "PNS",
      link_kp4_lama: "https://drive.google.com/file/d/1aaaaaaaaaaaaaaa/view",
      ada_perubahan_data: true,
      status: "draft",
      atasan_nama: "Kaprodi A",
      atasan_nip: "198001",
      submitted_at: null,
      approved_at: null,
      completed_at: null,
      created_at: "2026-02-10T08:00:00Z",
      dokumen_filename_base: "KP4-A",
      dokumen_ready: false,
    },
    {
      id: "2",
      tahun: 2026,
      nip: "199002",
      nama_lengkap: "Budi",
      unit_es_ii: "Fakultas Hukum",
      jabatan: "Tendik",
      kategori_template: "PTU",
      link_kp4_lama: "https://drive.google.com/file/d/1bbbbbbbbbbbbbbb/view",
      ada_perubahan_data: false,
      status: "menunggu_review_atasan",
      atasan_nama: "Spv B",
      atasan_nip: "198002",
      submitted_at: "2026-03-11T08:00:00Z",
      approved_at: null,
      completed_at: null,
      created_at: "2026-03-10T08:00:00Z",
      dokumen_filename_base: "KP4-B",
      dokumen_ready: false,
    },
    {
      id: "3",
      tahun: 2026,
      nip: "199003",
      nama_lengkap: "Citra",
      unit_es_ii: "Fakultas Hukum",
      jabatan: "Dosen",
      kategori_template: "PNS",
      link_kp4_lama: "https://drive.google.com/file/d/1ccccccccccccccc/view",
      ada_perubahan_data: true,
      status: "disetujui",
      atasan_nama: "Dekan B",
      atasan_nip: "197001",
      submitted_at: "2026-03-15T08:00:00Z",
      approved_at: "2026-03-16T08:00:00Z",
      completed_at: null,
      created_at: "2026-03-15T08:00:00Z",
      dokumen_filename_base: "KP4-C",
      dokumen_ready: true,
    },
    {
      id: "4",
      tahun: 2025,
      nip: "199004",
      nama_lengkap: "Dian",
      unit_es_ii: "Fakultas Kedokteran",
      jabatan: "Tendik",
      kategori_template: "PNS",
      link_kp4_lama: "https://drive.google.com/file/d/1ddddddddddddddd/view",
      ada_perubahan_data: false,
      status: "selesai",
      atasan_nama: "Spv D",
      atasan_nip: "198004",
      submitted_at: "2025-11-05T08:00:00Z",
      approved_at: "2025-11-06T08:00:00Z",
      completed_at: "2025-11-07T08:00:00Z",
      created_at: "2025-11-05T08:00:00Z",
      dokumen_filename_base: "KP4-D",
      dokumen_ready: true,
    },
  ];

  it("menghitung pie chart unit kerja tanpa menghitung draft & mempartisi penyelesaian tanpa hitung ganda", () => {
    const res = dashLib.computeKp4DashboardAnalytics({
      allRows: rows,
      allMasterUnits: ["Fakultas Teknik", "Fakultas Hukum", "Fakultas Kedokteran", "Fakultas Ekonomika"],
      tahun: 2026,
    });

    assert.strictEqual(res.summary.totalPengajuan, 3);
    assert.strictEqual(res.summary.totalUnitKerja, 4);
    // Hanya Fakultas Hukum yang punya pengajuan terkirim di 2026 (Fakultas Teknik hanya draft -> belum dihitung!)
    assert.strictEqual(res.summary.unitSudahKp4, 1);
    assert.strictEqual(res.summary.unitBelumKp4, 3);
    assert.strictEqual(res.summary.persentaseUnitKp4, 25);

    // Diagram Penyelesaian saling lepas dan jumlahnya tepat = totalPengajuan
    const sumBreakdown = res.completionBreakdown.reduce((acc, b) => acc + b.count, 0);
    assert.strictEqual(sumBreakdown, res.summary.totalPengajuan);
    assert.strictEqual(res.monthlyTrend[2].total, 2); // Maret = index 2
  });

  it("ekspor Excel (.xlsx) valid dan ekspor CSV melindungi dari formula injection", () => {
    const xlsxBuf = dashLib.buildKp4ExcelBuffer({ rows, tahun: 2026, unit: null });
    assert.strictEqual(xlsxBuf[0], 0x50);
    assert.strictEqual(xlsxBuf[1], 0x4b);

    const csvBuf = dashLib.buildKp4CsvBuffer({ rows, tahun: 2026, unit: null });
    const csvStr = csvBuf.toString("utf8");
    assert.ok(csvStr.includes(`"'=CMD|' /C calc'!A0"`));
    assert.ok(csvStr.includes("Link Berkas Pendukung (GDrive)"));
  });

  it("extractKp4CollectedDriveLinks merangkum tautan berkas GDrive untuk Ada Perubahan & Tidak Ada Perubahan", () => {
    const unchangedLinks = dashLib.extractKp4CollectedDriveLinks({
      ada_perubahan_data: false,
      link_cortex_pajak: "https://drive.google.com/file/d/1cortex123456/view",
      dokumen_pendukung: {
        ktp_url: "https://drive.google.com/file/d/1ktp123456789/view",
        kk_url: "https://drive.google.com/file/d/1kk_should_skip_when_unchanged/view",
      },
    });
    assert.deepStrictEqual(
      unchangedLinks.map((d) => d.shortLabel),
      ["KTP", "Cortex/Pajak"]
    );

    const legacyUnchangedLinks = dashLib.extractKp4CollectedDriveLinks({
      ada_perubahan_data: false,
      dokumen_pendukung: {
        nik_url: "https://drive.google.com/file/d/1nik123456789/view",
        ktp_url: "https://drive.google.com/file/d/1ktp123456789/view",
      },
    });
    assert.deepStrictEqual(
      legacyUnchangedLinks.map((d) => d.shortLabel),
      ["KTP", "NIK (File)"]
    );

    const changedLinks = dashLib.extractKp4CollectedDriveLinks({
      ada_perubahan_data: true,
      link_cortex_pajak: null,
      dokumen_pendukung: {
        ktp_url: "https://drive.google.com/file/d/1ktp123456789/view",
        kk_url: "https://drive.google.com/file/d/1kk1234567890/view",
        buku_nikah_url: "https://drive.google.com/file/d/1nikah1234567/view",
        akta_kelahiran_url: "https://drive.google.com/file/d/1lahir1234567/view",
      },
    });
    assert.deepStrictEqual(
      changedLinks.map((d) => d.shortLabel),
      ["KTP", "KK", "Buku Nikah", "Akta Lahir"]
    );

    const dashPanelSrc = fs.readFileSync(
      path.resolve(__dirname, "..", "src", "components", "kp4", "Kp4DashboardPanel.tsx"),
      "utf8"
    );
    const wizardSrc = fs.readFileSync(
      path.resolve(__dirname, "..", "src", "components", "kp4", "Kp4BuatWizard.tsx"),
      "utf8"
    );
    const cssSrc = fs.readFileSync(
      path.resolve(__dirname, "..", "src", "components", "kp4", "kp4.css"),
      "utf8"
    );
    assert.match(dashPanelSrc, /Berkas Pengajuan \(GDrive\)/);
    assert.match(dashPanelSrc, /extractKp4CollectedDriveLinks/);
    assert.match(wizardSrc, /kp4-radio-dot/);
    assert.match(wizardSrc, /autoComplete="off"/);
    assert.match(wizardSrc, /kp4NikTextStep1/);
    assert.doesNotMatch(wizardSrc, /Link Google Drive Dokumen NIK/);
    assert.match(wizardSrc, /className="kp4-helper kp4-drive-helper"/);
    assert.match(cssSrc, /\.kp4-drive-helper\s*\{[\s\S]*font-weight:\s*700/);
  });
});

describe("KP4 — Audit Keamanan Migration RLS & Perlindungan Endpoint API", () => {
  it("migration SQL KP4 mengaktifkan RLS & deny_public pada seluruh 6 tabel dan bucket private", () => {
    const sql = fs.readFileSync(
      path.resolve(__dirname, "..", "supabase", "migrations", "20261204000001_kp4_module.sql"),
      "utf8"
    );
    const tables = [
      "kp4_access_settings",
      "kp4_templates",
      "kp4_pengajuan",
      "kp4_signatures",
      "kp4_status_logs",
      "kp4_activity_logs",
    ];
    for (const tbl of tables) {
      assert.match(sql, new RegExp(`ALTER TABLE ${tbl}\\s+ENABLE ROW LEVEL SECURITY`));
      assert.match(sql, new RegExp(`deny_public_${tbl}`));
    }
    assert.match(sql, /VALUES \('kp4-dokumen', 'kp4-dokumen', FALSE\)/);
  });

  it("seluruh 15 route handler API KP4 menegakkan autentikasi server-side", () => {
    const apiRoot = path.resolve(__dirname, "..", "src", "app", "api", "kp4");
    const routeFiles = [];
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name === "route.ts") routeFiles.push(full);
      }
    };
    walk(apiRoot);
    assert.strictEqual(routeFiles.length, 15);
    for (const file of routeFiles) {
      const src = fs.readFileSync(file, "utf8");
      assert.match(src, /getKp4AuthenticatedUser/, `${file} wajib memverifikasi autentikasi`);
      assert.match(src, /401/, `${file} wajib mengembalikan 401 saat belum login`);
      assert.ok(!src.includes("NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY"));
    }

    // Verifikasi hasil perbaikan audit: optimistic lock pada /sign & /review, pagination pada /dashboard & /export, ZIP check pada /templates
    const signSrc = fs.readFileSync(path.join(apiRoot, "pengajuan", "[id]", "sign", "route.ts"), "utf8");
    const reviewSrc = fs.readFileSync(path.join(apiRoot, "pengajuan", "[id]", "review", "route.ts"), "utf8");
    const dashSrc = fs.readFileSync(path.join(apiRoot, "dashboard", "route.ts"), "utf8");
    const exportSrc = fs.readFileSync(path.join(apiRoot, "export", "route.ts"), "utf8");
    const tplSrc = fs.readFileSync(path.join(apiRoot, "templates", "route.ts"), "utf8");

    assert.match(signSrc, /409/);
    assert.match(reviewSrc, /409/);
    assert.match(dashSrc, /\.range\(/);
    assert.match(exportSrc, /\.range\(/);
    assert.match(tplSrc, /word\/document\.xml/);
  });
});
