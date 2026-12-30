import { NextResponse, type NextRequest } from "next/server";
import { getKp4AuthenticatedUser } from "@/lib/kp4/auth";
import { getKp4Supabase } from "@/lib/kp4/db";
import {
  ACTION_TYPE_LABELS,
  buildActivityLogDocxBuffer,
  buildActivityLogExcelBuffer,
  buildActivityLogHtmlDocument,
  buildActivityLogSpreadsheetCsvBuffer,
  querySystemActivityLogs,
  recordSystemActivity,
  ROLE_LABELS,
  type ActivityLogActionType,
} from "@/lib/logs/activity-log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
};

function formatFileDateStamp(): string {
  const now = new Date();
  const parts = new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: "Asia/Jakarta",
  }).format(now);
  return parts.replace(/-/g, "");
}

function buildFilterSummaryText(sp: URLSearchParams): string {
  const parts: string[] = [];
  const role = (sp.get("role") || "").trim();
  const menu = (sp.get("menu") || "").trim();
  const action = (sp.get("action") || "").trim();
  const dateFrom = (sp.get("dateFrom") || "").trim();
  const dateTo = (sp.get("dateTo") || "").trim();
  const q = (sp.get("q") || "").trim();

  if (role && role in ROLE_LABELS) {
    parts.push(`Role: ${ROLE_LABELS[role as keyof typeof ROLE_LABELS]}`);
  }
  if (menu) parts.push(`Menu: ${menu}`);
  if (action && action in ACTION_TYPE_LABELS) {
    parts.push(`Aktivitas: ${ACTION_TYPE_LABELS[action as ActivityLogActionType]}`);
  }
  if (dateFrom || dateTo) {
    parts.push(`Tanggal: ${dateFrom || "..."} s.d. ${dateTo || "..."}`);
  }
  if (q) parts.push(`Pencarian: "${q}"`);

  return parts.length > 0 ? parts.join(" | ") : "Semua Aktivitas (Semua Role & Menu)";
}

