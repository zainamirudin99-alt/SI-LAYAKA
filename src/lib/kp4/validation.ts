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
    gaji_pokok: gajiPokokFormatted || undefined,
    penghasilan_sampingan: penghasilanSampinganFormatted,
    gaji_pensiun: gajiPensiunFormatted,
    status_perkawinan: statusPerkawinanText.slice(0, 60) || undefined,
    pasangan,
    anak,
    catatan_perubahan: String(rawExtra.catatan_perubahan || "").trim().slice(0, 500) || undefined,
    kota_ttd: String(rawExtra.kota_ttd || "Semarang").trim().slice(0, 60) || "Semarang",
    tanggal_surat: String(rawExtra.tanggal_surat || "").trim().slice(0, 40) || undefined,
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
