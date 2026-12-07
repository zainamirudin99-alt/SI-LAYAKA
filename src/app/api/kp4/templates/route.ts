import type { NextRequest } from "next/server";
import PizZip from "pizzip";
import { getKp4AuthenticatedUser } from "@/lib/kp4/auth";
import { getKp4Supabase, isMissingTableError, logKp4Activity } from "@/lib/kp4/db";
import { isValidUuid, kp4Json } from "@/lib/kp4/api-helpers";
import { validateGoogleDriveFileUrl } from "@/lib/kp4/drive";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DEFAULT_PLACEHOLDERS = [
  "nama_lengkap",
  "nip",
  "nik",
  "tmp_lhr",
  "tgl_lhr",
  "jns_kel",
  "agama",
  "status_menikah",
  "pangkat",
  "golongan",
  "jabatan",
  "unit_es_ii",
  "alamat",
  "gaji_pokok",
  "penghasilan_sampingan",
  "gaji_pensiun",
  "instansi",
  "nama_pasangan",
  "anak",
  "atasan_nama",
  "atasan_nip",
  "atasan_jabatan",
  "ttd_pengusul",
  "ttd_atasan",
];

export async function GET(req: NextRequest) {
  try {
    const user = await getKp4AuthenticatedUser(req);
    if (!user) {
      return kp4Json({ success: false, message: "Sesi tidak valid." }, 401);
    }
    if (!user.isAdmin) {
      return kp4Json(
        { success: false, message: "Manajemen template KP4 khusus Admin dan Super Admin." },
        403
      );
    }

    const db = getKp4Supabase();
    const { data, error } = await db
      .from("kp4_templates")
      .select("id, kategori, nama, tipe, file_id, storage_path, placeholders, is_active, updated_by_nip, updated_by_nama, created_at, updated_at")
      .order("kategori", { ascending: true })
      .order("is_active", { ascending: false })
      .order("updated_at", { ascending: false });

    if (error) {
      if (isMissingTableError(error)) {
        return kp4Json({ success: true, templates: [], migrationPending: true });
      }
      throw error;
    }

    return kp4Json({ success: true, templates: data || [] });
  } catch (err) {
    console.error("[GET /api/kp4/templates] error:", err);
    return kp4Json({ success: false, message: "Gagal memuat daftar template KP4." }, 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getKp4AuthenticatedUser(req);
    if (!user) return kp4Json({ success: false, message: "Sesi tidak valid." }, 401);
    if (!user.isAdmin) {
      return kp4Json({ success: false, message: "Hanya Admin/Super Admin yang berwenang." }, 403);
    }

    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return kp4Json({ success: false, message: "Payload JSON tidak valid." }, 400);
    }

    const kategori = String(body.kategori || "").toUpperCase();
    if (kategori !== "PNS" && kategori !== "PTU") {
      return kp4Json(
        { success: false, message: "Kategori template harus 'PNS' atau 'PTU' (Pegawai Tetap Undip)." },
        400
      );
    }

    const nama = String(body.nama || "").trim();
    if (!nama || nama.length < 3 || nama.length > 150) {
      return kp4Json({ success: false, message: "Nama template harus 3-150 karakter." }, 400);
    }

    const tipe = String(body.tipe || "").toLowerCase();
    if (tipe !== "docx" && tipe !== "gdocs") {
      return kp4Json({ success: false, message: "Tipe template harus 'docx' atau 'gdocs'." }, 400);
    }

    const db = getKp4Supabase();
    let fileId: string | null = null;
    let storagePath: string | null = null;

    if (tipe === "gdocs") {
      const rawRef = String(body.file_id || body.gdocs_url || "").trim();
      if (/^[a-zA-Z0-9_-]{15,}$/.test(rawRef)) {
        fileId = rawRef;
      } else {
        const check = validateGoogleDriveFileUrl(rawRef, {
          required: true,
          fieldLabel: "Link / ID Google Docs Template",
        });
        if (!check.valid || !check.fileId) {
          return kp4Json(
            { success: false, message: check.error || "Link/ID Google Docs tidak valid." },
            400
          );
        }
        fileId = check.fileId;
      }
    } else if (tipe === "docx") {
      const base64 = String(body.docx_base64 || "").trim();
      if (!base64) {
        return kp4Json({ success: false, message: "Berkas template .docx wajib diunggah." }, 400);
      }
      const cleanB64 = base64.includes("base64,") ? base64.split("base64,")[1] : base64;
      const buf = Buffer.from(cleanB64, "base64");
      if (buf.length < 500 || buf.length > 4 * 1024 * 1024) {
        return kp4Json(
          { success: false, message: "Ukuran berkas .docx tidak valid (maksimal 4 MB)." },
          400
        );
      }
      if (buf[0] !== 0x50 || buf[1] !== 0x4b) {
        return kp4Json(
          { success: false, message: "Berkas yang diunggah bukan file Microsoft Word (.docx) yang valid." },
          400
        );
      }
      try {
        const inspectZip = new PizZip(buf);
        if (!inspectZip.file("word/document.xml")) {
          return kp4Json(
            {
              success: false,
              message: "Berkas tidak memiliki struktur dokumen Word (word/document.xml) yang valid.",
            },
            400
          );
        }
      } catch {
        return kp4Json(
          { success: false, message: "Berkas .docx rusak atau tidak dapat dibaca." },
          400
        );
      }

      const safeFile = `templates/${kategori.toLowerCase()}/${Date.now()}_${nama
        .replace(/[^a-zA-Z0-9_-]+/g, "_")
        .slice(0, 40)}.docx`;
      const { error: uploadErr } = await db.storage
        .from("kp4-dokumen")
        .upload(safeFile, buf, {
          contentType:
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          upsert: true,
        });
      if (uploadErr) {
        return kp4Json(
          { success: false, message: `Gagal mengunggah template .docx: ${uploadErr.message}` },
          500
        );
      }
      storagePath = safeFile;
    }

    const setActive = body.set_active !== false;
    if (setActive) {
      await db.from("kp4_templates").update({ is_active: false }).eq("kategori", kategori);
    }

    const nowIso = new Date().toISOString();
    const { data: created, error: insertErr } = await db
      .from("kp4_templates")
      .insert({
        kategori,
        nama,
        tipe,
        file_id: fileId,
        storage_path: storagePath,
        placeholders: DEFAULT_PLACEHOLDERS,
        is_active: setActive,
        updated_by_nip: user.nip,
        updated_by_nama: user.nama || user.nip,
        updated_at: nowIso,
      })
      .select("*")
      .single();

    if (insertErr) throw insertErr;

    await logKp4Activity(db, {
      event_type: "template_updated",
      actor_nip: user.nip,
      actor_nama: user.nama || user.nip,
      actor_role: user.roleNormalized,
      target_id: created.id,
      summary: `Template KP4 ${kategori} "${nama}" (${tipe}) ditambahkan${setActive ? " & diaktifkan" : ""}`,
      details: { kategori, tipe, is_active: setActive },
    });

    return kp4Json(
      { success: true, message: "Template KP4 berhasil disimpan.", template: created },
      201
    );
  } catch (err) {
    console.error("[POST /api/kp4/templates] error:", err);
    return kp4Json({ success: false, message: "Gagal menambahkan template KP4." }, 500);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const user = await getKp4AuthenticatedUser(req);
    if (!user) return kp4Json({ success: false, message: "Sesi tidak valid." }, 401);
    if (!user.isAdmin) {
      return kp4Json({ success: false, message: "Hanya Admin/Super Admin yang berwenang." }, 403);
    }

    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return kp4Json({ success: false, message: "Payload JSON tidak valid." }, 400);
    }

    const templateId = String(body.id || "").trim();
    if (!isValidUuid(templateId)) {
      return kp4Json({ success: false, message: "ID template tidak valid." }, 400);
    }

    const db = getKp4Supabase();
    const { data: target, error: findErr } = await db
      .from("kp4_templates")
      .select("id, kategori, nama, tipe")
      .eq("id", templateId)
      .maybeSingle();

    if (findErr || !target) {
      return kp4Json({ success: false, message: "Template tidak ditemukan." }, 404);
    }

    const nowIso = new Date().toISOString();
    await db.from("kp4_templates").update({ is_active: false }).eq("kategori", target.kategori);
    const { error: actErr } = await db
      .from("kp4_templates")
      .update({
        is_active: true,
        updated_by_nip: user.nip,
        updated_by_nama: user.nama || user.nip,
        updated_at: nowIso,
      })
      .eq("id", templateId);

    if (actErr) throw actErr;

    await logKp4Activity(db, {
      event_type: "template_updated",
      actor_nip: user.nip,
      actor_nama: user.nama || user.nip,
      actor_role: user.roleNormalized,
      target_id: templateId,
      summary: `Template aktif KP4 ${target.kategori} diubah ke "${target.nama}"`,
      details: { kategori: target.kategori, tipe: target.tipe },
    });

    return kp4Json({
      success: true,
      message: `Template "${target.nama}" berhasil diaktifkan untuk kategori ${target.kategori === "PNS" ? "PNS" : "Pegawai Tetap Undip"}.`,
    });
  } catch (err) {
    console.error("[PUT /api/kp4/templates] error:", err);
    return kp4Json({ success: false, message: "Gagal mengaktifkan template KP4." }, 500);
  }
}