export async function GET(req: NextRequest) {
  try {
    const user = await getKp4AuthenticatedUser(req);
    if (!user) {
      return NextResponse.json(
        { success: false, message: "Sesi tidak valid." },
        { status: 401, headers: NO_STORE_HEADERS }
      );
    }

    // Ketat: Ekspor LOG hanya untuk Super Admin (Admin, User, Normal ditolak 403)
    if (user.roleNormalized !== "super_admin") {
      return NextResponse.json(
        {
          success: false,
          message:
            "Akses ditolak. Ekspor Log Aktivitas hanya diizinkan untuk Super Admin.",
        },
        { status: 403, headers: NO_STORE_HEADERS }
      );
    }

    const sp = req.nextUrl.searchParams;
    const format = (sp.get("format") || "xlsx").trim().toLowerCase();
    if (!["xlsx", "csv", "spreadsheet", "docx", "gdocs"].includes(format)) {
      return NextResponse.json(
        {
          success: false,
          message: "Format ekspor harus salah satu dari: xlsx, spreadsheet, csv, docx, gdocs.",
        },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const db = getKp4Supabase();
    const result = await querySystemActivityLogs(db, {
      q: sp.get("q") || undefined,
      role: sp.get("role") || undefined,
      menu: sp.get("menu") || undefined,
      action: sp.get("action") || undefined,
      dateFrom: sp.get("dateFrom") || undefined,
      dateTo: sp.get("dateTo") || undefined,
      page: 1,
      pageSize: 2000,
    });

    const filterSummary = buildFilterSummaryText(sp);
    const exportedBy = `${user.nama || user.nip} (${user.nip})`;
    const stamp = formatFileDateStamp();
    const baseName = `LOG-AKTIVITAS-SI-LAYAKA-${stamp}`;

    await recordSystemActivity(db, {
      actor_nip: user.nip,
      actor_nama: user.nama || user.nip,
      actor_role: user.roleNormalized,
      actor_unit: user.unitEsIi || null,
      action_type: "export",
      menu_key: "activity-log",
      menu_label: "LOG",
      route_path: "/log",
      resource_type: `Ekspor LOG (${format.toUpperCase()})`,
      summary: `Mengekspor ${result.rows.length} rekaman Log Aktivitas ke format ${format.toUpperCase()}`,
      details: { format, rowCount: result.rows.length, filterSummary },
    });

    if (format === "xlsx") {
      const buf = buildActivityLogExcelBuffer(result.rows, { filterSummary, exportedBy });
      return new NextResponse(new Uint8Array(buf), {
        status: 200,
        headers: {
          ...NO_STORE_HEADERS,
          "Content-Type":
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="${baseName}.xlsx"`,
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    if (format === "csv" || format === "spreadsheet") {
      const buf = buildActivityLogSpreadsheetCsvBuffer(result.rows, {
        filterSummary,
        exportedBy,
      });
      return new NextResponse(new Uint8Array(buf), {
        status: 200,
        headers: {
          ...NO_STORE_HEADERS,
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${baseName}.csv"`,
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    if (format === "docx") {
      const buf = buildActivityLogDocxBuffer(result.rows, { filterSummary, exportedBy });
      return new NextResponse(new Uint8Array(buf), {
        status: 200,
        headers: {
          ...NO_STORE_HEADERS,
          "Content-Type":
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          "Content-Disposition": `attachment; filename="${baseName}.docx"`,
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    // format === "gdocs": Prioritas 1 konversi langsung DOCX Landscape rapi -> Google Docs asli via GAS;
    // Prioritas 2 (fallback) signed URL Viewer + HTML terformat untuk ditempel ke Google Docs.
    const docxBuf = buildActivityLogDocxBuffer(result.rows, { filterSummary, exportedBy });
    const htmlDocument = buildActivityLogHtmlDocument(result.rows, {
      filterSummary,
      exportedBy,
    });
    let gdocsUrl: string | null = null;
    let viewerUrl: string | null = null;
    let signedDownloadUrl: string | null = null;

    const rawGasUrl = String(process.env.GOOGLE_SCRIPT_URL || "").trim();
    if (rawGasUrl) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 18000);
      try {
        const gasRes = await fetch(rawGasUrl, {
          method: "POST",
          redirect: "follow",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            method: "convertDocxBase64ToGoogleDoc",
            params: [baseName, docxBuf.toString("base64"), "kp"],
          }),
          signal: ctrl.signal,
        });
        clearTimeout(timer);
        if (gasRes.ok) {
          const gasText = await gasRes.text();
          try {
            const gasJson = JSON.parse(gasText) as {
              success?: boolean;
              gdocsUrl?: string;
              viewUrl?: string;
              url?: string;
              fileId?: string;
            };
            const candidate =
              gasJson.gdocsUrl ||
              gasJson.viewUrl ||
              gasJson.url ||
              (gasJson.fileId ? `https://docs.google.com/document/d/${gasJson.fileId}/edit` : "");
            if (gasJson.success && candidate.includes("docs.google.com/document/d/")) {
              gdocsUrl = candidate;
              viewerUrl = candidate;
            }
          } catch {
            // Non-JSON response -> fall through
          }
        }
      } catch (gasErr) {
        clearTimeout(timer);
        console.warn("[GET /api/logs/export?format=gdocs] GAS convert fallback:", gasErr);
      }
    }

    if (!gdocsUrl) {
      const storagePath = `exports/activity-logs/${stamp}/${baseName}-${Date.now()}.docx`;
      try {
        const up = await db.storage.from("kp4-dokumen").upload(storagePath, docxBuf, {
          contentType:
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          upsert: true,
        });
        if (!up.error) {
          const signed = await db.storage
            .from("kp4-dokumen")
            .createSignedUrl(storagePath, 600);
          if (!signed.error && signed.data?.signedUrl) {
            signedDownloadUrl = signed.data.signedUrl;
            viewerUrl = `https://docs.google.com/viewer?url=${encodeURIComponent(
              signed.data.signedUrl
            )}`;
          }
        }
      } catch (upErr) {
        console.warn("[GET /api/logs/export?format=gdocs] storage signed url fallback:", upErr);
      }
    }

    return NextResponse.json(
      {
        success: true,
        filename: gdocsUrl ? baseName : `${baseName}.docx`,
        total: result.rows.length,
        isNativeGoogleDoc: Boolean(gdocsUrl),
        gdocsUrl,
        viewerUrl,
        signedDownloadUrl,
        createDocsUrl: "https://docs.google.com/document/create",
        htmlDocument,
        message: gdocsUrl
          ? "Dokumen Google Docs asli (A4 Landscape) berhasil dibuat dan siap dibuka."
          : viewerUrl
            ? "Google Docs Viewer siap dibuka dan tabel terformat telah disalin ke clipboard."
            : "Tabel terformat disalin untuk Google Docs dan berkas DOCX siap diunduh.",
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    console.error("[GET /api/logs/export] error:", err);
    return NextResponse.json(
      { success: false, message: "Gagal mengekspor Log Aktivitas Sistem." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
