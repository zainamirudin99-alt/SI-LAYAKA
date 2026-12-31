import {
  classifyGenderFromDataUtama,
  type DataUtamaEmployee,
  type Kp4ExtraFormData,
  type Kp4SupportingLinks,
} from "./constants";
import {
  formatOptionalMixedIncome,
  formatRupiahDisplay,
  hasPositiveRupiahAmount,
  parseRupiahDigits,
} from "./currency";
import { validateGoogleDriveFileUrl } from "./drive";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(id: string): boolean {
  return UUID_RE.test(String(id || "").trim());
}

export interface ValidatedKp4FormPayload {
  tahun: number;
  link_kp4_lama: string;
  perempuan_tanggung_suami_ortu: boolean | null;
  link_cortex_pajak: string | null;
  ada_perubahan_data: boolean;
  dokumen_pendukung: Kp4SupportingLinks;
  data_tambahan: Kp4ExtraFormData;
}

/**
 * Validasi ketat server-side untuk formulir Buat / Edit KP4.
 * Logika gender 100% dibaca dari data_utama.jns_kel — BUKAN dari input manual client.
 */
export function validateKp4SubmissionPayload(
  rawBody: Record<string, unknown>,
  employee: DataUtamaEmployee,
  opts?: { allowIncompleteDraft?: boolean }
): { ok: true; data: ValidatedKp4FormPayload } | { ok: false; error: string } {
  const allowDraft = Boolean(opts?.allowIncompleteDraft);
  const currentYear = new Date().getFullYear();
  const parsedYear = Number(rawBody.tahun || currentYear);
  const tahun =
    Number.isInteger(parsedYear) && parsedYear >= 2020 && parsedYear <= 2100
      ? parsedYear
      : currentYear;

  const kp4LamaCheck = validateGoogleDriveFileUrl(rawBody.link_kp4_lama, {
    required: true,
    fieldLabel: "Link Google Drive KP4 Lama",
  });
  if (!kp4LamaCheck.valid) {
    return { ok: false, error: kp4LamaCheck.error || "Link Google Drive KP4 Lama tidak valid." };
  }

  const gender = classifyGenderFromDataUtama(employee.jns_kel);
  let perempuanTanggung: boolean | null = null;
  let linkCortexPajak: string | null = null;

  if (gender === "P") {
    const rawAns = rawBody.perempuan_tanggung_suami_ortu;
    if (rawAns === true || rawAns === "ya" || rawAns === "true") {
      perempuanTanggung = true;
      const cortexCheck = validateGoogleDriveFileUrl(rawBody.link_cortex_pajak, {
        required: !allowDraft,
        fieldLabel: "Link Google Drive Profil Cortex / Surat Keterangan Kantor Pajak",
      });
      if (!cortexCheck.valid) {
        return {
          ok: false,
          error:
            cortexCheck.error ||
            "Link Google Drive Profil Cortex / surat keterangan pajak wajib diisi jika memilih Ya.",
        };
      }
      linkCortexPajak = cortexCheck.url || null;
    } else if (rawAns === false || rawAns === "tidak" || rawAns === "false") {
      perempuanTanggung = false;
      linkCortexPajak = null;
    } else if (!allowDraft) {
      return {
        ok: false,
        error: "Pertanyaan tanggungan khusus pengguna perempuan wajib dijawab (Ya atau Tidak).",
      };
    }
  } else {
    perempuanTanggung = null;
    linkCortexPajak = null;
  }

  const rawChange = rawBody.ada_perubahan_data;
  if (typeof rawChange !== "boolean" && rawChange !== "true" && rawChange !== "false") {
    if (!allowDraft) {
      return {
        ok: false,
        error: "Pilihan apakah terdapat perubahan data KP4 wajib dipilih.",
      };
    }
  }
  const adaPerubahan = rawChange === true || rawChange === "true";

  const rawDocs =
    rawBody.dokumen_pendukung && typeof rawBody.dokumen_pendukung === "object"
      ? (rawBody.dokumen_pendukung as Record<string, unknown>)
      : {};

  // NIK disimpan sebagai angka 16 digit pada data_tambahan.nik (tidak wajib link GDrive);
  // jika payload lama masih mengirim nik_url opsional, tetap divalidasi opsional.
  const nikUrlCheck = validateGoogleDriveFileUrl(rawDocs.nik_url, {
    required: false,
    fieldLabel: "Link Google Drive Dokumen NIK",
  });
  if (!nikUrlCheck.valid) {
    return { ok: false, error: nikUrlCheck.error || "Link Google Drive NIK tidak valid." };
  }

  const ktpUrlCheck = validateGoogleDriveFileUrl(rawDocs.ktp_url, {
    required: !allowDraft,
    fieldLabel: "Link Google Drive KTP",
  });
  if (!ktpUrlCheck.valid) {
    return { ok: false, error: ktpUrlCheck.error || "Link Google Drive KTP tidak valid." };
  }

  const dokumenPendukung: Kp4SupportingLinks = {
    ktp_url: ktpUrlCheck.url,
    ...(nikUrlCheck.url ? { nik_url: nikUrlCheck.url } : {}),
  };

  if (adaPerubahan) {
    const optionalDocs: Array<[keyof Kp4SupportingLinks, string]> = [
      ["kk_url", "Link Google Drive Kartu Keluarga Terbaru"],
      ["buku_nikah_url", "Link Google Drive Buku Nikah"],
      ["surat_cerai_url", "Link Google Drive Surat Cerai"],
      ["akta_kelahiran_url", "Link Google Drive Akta Kelahiran"],
      ["akta_kematian_url", "Link Google Drive Akta Kematian"],
    ];
    for (const [key, label] of optionalDocs) {
      const check = validateGoogleDriveFileUrl(rawDocs[key], {
        required: false,
        fieldLabel: label,
      });
      if (!check.valid) {
        return { ok: false, error: check.error || `${label} tidak valid.` };
      }
      if (check.url) {
        dokumenPendukung[key] = check.url;
      }
    }
  }

  const rawExtra =
    rawBody.data_tambahan && typeof rawBody.data_tambahan === "object"
      ? (rawBody.data_tambahan as Record<string, unknown>)
      : {};

  const nikText = String(rawExtra.nik ?? rawBody.nik ?? "").trim();
  if (!allowDraft) {
    if (!nikText || !/^\d{16}$/.test(nikText)) {
      return {
        ok: false,
        error: "Nomor Induk Kependudukan (NIK) wajib diisi berupa 16 digit angka sesuai KTP/KK.",
      };
    }
  } else if (nikText && !/^\d{16}$/.test(nikText)) {
    return { ok: false, error: "Format NIK harus 16 digit angka." };
  }

  const alamatText = String(rawExtra.alamat || employee.alamat || "").trim();
  if (adaPerubahan && !allowDraft && !alamatText) {
    return { ok: false, error: "Alamat lengkap wajib diisi." };
  }

  const statusPerkawinanText = String(
    rawExtra.status_perkawinan || employee.status_menikah || ""
  ).trim();
  if (adaPerubahan && !allowDraft && !statusPerkawinanText) {
    return { ok: false, error: "Status perkawinan wajib diisi." };
  }

  // Validasi & format Rupiah untuk {{gaji_pokok}} (WAJIB), {{penghasilan_sampingan}} (OPSIONAL), {{gaji_pensiun}} (OPSIONAL)
  const rawGajiPokok = String(rawExtra.gaji_pokok ?? "").trim();
  const gajiPokokFormatted = formatRupiahDisplay(rawGajiPokok);
  if (!allowDraft) {
    if (!rawGajiPokok || !hasPositiveRupiahAmount(rawGajiPokok)) {
      return {
        ok: false,
        error: "Gaji pokok wajib diisi berupa angka nominal Rupiah yang valid (lebih dari 0).",
      };
    }
  } else if (rawGajiPokok && !parseRupiahDigits(rawGajiPokok)) {
    return {
      ok: false,
      error: "Gaji pokok harus berupa angka nominal Rupiah yang valid.",
    };
  }

  const rawPenghasilanSampingan = String(rawExtra.penghasilan_sampingan ?? "").trim();
  if (rawPenghasilanSampingan && !parseRupiahDigits(rawPenghasilanSampingan)) {
    return {
      ok: false,
      error: "Penghasilan sampingan harus berupa angka nominal Rupiah yang valid.",
    };
  }
  const penghasilanSampinganFormatted = rawPenghasilanSampingan
    ? formatRupiahDisplay(rawPenghasilanSampingan)
    : undefined;

  const rawGajiPensiun = String(rawExtra.gaji_pensiun ?? "").trim();
  if (rawGajiPensiun && !parseRupiahDigits(rawGajiPensiun)) {
    return {
      ok: false,
      error: "Gaji pensiun harus berupa angka nominal Rupiah yang valid.",
    };
  }
  const gajiPensiunFormatted = rawGajiPensiun ? formatRupiahDisplay(rawGajiPensiun) : undefined;

  const rawMkgTahun = String(rawExtra.masa_kerja_tahun ?? "").trim();
  if (rawMkgTahun && (!/^\d{1,2}$/.test(rawMkgTahun) || Number(rawMkgTahun) > 60)) {
    return {
      ok: false,
      error: "Masa Kerja Golongan (Tahun) harus berupa angka 0 hingga 60.",
    };
  }
  const rawMkgBulan = String(rawExtra.masa_kerja_bulan ?? "").trim();
  if (rawMkgBulan && (!/^\d{1,2}$/.test(rawMkgBulan) || Number(rawMkgBulan) > 11)) {
    return {
      ok: false,
      error: "Masa Kerja Golongan (Bulan) harus berupa angka 0 hingga 11.",
    };
  }
  const tmtGajiPokok = String(rawExtra.tmt_gaji_pokok ?? "").trim().slice(0, 40) || undefined;
  const dasarGaji = String(rawExtra.dasar_gaji ?? "").trim().slice(0, 120) || undefined;
  const pekerjaanSampingan =
    String(rawExtra.pekerjaan_sampingan ?? "").trim().slice(0, 140) || undefined;

  const rawCustomPlaceholders =
    rawExtra.custom_placeholders && typeof rawExtra.custom_placeholders === "object"
      ? (rawExtra.custom_placeholders as Record<string, unknown>)
      : null;
  const customPlaceholders: Record<string, string> = {};
  if (rawCustomPlaceholders) {
    let count = 0;
    for (const [k, v] of Object.entries(rawCustomPlaceholders)) {
      if (count >= 40) break;
      const cleanKey = String(k || "").trim();
      if (!/^[a-zA-Z0-9_.-]{1,64}$/.test(cleanKey)) continue;
      const lower = cleanKey.toLowerCase();
      if (
        lower.includes("ttd") ||
        lower.includes("signature") ||
        lower.includes("foto") ||
        lower.includes("photo") ||
        lower === "unit_es_ii" ||
        lower === "unit_es_iii" ||
        lower === "unit_es_iv" ||
        lower === "unit_kerja" ||
        lower === "unit_es_2" ||
        lower === "unit_es2" ||
        lower === "unit_esii" ||
        lower === "unit_eselon_ii" ||
        lower === "unit_eselon_2" ||
        lower === "unit_kerja_es_ii" ||
        lower === "unit_kerja_ii" ||
        lower === "unit_kerja_2" ||
        lower === "unit_kerja_pegawai" ||
        lower === "nama_unit_kerja" ||
        lower === "nama_unit" ||
        lower === "__proto__" ||
        lower === "constructor" ||
        lower === "prototype"
      ) {
        continue;
      }
      const cleanVal = String(v ?? "").trim().slice(0, 300);
      if (cleanVal) {
        customPlaceholders[cleanKey] = cleanVal;
      }
      count += 1;
    }
  }

  const rawPasangan =
    rawExtra.pasangan && typeof rawExtra.pasangan === "object"
      ? (rawExtra.pasangan as Record<string, unknown>)
      : null;

  const pasangan =
    rawPasangan && String(rawPasangan.nama || "").trim()
      ? {
          nama: String(rawPasangan.nama || "").trim().slice(0, 120),
          tmp_lhr: String(rawPasangan.tmp_lhr || "").trim().slice(0, 80),
          tgl_lhr: String(rawPasangan.tgl_lhr || "").trim().slice(0, 30),
          pekerjaan: String(rawPasangan.pekerjaan || "").trim().slice(0, 100),
          penghasilan: formatOptionalMixedIncome(rawPasangan.penghasilan).slice(0, 60),
          tgl_menikah: String(rawPasangan.tgl_menikah || "").trim().slice(0, 30),
          ditanggung: rawPasangan.ditanggung !== false,
          nip_pasangan: String(rawPasangan.nip_pasangan || "").trim().slice(0, 40),
          instansi_pasangan: String(rawPasangan.instansi_pasangan || "").trim().slice(0, 120),
        }
      : null;

  const rawAnak = Array.isArray(rawExtra.anak) ? rawExtra.anak : [];
  const anak = rawAnak
    .slice(0, 10)
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((item) => {
      const stRaw = String(item.status_anak || "Anak Kandung").trim();
      const status_anak: "Anak Kandung" | "Anak Tiri" | "Anak Angkat" =
        stRaw === "Anak Tiri" || stRaw === "Anak Angkat" ? stRaw : "Anak Kandung";
      return {
        nama: String(item.nama || "").trim().slice(0, 120),
        tmp_lhr: String(item.tmp_lhr || "").trim().slice(0, 80),
        tgl_lhr: String(item.tgl_lhr || "").trim().slice(0, 30),
        tgl_perkawinan: String(item.tgl_perkawinan || "").trim().slice(0, 30) || undefined,
        status_anak,
        pendidikan_atau_pekerjaan: String(item.pendidikan_atau_pekerjaan || "")
          .trim()
          .slice(0, 120),
        ditanggung: item.ditanggung !== false,
      };
    })
    .filter((a) => Boolean(a.nama));

  const dataTambahan: Kp4ExtraFormData = {
    nik: nikText || undefined,
    alamat: alamatText.slice(0, 400) || undefined,
    instansi: String(rawExtra.instansi || "Universitas Diponegoro").trim().slice(0, 150),
    masa_kerja_tahun: rawMkgTahun || undefined,
    masa_kerja_bulan: rawMkgBulan || undefined,
    gaji_pokok: gajiPokokFormatted || undefined,
    tmt_gaji_pokok: tmtGajiPokok,
    dasar_gaji: dasarGaji,
    pekerjaan_sampingan: pekerjaanSampingan,
    penghasilan_sampingan: penghasilanSampinganFormatted,
    gaji_pensiun: gajiPensiunFormatted,
    status_perkawinan: statusPerkawinanText.slice(0, 60) || undefined,
    pasangan,
    anak,
    catatan_perubahan: String(rawExtra.catatan_perubahan || "").trim().slice(0, 500) || undefined,
    kota_ttd: String(rawExtra.kota_ttd || "Semarang").trim().slice(0, 60) || "Semarang",
    tanggal_surat: String(rawExtra.tanggal_surat || "").trim().slice(0, 40) || undefined,
    ...(Object.keys(customPlaceholders).length > 0
      ? { custom_placeholders: customPlaceholders }
      : {}),
  };

  return {
    ok: true,
    data: {
      tahun,
      link_kp4_lama: kp4LamaCheck.url,
      perempuan_tanggung_suami_ortu: perempuanTanggung,
      link_cortex_pajak: linkCortexPajak,
      ada_perubahan_data: adaPerubahan,
      dokumen_pendukung: dokumenPendukung,
      data_tambahan: dataTambahan,
    },
  };
}
