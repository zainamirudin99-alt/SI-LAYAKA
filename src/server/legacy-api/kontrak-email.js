"use strict";

const { v4: uuidv4 } = require("uuid");

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const KONTRAK_DOC_LABELS = {
  pas_foto: "Pas Foto Terbaru",
  ktp: "KTP",
  kk: "Kartu Keluarga (KK)",
  ijazah_transkrip: "Ijazah & Transkrip Terakhir",
  keterangan_sehat: "Surat Keterangan Sehat",
  surat_pengantar: "Surat Pengantar Pimpinan Unit",
  surat_lamaran: "Surat Lamaran",
  hasil_kerja: "Hasil Kerja (Dokumentasi/PPT)",
  sim_ab: "SIM A & B (Pengemudi)",
  str_aktif: "STR Aktif (Tenaga Medis)",
};

// Bounded in-memory deduplication window (30 detik) untuk mencegah kirim ganda saat klik/retry cepat
const _recentEmailSends = new Map();
const DEDUPE_WINDOW_MS = 30 * 1000;
const DEDUPE_MAX_ENTRIES = 500;

function escapeEmailHtml(val) {
  return String(val === null || val === undefined ? "" : val)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getKontrakDocLabel(docKey) {
  const k = String(docKey || "").trim();
  if (!k) return "Berkas Persyaratan";
  if (KONTRAK_DOC_LABELS[k]) return KONTRAK_DOC_LABELS[k];
  return k.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function resolveKontrakApplicantEmail(usulan) {
  if (!usulan || typeof usulan !== "object") return "";
  const fd = usulan.form_data && typeof usulan.form_data === "object" ? usulan.form_data : {};
  const candidates = [usulan.email, fd.email, usulan.email_kontak, fd.email_kontak];
  for (const c of candidates) {
    const cleaned = String(c || "").trim();
    if (cleaned && EMAIL_RE.test(cleaned)) return cleaned;
  }
  return "";
}

function resolveAppBaseUrl() {
  const raw =
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.APP_BASE_URL ||
    process.env.NEXTAUTH_URL ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "");
  return String(raw || "").trim().replace(/\/+$/, "");
}

function buildInfoRowsHtml(items) {
  const valid = (items || []).filter((it) => it && it.value && String(it.value).trim() !== "");
  if (!valid.length) return "";
  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:18px 0 20px 0;background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;border-collapse:separate;">
      <tr>
        <td style="padding:14px 16px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
            ${valid
              .map(
                (it) => `
              <tr>
                <td style="padding:4px 8px 4px 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:13px;color:#64748b;font-weight:600;white-space:nowrap;vertical-align:top;width:135px;">${escapeEmailHtml(it.label)}</td>
                <td style="padding:4px 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:13px;color:#0f172a;font-weight:700;vertical-align:top;">${escapeEmailHtml(it.value)}</td>
              </tr>`
              )
              .join("")}
          </table>
        </td>
      </tr>
    </table>`;
}

function renderKontrakNotificationEmail(eventType, payload = {}) {
  const nama = String(payload.nama || "Pegawai").trim();
  const nip = String(payload.nip || "").trim();
  const unit = String(payload.unit || "").trim();
  const jenisKontrak = String(payload.sub_menu || payload.jenis_kontrak || "").trim();
  const tahun = String(payload.tahun || "").trim();
  const periodeKontrak = String(payload.periode_kontrak || "").trim();
  const labelPegawai = /dosen/i.test(String(payload.layanan || "")) ? "Dosen" : "Tenaga Kependidikan";
  const docLabel = getKontrakDocLabel(payload.docKey || payload.docLabel || "");
  const docSectionLabel = payload.isLampiranAwal ? "Lampiran Usulan Awal" : "Berkas Kelengkapan Final";
  const catatan = String(payload.catatan || "").trim();

  const baseUrl = payload.appBaseUrl !== undefined ? String(payload.appBaseUrl || "").replace(/\/+$/, "") : resolveAppBaseUrl();
  const ctaUrl = baseUrl ? `${baseUrl}/kontrak/usulan-saya` : "";

  let subject = "";
  let preheader = "";
  let badgeText = "";
  let badgeBg = "#10b981";
  let badgeColor = "#ffffff";
  let heading = "";
  let leadParagraphHtml = "";
  let secondParagraphHtml = "";
  let calloutHtml = "";
  let ctaLabel = "Buka Usulan Kontrak Saya";
  let ctaBg = "#1d4ed8";
  let plainLines = [];

  const summaryItems = [
    { label: "Nama Pegawai", value: nama },
    { label: "NIP/NPPU/NUPK", value: nip },
    { label: "Unit Kerja", value: unit },
    { label: "Jenis Kontrak", value: jenisKontrak },
    { label: "Tahun Usulan", value: tahun },
    { label: "Periode Kontrak", value: periodeKontrak },
  ];

  if (eventType === "validated_by_admin") {
    subject = `Usulan Pembaruan Kontrak ${labelPegawai} Anda Disetujui — SI-LAYAKA`;
    preheader = "Hasil evaluasi kinerja Anda telah divalidasi. Silakan lengkapi Berkas Persyaratan Final.";
    badgeText = "Memenuhi Syarat Pembaruan Kontrak";
    badgeBg = "#10b981";
    badgeColor = "#ffffff";
    heading = "Selamat! Usulan Pembaruan Kontrak Anda Disetujui";
    leadParagraphHtml =
      `Yth. <strong>${escapeEmailHtml(nama)}</strong>, hasil evaluasi kinerja Anda telah ` +
      `<strong>divalidasi &amp; disetujui</strong> oleh Atasan Langsung dan Admin Kepegawaian.`;
    secondParagraphHtml =
      `Silakan lengkapi <strong>Berkas Persyaratan Final</strong> (Pas Foto, KTP, KK, Ijazah &amp; Transkrip, Surat Sehat, Surat Pengantar) ` +
      `agar Dokumen Perjanjian Kerja &amp; SKP dapat diterbitkan.`;
    ctaLabel = "Lengkapi Berkas Sekarang";
    ctaBg = "#1d4ed8";
    plainLines = [
      `Yth. ${nama},`,
      "",
      "Memenuhi Syarat Pembaruan Kontrak",
      "Selamat! Usulan Pembaruan Kontrak Anda Disetujui.",
      "",
      "Hasil evaluasi kinerja Anda telah divalidasi & disetujui oleh Atasan Langsung dan Admin Kepegawaian.",
      "Silakan lengkapi Berkas Persyaratan Final (Pas Foto, KTP, KK, Ijazah & Transkrip, Surat Sehat, Surat Pengantar) agar Dokumen Perjanjian Kerja & SKP dapat diterbitkan.",
    ];
  } else if (eventType === "ready_to_generate") {
    subject = `Anda Sudah Dapat Membuat Perjanjian Kontrak Kerja — SI-LAYAKA`;
    preheader = "Seluruh berkas persyaratan telah disetujui. Terbitkan Dokumen Perjanjian Kerja Anda sekarang.";
    badgeText = "Berkas Terverifikasi · Siap Generate Perjanjian";
    badgeBg = "#10b981";
    badgeColor = "#ffffff";
    heading = "Selamat! Anda Sudah Dapat Membuat Perjanjian Kerja";
    leadParagraphHtml =
      `Yth. <strong>${escapeEmailHtml(nama)}</strong>, seluruh penilaian dan berkas persyaratan usulan kontrak Anda telah ` +
      `<strong>diverifikasi &amp; disetujui</strong> oleh Admin Kepegawaian.`;
    secondParagraphHtml =
      `Silakan masuk ke aplikasi <strong>SI-LAYAKA</strong> pada menu <strong>Kontrak &rarr; Usulan Kontrak Saya</strong> ` +
      `untuk meninjau data dan melakukan generate <strong>Dokumen Perjanjian Kontrak Kerja</strong> secara mandiri.`;
    ctaLabel = "Buat Perjanjian Kerja Sekarang";
    ctaBg = "#1d4ed8";
    plainLines = [
      `Yth. ${nama},`,
      "",
      "Berkas Terverifikasi - Siap Generate Perjanjian",
      "Selamat! Anda Sudah Dapat Membuat Perjanjian Kerja.",
      "",
      "Seluruh penilaian dan berkas persyaratan usulan kontrak Anda telah diverifikasi & disetujui oleh Admin Kepegawaian.",
      "Silakan masuk ke aplikasi SI-LAYAKA pada menu Kontrak -> Usulan Kontrak Saya untuk melakukan generate Dokumen Perjanjian Kontrak Kerja.",
    ];
  } else if (eventType === "file_rejected") {
    subject = `Perlu Unggah Ulang ${docLabel} (${docSectionLabel}) — SI-LAYAKA`;
    preheader = `Terdapat ketidakcocokan pada ${docLabel}. Mohon unggah ulang berkas melalui SI-LAYAKA.`;
    badgeText = `Perlu Perbaikan · ${docSectionLabel}`;
    badgeBg = "#dc2626";
    badgeColor = "#ffffff";
    heading = "Terdapat Ketidakcocokan Berkas Persyaratan";
    leadParagraphHtml =
      `Yth. <strong>${escapeEmailHtml(nama)}</strong>, Admin Kepegawaian menemukan ketidakcocokan pada berkas ` +
      `<strong>${escapeEmailHtml(docLabel)}</strong> (${escapeEmailHtml(docSectionLabel)}) yang Anda unggah.`;
    secondParagraphHtml =
      `Mohon segera masuk ke menu <strong>Kontrak &rarr; Usulan Kontrak Saya</strong> dan lakukan ` +
      `<strong>unggah ulang (reupload)</strong> hanya untuk berkas tersebut agar proses verifikasi dapat dilanjutkan.`;
    calloutHtml = `
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:16px 0;background-color:#fef2f2;border:1px solid #fca5a5;border-left:4px solid #dc2626;border-radius:8px;border-collapse:separate;">
        <tr>
          <td style="padding:12px 16px;text-align:left;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
            <div style="font-size:12px;font-weight:700;color:#991b1b;text-transform:uppercase;letter-spacing:0.04em;margin-bottom:4px;">Detail Ketidakcocokan Berkas</div>
            <div style="font-size:13.5px;color:#7f1d1d;margin-bottom:4px;"><strong>Berkas:</strong> ${escapeEmailHtml(docLabel)} (${escapeEmailHtml(docSectionLabel)})</div>
            <div style="font-size:13.5px;color:#7f1d1d;line-height:1.5;"><strong>Catatan Admin:</strong> ${escapeEmailHtml(catatan || "Berkas tidak sesuai / kurang jelas. Mohon unggah ulang file yang benar.")}</div>
          </td>
        </tr>
      </table>`;
    ctaLabel = "Unggah Ulang Berkas Sekarang";
    ctaBg = "#dc2626";
    plainLines = [
      `Yth. ${nama},`,
      "",
      `Perlu Perbaikan - ${docSectionLabel}`,
      `Admin Kepegawaian menemukan ketidakcocokan pada berkas: ${docLabel}.`,
      `Catatan Admin: ${catatan || "Berkas tidak sesuai / kurang jelas. Mohon unggah ulang file yang benar."}`,
      "",
      "Mohon segera login ke SI-LAYAKA (Kontrak -> Usulan Kontrak Saya) untuk mengunggah ulang berkas tersebut.",
    ];
  } else {
    subject = `Usulan Kontrak Anda Memerlukan Perbaikan — SI-LAYAKA`;
    preheader = "Terdapat catatan koreksi berkas pada usulan kontrak Anda. Silakan periksa di SI-LAYAKA.";
    badgeText = "Perlu Koreksi Berkas Usulan";
    badgeBg = "#d97706";
    badgeColor = "#ffffff";
    heading = "Usulan Kontrak Memerlukan Perbaikan";
    leadParagraphHtml =
      `Yth. <strong>${escapeEmailHtml(nama)}</strong>, usulan kontrak Anda dikembalikan untuk perbaikan berkas sebelum proses verifikasi dilanjutkan.`;
    secondParagraphHtml =
      `Silakan periksa catatan di bawah ini dan perbarui berkas Anda melalui menu <strong>Kontrak &rarr; Usulan Kontrak Saya</strong>.`;
    calloutHtml = `
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:16px 0;background-color:#fffbeb;border:1px solid #fcd34d;border-left:4px solid #d97706;border-radius:8px;border-collapse:separate;">
        <tr>
          <td style="padding:12px 16px;text-align:left;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:13.5px;color:#92400e;line-height:1.55;">
            <strong style="display:block;margin-bottom:4px;">Catatan Koreksi:</strong>
            ${escapeEmailHtml(catatan || "Mohon periksa kembali kelengkapan dan kesesuaian berkas Anda.")}
          </td>
        </tr>
      </table>`;
    ctaLabel = "Periksa & Perbaiki Usulan";
    ctaBg = "#1d4ed8";
    plainLines = [
      `Yth. ${nama},`,
      "",
      "Usulan Kontrak Memerlukan Perbaikan.",
      `Catatan Koreksi: ${catatan || "Mohon periksa kembali kelengkapan dan kesesuaian berkas Anda."}`,
      "",
      "Silakan login ke SI-LAYAKA (Kontrak -> Usulan Kontrak Saya) untuk melakukan perbaikan.",
    ];
  }

  if (periodeKontrak) {
    plainLines.push(`Periode Kontrak: ${periodeKontrak}`);
  }
  if (ctaUrl) {
    plainLines.push("", `Buka aplikasi SI-LAYAKA: ${ctaUrl}`);
  }
  plainLines.push("", "Salam,", "Direktorat Organisasi dan Sumber Daya Manusia (SI-LAYAKA UNDIP)");

  const ctaButtonHtml = ctaUrl
    ? `
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:20px;">
        <tr>
          <td align="center">
            <a href="${escapeEmailHtml(ctaUrl)}" target="_blank" rel="noopener noreferrer"
               style="display:block;width:100%;box-sizing:border-box;background-color:${ctaBg};color:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:15px;font-weight:700;line-height:46px;text-align:center;text-decoration:none;border-radius:10px;padding:0 20px;">
              ${escapeEmailHtml(ctaLabel)}
            </a>
          </td>
        </tr>
      </table>`
    : `
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:18px;">
        <tr>
          <td align="center" style="background-color:#eff6ff;border:1px solid #bfdbfe;border-radius:10px;padding:12px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:13.5px;color:#1e40af;font-weight:600;">
            Silakan login ke aplikasi SI-LAYAKA &rarr; Menu Kontrak &rarr; Usulan Kontrak Saya.
          </td>
        </tr>
      </table>`;

  const html = `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1.0">
  <meta name="color-scheme" content="light">
  <title>${escapeEmailHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f1f5f9;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${escapeEmailHtml(preheader)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f1f5f9;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:16px;border-collapse:separate;box-shadow:0 8px 24px rgba(15,23,42,0.08);">
          <tr>
            <td style="padding:28px 24px;text-align:center;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-bottom:18px;">
                <tr>
                  <td align="center" style="background-color:${badgeBg};color:${badgeColor};border-radius:10px;padding:9px 16px;font-size:13.5px;font-weight:700;letter-spacing:0.01em;">
                    ${escapeEmailHtml(badgeText)}
                  </td>
                </tr>
              </table>

              <h1 style="margin:0 0 14px 0;font-size:22px;line-height:1.3;font-weight:800;color:#0f172a;">
                ${escapeEmailHtml(heading)}
              </h1>

              <p style="margin:0 0 14px 0;font-size:14.5px;line-height:1.65;color:#475569;">
                ${leadParagraphHtml}
              </p>

              <p style="margin:0 0 8px 0;font-size:14.5px;line-height:1.65;color:#475569;">
                ${secondParagraphHtml}
              </p>

              ${calloutHtml}
              ${buildInfoRowsHtml(summaryItems)}
              ${ctaButtonHtml}
            </td>
          </tr>
          <tr>
            <td style="padding:14px 24px 20px 24px;border-top:1px solid #f1f5f9;text-align:center;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:12px;line-height:1.5;color:#94a3b8;">
              Notifikasi otomatis dari <strong style="color:#64748b;">SI-LAYAKA</strong> · Direktorat Organisasi dan Sumber Daya Manusia Universitas Diponegoro.<br>
              Mohon tidak membalas email ini secara langsung.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return {
    subject,
    preheader,
    text: plainLines.join("\n"),
    html,
  };
}

function isDuplicateRecentSend(idempotencyKey) {
  if (!idempotencyKey) return false;
  const now = Date.now();
  const prev = _recentEmailSends.get(idempotencyKey);
  if (prev && now - prev < DEDUPE_WINDOW_MS) {
    return true;
  }
  if (_recentEmailSends.size >= DEDUPE_MAX_ENTRIES) {
    for (const [k, ts] of _recentEmailSends.entries()) {
      if (now - ts >= DEDUPE_WINDOW_MS) _recentEmailSends.delete(k);
    }
    if (_recentEmailSends.size >= DEDUPE_MAX_ENTRIES) {
      _recentEmailSends.clear();
    }
  }
  _recentEmailSends.set(idempotencyKey, now);
  return false;
}

function clearEmailDedupeCache() {
  _recentEmailSends.clear();
}

async function sendKontrakNotificationEmail({
  toEmail,
  recipientName,
  eventType,
  payload = {},
  idempotencyKey = "",
  fetchImpl = null,
}) {
  const cleanEmail = String(toEmail || "").trim();
  if (!cleanEmail || !EMAIL_RE.test(cleanEmail)) {
    return { sent: false, skipped: true, reason: "invalid_email" };
  }

  const dedupeKey = idempotencyKey || `${eventType}:${cleanEmail}:${payload.usulanId || ""}:${payload.docKey || ""}`;
  if (isDuplicateRecentSend(dedupeKey)) {
    return { sent: false, skipped: true, reason: "deduplicated" };
  }

  const rendered = renderKontrakNotificationEmail(eventType, Object.assign({ nama: recipientName }, payload));
  const doFetch = typeof fetchImpl === "function" ? fetchImpl : (typeof fetch === "function" ? fetch : null);
  if (!doFetch) {
    return { sent: false, skipped: true, reason: "no_fetch", rendered };
  }

  // 1. Prioritas Resend API bila dikonfigurasi di environment Vercel
  const resendKey = String(process.env.RESEND_API_KEY || "").trim();
  if (resendKey) {
    try {
      const fromAddr = String(process.env.EMAIL_FROM || "SI-LAYAKA UNDIP <onboarding@resend.dev>").trim();
      const resp = await doFetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: fromAddr,
          to: [cleanEmail],
          subject: rendered.subject,
          html: rendered.html,
          text: rendered.text,
          headers: {
            "X-Entity-Ref-ID": dedupeKey,
          },
        }),
      });
      if (resp && resp.ok) {
        return { sent: true, provider: "resend", subject: rendered.subject, rendered };
      }
      const errTxt = resp ? await resp.text().catch(() => "") : "";
      console.warn("[kontrak-email] Resend warning:", resp?.status, errTxt.slice(0, 200));
    } catch (err) {
      console.warn("[kontrak-email] Resend error:", err.message);
    }
  }

  // 2. Fallback Google Apps Script Web App Bridge (kompatibel MailApp/GmailApp + htmlBody)
  const gasUrl = String(process.env.GOOGLE_SCRIPT_URL || "").trim();
  if (gasUrl) {
    try {
      const shortId = uuidv4();
      const resp = await doFetch(gasUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          method: "sendEmailNotification",
          params: [cleanEmail, recipientName || "", rendered.subject, rendered.text, rendered.html],
          remoteSession: {
            id: shortId,
            data: { email: cleanEmail, nama: recipientName || "", role: "admin" },
          },
        }),
      });
      if (resp && resp.ok) {
        return { sent: true, provider: "gas", subject: rendered.subject, rendered };
      }
      console.warn("[kontrak-email] GAS warning:", resp?.status);
    } catch (err) {
      console.warn("[kontrak-email] GAS error:", err.message);
    }
  }

  return { sent: false, skipped: true, reason: "no_email_provider_configured", rendered };
}

module.exports = {
  KONTRAK_DOC_LABELS,
  escapeEmailHtml,
  getKontrakDocLabel,
  resolveKontrakApplicantEmail,
  resolveAppBaseUrl,
  renderKontrakNotificationEmail,
  sendKontrakNotificationEmail,
  clearEmailDedupeCache,
};
