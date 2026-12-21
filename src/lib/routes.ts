export type SilayakaRole = "normal" | "user" | "admin" | "super_admin";
export type RouteSubType = "none" | "kp" | "pensiun" | "kontrak" | "kp4" | "pmk" | "buatsk" | "jas" | "log";

export interface SilayakaRoute {
  path: string;
  view: string;
  title: string;
  subTitle?: string;
  pageTitle: string;
  parentPath?: string;
  subType: RouteSubType;
  subKey?: string;
  navId: string;
  parentNavId?: string;
  allowedRoles: readonly SilayakaRole[];
  requiresSubRole?: boolean;
  aliases?: readonly string[];
}

export interface BreadcrumbItem {
  label: string;
  href: string;
  current: boolean;
}

const ALL_ROLES: readonly SilayakaRole[] = ["normal", "user", "admin", "super_admin"];
const STAFF_ROLES: readonly SilayakaRole[] = ["user", "admin", "super_admin"];
const ADMIN_ROLES: readonly SilayakaRole[] = ["admin", "super_admin"];
const SUPER_ADMIN_ONLY: readonly SilayakaRole[] = ["super_admin"];

export const SILAYAKA_ROUTES: readonly SilayakaRoute[] = [
  // Standalone menus
  {
    path: "/profil",
    view: "profil-saya",
    title: "Profil Saya",
    pageTitle: "Profil Saya — SI-LAYAKA",
    subType: "none",
    navId: "navProfilSaya",
    allowedRoles: ALL_ROLES,
    aliases: ["/", "/profil-saya"],
  },
  {
    path: "/dashboard",
    view: "dashboard-utama",
    title: "Dashboard",
    pageTitle: "Dashboard — SI-LAYAKA",
    subType: "none",
    navId: "navDashboardUtama",
    allowedRoles: STAFF_ROLES,
    aliases: ["/dashboard-utama"],
  },

  // Kenaikan Pangkat
  {
    path: "/kenaikan-pangkat",
    view: "kenaikan-pangkat",
    title: "Kenaikan Pangkat",
    subTitle: "0. Check Eligible",
    pageTitle: "Kenaikan Pangkat — SI-LAYAKA",
    subType: "kp",
    subKey: "tab-checkEligible",
    navId: "navSubCheckEligible",
    parentNavId: "navKenaikanPangkat",
    allowedRoles: STAFF_ROLES,
  },
  {
    path: "/kenaikan-pangkat/check-eligible",
    view: "kenaikan-pangkat",
    title: "Kenaikan Pangkat",
    subTitle: "0. Check Eligible",
    pageTitle: "Check Eligible · Kenaikan Pangkat — SI-LAYAKA",
    parentPath: "/kenaikan-pangkat",
    subType: "kp",
    subKey: "tab-checkEligible",
    navId: "navSubCheckEligible",
    parentNavId: "navKenaikanPangkat",
    allowedRoles: STAFF_ROLES,
  },
  {
    path: "/kenaikan-pangkat/opsi-a",
    view: "kenaikan-pangkat",
    title: "Kenaikan Pangkat",
    subTitle: "Opsi A: AK Konversi Tahunan",
    pageTitle: "Opsi A · Kenaikan Pangkat — SI-LAYAKA",
    parentPath: "/kenaikan-pangkat",
    subType: "kp",
    subKey: "tab-optA",
    navId: "navSubOptA",
    parentNavId: "navKenaikanPangkat",
    allowedRoles: ADMIN_ROLES,
  },
  {
    path: "/kenaikan-pangkat/opsi-b",
    view: "kenaikan-pangkat",
    title: "Kenaikan Pangkat",
    subTitle: "Opsi B: AK Konversi Kumulatif",
    pageTitle: "Opsi B · Kenaikan Pangkat — SI-LAYAKA",
    parentPath: "/kenaikan-pangkat",
    subType: "kp",
    subKey: "tab-optB",
    navId: "navSubOptB",
    parentNavId: "navKenaikanPangkat",
    allowedRoles: ADMIN_ROLES,
  },
  {
    path: "/kenaikan-pangkat/status-usulan",
    view: "kenaikan-pangkat",
    title: "Kenaikan Pangkat",
    subTitle: "Status Usulan Saya",
    pageTitle: "Status Usulan Saya · Kenaikan Pangkat — SI-LAYAKA",
    parentPath: "/kenaikan-pangkat",
    subType: "kp",
    subKey: "tab-statusUsulan",
    navId: "navSubStatusUsulan",
    parentNavId: "navKenaikanPangkat",
    allowedRoles: ["user"],
  },
  {
    path: "/kenaikan-pangkat/usulan-masuk",
    view: "kenaikan-pangkat",
    title: "Kenaikan Pangkat",
    subTitle: "Usulan Masuk",
    pageTitle: "Usulan Masuk · Kenaikan Pangkat — SI-LAYAKA",
    parentPath: "/kenaikan-pangkat",
    subType: "kp",
    subKey: "tab-usulanMasuk",
    navId: "navSubUsulanMasuk",
    parentNavId: "navKenaikanPangkat",
    allowedRoles: ADMIN_ROLES,
  },
  {
    path: "/kenaikan-pangkat/siap-sk",
    view: "kenaikan-pangkat",
    title: "Kenaikan Pangkat",
    subTitle: "Siap Buat SK",
    pageTitle: "Siap Buat SK · Kenaikan Pangkat — SI-LAYAKA",
    parentPath: "/kenaikan-pangkat",
    subType: "kp",
    subKey: "tab-siapSk",
    navId: "navSubSiapSk",
    parentNavId: "navKenaikanPangkat",
    allowedRoles: ADMIN_ROLES,
  },
  {
    path: "/kenaikan-pangkat/approval-sk",
    view: "kenaikan-pangkat",
    title: "Kenaikan Pangkat",
    subTitle: "Approval SK",
    pageTitle: "Approval SK · Kenaikan Pangkat — SI-LAYAKA",
    parentPath: "/kenaikan-pangkat",
    subType: "kp",
    subKey: "tab-approvalSk",
    navId: "navSubApprovalSk",
    parentNavId: "navKenaikanPangkat",
    allowedRoles: ADMIN_ROLES,
    requiresSubRole: true,
  },
  {
    path: "/kenaikan-pangkat/upload-sk",
    view: "kenaikan-pangkat",
    title: "Kenaikan Pangkat",
    subTitle: "Upload Final SK",
    pageTitle: "Upload Final SK · Kenaikan Pangkat — SI-LAYAKA",
    parentPath: "/kenaikan-pangkat",
    subType: "kp",
    subKey: "tab-uploadSk",
    navId: "navSubUploadSk",
    parentNavId: "navKenaikanPangkat",
    allowedRoles: ADMIN_ROLES,
  },

  // Check KGB
  {
    path: "/check-kgb",
    view: "check-kgb",
    title: "Check KGB",
    pageTitle: "Check KGB — SI-LAYAKA",
    subType: "none",
    navId: "navCheckKgb",
    allowedRoles: ADMIN_ROLES,
  },

  // Pensiun
  {
    path: "/pensiun",
    view: "pensiun",
    title: "Pensiun",
    subTitle: "DPCP",
    pageTitle: "Pensiun — SI-LAYAKA",
    subType: "pensiun",
    subKey: "tab-dpcp",
    navId: "navSubDpcp",
    parentNavId: "navPensiun",
    allowedRoles: STAFF_ROLES,
  },
  {
    path: "/pensiun/dpcp",
    view: "pensiun",
    title: "Pensiun",
    subTitle: "DPCP",
    pageTitle: "DPCP · Pensiun — SI-LAYAKA",
    parentPath: "/pensiun",
    subType: "pensiun",
    subKey: "tab-dpcp",
    navId: "navSubDpcp",
    parentNavId: "navPensiun",
    allowedRoles: STAFF_ROLES,
  },
  {
    path: "/pensiun/status-usulan",
    view: "pensiun",
    title: "Pensiun",
    subTitle: "Status Usulan Saya",
    pageTitle: "Status Usulan Saya · Pensiun — SI-LAYAKA",
    parentPath: "/pensiun",
    subType: "pensiun",
    subKey: "tab-statusUsulanPensiun",
    navId: "navSubStatusUsulanPensiun",
    parentNavId: "navPensiun",
    allowedRoles: ["user"],
  },
  {
    path: "/pensiun/usulan-masuk",
    view: "pensiun",
    title: "Pensiun",
    subTitle: "Usulan Masuk",
    pageTitle: "Usulan Masuk · Pensiun — SI-LAYAKA",
    parentPath: "/pensiun",
    subType: "pensiun",
    subKey: "tab-usulanMasukPensiun",
    navId: "navSubUsulanMasukPensiun",
    parentNavId: "navPensiun",
    allowedRoles: ADMIN_ROLES,
  },
  {
    path: "/pensiun/sk-non-asn",
    view: "pensiun",
    title: "Pensiun",
    subTitle: "Buat SK Pensiun Non-ASN",
    pageTitle: "Buat SK Pensiun Non-ASN · Pensiun — SI-LAYAKA",
    parentPath: "/pensiun",
    subType: "pensiun",
    subKey: "tab-skPensiunNonAsn",
    navId: "navSubSkPensiunNonAsn",
    parentNavId: "navPensiun",
    allowedRoles: ADMIN_ROLES,
  },
  {
    path: "/pensiun/upload-sk",
    view: "pensiun",
    title: "Pensiun",
    subTitle: "Upload Final SK Pensiun",
    pageTitle: "Upload Final SK · Pensiun — SI-LAYAKA",
    parentPath: "/pensiun",
    subType: "pensiun",
    subKey: "tab-uploadSkPensiun",
    navId: "navSubUploadSkPensiun",
    parentNavId: "navPensiun",
    allowedRoles: ADMIN_ROLES,
  },

  // Kontrak (normal users can access if eligible or atasan langsung — enforced dynamically via getMenuAksesKontrak)
  {
    path: "/kontrak",
    view: "kontrak",
    title: "Kontrak",
    pageTitle: "Kontrak — SI-LAYAKA",
    subType: "kontrak",
    navId: "navKontrak",
    parentNavId: "navKontrak",
    allowedRoles: ALL_ROLES,
  },
  {
    path: "/kontrak/buat",
    view: "kontrak",
    title: "Kontrak",
    subTitle: "Buat Kontrak (Admin)",
    pageTitle: "Buat Kontrak · Kontrak — SI-LAYAKA",
    parentPath: "/kontrak",
    subType: "kontrak",
    subKey: "buat",
    navId: "navSubKontrakBuat",
    parentNavId: "navKontrak",
    allowedRoles: ADMIN_ROLES,
  },
  {
    path: "/kontrak/review",
    view: "kontrak",
    title: "Kontrak",
    subTitle: "Review Usulan Unit",
    pageTitle: "Review Usulan Unit · Kontrak — SI-LAYAKA",
    parentPath: "/kontrak",
    subType: "kontrak",
    subKey: "review",
    navId: "navSubKontrakReview",
    parentNavId: "navKontrak",
    allowedRoles: ADMIN_ROLES,
  },
  {
    path: "/kontrak/review-bawahan",
    view: "kontrak",
    title: "Kontrak",
    subTitle: "Review Bawahan",
    pageTitle: "Review Bawahan · Kontrak — SI-LAYAKA",
    parentPath: "/kontrak",
    subType: "kontrak",
    subKey: "atasan",
    navId: "navSubKontrakAtasan",
    parentNavId: "navKontrak",
    allowedRoles: ALL_ROLES,
    aliases: ["/kontrak/atasan"],
  },
  {
    path: "/kontrak/usulan-saya",
    view: "kontrak",
    title: "Kontrak",
    subTitle: "Usulan Kontrak Saya",
    pageTitle: "Usulan Kontrak Saya · Kontrak — SI-LAYAKA",
    parentPath: "/kontrak",
    subType: "kontrak",
    subKey: "user-status",
    navId: "navSubKontrakUserStatus",
    parentNavId: "navKontrak",
    allowedRoles: ALL_ROLES,
    aliases: ["/kontrak/user-status"],
  },

  // KP4 (akses dinamis via kp4_access_settings & pengajuan bawahan — ditegakkan FE & BE)
  {
    path: "/kp4",
    view: "kp4",
    title: "KP4",
    pageTitle: "KP4 — SI-LAYAKA",
    subType: "kp4",
    navId: "navKp4",
    parentNavId: "navKp4",
    allowedRoles: ALL_ROLES,
  },
  {
    path: "/kp4/buat",
    view: "kp4",
    title: "KP4",
    subTitle: "Buat KP4",
    pageTitle: "Buat KP4 · KP4 — SI-LAYAKA",
    parentPath: "/kp4",
    subType: "kp4",
    subKey: "buat",
    navId: "navSubKp4Buat",
    parentNavId: "navKp4",
    allowedRoles: ALL_ROLES,
  },
  {
    path: "/kp4/review",
    view: "kp4",
    title: "KP4",
    subTitle: "Review KP4",
    pageTitle: "Review KP4 · KP4 — SI-LAYAKA",
    parentPath: "/kp4",
    subType: "kp4",
    subKey: "review",
    navId: "navSubKp4Review",
    parentNavId: "navKp4",
    allowedRoles: ALL_ROLES,
  },
  {
    path: "/kp4/dashboard",
    view: "kp4",
    title: "KP4",
    subTitle: "Dashboard dan Pengaturan KP4",
    pageTitle: "Dashboard dan Pengaturan KP4 · KP4 — SI-LAYAKA",
    parentPath: "/kp4",
    subType: "kp4",
    subKey: "dashboard",
    navId: "navSubKp4Dashboard",
    parentNavId: "navKp4",
    allowedRoles: ADMIN_ROLES,
  },

  // Usul PMK & PG
  {
    path: "/pmk",
    view: "pmk",
    title: "Usul PMK & PG",
    pageTitle: "Usul PMK & PG — SI-LAYAKA",
    subType: "pmk",
    navId: "navPmk",
    parentNavId: "navPmk",
    allowedRoles: ALL_ROLES,
  },
  {
    path: "/pmk/pengajuan",
    view: "pmk",
    title: "Usul PMK & PG",
    subTitle: "Pengajuan & Verifikasi",
    pageTitle: "Pengajuan & Verifikasi · Usul PMK & PG — SI-LAYAKA",
    parentPath: "/pmk",
    subType: "pmk",
    subKey: "pengajuan",
    navId: "navSubPmkPengajuan",
    parentNavId: "navPmk",
    allowedRoles: STAFF_ROLES,
  },
  {
    path: "/pmk/dashboard",
    view: "pmk",
    title: "Usul PMK & PG",
    subTitle: "Dashboard Usulan",
    pageTitle: "Dashboard Usulan · Usul PMK & PG — SI-LAYAKA",
    parentPath: "/pmk",
    subType: "pmk",
    subKey: "dashboard",
    navId: "navSubPmkDashboard",
    parentNavId: "navPmk",
    allowedRoles: ALL_ROLES,
  },

  // Buat SK dan Surat
  {
    path: "/buat-sk",
    view: "buat-sk",
    title: "Buat SK dan Surat",
    pageTitle: "Buat SK dan Surat — SI-LAYAKA",
    subType: "buatsk",
    navId: "navBuatSk",
    parentNavId: "navBuatSk",
    allowedRoles: STAFF_ROLES,
  },
  {
    path: "/buat-sk/usul-sk",
    view: "buat-sk",
    title: "Buat SK dan Surat",
    subTitle: "Usul SK",
    pageTitle: "Usul SK · Buat SK dan Surat — SI-LAYAKA",
    parentPath: "/buat-sk",
    subType: "buatsk",
    subKey: "usul-sk",
    navId: "navSubBuatSkUsul",
    parentNavId: "navBuatSk",
    allowedRoles: STAFF_ROLES,
  },
  {
    path: "/buat-sk/usulan-masuk",
    view: "buat-sk",
    title: "Buat SK dan Surat",
    subTitle: "Usulan Masuk",
    pageTitle: "Usulan Masuk · Buat SK dan Surat — SI-LAYAKA",
    parentPath: "/buat-sk",
    subType: "buatsk",
    subKey: "usulan-masuk",
    navId: "navSubBuatSkUsulanMasuk",
    parentNavId: "navBuatSk",
    allowedRoles: ADMIN_ROLES,
  },
  {
    path: "/buat-sk/buat",
    view: "buat-sk",
    title: "Buat SK dan Surat",
    subTitle: "Buat SK dan Surat",
    pageTitle: "Buat SK · Buat SK dan Surat — SI-LAYAKA",
    parentPath: "/buat-sk",
    subType: "buatsk",
    subKey: "buat-sk",
    navId: "navSubBuatSkBuat",
    parentNavId: "navBuatSk",
    allowedRoles: ADMIN_ROLES,
    aliases: ["/buat-sk/buat-sk"],
  },

  // Manajemen Template
  {
    path: "/template",
    view: "template",
    title: "Manajemen Template",
    pageTitle: "Manajemen Template — SI-LAYAKA",
    subType: "none",
    navId: "navTemplate",
    allowedRoles: ADMIN_ROLES,
  },

  // Perubahan Status Akun
  {
    path: "/peran-akun",
    view: "peran-akun",
    title: "Perubahan Status Akun",
    pageTitle: "Perubahan Status Akun — SI-LAYAKA",
    subType: "none",
    navId: "navPeranAkun",
    allowedRoles: SUPER_ADMIN_ONLY,
  },

  // JAS
  {
    path: "/jas",
    view: "jas",
    title: "JAS",
    subTitle: "1. Ubah Nama Berkas",
    pageTitle: "JAS — SI-LAYAKA",
    subType: "jas",
    subKey: "rename",
    navId: "navSubJasRename",
    parentNavId: "navJas",
    allowedRoles: ADMIN_ROLES,
  },
  {
    path: "/jas/ubah-nama",
    view: "jas",
    title: "JAS",
    subTitle: "1. Ubah Nama Berkas",
    pageTitle: "Ubah Nama Berkas · JAS — SI-LAYAKA",
    parentPath: "/jas",
    subType: "jas",
    subKey: "rename",
    navId: "navSubJasRename",
    parentNavId: "navJas",
    allowedRoles: ADMIN_ROLES,
    aliases: ["/jas/rename"],
  },
  {
    path: "/jas/unduh-berkas",
    view: "jas",
    title: "JAS",
    subTitle: "2. Unduh Berkas",
    pageTitle: "Unduh Berkas · JAS — SI-LAYAKA",
    parentPath: "/jas",
    subType: "jas",
    subKey: "download",
    navId: "navSubJasDownload",
    parentNavId: "navJas",
    allowedRoles: ADMIN_ROLES,
    aliases: ["/jas/download"],
  },

  // LOG Aktivitas Sistem & Monitoring Password (Super Admin Only — paling bawah di bawah JAS)
  {
    path: "/log",
    view: "activity-log",
    title: "LOG",
    subTitle: "Aktivitas Sistem",
    pageTitle: "LOG · Aktivitas Sistem — SI-LAYAKA",
    subType: "log",
    subKey: "aktivitas",
    navId: "navActivityLog",
    parentNavId: "navActivityLog",
    allowedRoles: SUPER_ADMIN_ONLY,
    aliases: ["/logs", "/activity-log"],
  },
  {
    path: "/log/aktivitas",
    view: "activity-log",
    title: "LOG",
    subTitle: "Aktivitas Sistem",
    pageTitle: "Aktivitas Sistem · LOG — SI-LAYAKA",
    parentPath: "/log",
    subType: "log",
    subKey: "aktivitas",
    navId: "navSubLogAktivitas",
    parentNavId: "navActivityLog",
    allowedRoles: SUPER_ADMIN_ONLY,
  },
  {
    path: "/log/password",
    view: "activity-log",
    title: "LOG",
    subTitle: "Password",
    pageTitle: "Password · LOG — SI-LAYAKA",
    parentPath: "/log",
    subType: "log",
    subKey: "password",
    navId: "navSubLogPassword",
    parentNavId: "navActivityLog",
    allowedRoles: SUPER_ADMIN_ONLY,
    aliases: ["/logs/password"],
  },
];

