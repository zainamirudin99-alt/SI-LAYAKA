import type { NextRequest } from "next/server";
import { cleanNip, getKp4AuthenticatedUser } from "@/lib/kp4/auth";
import { isKp4Status } from "@/lib/kp4/constants";
import { getKp4Supabase, isMissingTableError } from "@/lib/kp4/db";
import { kp4Json } from "@/lib/kp4/api-helpers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  try {
    const user = await getKp4AuthenticatedUser(req);
    if (!user) return kp4Json({ success: false, message: "Sesi tidak valid." }, 401);

    const sp = req.nextUrl.searchParams;
    const q = (sp.get("q") || "").trim().toLowerCase();
    const tahunParam = sp.get("tahun");
    const statusParam = (sp.get("status") || "").trim();
    const sortDir = sp.get("sort") === "asc" ? "asc" : "desc";
    const scopeParam = sp.get("scope") || "assigned";

    const db = getKp4Supabase();

    const showAllForAdmin = user.isAdmin && scopeParam === "all";
    const selectCols =
      "id, tahun, nip, nama_lengkap, jns_kel, jenis_peg, status_kepegawaian, kategori_template, pangkat, golongan, jabatan, unit_es_ii, unit_es_iii, unit_es_iv, link_kp4_lama, perempuan_tanggung_suami_ortu, link_cortex_pajak, ada_perubahan_data, dokumen_pendukung, data_tambahan, atasan_nip, atasan_nama, atasan_jabatan, atasan_unit, status, catatan_perbaikan, submitted_at, approved_at, completed_at, dokumen_filename_base, dokumen_gdocs_url, created_at, updated_at";

    const rawItems: Array<Record<string, unknown>> = [];
    const pageSize = 1000;
    for (let from = 0; from < 5000; from += pageSize) {
      let query = db
        .from("kp4_pengajuan")
        .select(selectCols)
        .neq("status", "draft");

      if (!showAllForAdmin) {
        query = query.eq("atasan_nip", user.nip);
      }

      if (tahunParam && /^\d{4}$/.test(tahunParam)) {
        query = query.eq("tahun", Number(tahunParam));
      }

      if (statusParam && isKp4Status(statusParam)) {
        query = query.eq("status", statusParam);
      }

      query = query
        .order("submitted_at", {
          ascending: sortDir === "asc",
          nullsFirst: false,
        })
        .range(from, from + pageSize - 1);

      const { data, error } = await query;
      if (error) {
        if (isMissingTableError(error)) {
          return kp4Json({
            success: true,
            items: [],
            availableYears: [new Date().getFullYear()],
            migrationPending: true,
          });
        }
        throw error;
      }
      const batch = (data || []) as Array<Record<string, unknown>>;
      rawItems.push(...batch);
      if (batch.length < pageSize) break;
    }

    let items = rawItems;

    // Jika bukan admin dan tidak punya pengajuan bawahan sama sekali, beri tahu akses terbatas
    if (!user.isAdmin && items.length === 0 && !q && !tahunParam && !statusParam) {
      const { count } = await db
        .from("kp4_pengajuan")
        .select("id", { count: "exact", head: true })
        .eq("atasan_nip", user.nip)
        .neq("status", "draft");
      if (!count || count === 0) {
        return kp4Json(
          {
            success: false,
            message:
              "Menu Review KP4 hanya tersedia bagi atasan yang menerima pengajuan KP4 dari bawahannya.",
          },
          403
        );
      }
    }

    if (q) {
      items = items.filter((item) => {
        const hay = `${item.nama_lengkap || ""} ${item.nip || ""} ${item.unit_es_ii || ""} ${
          item.jabatan || ""
        }`.toLowerCase();
        return hay.includes(q);
      });
    }

    const years = Array.from(
      new Set([new Date().getFullYear(), ...items.map((i) => Number(i.tahun)).filter(Boolean)])
    ).sort((a, b) => b - a);

    const userCleanNip = cleanNip(user.nip);
    return kp4Json({
      success: true,
      items: items.map((item) => ({
        ...item,
        canActAsAtasan:
          cleanNip(item.atasan_nip) === userCleanNip &&
          cleanNip(item.nip) !== userCleanNip &&
          (item.status === "menunggu_review_atasan" || item.status === "menunggu_ttd_atasan"),
      })),
      availableYears: years,
      scope: showAllForAdmin ? "all" : "assigned",
    });
  } catch (err) {
    console.error("[GET /api/kp4/review] error:", err);
    return kp4Json({ success: false, message: "Gagal memuat daftar review KP4." }, 500);
  }
}
