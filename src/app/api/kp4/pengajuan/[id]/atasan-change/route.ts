import type { NextRequest } from "next/server";
import {
  canEditKp4Pengajuan,
  canReadKp4Pengajuan,
  cleanNip,
  getKp4AuthenticatedUser,
  resolveUserKp4Access,
} from "@/lib/kp4/auth";
import {
  buildNextResolutionMetaWithAtasanChange,
  canRequestKp4AtasanChange,
  extractKp4AtasanChangeRequest,
  type Kp4AtasanChangeRequest,
} from "@/lib/kp4/atasan-change";
import { getKp4Supabase, logKp4Activity } from "@/lib/kp4/db";
import {
  isGenericAtasanRoleLabel,
  listKp4AtasanCandidatesInUnitEs2FromDb,
  lookupBestDetailTutamByNipsFromDb,
  resolveKp4SignerFromDb,
} from "@/lib/kp4/signer";
import {
  fetchEmployeeFromDataUtama,
  isValidUuid,
  kp4Json,
} from "@/lib/kp4/api-helpers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

type OwnerAtasanChangeAction = "request_permission" | "select_candidate" | "cancel";

function parseOwnerAction(raw: unknown): OwnerAtasanChangeAction | null {
  const s = String(raw || "").trim().toLowerCase();
  if (s === "request_permission" || s === "select_candidate" || s === "cancel") {
    return s;
  }
  return null;
}

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getKp4AuthenticatedUser(req);
    if (!user) return kp4Json({ success: false, message: "Sesi tidak valid." }, 401);

    const { id } = await ctx.params;
    if (!isValidUuid(id)) {
      return kp4Json({ success: false, message: "ID pengajuan tidak valid." }, 400);
    }

    const db = getKp4Supabase();
    const { data: existing, error: findErr } = await db
      .from("kp4_pengajuan")
      .select(
        "id, nip, nama_lengkap, status, unit_es_ii, atasan_nip, atasan_nama, atasan_jabatan, atasan_unit, atasan_resolution_meta, updated_at"
      )
      .eq("id", id)
      .maybeSingle();

    if (findErr || !existing) {
      return kp4Json({ success: false, message: "Pengajuan KP4 tidak ditemukan." }, 404);
    }

    if (!canReadKp4Pengajuan(user, existing)) {
      return kp4Json(
        { success: false, message: "Anda tidak memiliki izin mengakses pengajuan KP4 ini." },
        403
      );
    }

    let changeReq = extractKp4AtasanChangeRequest(existing.atasan_resolution_meta);
    if (
      changeReq &&
      changeReq.atasan_baru_nip &&
      isGenericAtasanRoleLabel(changeReq.atasan_baru_tutam)
    ) {
      const detailMap = await lookupBestDetailTutamByNipsFromDb(
        db,
        [changeReq.atasan_baru_nip],
        existing.unit_es_ii
      );
      const enrichedTutam = detailMap.get(cleanNip(changeReq.atasan_baru_nip));
      if (enrichedTutam && !isGenericAtasanRoleLabel(enrichedTutam)) {
        changeReq = {
          ...changeReq,
          atasan_baru_tutam: enrichedTutam,
          atasan_baru_jabatan: enrichedTutam,
        };
      }
    }
    const includeCandidates =
      req.nextUrl.searchParams.get("includeCandidates") === "1" ||
      changeReq?.status === "edit_permitted";

    let candidates: Awaited<ReturnType<typeof listKp4AtasanCandidatesInUnitEs2FromDb>> = [];
    if (includeCandidates && cleanNip(existing.nip) === cleanNip(user.nip)) {
      const employee = await fetchEmployeeFromDataUtama(db, user.nip);
      if (employee) {
        candidates = await listKp4AtasanCandidatesInUnitEs2FromDb(db, employee);
      }
    }

    return kp4Json({
      success: true,
      pengajuan: existing,
      ubahAtasan: changeReq,
      candidates,
    });
  } catch (err) {
    console.error("[GET /api/kp4/pengajuan/[id]/atasan-change] error:", err);
    return kp4Json(
      { success: false, message: "Gagal memuat status perubahan atasan langsung KP4." },
      500
    );
  }
}

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getKp4AuthenticatedUser(req);
    if (!user) return kp4Json({ success: false, message: "Sesi tidak valid." }, 401);

    const { id } = await ctx.params;
    if (!isValidUuid(id)) {
      return kp4Json({ success: false, message: "ID pengajuan tidak valid." }, 400);
    }

    const db = getKp4Supabase();
    const access = await resolveUserKp4Access(db, user);
    if (!access.canBuat) {
      return kp4Json(
        { success: false, message: "Akses Buat KP4 belum diaktifkan untuk akun Anda." },
        403
      );
    }

    const { data: existing, error: findErr } = await db
      .from("kp4_pengajuan")
      .select("*")
      .eq("id", id)
      .maybeSingle();

    if (findErr || !existing) {
      return kp4Json({ success: false, message: "Pengajuan KP4 tidak ditemukan." }, 404);
    }

    if (!canEditKp4Pengajuan(user, existing) || !canRequestKp4AtasanChange(existing.status)) {
      return kp4Json(
        {
          success: false,
          message:
            "Perubahan Atasan Langsung hanya dapat diajukan oleh pemilik pengajuan saat status Draft, Menunggu TTD Pengusul, atau Dikembalikan untuk Perbaikan.",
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

    const action = parseOwnerAction(body.action);
    if (!action) {
      return kp4Json(
        {
          success: false,
          message:
            "Aksi tidak valid. Gunakan request_permission, select_candidate, atau cancel.",
        },
        400
      );
    }

    const employee = await fetchEmployeeFromDataUtama(db, user.nip);
    if (!employee) {
      return kp4Json({ success: false, message: "Data Utama pegawai tidak ditemukan." }, 404);
    }

    const currentReq = extractKp4AtasanChangeRequest(existing.atasan_resolution_meta);
    const nowIso = new Date().toISOString();

    // =========================================================================
    // 1. PENGAJUAN IZIN UBAH ATASAN LANGSUNG (TAHAP 1 -> MENUNGGU ADMIN)
    // =========================================================================
    if (action === "request_permission") {
      if (
        currentReq &&
        (currentReq.status === "pending_edit_permission" ||
          currentReq.status === "edit_permitted" ||
          currentReq.status === "pending_change_approval")
      ) {
        return kp4Json({
          success: true,
          pengajuan: existing,
          ubahAtasan: currentReq,
          message: "Permohonan perubahan Atasan Langsung Anda sudah tercatat dan sedang diproses.",
        });
      }

      const autoSigner = await resolveKp4SignerFromDb(db, employee, {
        logFailure: false,
        actorRole: user.roleNormalized,
      });
      const alasan = String(body.alasan || "").trim().slice(0, 400);
      const nextReq: Kp4AtasanChangeRequest = {
        id: `KP4-UA-${id.slice(0, 8)}-${Date.now()}`,
        status: "pending_edit_permission",
        alasan,
        atasan_awal_nip: String(
          existing.atasan_nip || autoSigner.signer?.nip || ""
        ).trim(),
        atasan_awal_nama: String(
          existing.atasan_nama || autoSigner.signer?.nama_lengkap || "-"
        ).trim(),
        atasan_awal_jabatan: String(
          existing.atasan_jabatan || autoSigner.signer?.tutam || autoSigner.signer?.jabatan || "-"
        ).trim(),
        atasan_awal_unit: String(
          existing.atasan_unit || autoSigner.signer?.unit_kerja || employee.unit_es_ii || "-"
        ).trim(),
        atasan_baru_nip: "",
        atasan_baru_nama: "",
        atasan_baru_jabatan: "",
        atasan_baru_tutam: "",
        atasan_baru_unit: "",
        atasan_baru_level: "",
        atasan_baru_source: "",
        catatan_admin: "",
        requested_at: nowIso,
        permission_decided_at: null,
        permission_decided_by_nip: null,
        permission_decided_by_nama: null,
        candidate_submitted_at: null,
        final_decided_at: null,
        final_decided_by_nip: null,
        final_decided_by_nama: null,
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
        .eq("id", id)
        .select("*")
        .single();

      if (updErr) throw updErr;

      await logKp4Activity(db, {
        event_type: "atasan_change_permission_requested",
        actor_nip: user.nip,
        actor_nama: existing.nama_lengkap || user.nama || user.nip,
        actor_role: user.roleNormalized,
        target_id: id,
        summary: `Pengusul mengajukan izin ubah Atasan Langsung KP4 (atasan awal: ${nextReq.atasan_awal_nama})`,
        details: { request_id: nextReq.id, alasan },
      });

      return kp4Json({
        success: true,
        pengajuan: updated,
        ubahAtasan: nextReq,
        message:
          "Permohonan izin ubah Atasan Langsung berhasil dikirim ke Admin / Super Admin (sub-menu Dashboard & Pengaturan KP4).",
      });
    }

    // =========================================================================
    // 2. PENGUSUL MEMILIH NAMA ATASAN LANGSUNG BARU (SETELAH IZIN DISETUJUI)
    // =========================================================================
    if (action === "select_candidate") {
      if (!currentReq || currentReq.status !== "edit_permitted") {
        return kp4Json(
          {
            success: false,
            message:
              "Izin ubah Atasan Langsung belum disetujui oleh Admin / Super Admin. Tunggu validasi izin terlebih dahulu.",
          },
          409
        );
      }

      const targetAtasanNip = cleanNip(body.atasan_baru_nip);
      if (!targetAtasanNip) {
        return kp4Json(
          { success: false, message: "Silakan pilih nama Atasan Langsung baru terlebih dahulu." },
          400
        );
      }
      if (targetAtasanNip === cleanNip(user.nip)) {
        return kp4Json(
          {
            success: false,
            message: "Atasan Langsung tidak boleh sama dengan NIP pengusul sendiri.",
          },
          400
        );
      }

      const candidates = await listKp4AtasanCandidatesInUnitEs2FromDb(db, employee);
      const matched = candidates.find((c) => cleanNip(c.nip) === targetAtasanNip);
      if (!matched) {
        return kp4Json(
          {
            success: false,
            message:
              "Atasan Langsung yang dipilih tidak terdaftar aktif pada Unit Kerja Es. II Anda. Pilih nama dari daftar atasan yang tersedia.",
          },
          400
        );
      }

      const nextReq: Kp4AtasanChangeRequest = {
        ...currentReq,
        status: "pending_change_approval",
        atasan_baru_nip: matched.nip,
        atasan_baru_nama: matched.nama_lengkap,
        atasan_baru_jabatan: matched.jabatan,
        atasan_baru_tutam: matched.tutam || matched.jabatan,
        atasan_baru_unit: matched.unit_kerja || matched.unit_es_ii,
        atasan_baru_level: matched.level,
        atasan_baru_source: matched.source,
        catatan_admin: "",
        candidate_submitted_at: nowIso,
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
        .eq("id", id)
        .select("*")
        .single();

      if (updErr) throw updErr;

      await logKp4Activity(db, {
        event_type: "atasan_change_candidate_submitted",
        actor_nip: user.nip,
        actor_nama: existing.nama_lengkap || user.nama || user.nip,
        actor_role: user.roleNormalized,
        target_id: id,
        summary: `Pengusul memilih Atasan Langsung baru: ${matched.nama_lengkap} (${matched.tutam})`,
        details: {
          request_id: nextReq.id,
          atasan_baru_nip: matched.nip,
          atasan_baru_nama: matched.nama_lengkap,
          atasan_baru_unit: matched.unit_kerja,
        },
      });

      return kp4Json({
        success: true,
        pengajuan: updated,
        ubahAtasan: nextReq,
        message: `Usulan Atasan Langsung baru (${matched.nama_lengkap}) telah dikirim ke Admin / Super Admin untuk divalidasi.`,
      });
    }

    // =========================================================================
    // 3. BATALKAN PERMOHONAN YANG MASIH BERJALAN (KEMBALI KE ATASAN SAAT INI)
    // =========================================================================
    if (!currentReq || currentReq.status === "approved") {
      return kp4Json({
        success: true,
        pengajuan: existing,
        ubahAtasan: currentReq,
        message: "Tidak ada permohonan aktif yang perlu dibatalkan.",
      });
    }

    const nextMeta = buildNextResolutionMetaWithAtasanChange(
      existing.atasan_resolution_meta,
      null
    );

    const { data: updated, error: updErr } = await db
      .from("kp4_pengajuan")
      .update({
        atasan_resolution_meta: nextMeta,
        updated_at: nowIso,
      })
      .eq("id", id)
      .select("*")
      .single();

    if (updErr) throw updErr;

    await logKp4Activity(db, {
      event_type: "atasan_change_cancelled",
      actor_nip: user.nip,
      actor_nama: existing.nama_lengkap || user.nama || user.nip,
      actor_role: user.roleNormalized,
      target_id: id,
      summary: "Pengusul membatalkan permohonan ubah Atasan Langsung KP4",
      details: { previous_status: currentReq.status, request_id: currentReq.id },
    });

    return kp4Json({
      success: true,
      pengajuan: updated,
      ubahAtasan: null,
      message: "Permohonan ubah Atasan Langsung dibatalkan. Anda dapat melanjutkan ke Atasan Langsung semula.",
    });
  } catch (err) {
    console.error("[POST /api/kp4/pengajuan/[id]/atasan-change] error:", err);
    return kp4Json(
      { success: false, message: "Gagal memproses perubahan Atasan Langsung KP4." },
      500
    );
  }
}