export const DEFAULT_ROUTE: SilayakaRoute = SILAYAKA_ROUTES[0];

const ROUTE_BY_PATH = new Map<string, SilayakaRoute>();
for (const route of SILAYAKA_ROUTES) {
  ROUTE_BY_PATH.set(route.path, route);
  if (route.aliases) {
    for (const alias of route.aliases) {
      ROUTE_BY_PATH.set(alias, route);
    }
  }
}

export function normalizePathname(input: string): string {
  const raw = String(input || "/").split("?")[0].split("#")[0].trim().toLowerCase();
  if (!raw || raw === "/") return "/";
  const withSlash = raw.startsWith("/") ? raw : `/${raw}`;
  const trimmed = withSlash.replace(/\/+$/, "");
  return trimmed || "/";
}

export function resolveRouteByPath(pathname: string): SilayakaRoute | null {
  const normalized = normalizePathname(pathname);
  return ROUTE_BY_PATH.get(normalized) ?? null;
}

export function resolveRouteByViewAndSub(
  view: string,
  subKey?: string | null
): SilayakaRoute {
  if (subKey) {
    const exactSub = SILAYAKA_ROUTES.find(
      (r) => r.view === view && r.subKey === subKey && Boolean(r.parentPath)
    );
    if (exactSub) return exactSub;
    const anySub = SILAYAKA_ROUTES.find((r) => r.view === view && r.subKey === subKey);
    if (anySub) return anySub;
  }

  const rootView = SILAYAKA_ROUTES.find((r) => r.view === view && !r.parentPath);
  if (rootView) return rootView;

  return DEFAULT_ROUTE;
}

