import { NextResponse, type NextRequest } from "next/server";
import { getKp4AuthenticatedUser } from "@/lib/kp4/auth";
import {
  KP4_FINAL_DOC_STATUSES,
  isKp4Status,
  sanitizeFilenameSegment,
  type Kp4Status,
  type Kp4SupportingLinks,
} from "@/lib/kp4/constants";
import {
  buildKp4CsvBuffer,
  buildKp4ExcelBuffer,
  computeKp4DashboardAnalytics,
  type Kp4DashboardRow,
} from "@/lib/kp4/dashboard";
import { getKp4Supabase, isMissingTableError, logKp4Activity } from "@/lib/kp4/db";
import { KP4_NO_STORE_HEADERS, kp4Json } from "@/lib/kp4/api-helpers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  try {
    const user = await getKp4AuthenticatedUser(req);
    if (!user) return kp4Json({ success: false, message: "Sesi tidak valid." }, 401);

    // Ekspor data monitoring KP4 khusus Admin & Super Admin
    if (!user.isAdmin) {
      return kp4Json(
        {
          success: false,
          message: "Ekspor data KP4 hanya diizinkan untuk Admin dan Super Admin.",
        },
        403
      );
    }

    const sp = req.nextUrl.searchParams;
    const format = (sp.get("format") || "xlsx").trim().toLowerCase();
    if (format !== "xlsx" && format !== "csv") {
      return kp4Json({ success: false, message: "Format ekspor harus 'xlsx' atau 'csv'." }, 400);
    }

    const tahunParam = sp.get("tahun");
    const tahun = tahunParam && /^\d{4}$/.test(tahunParam) ? Number(tahunParam) : null;
    const unit = (sp.get("unit") || "").trim() || null;
    const status = (sp.get("status") || "").trim() || null;

    const db = getKp4Supabase();
    const rawRows: Record<string, unknown>[] = [];
    const pageSize = 1000;
    for (let from = 0; from < 10000; from += pageSize) {
      const { data, error } = await db
        .from("kp4_pengajuan")
        .select(
          "id, tahun, nip, nama_lengkap, unit_es_ii, jabatan, kategori_template, link_kp4_lama, ada_perubahan_data, link_cortex_pajak, dokumen_pendukung, data_tambahan, status, atasan_nama, atasan_nip, submitted_at, approved_at, completed_at, created_at, dokumen_filename_base"
        )
        .order("created_at", { ascending: false })
        .range(from, from + pageSize - 1);
      if (error) {
        if (!isMissingTableError(error)) throw error;
        break;
      }
      const batch = (data || []) as Record<string, unknown>[];
      rawRows.push(...batch);
      if (batch.length < pageSize) break;
    }

    const rows: Kp4DashboardRow[] = rawRows.map((r) => {
      const st: Kp4Status = isKp4Status(r.status) ? r.status : "draft";
      const extra =
        r.data_tambahan && typeof r.data_tambahan === "object"
          ? (r.data_tambahan as Record<string, unknown>)
          : null;
      return {
        id: String(r.id),
        tahun: Number(r.tahun) || new Date().getFullYear(),
        nip: String(r.nip || ""),
        nama_lengkap: String(r.nama_lengkap || ""),
        unit_es_ii: String(r.unit_es_ii || ""),
        jabatan: String(r.jabatan || ""),
        kategori_template: String(r.kategori_template || "PNS"),
        link_kp4_lama: String(r.link_kp4_lama || ""),
        ada_perubahan_data: Boolean(r.ada_perubahan_data),
        nik_identitas: extra?.nik ? String(extra.nik) : null,
        link_cortex_pajak: (r.link_cortex_pajak as string | null) || null,
        dokumen_pendukung:
          r.dokumen_pendukung && typeof r.dokumen_pendukung === "object"
            ? (r.dokumen_pendukung as Partial<Kp4SupportingLinks>)
            : null,
        status: st,
        atasan_nama: String(r.atasan_nama || ""),
        atasan_nip: String(r.atasan_nip || ""),
        submitted_at: (r.submitted_at as string | null) || null,
        approved_at: (r.approved_at as string | null) || null,
        completed_at: (r.completed_at as string | null) || null,
        created_at: String(r.created_at || new Date().toISOString()),
        dokumen_filename_base: (r.dokumen_filename_base as string | null) || null,
        dokumen_ready: KP4_FINAL_DOC_STATUSES.has(st),
      };
    });

    const analytics = computeKp4DashboardAnalytics({
      allRows: rows,
      allMasterUnits: [],
      tahun,
      unit,
      status,
    });

    const yearTag = tahun ? String(tahun) : "SemuaTahun";
    const unitTag = unit ? `-${sanitizeFilenameSegment(unit, "Unit", 28)}` : "";
    const filename = `Monitoring-KP4-${yearTag}${unitTag}.${format}`;

    await logKp4Activity(db, {
      event_type: "dashboard_exported",
      actor_nip: user.nip,
      actor_nama: user.nama || user.nip,
      actor_role: user.roleNormalized,
      summary: `Ekspor ${format.toUpperCase()} KP4 (${analytics.monitoringRows.length} baris)`,
      details: { format, tahun, unit, status, rowCount: analytics.monitoringRows.length },
    });

    if (format === "csv") {
      const csvBuf = buildKp4CsvBuffer({
        rows: analytics.monitoringRows,
        tahun,
        unit,
      });
      return new NextResponse(new Uint8Array(csvBuf), {
        status: 200,
        headers: {
          ...KP4_NO_STORE_HEADERS,
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${filename}"`,
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    const xlsxBuf = buildKp4ExcelBuffer({
      rows: analytics.monitoringRows,
      tahun,
      unit,
    });
    return new NextResponse(new Uint8Array(xlsxBuf), {
      status: 200,
      headers: {
        ...KP4_NO_STORE_HEADERS,
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    console.error("[GET /api/kp4/export] error:", err);
    return kp4Json({ success: false, message: "Gagal mengekspor data monitoring KP4." }, 500);
  }
}
