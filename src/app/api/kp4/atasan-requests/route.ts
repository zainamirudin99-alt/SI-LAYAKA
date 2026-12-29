import type { NextRequest } from "next/server";
import { getKp4AuthenticatedUser, cleanNip } from "@/lib/kp4/auth";
import {
  buildNextResolutionMetaWithAtasanChange,
  extractKp4AtasanChangeRequest,
  isKp4AtasanChangeAwaitingAdmin,
  type Kp4AtasanChangeAdminListItem,
  type Kp4AtasanChangeRequest,
} from "@/lib/kp4/atasan-change";
import { getKp4Supabase, isMissingTableError, logKp4Activity } from "@/lib/kp4/db";
import {
  buildKp4ExtraProfile,
  generateAndStoreKp4Document,
  type Kp4PengajuanDocRecord,
  type Kp4TemplateRecord,
} from "@/lib/kp4/document";
import {
  isGenericAtasanRoleLabel,
  lookupBestDetailTutamByNipsFromDb,
} from "@/lib/kp4/signer";
import {
  fetchActiveKp4Template,
  fetchEmployeeFromDataUtama,
  isValidUuid,
  kp4Json,
} from "@/lib/kp4/api-helpers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

type AdminAtasanDecisionAction =
  | "approve_permission"
  | "reject_permission"
  | "approve_change"
  | "reject_change";

function parseAdminDecision(raw: unknown): AdminAtasanDecisionAction | null {
  const s = String(raw || "").trim().toLowerCase();
  if (
    s === "approve_permission" ||
    s === "reject_permission" ||
    s === "approve_change" ||
    s === "reject_change"
  ) {
    return s;
  }
  return null;
}

