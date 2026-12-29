import type { NextRequest } from "next/server";
import { getKp4AuthenticatedUser, resolveUserKp4Access } from "@/lib/kp4/auth";
import {
  classifyGenderFromDataUtama,
  classifyKp4TemplateCategory,
  detectMissingKp4Fields,
  getTemplateCategoryLabel,
} from "@/lib/kp4/constants";
import { getKp4Supabase, isMissingTableError } from "@/lib/kp4/db";
import { scanKp4TemplatePlaceholders } from "@/lib/kp4/document";
import { resolveKp4SignerFromDb } from "@/lib/kp4/signer";
import {
  fetchActiveKp4Template,
  fetchEmployeeFromDataUtama,
  kp4Json,
} from "@/lib/kp4/api-helpers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  try {
    const user = await getKp4AuthenticatedUser(req);
    if (!user) {
      return kp4Json({ success: false, message: "Sesi tidak valid. Silakan login kembali." }, 401);
    }

    const db = getKp4Supabase();
    const access = await resolveUserKp4Access(db, user);
    if (!access.canBuat) {
      return kp4Json(
        {
          success: false,
          message:
            "Akses Buat KP4 belum diaktifkan untuk akun Anda. Hubungi Admin Kepegawaian untuk mengaktifkan akses KP4.",
        },
        403
      );
    }

    const employee = await fetchEmployeeFromDataUtama(db, user.nip);
    if (!employee) {
      return kp4Json(
        {
          success: false,
          message:
            "Data kepegawaian Anda tidak ditemukan pada tabel Data Utama. Hubungi Admin Kepegawaian.",
        },
        404
      );
    }

    const gender = classifyGenderFromDataUtama(employee.jns_kel);
    const templateCategory = classifyKp4TemplateCategory(employee.status_kepegawaian);
    const missingFields = detectMissingKp4Fields(employee);

    const [activeTemplate, signerResolution, ownSubmissionsRes] = await Promise.all([
      templateCategory ? fetchActiveKp4Template(db, templateCategory) : Promise.resolve(null),
      resolveKp4SignerFromDb(db, employee, { logFailure: false, actorRole: user.roleNormalized }),
      access.migrationPending
        ? Promise.resolve({ data: [], error: null })
        : db
            .from("kp4_pengajuan")
            .select(
              "id, tahun, status, kategori_template, ada_perubahan_data, link_kp4_lama, perempuan_tanggung_suami_ortu, link_cortex_pajak, dokumen_pendukung, data_tambahan, template_id, template_nama, template_tipe, atasan_nip, atasan_nama, atasan_jabatan, atasan_unit, atasan_resolution_meta, catatan_perbaikan, dokumen_filename_base, dokumen_gdocs_url, dokumen_generated_at, submitted_at, approved_at, completed_at, created_at, updated_at"
            )
            .eq("nip", user.nip)
            .order("created_at", { ascending: false })
            .limit(20),
    ]);

    const rawSubmissions =
      ownSubmissionsRes.error && !isMissingTableError(ownSubmissionsRes.error)
        ? []
        : ownSubmissionsRes.data || [];

    // Ambil status keberadaan TTD pengusul aktif secara batch (tanpa N+1) agar resume Step 3 akurat
    const pengusulSignedSet = new Set<string>();
    if (!access.migrationPending && rawSubmissions.length > 0) {
      const ids = rawSubmissions.map((r) => r.id).filter(Boolean);
      if (ids.length > 0) {
        const { data: sigRows } = await db
          .from("kp4_signatures")
          .select("pengajuan_id")
          .in("pengajuan_id", ids)
          .eq("signer_role", "pengusul")
          .eq("is_active", true);
        for (const s of sigRows || []) {
          if (s.pengajuan_id) pengusulSignedSet.add(String(s.pengajuan_id));
        }
      }
    }

    const templatePlaceholders = await scanKp4TemplatePlaceholders(db, activeTemplate);

    const submissions = rawSubmissions.map((row) => ({
      ...row,
      has_pengusul_signature: pengusulSignedSet.has(String(row.id)),
    }));

    return kp4Json({
      success: true,
      migrationPending: access.migrationPending,
      employee,
      gender,
      isFemale: gender === "P",
      templateCategory,
      templateCategoryLabel: templateCategory ? getTemplateCategoryLabel(templateCategory) : null,
      activeTemplate: activeTemplate || (templateCategory
        ? {
            id: null,
            kategori: templateCategory,
            nama:
              templateCategory === "PNS"
                ? "Template Resmi KP4 PNS (Bawaan Sistem — dapat diunggah khusus di Menu Template)"
                : "Template Resmi KP4 Pegawai Tetap Undip Non ASN (Bawaan Sistem — dapat diunggah khusus di Menu Template)",
            tipe: "builtin",
            file_id: null,
            source: "builtin",
          }
        : null),
      templatePlaceholders,
      missingFields,
      signerResolution,
      submissions,
    });
  } catch (err) {
    console.error("[GET /api/kp4/bootstrap] error:", err);
    return kp4Json({ success: false, message: "Gagal memuat data awal formulir KP4." }, 500);
  }
}
