"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const REPO_ROOT = path.resolve(__dirname, "..");
const rpcHandler = require(path.join(REPO_ROOT, "src", "server", "legacy-api", "rpc.js"));

function createMockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) {
      this.headers[k] = v;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
    end() {
      return this;
    },
  };
  return res;
}

describe("Tombol Contoh Hasil Kerja (Embed Modal) & Pengaturan Link di Kelola Akses Mandiri", () => {
  it("validateKontrakContohHasilKerjaUrl menerima tautan file GDrive/Slides/Docs/kosong dan menolak folder, domain lain, maupun javascript:", () => {
    const { validateKontrakContohHasilKerjaUrl } = rpcHandler._internals;

    assert.deepEqual(validateKontrakContohHasilKerjaUrl(""), { valid: true, url: "" });
    assert.deepEqual(validateKontrakContohHasilKerjaUrl("   "), { valid: true, url: "" });

    const driveFile = "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view?usp=sharing";
    assert.deepEqual(validateKontrakContohHasilKerjaUrl(driveFile), { valid: true, url: driveFile });

    const slidesUrl = "https://docs.google.com/presentation/d/1XyZ_987654321/edit?usp=sharing";
    assert.deepEqual(validateKontrakContohHasilKerjaUrl(slidesUrl), { valid: true, url: slidesUrl });

    const pubSlidesUrl = "https://docs.google.com/presentation/d/e/2PACX-1vExamplePubId/pub?start=false";
    assert.deepEqual(validateKontrakContohHasilKerjaUrl(pubSlidesUrl), { valid: true, url: pubSlidesUrl });

    const docsUrl = "https://docs.google.com/document/d/1DocId12345/view";
    assert.deepEqual(validateKontrakContohHasilKerjaUrl(docsUrl), { valid: true, url: docsUrl });

    const folderRes = validateKontrakContohHasilKerjaUrl("https://drive.google.com/drive/folders/1FolderId12345");
    assert.strictEqual(folderRes.valid, false);
    assert.match(folderRes.message, /FOLDER/i);

    const otherGoogleHost = validateKontrakContohHasilKerjaUrl("https://www.google.com/search?q=test");
    assert.strictEqual(otherGoogleHost.valid, false);

    const nonGoogleHost = validateKontrakContohHasilKerjaUrl("https://evil.example.com/file.pptx");
    assert.strictEqual(nonGoogleHost.valid, false);

    const jsProto = validateKontrakContohHasilKerjaUrl("javascript:alert(1)");
    assert.strictEqual(jsProto.valid, false);

    const invalidStr = validateKontrakContohHasilKerjaUrl("bukan-url");
    assert.strictEqual(invalidStr.valid, false);
  });

  it("buildGdriveEmbedPreviewUrl mengubah berbagai format link GDrive/Slides/Docs/Sheets menjadi URL embed preview", () => {
    const { buildGdriveEmbedPreviewUrl } = rpcHandler._internals;

    assert.strictEqual(buildGdriveEmbedPreviewUrl(""), "");
    assert.strictEqual(
      buildGdriveEmbedPreviewUrl("https://drive.google.com/file/d/1FileIdABC_123/view?usp=sharing"),
      "https://drive.google.com/file/d/1FileIdABC_123/preview"
    );
    assert.strictEqual(
      buildGdriveEmbedPreviewUrl("https://drive.google.com/open?id=1OpenIdXYZ_999&usp=drive_fs"),
      "https://drive.google.com/file/d/1OpenIdXYZ_999/preview"
    );
    assert.strictEqual(
      buildGdriveEmbedPreviewUrl("https://drive.google.com/uc?export=download&id=1UcIdQWE_777"),
      "https://drive.google.com/file/d/1UcIdQWE_777/preview"
    );
    assert.strictEqual(
      buildGdriveEmbedPreviewUrl("https://docs.google.com/presentation/d/1SlideId_456/edit#slide=id.p"),
      "https://docs.google.com/presentation/d/1SlideId_456/preview"
    );
    assert.strictEqual(
      buildGdriveEmbedPreviewUrl("https://docs.google.com/presentation/d/e/2PACX-1vSamplePub/pub?start=false"),
      "https://docs.google.com/presentation/d/e/2PACX-1vSamplePub/embed"
    );
    assert.strictEqual(
      buildGdriveEmbedPreviewUrl("https://docs.google.com/document/d/1DocId_888/edit"),
      "https://docs.google.com/document/d/1DocId_888/preview"
    );
    assert.strictEqual(
      buildGdriveEmbedPreviewUrl("https://docs.google.com/spreadsheets/d/1SheetId_321/edit?gid=0"),
      "https://docs.google.com/spreadsheets/d/1SheetId_321/preview"
    );
  });

  it("RPC setPengaturanContohHasilKerja menegakkan RBAC (hanya admin & super_admin) dan validasi URL di server", async () => {
    const { signToken } = rpcHandler._internals;
    const normalToken = signToken({ nip: "199501012020011001", nama: "Pegawai Biasa" }, "normal", null);
    const userToken = signToken({ nip: "198901012015011001", nama: "Operator Unit" }, "user", null);
    const adminToken = signToken({ nip: "198001012005011001", nama: "Admin SDM" }, "admin", null);
    const superAdminToken = signToken({ nip: "197501012000011001", nama: "Super Admin" }, "super_admin", null);

    // Non-admin harus ditolak
    for (const tok of [normalToken, userToken]) {
      const res = createMockRes();
      await rpcHandler(
        {
          method: "POST",
          body: {
            method: "setPengaturanContohHasilKerja",
            params: [tok, "https://drive.google.com/file/d/1ValidId123/view"],
          },
        },
        res
      );
      assert.strictEqual(res.body?.success, false);
      assert.match(String(res.body?.message || res.body?.error || ""), /tidak memiliki hak akses/i);
    }

    // Admin & super_admin lolos RBAC dan kena validasi URL folder (tanpa menyentuh DB)
    for (const tok of [adminToken, superAdminToken]) {
      const res = createMockRes();
      await rpcHandler(
        {
          method: "POST",
          body: {
            method: "setPengaturanContohHasilKerja",
            params: [tok, "https://drive.google.com/drive/folders/1BadFolderId"],
          },
        },
        res
      );
      assert.strictEqual(res.body?.success, false);
      assert.match(String(res.body?.message || ""), /FOLDER/i);
    }

    // getPengaturanContohHasilKerja menolak token kosong/tidak valid
    const unauthRes = createMockRes();
    await rpcHandler(
      {
        method: "POST",
        body: { method: "getPengaturanContohHasilKerja", params: ["invalid.token.value"] },
      },
      unauthRes
    );
    assert.strictEqual(unauthRes.body?.success, false);
  });

  it("Generated UI view-kontrak.html, si-layaka-client.js, dan silayaka-legacy.css ter-sinkron dengan tombol Contoh & seksi Admin", () => {
    const html = fs.readFileSync(
      path.join(REPO_ROOT, "src", "generated", "views", "view-kontrak.html"),
      "utf8"
    );
    const clientJs = fs.readFileSync(
      path.join(REPO_ROOT, "public", "si-layaka-client.js"),
      "utf8"
    );
    const css = fs.readFileSync(
      path.join(REPO_ROOT, "src", "styles", "silayaka-legacy.css"),
      "utf8"
    );

    // 1. Tombol Contoh tepat di sebelah label Link Hasil Kerja (Dokumentasi / PowerPoint) *
    const hasilKerjaWrapMatch = html.match(
      /<div class="stack-field grid-full" id="kontrakUser_hasilKerjaWrap"[\s\S]*?<\/div>\s*<div class="stack-field grid-full" id="kontrakUser_ttdPegawaiWrap"/
    );
    assert.ok(hasilKerjaWrapMatch, "#kontrakUser_hasilKerjaWrap harus ada sebelum #kontrakUser_ttdPegawaiWrap");
    const hasilKerjaBlock = hasilKerjaWrapMatch[0];
    assert.match(hasilKerjaBlock, /Link Hasil Kerja \(Dokumentasi \/ PowerPoint\)/);
    assert.match(hasilKerjaBlock, /id="btnContohHasilKerjaUser"/);
    assert.match(hasilKerjaBlock, /onclick="bukaContohHasilKerjaModal\(\)"/);
    assert.match(hasilKerjaBlock, /id="kontrakUser_file_hasil_kerja"/);

    // 2. Pengaturan link contoh di Kelola Akses Mandiri (#kontrakKelolaAksesState)
    const kelolaStart = html.indexOf('id="kontrakKelolaAksesState"');
    const subMenuStart = html.indexOf('id="kontrakPilihSubMenuState"');
    assert.ok(kelolaStart >= 0 && subMenuStart > kelolaStart);
    const kelolaBlock = html.slice(kelolaStart, subMenuStart);
    assert.match(kelolaBlock, /id="kontrakJenisUsulanSettingsSection"/);
    assert.match(kelolaBlock, /id="toggleAlurDosenTendik"/);
    assert.match(kelolaBlock, /id="kontrakContohHasilKerjaSettingsSection"/);
    assert.match(kelolaBlock, /id="inputContohHasilKerjaUrl"/);
    assert.match(kelolaBlock, /id="btnSimpanContohHasilKerja"/);
    assert.match(kelolaBlock, /id="btnPreviewContohHasilKerja"/);
    assert.match(kelolaBlock, /id="btnHapusContohHasilKerja"/);
    assert.match(kelolaBlock, /id="badgeStatusContohHasilKerja"/);

    // 3. Tag <div> seimbang pada view-kontrak.html
    const divOpenCount = (html.match(/<div\b/gi) || []).length;
    const divCloseCount = (html.match(/<\/div>/gi) || []).length;
    assert.strictEqual(divOpenCount, divCloseCount, "Tag <div> di view-kontrak.html harus seimbang");

    // 4. Handler klien + dukungan embed Google Slides/Docs/Drive + sinkron bootstrap
    assert.match(clientJs, /function buildPreviewEmbedUrl_\(rawUrl\)/);
    assert.match(clientJs, /docs\\\.google\\\.com\\\/presentation\\\/d\\\//);
    assert.match(clientJs, /function openPreviewModal\(url, options\)/);
    assert.match(clientJs, /loadPengaturanContohHasilKerja_\(\);/);
    assert.match(clientJs, /async function simpanContohHasilKerjaAdmin\(\)/);
    assert.match(clientJs, /async function hapusContohHasilKerjaAdmin\(\)/);
    assert.match(clientJs, /function previewContohHasilKerjaAdmin\(\)/);
    assert.match(clientJs, /async function bukaContohHasilKerjaModal\(\)/);
    assert.match(clientJs, /boot\.contoh_hasil_kerja_url/);

    // 5. Styling tombol & pengaturan (light + dark mode)
    assert.match(css, /\.kontrak-label-with-example\s*\{/);
    assert.match(css, /\.btn-contoh-hasil-kerja\s*\{/);
    assert.match(css, /body\.theme-dark \.btn-contoh-hasil-kerja\s*\{/);
    assert.match(css, /\.kontrak-contoh-admin-card\s*\{/);
  });
});