export async function GET(req: NextRequest) {
  try {
    const user = await getKp4AuthenticatedUser(req);
    if (!user) return kp4Json({ success: false, message: "Sesi tidak valid." }, 401);
    if (!user.isAdmin) {
      return kp4Json(
        {
          success: false,
          message:
            "Hanya Admin dan Super Admin yang dapat mengelola permohonan ubah Atasan Langsung KP4.",
        },
        403
      );
    }

    const db = getKp4Supabase();
    const rawRows: Array<Record<string, unknown>> = [];
    const pageSize = 1000;
    for (let from = 0; from < 10000; from += pageSize) {
      const { data, error } = await db
        .from("kp4_pengajuan")
        .select(
          "id, tahun, status, nip, nama_lengkap, jenis_peg, unit_es_ii, atasan_resolution_meta, updated_at, created_at"
        )
        .order("updated_at", { ascending: false })
        .range(from, from + pageSize - 1);

      if (error) {
        if (isMissingTableError(error)) {
          return kp4Json({ success: true, migrationPending: true, items: [], pendingCount: 0 });
        }
        throw error;
      }
      const batch = (data || []) as Array<Record<string, unknown>>;
      rawRows.push(...batch);
      if (batch.length < pageSize) break;
    }

    const items: Kp4AtasanChangeAdminListItem[] = [];
    for (const row of rawRows) {
      const parsed = extractKp4AtasanChangeRequest(row.atasan_resolution_meta);
      if (!parsed) continue;
      items.push({
        pengajuan_id: String(row.id),
        tahun: Number(row.tahun) || new Date().getFullYear(),
        pengajuan_status: String(row.status || "draft"),
        nip: String(row.nip || ""),
        nama_lengkap: String(row.nama_lengkap || ""),
        jenis_peg: row.jenis_peg ? String(row.jenis_peg) : null,
        unit_es_ii: row.unit_es_ii ? String(row.unit_es_ii) : null,
        request: parsed,
      });
    }

    const nipsNeedDetailTutam = items
      .filter(
        (it) =>
          it.request.atasan_baru_nip &&
          isGenericAtasanRoleLabel(it.request.atasan_baru_tutam)
      )
      .map((it) => it.request.atasan_baru_nip);
    if (nipsNeedDetailTutam.length > 0) {
      const detailMap = await lookupBestDetailTutamByNipsFromDb(db, nipsNeedDetailTutam);
      for (const it of items) {
        if (!it.request.atasan_baru_nip || !isGenericAtasanRoleLabel(it.request.atasan_baru_tutam)) {
          continue;
        }
        const enriched = detailMap.get(cleanNip(it.request.atasan_baru_nip));
        if (enriched && !isGenericAtasanRoleLabel(enriched)) {
          it.request = {
            ...it.request,
            atasan_baru_tutam: enriched,
            atasan_baru_jabatan: enriched,
          };
        }
      }
    }

    items.sort((a, b) => {
      const aPend = isKp4AtasanChangeAwaitingAdmin(a.request) ? 0 : 1;
      const bPend = isKp4AtasanChangeAwaitingAdmin(b.request) ? 0 : 1;
      if (aPend !== bPend) return aPend - bPend;
      return String(b.request.updated_at || "").localeCompare(String(a.request.updated_at || ""));
    });

    const pendingCount = items.filter((it) => isKp4AtasanChangeAwaitingAdmin(it.request)).length;

    return kp4Json({
      success: true,
      items,
      pendingCount,
    });
  } catch (err) {
    console.error("[GET /api/kp4/atasan-requests] error:", err);
    return kp4Json(
      { success: false, message: "Gagal memuat daftar permohonan ubah Atasan Langsung KP4." },
      500
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getKp4AuthenticatedUser(req);
    if (!user) return kp4Json({ success: false, message: "Sesi tidak valid." }, 401);
    if (!user.isAdmin) {
      return kp4Json(
        {
          success: false,
          message:
            "Hanya Admin dan Super Admin yang berwenang memvalidasi perubahan Atasan Langsung KP4.",
        },
        403
      );
    }

    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return kp4Json({ success: false, message: "Payload JSON tidak valid." }, 400);
    }

    const pengajuanId = String(body.pengajuan_id || "").trim();
    if (!isValidUuid(pengajuanId)) {
      return kp4Json({ success: false, message: "ID pengajuan KP4 tidak valid." }, 400);
    }

    const action = parseAdminDecision(body.action);
    if (!action) {
      return kp4Json(
        {
          success: false,
          message:
            "Aksi tidak valid. Gunakan approve_permission, reject_permission, approve_change, atau reject_change.",
        },
        400
      );
    }

    const catatanAdmin = String(body.catatan_admin || "").trim().slice(0, 400);
    const db = getKp4Supabase();

    const { data: existing, error: findErr } = await db
      .from("kp4_pengajuan")
      .select("*")
      .eq("id", pengajuanId)
      .maybeSingle();

    if (findErr || !existing) {
      return kp4Json({ success: false, message: "Pengajuan KP4 tidak ditemukan." }, 404);
    }

    const currentReq = extractKp4AtasanChangeRequest(existing.atasan_resolution_meta);
    if (!currentReq) {
      return kp4Json(
        { success: false, message: "Tidak ditemukan permohonan ubah Atasan Langsung pada pengajuan ini." },
        404
      );
    }

    const nowIso = new Date().toISOString();
    const adminName = String(user.nama || user.nip || "Admin").trim();

    // =========================================================================
    // TAHAP 1: VALIDASI IZIN UBAH ATASAN LANGSUNG
    // =========================================================================
    if (action === "approve_permission" || action === "reject_permission") {
      if (currentReq.status !== "pending_edit_permission") {
        return kp4Json(
          {
            success: false,
            message: "Status permohonan saat ini bukan menunggu persetujuan izin ubah atasan.",
          },
          409
        );
      }

      const approved = action === "approve_permission";
      const nextReq: Kp4AtasanChangeRequest = {
        ...currentReq,
        status: approved ? "edit_permitted" : "rejected",
        catatan_admin: catatanAdmin,
        permission_decided_at: nowIso,
        permission_decided_by_nip: user.nip,
        permission_decided_by_nama: adminName,
        updated_at: nowIso,
      };

      const nextMeta = buildNextResolutionMetaWithAtasanChange(
        existing.atasan_resolution_meta,
        nextReq
      );

      const { data: updated, error: updErr } = await db
        .from("kp4_pengajuan")
        .update({
          atasan_resolution_meta: nextMeta,
          updated_at: nowIso,
        })
        .eq("id", pengajuanId)
        .select("*")
        .single();

      if (updErr) throw updErr;

      await logKp4Activity(db, {
        event_type: approved ? "atasan_change_permission_approved" : "atasan_change_permission_rejected",
        actor_nip: user.nip,
        actor_nama: adminName,
        actor_role: user.roleNormalized,
        target_id: pengajuanId,
        summary: approved
          ? `Admin menyetujui izin ubah Atasan Langsung KP4 untuk ${existing.nama_lengkap}`
          : `Admin menolak izin ubah Atasan Langsung KP4 untuk ${existing.nama_lengkap}`,
        details: { request_id: nextReq.id, catatan_admin: catatanAdmin },
      });

      return kp4Json({
        success: true,
        pengajuan: updated,
        ubahAtasan: nextReq,
        message: approved
          ? `Izin ubah Atasan Langsung untuk ${existing.nama_lengkap} disetujui. Pengusul kini dapat memilih Atasan Langsung baru.`
          : `Permohonan izin ubah Atasan Langsung untuk ${existing.nama_lengkap} ditolak.`,
      });
    }

    // =========================================================================
    // TAHAP 2: VALIDASI NAMA ATASAN LANGSUNG BARU PILIHAN PENGUSUL
    // =========================================================================
    if (currentReq.status !== "pending_change_approval") {
      return kp4Json(
        {
          success: false,
          message: "Status permohonan saat ini bukan menunggu validasi Atasan Langsung baru.",
        },
        409
      );
    }

    if (action === "reject_change") {
      const nextReq: Kp4AtasanChangeRequest = {
        ...currentReq,
        status: "rejected",
        catatan_admin: catatanAdmin,
        final_decided_at: nowIso,
        final_decided_by_nip: user.nip,
        final_decided_by_nama: adminName,
        updated_at: nowIso,
      };
      const nextMeta = buildNextResolutionMetaWithAtasanChange(
        existing.atasan_resolution_meta,
        nextReq
      );

      const { data: updated, error: updErr } = await db
        .from("kp4_pengajuan")
        .update({
          atasan_resolution_meta: nextMeta,
          updated_at: nowIso,
        })
        .eq("id", pengajuanId)
        .select("*")
        .single();

      if (updErr) throw updErr;

      await logKp4Activity(db, {
        event_type: "atasan_change_rejected",
        actor_nip: user.nip,
        actor_nama: adminName,
        actor_role: user.roleNormalized,
        target_id: pengajuanId,
        summary: `Admin menolak usulan Atasan Langsung baru (${currentReq.atasan_baru_nama}) untuk ${existing.nama_lengkap}`,
        details: { request_id: nextReq.id, catatan_admin: catatanAdmin },
      });

      return kp4Json({
        success: true,
        pengajuan: updated,
        ubahAtasan: nextReq,
        message: `Usulan Atasan Langsung baru untuk ${existing.nama_lengkap} ditolak.`,
      });
    }

    // approve_change: aktifkan Atasan Langsung baru pada pengajuan KP4 & perbarui dokumen KP4
    if (!currentReq.atasan_baru_nip || !currentReq.atasan_baru_nama) {
      return kp4Json(
        { success: false, message: "Data Atasan Langsung baru belum lengkap." },
        400
      );
    }

    let newTutam =
      currentReq.atasan_baru_tutam || currentReq.atasan_baru_jabatan || "Atasan Langsung";
    if (isGenericAtasanRoleLabel(newTutam)) {
      const detailMap = await lookupBestDetailTutamByNipsFromDb(
        db,
        [currentReq.atasan_baru_nip],
        existing.unit_es_ii
      );
      const enriched = detailMap.get(cleanNip(currentReq.atasan_baru_nip));
      if (enriched && !isGenericAtasanRoleLabel(enriched)) {
        newTutam = enriched;
      }
    }
    const nextReq: Kp4AtasanChangeRequest = {
      ...currentReq,
      status: "approved",
      atasan_baru_jabatan: newTutam,
      atasan_baru_tutam: newTutam,
      catatan_admin: catatanAdmin,
      final_decided_at: nowIso,
      final_decided_by_nip: user.nip,
      final_decided_by_nama: adminName,
      updated_at: nowIso,
    };

    const nextMeta = buildNextResolutionMetaWithAtasanChange(
      existing.atasan_resolution_meta,
      nextReq
    );

    const updateFields: Record<string, unknown> = {
      atasan_nip: currentReq.atasan_baru_nip,
      atasan_nama: currentReq.atasan_baru_nama,
      atasan_jabatan: newTutam,
      atasan_unit: currentReq.atasan_baru_unit || existing.atasan_unit,
      atasan_level: currentReq.atasan_baru_level || "MANUAL_OVERRIDE",
      atasan_source: currentReq.atasan_baru_source || "atasan_langsung",
      atasan_resolution_meta: nextMeta,
      updated_at: nowIso,
    };

    // Best-effort: regenerate dokumen KP4 agar nama/NIP/tutam Atasan Langsung baru langsung tercantum di dokumen
    try {
      const [employee, activeSigRes] = await Promise.all([
        fetchEmployeeFromDataUtama(db, existing.nip),
        db
          .from("kp4_signatures")
          .select("signature_data_url")
          .eq("pengajuan_id", pengajuanId)
          .eq("signer_role", "pengusul")
          .eq("is_active", true)
          .order("signed_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);

      if (employee) {
        let template: Kp4TemplateRecord | null = await fetchActiveKp4Template(
          db,
          existing.kategori_template
        );
        if (!template && existing.template_id) {
          const { data: tRow } = await db
            .from("kp4_templates")
            .select("id, kategori, nama, tipe, file_id, storage_path")
            .eq("id", existing.template_id)
            .maybeSingle();
          template = (tRow as Kp4TemplateRecord | null) || null;
        }

        const docRecord: Kp4PengajuanDocRecord = {
          ...existing,
          atasan_nip: currentReq.atasan_baru_nip,
          atasan_nama: currentReq.atasan_baru_nama,
          atasan_jabatan: newTutam,
          atasan_tutam: newTutam,
          atasan_unit: currentReq.atasan_baru_unit || existing.atasan_unit,
          atasan_resolution_meta: nextMeta,
        };

        const gen = await generateAndStoreKp4Document({
          db,
          record: docRecord,
          signatures: {
            pengusulDataUrl: activeSigRes.data?.signature_data_url || null,
            atasanDataUrl: null,
          },
          template,
          extraProfile: buildKp4ExtraProfile(employee),
          createGdocsCopy: true,
          actor: { nip: user.nip, nama: adminName },
        });
        updateFields.dokumen_docx_path = gen.docxPath;
        updateFields.dokumen_pdf_path = gen.pdfFromTemplate ? gen.pdfPath : null;
        updateFields.dokumen_gdocs_url =
          gen.gdocsUrl || (template?.tipe === "gdocs" ? null : existing.dokumen_gdocs_url || null);
        updateFields.dokumen_gdocs_id =
          gen.gdocsId || (template?.tipe === "gdocs" ? null : existing.dokumen_gdocs_id || null);
        updateFields.dokumen_sha256 = gen.sha256;
        updateFields.dokumen_generated_at = nowIso;
        updateFields.atasan_resolution_meta = {
          ...nextMeta,
          docx_used_custom_template: Boolean(gen.usedCustomTemplate),
          pdf_from_template: Boolean(gen.pdfFromTemplate && gen.pdfPath),
          gdocs_has_pengusul_sig: Boolean(gen.gdocsId && activeSigRes.data?.signature_data_url),
          gdocs_has_atasan_sig: false,
        };
      }
    } catch (regenErr) {
      console.warn("[POST /api/kp4/atasan-requests] doc regenerate notice:", regenErr);
    }

    const { data: updated, error: updErr } = await db
      .from("kp4_pengajuan")
      .update(updateFields)
      .eq("id", pengajuanId)
      .select("*")
      .single();

    if (updErr) throw updErr;

    await logKp4Activity(db, {
      event_type: "atasan_change_approved",
      actor_nip: user.nip,
      actor_nama: adminName,
      actor_role: user.roleNormalized,
      target_id: pengajuanId,
      summary: `Admin menyetujui Atasan Langsung baru ${currentReq.atasan_baru_nama} untuk KP4 ${existing.nama_lengkap}`,
      details: {
        request_id: nextReq.id,
        atasan_awal_nip: currentReq.atasan_awal_nip,
        atasan_baru_nip: currentReq.atasan_baru_nip,
        atasan_baru_nama: currentReq.atasan_baru_nama,
        catatan_admin: catatanAdmin,
      },
    });

    return kp4Json({
      success: true,
      pengajuan: updated,
      ubahAtasan: nextReq,
      message: `Atasan Langsung baru (${currentReq.atasan_baru_nama}) untuk ${existing.nama_lengkap} berhasil disetujui. Pengusul kini dapat langsung mengirim berkas KP4 ke atasan barunya.`,
    });
  } catch (err) {
    console.error("[POST /api/kp4/atasan-requests] error:", err);
    return kp4Json(
      { success: false, message: "Gagal memvalidasi permohonan ubah Atasan Langsung KP4." },
      500
    );
  }
}
