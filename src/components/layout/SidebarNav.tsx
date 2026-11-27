"use client";

import React from "react";
import {
  Award,
  Banknote,
  Blocks,
  ChevronDown,
  Clock,
  FileSignature,
  FileText,
  FolderCog,
  LayoutDashboard,
  MoreHorizontal,
  ShieldCheck,
  TrendingUp,
  UserCircle2,
  X,
} from "lucide-react";

function closeDrawer() {
  const fn = (window as unknown as { toggleSidebarMenu?: (s?: boolean) => void }).toggleSidebarMenu;
  if (typeof fn === "function") fn(false);
}

export function SidebarNav() {
  return (
    <>
      <aside id="appSidebar" className="sidebar" aria-label="Navigasi Utama SI-LAYAKA">
        <div
          className="sidebar-brand"
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            width: "100%",
            boxSizing: "border-box",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <img
              id="sidebarBrandLogo"
              src="/logo-silayaka.png"
              alt="SILAYAKA Logo"
              width={36}
              height={36}
              className="sidebar-brand-logo"
            />
            <span>
              SISTEM LAYANAN
              <br />
              ADMINISTRASI KEPEGAWAIAN
            </span>
          </div>
          <button
            type="button"
            className="sidebar-close-btn"
            onClick={closeDrawer}
            aria-label="Tutup Menu"
            title="Tutup Menu"
            style={{
              background: "transparent",
              border: "none",
              color: "inherit",
              cursor: "pointer",
              padding: "6px",
              borderRadius: 6,
              opacity: 0.85,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <X size={18} strokeWidth={2.2} aria-hidden="true" />
          </button>
        </div>

        <div
          className="nav-item active"
          data-view="profil-saya"
          data-title="Profil Saya"
          id="navProfilSaya"
        >
          <UserCircle2 size={17} strokeWidth={2} className="nav-svg-icon" aria-hidden="true" />
          <span>Profil Saya</span>
        </div>

        <div
          className="nav-item"
          data-view="dashboard-utama"
          data-title="Dashboard"
          id="navDashboardUtama"
          style={{ display: "none" }}
        >
          <LayoutDashboard size={17} strokeWidth={2} className="nav-svg-icon" aria-hidden="true" />
          <span>Dashboard</span>
        </div>

        {/* KENAIKAN PANGKAT */}
        <div className="nav-group" id="navGroupKp">
          <div
            className="nav-item nav-parent"
            data-view="kenaikan-pangkat"
            data-title="Kenaikan Pangkat"
            id="navKenaikanPangkat"
          >
            <span className="nav-parent-label">
              <TrendingUp size={17} strokeWidth={2} className="nav-svg-icon" aria-hidden="true" />
              <span>Kenaikan Pangkat</span>
            </span>
            <ChevronDown size={15} strokeWidth={2.2} className="nav-chevron" aria-hidden="true" />
          </div>
          <div className="nav-submenu" id="navSubmenuKp" style={{ display: "none" }}>
            <div
              className="nav-subitem active"
              data-parent-view="kenaikan-pangkat"
              data-tab-group="kp"
              data-tab-target="tab-checkEligible"
              id="navSubCheckEligible"
            >
              <span className="nav-subitem-bullet">•</span>
              <span className="nav-subitem-text">0. Check Eligible</span>
            </div>
            <div
              className="nav-subitem"
              data-parent-view="kenaikan-pangkat"
              data-tab-group="kp"
              data-tab-target="tab-optA"
              id="navSubOptA"
              style={{ display: "none" }}
            >
              <span className="nav-subitem-bullet">•</span>
              <span className="nav-subitem-text">Opsi A: AK Konversi Tahunan</span>
            </div>
            <div
              className="nav-subitem"
              data-parent-view="kenaikan-pangkat"
              data-tab-group="kp"
              data-tab-target="tab-optB"
              id="navSubOptB"
              style={{ display: "none" }}
            >
              <span className="nav-subitem-bullet">•</span>
              <span className="nav-subitem-text">Opsi B: AK Konversi Kumulatif</span>
            </div>
            <div
              className="nav-subitem"
              data-parent-view="kenaikan-pangkat"
              data-tab-group="kp"
              data-tab-target="tab-statusUsulan"
              id="navSubStatusUsulan"
              style={{ display: "none" }}
            >
              <span className="nav-subitem-bullet">•</span>
              <span className="nav-subitem-text">Status Usulan Saya</span>
            </div>
            <div
              className="nav-subitem"
              data-parent-view="kenaikan-pangkat"
              data-tab-group="kp"
              data-tab-target="tab-usulanMasuk"
              id="navSubUsulanMasuk"
              style={{ display: "none" }}
            >
              <span className="nav-subitem-bullet">•</span>
              <span className="nav-subitem-text">Usulan Masuk</span>
              <span
                id="navSubUsulanMasukBadge"
                className="cdli-badge"
                style={{ display: "none", fontSize: 10, padding: "1px 5px", marginLeft: "auto" }}
              />
            </div>
            <div
              className="nav-subitem"
              data-parent-view="kenaikan-pangkat"
              data-tab-group="kp"
              data-tab-target="tab-siapSk"
              id="navSubSiapSk"
              style={{ display: "none" }}
            >
              <span className="nav-subitem-bullet">•</span>
              <span className="nav-subitem-text">Siap Buat SK</span>
            </div>
            <div
              className="nav-subitem"
              data-parent-view="kenaikan-pangkat"
              data-tab-group="kp"
              data-tab-target="tab-approvalSk"
              id="navSubApprovalSk"
              style={{ display: "none" }}
            >
              <span className="nav-subitem-bullet">•</span>
              <span className="nav-subitem-text">Approval SK</span>
              <span
                id="navSubApprovalSkBadge"
                className="cdli-badge"
                style={{
                  display: "none",
                  background: "#ef4444",
                  color: "#fff",
                  fontSize: 10,
                  padding: "1px 5px",
                  marginLeft: "auto",
                }}
              />
            </div>
            <div
              className="nav-subitem"
              data-parent-view="kenaikan-pangkat"
              data-tab-group="kp"
              data-tab-target="tab-uploadSk"
              id="navSubUploadSk"
              style={{ display: "none" }}
            >
              <span className="nav-subitem-bullet">•</span>
              <span className="nav-subitem-text">Upload Final SK</span>
            </div>
          </div>
        </div>

        <div
          className="nav-item"
          data-view="check-kgb"
          data-title="Check KGB"
          id="navCheckKgb"
          style={{ display: "none" }}
        >
          <Banknote size={17} strokeWidth={2} className="nav-svg-icon" aria-hidden="true" />
          <span>Check KGB</span>
        </div>

        {/* PENSIUN */}
        <div className="nav-group" id="navGroupPensiun">
          <div
            className="nav-item nav-parent"
            data-view="pensiun"
            data-title="Pensiun"
            id="navPensiun"
          >
            <span className="nav-parent-label">
              <Clock size={17} strokeWidth={2} className="nav-svg-icon" aria-hidden="true" />
              <span>Pensiun</span>
            </span>
            <ChevronDown size={15} strokeWidth={2.2} className="nav-chevron" aria-hidden="true" />
          </div>
          <div className="nav-submenu" id="navSubmenuPensiun" style={{ display: "none" }}>
            <div
              className="nav-subitem active"
              data-parent-view="pensiun"
              data-tab-group="pensiun"
              data-tab-target="tab-dpcp"
              id="navSubDpcp"
            >
              <span className="nav-subitem-bullet">•</span>
              <span className="nav-subitem-text">DPCP</span>
            </div>
            <div
              className="nav-subitem"
              data-parent-view="pensiun"
              data-tab-group="pensiun"
              data-tab-target="tab-statusUsulanPensiun"
              id="navSubStatusUsulanPensiun"
              style={{ display: "none" }}
            >
              <span className="nav-subitem-bullet">•</span>
              <span className="nav-subitem-text">Status Usulan Saya</span>
            </div>
            <div
              className="nav-subitem"
              data-parent-view="pensiun"
              data-tab-group="pensiun"
              data-tab-target="tab-usulanMasukPensiun"
              id="navSubUsulanMasukPensiun"
              style={{ display: "none" }}
            >
              <span className="nav-subitem-bullet">•</span>
              <span className="nav-subitem-text">Usulan Masuk</span>
              <span
                id="navSubUsulanMasukPensiunBadge"
                className="cdli-badge"
                style={{ display: "none", fontSize: 10, padding: "1px 5px", marginLeft: "auto" }}
              />
            </div>
            <div
              className="nav-subitem"
              data-parent-view="pensiun"
              data-tab-group="pensiun"
              data-tab-target="tab-skPensiunNonAsn"
              id="navSubSkPensiunNonAsn"
              style={{ display: "none" }}
            >
              <span className="nav-subitem-bullet">•</span>
              <span className="nav-subitem-text">Buat SK Pensiun Non-ASN</span>
            </div>
            <div
              className="nav-subitem"
              data-parent-view="pensiun"
              data-tab-group="pensiun"
              data-tab-target="tab-uploadSkPensiun"
              id="navSubUploadSkPensiun"
              style={{ display: "none" }}
            >
              <span className="nav-subitem-bullet">•</span>
              <span className="nav-subitem-text">Upload Final SK Pensiun</span>
            </div>
          </div>
        </div>

        {/* KONTRAK */}
        <div className="nav-group" id="navGroupKontrak" style={{ display: "none" }}>
          <div
            className="nav-item nav-parent"
            data-view="kontrak"
            data-title="Kontrak"
            id="navKontrak"
          >
            <span className="nav-parent-label">
              <FileSignature size={17} strokeWidth={2} className="nav-svg-icon" aria-hidden="true" />
              <span>Kontrak</span>
            </span>
            <ChevronDown size={15} strokeWidth={2.2} className="nav-chevron" aria-hidden="true" />
          </div>
          <div className="nav-submenu" id="navSubmenuKontrak" style={{ display: "none" }}>
            <div
              className="nav-subitem active"
              data-parent-view="kontrak"
              data-kontrak-action="buat"
              id="navSubKontrakBuat"
            >
              <span className="nav-subitem-bullet">•</span>
              <span className="nav-subitem-text">Buat Kontrak (Admin)</span>
            </div>
            <div
              className="nav-subitem"
              data-parent-view="kontrak"
              data-kontrak-action="review"
              id="navSubKontrakReview"
            >
              <span className="nav-subitem-bullet">•</span>
              <span className="nav-subitem-text">Review Usulan Unit</span>
              <span
                id="navSubKontrakReviewBadge"
                className="cdli-badge"
                style={{
                  display: "none",
                  background: "#ff4444",
                  color: "#fff",
                  fontSize: 10,
                  padding: "1px 5px",
                  marginLeft: "auto",
                }}
              >
                0
              </span>
            </div>
            <div
              className="nav-subitem"
              data-parent-view="kontrak"
              data-kontrak-action="atasan"
              id="navSubKontrakAtasan"
              style={{ display: "none" }}
            >
              <span className="nav-subitem-bullet">•</span>
              <span className="nav-subitem-text">Review Bawahan</span>
              <span
                id="navSubKontrakAtasanBadge"
                className="cdli-badge"
                style={{
                  display: "none",
                  background: "#3b82f6",
                  color: "#fff",
                  fontSize: 10,
                  padding: "1px 5px",
                  marginLeft: "auto",
                }}
              >
                0
              </span>
            </div>
            <div
              className="nav-subitem"
              data-parent-view="kontrak"
              data-kontrak-action="user-status"
              id="navSubKontrakUserStatus"
              style={{ display: "none" }}
            >
              <span className="nav-subitem-bullet">•</span>
              <span className="nav-subitem-text">Usulan Kontrak Saya</span>
            </div>
          </div>
        </div>

        <div
          className="nav-item"
          data-view="pmk"
          data-title="Usul PMK & PG"
          id="navPmk"
          style={{ display: "none" }}
        >
          <Award size={17} strokeWidth={2} className="nav-svg-icon" aria-hidden="true" />
          <span>Usul PMK &amp; PG</span>
        </div>

        {/* BUAT SK DAN SURAT */}
        <div className="nav-group" id="navGroupBuatSk" style={{ display: "none" }}>
          <div
            className="nav-item nav-parent"
            data-view="buat-sk"
            data-title="Buat SK dan Surat"
            id="navBuatSk"
          >
            <span className="nav-parent-label">
              <FileText size={17} strokeWidth={2} className="nav-svg-icon" aria-hidden="true" />
              <span>Buat SK dan Surat</span>
            </span>
            <ChevronDown size={15} strokeWidth={2.2} className="nav-chevron" aria-hidden="true" />
          </div>
          <div className="nav-submenu" id="navSubmenuBuatSk" style={{ display: "none" }}>
            <div
              className="nav-subitem active"
              data-parent-view="buat-sk"
              data-buatsk-tab="usul-sk"
              id="navSubBuatSkUsul"
            >
              <span className="nav-subitem-bullet">•</span>
              <span className="nav-subitem-text">Usul SK</span>
            </div>
            <div
              className="nav-subitem"
              data-parent-view="buat-sk"
              data-buatsk-tab="usulan-masuk"
              id="navSubBuatSkUsulanMasuk"
              style={{ display: "none" }}
            >
              <span className="nav-subitem-bullet">•</span>
              <span className="nav-subitem-text">Usulan Masuk</span>
            </div>
            <div
              className="nav-subitem"
              data-parent-view="buat-sk"
              data-buatsk-tab="buat-sk"
              id="navSubBuatSkBuat"
              style={{ display: "none" }}
            >
              <span className="nav-subitem-bullet">•</span>
              <span className="nav-subitem-text">Buat SK dan Surat</span>
            </div>
          </div>
        </div>

        <div className="nav-item" data-view="template" data-title="Manajemen Template" id="navTemplate">
          <Blocks size={17} strokeWidth={2} className="nav-svg-icon" aria-hidden="true" />
          <span>Template</span>
        </div>

        <div
          className="nav-item"
          data-view="peran-akun"
          data-title="Perubahan Status Akun"
          id="navPeranAkun"
          style={{ display: "none" }}
        >
          <ShieldCheck size={17} strokeWidth={2} className="nav-svg-icon" aria-hidden="true" />
          <span>Perubahan Status Akun</span>
        </div>

        {/* JAS */}
        <div className="nav-group" id="navGroupJas" style={{ display: "none" }}>
          <div className="nav-item nav-parent" data-view="jas" data-title="JAS" id="navJas">
            <span className="nav-parent-label">
              <FolderCog size={17} strokeWidth={2} className="nav-svg-icon" aria-hidden="true" />
              <span>JAS</span>
            </span>
            <ChevronDown size={15} strokeWidth={2.2} className="nav-chevron" aria-hidden="true" />
          </div>
          <div className="nav-submenu" id="navSubmenuJas" style={{ display: "none" }}>
            <div
              className="nav-subitem active"
              data-parent-view="jas"
              data-jas-tab="rename"
              id="navSubJasRename"
            >
              <span className="nav-subitem-bullet">•</span>
              <span className="nav-subitem-text">1. Ubah Nama Berkas</span>
            </div>
            <div
              className="nav-subitem"
              data-parent-view="jas"
              data-jas-tab="download"
              id="navSubJasDownload"
            >
              <span className="nav-subitem-bullet">•</span>
              <span className="nav-subitem-text">2. Unduh Berkas</span>
            </div>
          </div>
        </div>

        <div className="nav-item" data-view="lainnya" data-title="Menu Lainnya" id="navLainnya">
          <MoreHorizontal size={17} strokeWidth={2} className="nav-svg-icon" aria-hidden="true" />
          <span>Menu Lainnya</span>
        </div>

        <div
          className="sidebar-framework-footer"
          title="Sesi terenkripsi NextAuth (HttpOnly Cookie) tersinkron lintas tab"
        >
          <span className="sidebar-fw-dot" aria-hidden="true" />
          <span>SI-LAYAKA · NextAuth + Supabase</span>
        </div>
      </aside>

      <div id="sidebarBackdrop" className="sidebar-backdrop" onClick={closeDrawer} />
    </>
  );
}
