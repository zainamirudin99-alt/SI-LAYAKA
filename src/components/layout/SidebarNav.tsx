"use client";

import React from "react";
import {
  Award,
  Banknote,
  Blocks,
  ChevronDown,
  ClipboardList,
  Clock,
  FileSignature,
  FileText,
  FolderCog,
  LayoutDashboard,
  MoreHorizontal,
  ScrollText,
  ShieldCheck,
  TrendingUp,
  UserCircle2,
  X,
} from "lucide-react";
import type { SilayakaRoute } from "@/lib/routes";

interface SidebarNavProps {
  initialRoute: SilayakaRoute;
}

function closeDrawer() {
  const fn = (window as unknown as { toggleSidebarMenu?: (s?: boolean) => void }).toggleSidebarMenu;
  if (typeof fn === "function") fn(false);
}

export const SidebarNav = React.memo(
  function SidebarNav({ initialRoute }: SidebarNavProps) {
    const activeView = initialRoute.view;
    const activeNavId = initialRoute.navId;

    return (
      <>
        <aside id="appSidebar" className="sidebar" aria-label="Sidebar SI-LAYAKA">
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

          <nav className="sidebar-nav-tree" aria-label="Navigasi Utama SI-LAYAKA">
            <a
              href="/profil"
              className={`nav-item${activeView === "profil-saya" ? " active" : ""}`}
              data-view="profil-saya"
              data-route="/profil"
              data-title="Profil Saya"
              id="navProfilSaya"
              aria-current={activeNavId === "navProfilSaya" ? "page" : undefined}
            >
              <UserCircle2 size={17} strokeWidth={2} className="nav-svg-icon" aria-hidden="true" />
              <span>Profil Saya</span>
            </a>

            <a
              href="/dashboard"
              className={`nav-item${activeView === "dashboard-utama" ? " active" : ""}`}
              data-view="dashboard-utama"
              data-route="/dashboard"
              data-title="Dashboard"
              id="navDashboardUtama"
              aria-current={activeNavId === "navDashboardUtama" ? "page" : undefined}
              style={{ display: "none" }}
            >
              <LayoutDashboard size={17} strokeWidth={2} className="nav-svg-icon" aria-hidden="true" />
              <span>Dashboard</span>
            </a>

            {/* KENAIKAN PANGKAT */}
            <div className="nav-group" id="navGroupKp">
              <button
                type="button"
                className={`nav-item nav-parent${activeView === "kenaikan-pangkat" ? " active expanded" : ""}`}
                data-view="kenaikan-pangkat"
                data-route="/kenaikan-pangkat"
                data-title="Kenaikan Pangkat"
                id="navKenaikanPangkat"
                aria-expanded={activeView === "kenaikan-pangkat"}
                aria-controls="navSubmenuKp"
              >
                <span className="nav-parent-label">
                  <TrendingUp size={17} strokeWidth={2} className="nav-svg-icon" aria-hidden="true" />
                  <span>Kenaikan Pangkat</span>
                </span>
                <ChevronDown size={15} strokeWidth={2.2} className="nav-chevron" aria-hidden="true" />
              </button>
              <div className="nav-submenu" id="navSubmenuKp" style={{ display: "none" }}>
                <a
                  href="/kenaikan-pangkat/check-eligible"
                  className={`nav-subitem${activeNavId === "navSubCheckEligible" ? " active" : ""}`}
                  data-parent-view="kenaikan-pangkat"
                  data-route="/kenaikan-pangkat/check-eligible"
                  data-tab-group="kp"
                  data-tab-target="tab-checkEligible"
                  id="navSubCheckEligible"
                  aria-current={activeNavId === "navSubCheckEligible" ? "page" : undefined}
                >
                  <span className="nav-subitem-bullet" aria-hidden="true">•</span>
                  <span className="nav-subitem-text">0. Check Eligible</span>
                </a>
                <a
                  href="/kenaikan-pangkat/opsi-a"
                  className={`nav-subitem${activeNavId === "navSubOptA" ? " active" : ""}`}
                  data-parent-view="kenaikan-pangkat"
                  data-route="/kenaikan-pangkat/opsi-a"
                  data-tab-group="kp"
                  data-tab-target="tab-optA"
                  id="navSubOptA"
                  aria-current={activeNavId === "navSubOptA" ? "page" : undefined}
                  style={{ display: "none" }}
                >
                  <span className="nav-subitem-bullet" aria-hidden="true">•</span>
                  <span className="nav-subitem-text">Opsi A: AK Konversi Tahunan</span>
                </a>
                <a
                  href="/kenaikan-pangkat/opsi-b"
                  className={`nav-subitem${activeNavId === "navSubOptB" ? " active" : ""}`}
                  data-parent-view="kenaikan-pangkat"
                  data-route="/kenaikan-pangkat/opsi-b"
                  data-tab-group="kp"
                  data-tab-target="tab-optB"
                  id="navSubOptB"
                  aria-current={activeNavId === "navSubOptB" ? "page" : undefined}
                  style={{ display: "none" }}
                >
                  <span className="nav-subitem-bullet" aria-hidden="true">•</span>
                  <span className="nav-subitem-text">Opsi B: AK Konversi Kumulatif</span>
                </a>
                <a
                  href="/kenaikan-pangkat/status-usulan"
                  className={`nav-subitem${activeNavId === "navSubStatusUsulan" ? " active" : ""}`}
                  data-parent-view="kenaikan-pangkat"
                  data-route="/kenaikan-pangkat/status-usulan"
                  data-tab-group="kp"
                  data-tab-target="tab-statusUsulan"
                  id="navSubStatusUsulan"
                  aria-current={activeNavId === "navSubStatusUsulan" ? "page" : undefined}
                  style={{ display: "none" }}
                >
                  <span className="nav-subitem-bullet" aria-hidden="true">•</span>
                  <span className="nav-subitem-text">Status Usulan Saya</span>
                </a>
                <a
                  href="/kenaikan-pangkat/usulan-masuk"
                  className={`nav-subitem${activeNavId === "navSubUsulanMasuk" ? " active" : ""}`}
                  data-parent-view="kenaikan-pangkat"
                  data-route="/kenaikan-pangkat/usulan-masuk"
                  data-tab-group="kp"
                  data-tab-target="tab-usulanMasuk"
                  id="navSubUsulanMasuk"
                  aria-current={activeNavId === "navSubUsulanMasuk" ? "page" : undefined}
                  style={{ display: "none" }}
                >
                  <span className="nav-subitem-bullet" aria-hidden="true">•</span>
                  <span className="nav-subitem-text">Usulan Masuk</span>
                  <span
                    id="navSubUsulanMasukBadge"
                    className="cdli-badge"
                    style={{ display: "none", fontSize: 10, padding: "1px 5px", marginLeft: "auto" }}
                  />
                </a>
                <a
                  href="/kenaikan-pangkat/siap-sk"
                  className={`nav-subitem${activeNavId === "navSubSiapSk" ? " active" : ""}`}
                  data-parent-view="kenaikan-pangkat"
                  data-route="/kenaikan-pangkat/siap-sk"
                  data-tab-group="kp"
                  data-tab-target="tab-siapSk"
                  id="navSubSiapSk"
                  aria-current={activeNavId === "navSubSiapSk" ? "page" : undefined}
                  style={{ display: "none" }}
                >
                  <span className="nav-subitem-bullet" aria-hidden="true">•</span>
                  <span className="nav-subitem-text">Siap Buat SK</span>
                </a>
                <a
                  href="/kenaikan-pangkat/approval-sk"
                  className={`nav-subitem${activeNavId === "navSubApprovalSk" ? " active" : ""}`}
                  data-parent-view="kenaikan-pangkat"
                  data-route="/kenaikan-pangkat/approval-sk"
                  data-tab-group="kp"
                  data-tab-target="tab-approvalSk"
                  id="navSubApprovalSk"
                  aria-current={activeNavId === "navSubApprovalSk" ? "page" : undefined}
                  style={{ display: "none" }}
                >
                  <span className="nav-subitem-bullet" aria-hidden="true">•</span>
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
                </a>
                <a
                  href="/kenaikan-pangkat/upload-sk"
                  className={`nav-subitem${activeNavId === "navSubUploadSk" ? " active" : ""}`}
                  data-parent-view="kenaikan-pangkat"
                  data-route="/kenaikan-pangkat/upload-sk"
                  data-tab-group="kp"
                  data-tab-target="tab-uploadSk"
                  id="navSubUploadSk"
                  aria-current={activeNavId === "navSubUploadSk" ? "page" : undefined}
                  style={{ display: "none" }}
                >
                  <span className="nav-subitem-bullet" aria-hidden="true">•</span>
                  <span className="nav-subitem-text">Upload Final SK</span>
                </a>
              </div>
            </div>

            <a
              href="/check-kgb"
              className={`nav-item${activeView === "check-kgb" ? " active" : ""}`}
              data-view="check-kgb"
              data-route="/check-kgb"
              data-title="Check KGB"
              id="navCheckKgb"
              aria-current={activeNavId === "navCheckKgb" ? "page" : undefined}
              style={{ display: "none" }}
            >
              <Banknote size={17} strokeWidth={2} className="nav-svg-icon" aria-hidden="true" />
              <span>Check KGB</span>
            </a>

            {/* PENSIUN */}
            <div className="nav-group" id="navGroupPensiun">
              <button
                type="button"
                className={`nav-item nav-parent${activeView === "pensiun" ? " active expanded" : ""}`}
                data-view="pensiun"
                data-route="/pensiun"
                data-title="Pensiun"
                id="navPensiun"
                aria-expanded={activeView === "pensiun"}
                aria-controls="navSubmenuPensiun"
              >
                <span className="nav-parent-label">
                  <Clock size={17} strokeWidth={2} className="nav-svg-icon" aria-hidden="true" />
                  <span>Pensiun</span>
                </span>
                <ChevronDown size={15} strokeWidth={2.2} className="nav-chevron" aria-hidden="true" />
              </button>
              <div className="nav-submenu" id="navSubmenuPensiun" style={{ display: "none" }}>
                <a
                  href="/pensiun/dpcp"
                  className={`nav-subitem${activeNavId === "navSubDpcp" ? " active" : ""}`}
                  data-parent-view="pensiun"
                  data-route="/pensiun/dpcp"
                  data-tab-group="pensiun"
                  data-tab-target="tab-dpcp"
                  id="navSubDpcp"
                  aria-current={activeNavId === "navSubDpcp" ? "page" : undefined}
                >
                  <span className="nav-subitem-bullet" aria-hidden="true">•</span>
                  <span className="nav-subitem-text">DPCP</span>
                </a>
                <a
                  href="/pensiun/status-usulan"
                  className={`nav-subitem${activeNavId === "navSubStatusUsulanPensiun" ? " active" : ""}`}
                  data-parent-view="pensiun"
                  data-route="/pensiun/status-usulan"
                  data-tab-group="pensiun"
                  data-tab-target="tab-statusUsulanPensiun"
                  id="navSubStatusUsulanPensiun"
                  aria-current={activeNavId === "navSubStatusUsulanPensiun" ? "page" : undefined}
                  style={{ display: "none" }}
                >
                  <span className="nav-subitem-bullet" aria-hidden="true">•</span>
                  <span className="nav-subitem-text">Status Usulan Saya</span>
                </a>
                <a
                  href="/pensiun/usulan-masuk"
                  className={`nav-subitem${activeNavId === "navSubUsulanMasukPensiun" ? " active" : ""}`}
                  data-parent-view="pensiun"
                  data-route="/pensiun/usulan-masuk"
                  data-tab-group="pensiun"
                  data-tab-target="tab-usulanMasukPensiun"
                  id="navSubUsulanMasukPensiun"
                  aria-current={activeNavId === "navSubUsulanMasukPensiun" ? "page" : undefined}
                  style={{ display: "none" }}
                >
                  <span className="nav-subitem-bullet" aria-hidden="true">•</span>
                  <span className="nav-subitem-text">Usulan Masuk</span>
                  <span
                    id="navSubUsulanMasukPensiunBadge"
                    className="cdli-badge"
                    style={{ display: "none", fontSize: 10, padding: "1px 5px", marginLeft: "auto" }}
                  />
                </a>
                <a
                  href="/pensiun/sk-non-asn"
                  className={`nav-subitem${activeNavId === "navSubSkPensiunNonAsn" ? " active" : ""}`}
                  data-parent-view="pensiun"
                  data-route="/pensiun/sk-non-asn"
                  data-tab-group="pensiun"
                  data-tab-target="tab-skPensiunNonAsn"
                  id="navSubSkPensiunNonAsn"
                  aria-current={activeNavId === "navSubSkPensiunNonAsn" ? "page" : undefined}
                  style={{ display: "none" }}
                >
                  <span className="nav-subitem-bullet" aria-hidden="true">•</span>
                  <span className="nav-subitem-text">Buat SK Pensiun Non-ASN</span>
                </a>
                <a
                  href="/pensiun/upload-sk"
                  className={`nav-subitem${activeNavId === "navSubUploadSkPensiun" ? " active" : ""}`}
                  data-parent-view="pensiun"
                  data-route="/pensiun/upload-sk"
                  data-tab-group="pensiun"
                  data-tab-target="tab-uploadSkPensiun"
                  id="navSubUploadSkPensiun"
                  aria-current={activeNavId === "navSubUploadSkPensiun" ? "page" : undefined}
                  style={{ display: "none" }}
                >
                  <span className="nav-subitem-bullet" aria-hidden="true">•</span>
                  <span className="nav-subitem-text">Upload Final SK Pensiun</span>
                </a>
              </div>
            </div>

            {/* KONTRAK */}
            <div className="nav-group" id="navGroupKontrak" style={{ display: "none" }}>
              <button
                type="button"
                className={`nav-item nav-parent${activeView === "kontrak" ? " active expanded" : ""}`}
                data-view="kontrak"
                data-route="/kontrak"
                data-title="Kontrak"
                id="navKontrak"
                aria-expanded={activeView === "kontrak"}
                aria-controls="navSubmenuKontrak"
              >
                <span className="nav-parent-label">
                  <FileSignature size={17} strokeWidth={2} className="nav-svg-icon" aria-hidden="true" />
                  <span>Kontrak</span>
                </span>
                <ChevronDown size={15} strokeWidth={2.2} className="nav-chevron" aria-hidden="true" />
              </button>
              <div className="nav-submenu" id="navSubmenuKontrak" style={{ display: "none" }}>
                <a
                  href="/kontrak/buat"
                  className={`nav-subitem${activeNavId === "navSubKontrakBuat" ? " active" : ""}`}
                  data-parent-view="kontrak"
                  data-route="/kontrak/buat"
                  data-kontrak-action="buat"
                  id="navSubKontrakBuat"
                  aria-current={activeNavId === "navSubKontrakBuat" ? "page" : undefined}
                >
                  <span className="nav-subitem-bullet" aria-hidden="true">•</span>
                  <span className="nav-subitem-text">Buat Kontrak (Admin)</span>
                </a>
                <a
                  href="/kontrak/review"
                  className={`nav-subitem${activeNavId === "navSubKontrakReview" ? " active" : ""}`}
                  data-parent-view="kontrak"
                  data-route="/kontrak/review"
                  data-kontrak-action="review"
                  id="navSubKontrakReview"
                  aria-current={activeNavId === "navSubKontrakReview" ? "page" : undefined}
                >
                  <span className="nav-subitem-bullet" aria-hidden="true">•</span>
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
                </a>
                <a
                  href="/kontrak/review-bawahan"
                  className={`nav-subitem${activeNavId === "navSubKontrakAtasan" ? " active" : ""}`}
                  data-parent-view="kontrak"
                  data-route="/kontrak/review-bawahan"
                  data-kontrak-action="atasan"
                  id="navSubKontrakAtasan"
                  aria-current={activeNavId === "navSubKontrakAtasan" ? "page" : undefined}
                  style={{ display: "none" }}
                >
                  <span className="nav-subitem-bullet" aria-hidden="true">•</span>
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
                </a>
                <a
                  href="/kontrak/usulan-saya"
                  className={`nav-subitem${activeNavId === "navSubKontrakUserStatus" ? " active" : ""}`}
                  data-parent-view="kontrak"
                  data-route="/kontrak/usulan-saya"
                  data-kontrak-action="user-status"
                  id="navSubKontrakUserStatus"
                  aria-current={activeNavId === "navSubKontrakUserStatus" ? "page" : undefined}
                  style={{ display: "none" }}
                >
                  <span className="nav-subitem-bullet" aria-hidden="true">•</span>
                  <span className="nav-subitem-text">Usulan Kontrak Saya</span>
                </a>
              </div>
            </div>

            {/* KP4 (tepat di bawah Kontrak, akses dinamis FE & BE) */}
            <div className="nav-group" id="navGroupKp4" style={{ display: "none" }}>
              <button
                type="button"
                className={`nav-item nav-parent${activeView === "kp4" ? " active expanded" : ""}`}
                data-view="kp4"
                data-route="/kp4"
                data-title="KP4"
                id="navKp4"
                aria-expanded={activeView === "kp4"}
                aria-controls="navSubmenuKp4"
                style={{ display: "none" }}
              >
                <span className="nav-parent-label">
                  <ClipboardList size={17} strokeWidth={2} className="nav-svg-icon" aria-hidden="true" />
                  <span>KP4</span>
                </span>
                <ChevronDown size={15} strokeWidth={2.2} className="nav-chevron" aria-hidden="true" />
              </button>
              <div className="nav-submenu" id="navSubmenuKp4" style={{ display: "none" }}>
                <a
                  href="/kp4/buat"
                  className={`nav-subitem${activeNavId === "navSubKp4Buat" ? " active" : ""}`}
                  data-parent-view="kp4"
                  data-route="/kp4/buat"
                  data-kp4-tab="buat"
                  id="navSubKp4Buat"
                  aria-current={activeNavId === "navSubKp4Buat" ? "page" : undefined}
                  style={{ display: "none" }}
                >
                  <span className="nav-subitem-bullet" aria-hidden="true">•</span>
                  <span className="nav-subitem-text">Buat KP4</span>
                </a>
                <a
                  href="/kp4/review"
                  className={`nav-subitem${activeNavId === "navSubKp4Review" ? " active" : ""}`}
                  data-parent-view="kp4"
                  data-route="/kp4/review"
                  data-kp4-tab="review"
                  id="navSubKp4Review"
                  aria-current={activeNavId === "navSubKp4Review" ? "page" : undefined}
                  style={{ display: "none" }}
                >
                  <span className="nav-subitem-bullet" aria-hidden="true">•</span>
                  <span className="nav-subitem-text">Review KP4</span>
                  <span
                    id="navSubKp4ReviewBadge"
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
                </a>
                <a
                  href="/kp4/dashboard"
                  className={`nav-subitem${activeNavId === "navSubKp4Dashboard" ? " active" : ""}`}
                  data-parent-view="kp4"
                  data-route="/kp4/dashboard"
                  data-kp4-tab="dashboard"
                  id="navSubKp4Dashboard"
                  aria-current={activeNavId === "navSubKp4Dashboard" ? "page" : undefined}
                  style={{ display: "none" }}
                >
                  <span className="nav-subitem-bullet" aria-hidden="true">•</span>
                  <span className="nav-subitem-text">Dashboard dan Pengaturan KP4</span>
                </a>
              </div>
            </div>

            {/* USUL PMK & PG */}
            <div className="nav-group" id="navGroupPmk" style={{ display: "none" }}>
              <button
                type="button"
                className={`nav-item nav-parent${activeView === "pmk" ? " active expanded" : ""}`}
                data-view="pmk"
                data-route="/pmk"
                data-title="Usul PMK & PG"
                id="navPmk"
                aria-expanded={activeView === "pmk"}
                aria-controls="navSubmenuPmk"
                style={{ display: "none" }}
              >
                <span className="nav-parent-label">
                  <Award size={17} strokeWidth={2} className="nav-svg-icon" aria-hidden="true" />
                  <span>Usul PMK &amp; PG</span>
                </span>
                <ChevronDown size={15} strokeWidth={2.2} className="nav-chevron" aria-hidden="true" />
              </button>
              <div className="nav-submenu" id="navSubmenuPmk" style={{ display: "none" }}>
                <a
                  href="/pmk/pengajuan"
                  className={`nav-subitem${activeNavId === "navSubPmkPengajuan" || activeNavId === "navPmk" ? " active" : ""}`}
                  data-parent-view="pmk"
                  data-route="/pmk/pengajuan"
                  data-pmk-tab="pengajuan"
                  id="navSubPmkPengajuan"
                  aria-current={activeNavId === "navSubPmkPengajuan" ? "page" : undefined}
                  style={{ display: "none" }}
                >
                  <span className="nav-subitem-bullet" aria-hidden="true">•</span>
                  <span className="nav-subitem-text">Pengajuan &amp; Verifikasi</span>
                </a>
                <a
                  href="/pmk/dashboard"
                  className={`nav-subitem${activeNavId === "navSubPmkDashboard" ? " active" : ""}`}
                  data-parent-view="pmk"
                  data-route="/pmk/dashboard"
                  data-pmk-tab="dashboard"
                  id="navSubPmkDashboard"
                  aria-current={activeNavId === "navSubPmkDashboard" ? "page" : undefined}
                  style={{ display: "none" }}
                >
                  <span className="nav-subitem-bullet" aria-hidden="true">•</span>
                  <span className="nav-subitem-text">Dashboard Usulan</span>
                </a>
              </div>
            </div>

            {/* BUAT SK DAN SURAT */}
            <div className="nav-group" id="navGroupBuatSk" style={{ display: "none" }}>
              <button
                type="button"
                className={`nav-item nav-parent${activeView === "buat-sk" ? " active expanded" : ""}`}
                data-view="buat-sk"
                data-route="/buat-sk"
                data-title="Buat SK dan Surat"
                id="navBuatSk"
                aria-expanded={activeView === "buat-sk"}
                aria-controls="navSubmenuBuatSk"
              >
                <span className="nav-parent-label">
                  <FileText size={17} strokeWidth={2} className="nav-svg-icon" aria-hidden="true" />
                  <span>Buat SK dan Surat</span>
                </span>
                <ChevronDown size={15} strokeWidth={2.2} className="nav-chevron" aria-hidden="true" />
              </button>
              <div className="nav-submenu" id="navSubmenuBuatSk" style={{ display: "none" }}>
                <a
                  href="/buat-sk/usul-sk"
                  className={`nav-subitem${activeNavId === "navSubBuatSkUsul" ? " active" : ""}`}
                  data-parent-view="buat-sk"
                  data-route="/buat-sk/usul-sk"
                  data-buatsk-tab="usul-sk"
                  id="navSubBuatSkUsul"
                  aria-current={activeNavId === "navSubBuatSkUsul" ? "page" : undefined}
                >
                  <span className="nav-subitem-bullet" aria-hidden="true">•</span>
                  <span className="nav-subitem-text">Usul SK</span>
                </a>
                <a
                  href="/buat-sk/usulan-masuk"
                  className={`nav-subitem${activeNavId === "navSubBuatSkUsulanMasuk" ? " active" : ""}`}
                  data-parent-view="buat-sk"
                  data-route="/buat-sk/usulan-masuk"
                  data-buatsk-tab="usulan-masuk"
                  id="navSubBuatSkUsulanMasuk"
                  aria-current={activeNavId === "navSubBuatSkUsulanMasuk" ? "page" : undefined}
                  style={{ display: "none" }}
                >
                  <span className="nav-subitem-bullet" aria-hidden="true">•</span>
                  <span className="nav-subitem-text">Usulan Masuk</span>
                </a>
                <a
                  href="/buat-sk/buat"
                  className={`nav-subitem${activeNavId === "navSubBuatSkBuat" ? " active" : ""}`}
                  data-parent-view="buat-sk"
                  data-route="/buat-sk/buat"
                  data-buatsk-tab="buat-sk"
                  id="navSubBuatSkBuat"
                  aria-current={activeNavId === "navSubBuatSkBuat" ? "page" : undefined}
                  style={{ display: "none" }}
                >
                  <span className="nav-subitem-bullet" aria-hidden="true">•</span>
                  <span className="nav-subitem-text">Buat SK dan Surat</span>
                </a>
              </div>
            </div>

            <a
              href="/template"
              className={`nav-item${activeView === "template" ? " active" : ""}`}
              data-view="template"
              data-route="/template"
              data-title="Manajemen Template"
              id="navTemplate"
              aria-current={activeNavId === "navTemplate" ? "page" : undefined}
            >
              <Blocks size={17} strokeWidth={2} className="nav-svg-icon" aria-hidden="true" />
              <span>Template</span>
            </a>

            <a
              href="/peran-akun"
              className={`nav-item${activeView === "peran-akun" ? " active" : ""}`}
              data-view="peran-akun"
              data-route="/peran-akun"
              data-title="Perubahan Status Akun"
              id="navPeranAkun"
              aria-current={activeNavId === "navPeranAkun" ? "page" : undefined}
              style={{ display: "none" }}
            >
              <ShieldCheck size={17} strokeWidth={2} className="nav-svg-icon" aria-hidden="true" />
              <span>Perubahan Status Akun</span>
            </a>

            {/* JAS */}
            <div className="nav-group" id="navGroupJas" style={{ display: "none" }}>
              <button
                type="button"
                className={`nav-item nav-parent${activeView === "jas" ? " active expanded" : ""}`}
                data-view="jas"
                data-route="/jas"
                data-title="JAS"
                id="navJas"
                aria-expanded={activeView === "jas"}
                aria-controls="navSubmenuJas"
              >
                <span className="nav-parent-label">
                  <FolderCog size={17} strokeWidth={2} className="nav-svg-icon" aria-hidden="true" />
                  <span>JAS</span>
                </span>
                <ChevronDown size={15} strokeWidth={2.2} className="nav-chevron" aria-hidden="true" />
              </button>
              <div className="nav-submenu" id="navSubmenuJas" style={{ display: "none" }}>
                <a
                  href="/jas/ubah-nama"
                  className={`nav-subitem${activeNavId === "navSubJasRename" ? " active" : ""}`}
                  data-parent-view="jas"
                  data-route="/jas/ubah-nama"
                  data-jas-tab="rename"
                  id="navSubJasRename"
                  aria-current={activeNavId === "navSubJasRename" ? "page" : undefined}
                >
                  <span className="nav-subitem-bullet" aria-hidden="true">•</span>
                  <span className="nav-subitem-text">1. Ubah Nama Berkas</span>
                </a>
                <a
                  href="/jas/unduh-berkas"
                  className={`nav-subitem${activeNavId === "navSubJasDownload" ? " active" : ""}`}
                  data-parent-view="jas"
                  data-route="/jas/unduh-berkas"
                  data-jas-tab="download"
                  id="navSubJasDownload"
                  aria-current={activeNavId === "navSubJasDownload" ? "page" : undefined}
                >
                  <span className="nav-subitem-bullet" aria-hidden="true">•</span>
                  <span className="nav-subitem-text">2. Unduh Berkas</span>
                </a>
              </div>
            </div>

            <button
              type="button"
              className="nav-item"
              data-view="lainnya"
              data-title="Menu Lainnya"
              id="navLainnya"
            >
              <MoreHorizontal size={17} strokeWidth={2} className="nav-svg-icon" aria-hidden="true" />
              <span>Menu Lainnya</span>
            </button>

            {/* LOG — Khusus Super Admin (menu paling bawah di bawah JAS, dengan submenu Aktivitas & Password) */}
            <div className="nav-group" id="navGroupLog" style={{ display: "none" }}>
              <button
                type="button"
                className={`nav-item nav-parent${activeView === "activity-log" ? " active expanded" : ""}`}
                data-view="activity-log"
                data-route="/log"
                data-title="LOG"
                id="navActivityLog"
                aria-expanded={activeView === "activity-log"}
                aria-controls="navSubmenuLog"
                style={{ display: "none" }}
              >
                <span className="nav-parent-label">
                  <ScrollText size={17} strokeWidth={2} className="nav-svg-icon" aria-hidden="true" />
                  <span>LOG</span>
                </span>
                <ChevronDown size={15} strokeWidth={2.2} className="nav-chevron" aria-hidden="true" />
              </button>
              <div className="nav-submenu" id="navSubmenuLog" style={{ display: "none" }}>
                <a
                  href="/log/aktivitas"
                  className={`nav-subitem${activeNavId === "navSubLogAktivitas" || activeNavId === "navActivityLog" ? " active" : ""}`}
                  data-parent-view="activity-log"
                  data-route="/log/aktivitas"
                  data-log-tab="aktivitas"
                  id="navSubLogAktivitas"
                  aria-current={activeNavId === "navSubLogAktivitas" ? "page" : undefined}
                >
                  <span className="nav-subitem-bullet" aria-hidden="true">•</span>
                  <span className="nav-subitem-text">Aktivitas Sistem</span>
                </a>
                <a
                  href="/log/password"
                  className={`nav-subitem${activeNavId === "navSubLogPassword" ? " active" : ""}`}
                  data-parent-view="activity-log"
                  data-route="/log/password"
                  data-log-tab="password"
                  id="navSubLogPassword"
                  aria-current={activeNavId === "navSubLogPassword" ? "page" : undefined}
                >
                  <span className="nav-subitem-bullet" aria-hidden="true">•</span>
                  <span className="nav-subitem-text">Password</span>
                </a>
              </div>
            </div>
          </nav>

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
  },
  () => true
);