export function canAccessRoute(
  route: SilayakaRoute,
  user?: { role?: string | null; sub_role?: string | null } | null
): boolean {
  if (!user) return true;
  const role = (String(user.role || "normal").toLowerCase() as SilayakaRole) || "normal";
  if (!route.allowedRoles.includes(role)) {
    return false;
  }
  if (route.requiresSubRole && !user.sub_role) {
    return false;
  }
  return true;
}

export function resolveAuthorizedRoute(
  pathname: string,
  user?: { role?: string | null; sub_role?: string | null } | null
): { route: SilayakaRoute; authorized: boolean; redirectedFrom?: string } {
  const matched = resolveRouteByPath(pathname);
  if (!matched) {
    return {
      route: DEFAULT_ROUTE,
      authorized: false,
      redirectedFrom: normalizePathname(pathname),
    };
  }
  if (!canAccessRoute(matched, user)) {
    return {
      route: DEFAULT_ROUTE,
      authorized: false,
      redirectedFrom: matched.path,
    };
  }
  return { route: matched, authorized: true };
}

export function buildBreadcrumbs(route: SilayakaRoute): BreadcrumbItem[] {
  const trail: BreadcrumbItem[] = [
    {
      label: "SI-LAYAKA",
      href: DEFAULT_ROUTE.path,
      current: false,
    },
  ];

  if (route.parentPath && route.subTitle) {
    trail.push({
      label: route.title,
      href: route.parentPath,
      current: false,
    });
    trail.push({
      label: route.subTitle,
      href: route.path,
      current: true,
    });
    return trail;
  }

  trail.push({
    label: route.title,
    href: route.path,
    current: true,
  });
  return trail;
}
