import type { NextRequest } from "next/server";
import { getKp4AuthenticatedUser, resolveUserKp4Access } from "@/lib/kp4/auth";
import {
  buildKp4FilenameBase,
  classifyKp4TemplateCategory,
  type Kp4Status,
} from "@/lib/kp4/constants";
import { getKp4Supabase, isMissingTableError, logKp4StatusChange } from "@/lib/kp4/db";
import {
  buildKp4ExtraProfile,
  generateAndStoreKp4Document,
  type Kp4PengajuanDocRecord,
} from "@/lib/kp4/document";
import { resolveKp4SignerFromDb } from "@/lib/kp4/signer";
import {
  fetchActiveKp4Template,
  fetchEmployeeFromDataUtama,
  kp4Json,
  validateKp4SubmissionPayload,
} from "@/lib/kp4/api-helpers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  try {
    const user = await getKp4AuthenticatedUser(req);
    if (!user) return kp4Json({ success: false, message: "Sesi tidak valid." }, 401);

    const db = getKp4Supabase();
    const access = await resolveUserKp4Access(db, user);
    if (!access.canBuat && !access.isAdmin) {
      return kp4Json({ success: false, message: "Akses KP4 belum diaktifkan untuk akun Anda." }, 403);
    }

    const { data, error } = await db
      .from("kp4_pengajuan")
      .select("*")
      .eq("nip", user.nip)
      .order("created_at", { ascending: false })
      .limit(50);

    if (error) {
      if (isMissingTableError(error)) {
        return kp4Json({ success: true, items: [], migrationPending: true });
      }
      throw error;
    }

    return kp4Json({ success: true, items: data || [] });
  } catch (err) {
    console.error("[GET /api/kp4/pengajuan] error:", err);
    return kp4Json({ success: false, message: "Gagal memuat daftar pengajuan KP4." }, 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getKp4AuthenticatedUser(req);
    if (!user) return kp4Json({ success: false, message: "Sesi tidak valid." }, 401);

    const db = getKp4Supabase();
    const access = await resolveUserKp4Access(db, user);
    if (!access.canBuat) {
      return kp4Json(
        {
          success: false,
          message: "Anda tidak memiliki izin akses Buat KP4. Hubungi Admin Kepegawaian.",
        },
        403
      );
    }

    if (access.migrationPending) {
      return kp4Json(
        {
          success: false,
          message:
            "Tabel KP4 belum dimigrasi di Supabase. Jalankan migration 20261204000001_kp4_module.sql terlebih dahulu.",
        },
        503
      );
    }

    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return kp4Json({ success: false, message: "Payload JSON tidak valid." }, 400);
    }

    const employee = await fetchEmployeeFromDataUtama(db, user.nip);
    if (!employee) {
      return kp4Json(
        { success: false, message: "Data kepegawaian Anda tidak ditemukan di Data Utama." },
        404
      );
    }

    const templateCategory = classifyKp4TemplateCategory(employee.status_kepegawaian);
    if (!templateCategory) {
      return kp4Json(
        {
          success: false,
          message: `Status kepegawaian "${employee.status_kepegawaian || "-"}" belum terklasifikasi sebagai PNS atau Pegawai Tetap Undip. Hubungi Admin Kepegawaian agar template tidak tertukar.`,
        },
        422
      );
    }

    const mode = String(body.mode || "ready_to_sign").toLowerCase();
    const isDraft = mode === "draft";

    const validated = validateKp4SubmissionPayload(body, employee, {
      allowIncompleteDraft: isDraft,
    });
    if (!validated.ok) {
      return kp4Json({ success: false, message: validated.error }, 400);
    }

    // Penentuan atasan & penandatangan otomatis ketat berdasarkan unit kerja
    const signerRes = await resolveKp4SignerFromDb(db, employee, {
      logFailure: !isDraft,
      actorRole: user.roleNormalized,
    });

    if (!isDraft && (!signerRes.ok || !signerRes.signer)) {
      return kp4Json(
        {
          success: false,
          code: signerRes.code,
          message: signerRes.message,
          signerResolution: signerRes,
        },
        422
      );
    }

    const activeTemplate = await fetchActiveKp4Template(db, templateCategory);
    const namaLengkap = String(employee.nama_lengkap || employee.nama || user.nama || user.nip).trim();
    const baseName = buildKp4FilenameBase(namaLengkap, user.nip, validated.data.tahun);

    // Pastikan nama file unik jika ada pengajuan ganda pada tahun yang sama
    const { data: existingSameYear } = await db
      .from("kp4_pengajuan")
      .select("id")
      .eq("nip", user.nip)
      .eq("tahun", validated.data.tahun);
    const existingCount = Array.isArray(existingSameYear) ? existingSameYear.length : 0;
    const filenameBase = existingCount > 0 ? `${baseName}-R${existingCount + 1}` : baseName;

    const initialStatus: Kp4Status = isDraft ? "draft" : "menunggu_ttd_pengusul";
    const nowIso = new Date().toISOString();

    const resolvedAtasanTutam =
      signerRes.signer?.tutam || signerRes.signer?.jabatan || null;

    const { data: created, error: insertErr } = await db
      .from("kp4_pengajuan")
      .insert({
        tahun: validated.data.tahun,
        nip: user.nip,
        nama_lengkap: namaLengkap,
        jns_kel: employee.jns_kel || null,
        jenis_peg: employee.jenis_peg || null,
        status_kepegawaian: employee.status_kepegawaian || null,
        kategori_template: templateCategory,
        pangkat: employee.pangkat || null,
        golongan: employee.golongan || null,
        jabatan: employee.jabatan || null,
        unit_es_ii: employee.unit_es_ii || null,
        unit_es_iii: employee.unit_es_iii || null,
        unit_es_iv: employee.unit_es_iv || null,
        prodi: employee.unit_es_iv || employee.unit_es_iii || null,
        link_kp4_lama: validated.data.link_kp4_lama,
        perempuan_tanggung_suami_ortu: validated.data.perempuan_tanggung_suami_ortu,
        link_cortex_pajak: validated.data.link_cortex_pajak,
        ada_perubahan_data: validated.data.ada_perubahan_data,
        dokumen_pendukung: validated.data.dokumen_pendukung,
        data_tambahan: validated.data.data_tambahan,
        template_id: activeTemplate?.source === "kp4_templates" ? activeTemplate.id : null,
        template_nama:
          activeTemplate?.nama ||
          (templateCategory === "PNS"
            ? "Template Resmi KP4 PNS (Bawaan Sistem)"
            : "Template Resmi KP4 Pegawai Tetap Undip Non ASN (Bawaan Sistem)"),
        template_tipe: activeTemplate?.tipe || "builtin",
        atasan_nip: signerRes.signer?.nip || null,
        atasan_nama: signerRes.signer?.nama_lengkap || null,
        atasan_jabatan: resolvedAtasanTutam,
        atasan_unit: signerRes.signer?.unit_kerja || null,
        atasan_level: signerRes.signer?.level || null,
        atasan_source: signerRes.signer?.source || null,
        atasan_resolution_meta: {
          employeeCategory: signerRes.employeeCategory,
          employeeTier: signerRes.employeeTier,
          targetRoleLabel: signerRes.targetRoleLabel,
          resolvedCode: signerRes.code,
          atasanTutam: resolvedAtasanTutam,
        },
        status: initialStatus,
        dokumen_filename_base: filenameBase,
        created_at: nowIso,
        updated_at: nowIso,
      })
      .select("*")
      .single();

    if (insertErr) throw insertErr;

    let finalRow = created;
    if (!isDraft) {
      try {
        const gen = await generateAndStoreKp4Document({
          db,
          record: created as Kp4PengajuanDocRecord,
          signatures: { pengusulDataUrl: null, atasanDataUrl: null },
          template: activeTemplate,
          extraProfile: buildKp4ExtraProfile(employee),
          createGdocsCopy: true,
          preserveSignatureAnchors: true,
          reuseExistingDocument: false,
          actor: { nip: user.nip, nama: namaLengkap },
        });
        const genAt = new Date().toISOString();
        const createdMeta =
          created.atasan_resolution_meta && typeof created.atasan_resolution_meta === "object"
            ? (created.atasan_resolution_meta as Record<string, unknown>)
            : {};
        const { data: syncedRow } = await db
          .from("kp4_pengajuan")
          .update({
            dokumen_docx_path: gen.docxPath,
            dokumen_pdf_path: gen.pdfPath,
            dokumen_gdocs_url: gen.gdocsUrl,
            dokumen_gdocs_id: gen.gdocsId,
            dokumen_sha256: gen.sha256,
            dokumen_generated_at: genAt,
            atasan_resolution_meta: {
              ...createdMeta,
              docx_used_custom_template: Boolean(gen.usedCustomTemplate),
              pdf_from_template: Boolean(gen.pdfFromTemplate && gen.pdfPath),
              gdocs_has_pengusul_sig: false,
              gdocs_has_atasan_sig: false,
            },
            updated_at: genAt,
          })
          .eq("id", created.id)
          .select("*")
          .maybeSingle();
        if (syncedRow) finalRow = syncedRow;
      } catch (genErr) {
        // Non-fatal: baris kp4_pengajuan sudah tersimpan di DB; preview/TTD akan men-generate ulang dokumen
        console.warn("[POST /api/kp4/pengajuan] initial document generate warning:", genErr);
      }
    }

    await logKp4StatusChange(db, {
      pengajuan_id: created.id,
      from_status: null,
      to_status: initialStatus,
      actor_nip: user.nip,
      actor_nama: namaLengkap,
      actor_role: user.roleNormalized,
      catatan: isDraft
        ? "Draft pengajuan KP4 disimpan."
        : "Dokumen KP4 berhasil digenerate dan siap diperiksa serta ditandatangani pengusul.",
    });

    return kp4Json(
      {
        success: true,
        message: isDraft
          ? "Draft pengajuan KP4 berhasil disimpan."
          : "Dokumen KP4 terbaru berhasil digenerate. Periksa/unduh dokumen lalu bubuhkan tanda tangan pengusul.",
        pengajuan: { ...finalRow, has_pengusul_signature: false },
        signerResolution: signerRes,
      },
      201
    );
  } catch (err) {
    console.error("[POST /api/kp4/pengajuan] error:", err);
    return kp4Json({ success: false, message: "Gagal menyimpan pengajuan KP4." }, 500);
  }
}
