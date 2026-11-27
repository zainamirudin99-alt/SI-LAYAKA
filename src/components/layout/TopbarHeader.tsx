"use client";

import React from "react";
import { BookOpen, LogOut, Menu, User } from "lucide-react";

type LegacyWindow = Window & {
  toggleSidebarMenu?: (forceState?: boolean) => void;
  openAppGuideModal?: () => void;
  navigateToProfilSaya?: () => void;
};

export function TopbarHeader() {
  return (
    <header className="topbar">
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <button
          type="button"
          className="btn btn-secondary sidebar-toggle-btn"
          id="sidebarToggleBtn"
          aria-controls="appSidebar"
          aria-label="Buka Menu Navigasi"
          title="Buka Menu Navigasi"
          onClick={() => (window as LegacyWindow).toggleSidebarMenu?.()}
          style={{ display: "inline-flex", alignItems: "center", justifyContent: "center" }}
        >
          <Menu size={18} strokeWidth={2.2} aria-hidden="true" />
        </button>
        <div>
          <h2 id="topbarTitle">Profil Saya</h2>
          <div className="breadcrumb">Sistem Layanan Administrasi Kepegawaian</div>
        </div>
      </div>

      <div className="topbar-actions">
        <div className="topbar-controls-group">
          <button
            type="button"
            className="topbar-theme-btn"
            id="appThemeToggleBtn"
            title="Ganti Tema (Light / Dark Mode)"
            aria-label="Ganti Tema (Light / Dark Mode)"
          >
            <span id="appThemeBtnIcon" className="theme-btn-icon">
              🌙
            </span>
            <span id="appThemeBtnLabel" className="theme-btn-label">
              Dark Mode
            </span>
          </button>
          <button
            type="button"
            className="topbar-guide-btn"
            id="appGuideBtn"
            title="Alur & Panduan Penggunaan Menu Ini"
            aria-label="Alur & Panduan Penggunaan Menu Ini"
            onClick={() => (window as LegacyWindow).openAppGuideModal?.()}
          >
            <BookOpen size={15} strokeWidth={2} aria-hidden="true" />
            <span className="guide-btn-label">Alur &amp; Panduan</span>
          </button>
        </div>

        <div className="topbar-profile-divider" />

        <div className="topbar-user-profile">
          <div
            className="user-chip topbar-user-chip"
            id="topbarUserChipBtn"
            role="button"
            tabIndex={0}
            onClick={() => (window as LegacyWindow).navigateToProfilSaya?.()}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                (window as LegacyWindow).navigateToProfilSaya?.();
              }
            }}
            title="Klik untuk membuka Profil Saya"
            style={{ cursor: "pointer" }}
          >
            <div className="user-avatar-circle">
              <img
                id="topbarUserAvatarImg"
                src=""
                alt="Foto Profil"
                referrerPolicy="no-referrer"
                style={{
                  display: "none",
                  width: "100%",
                  height: "100%",
                  borderRadius: "50%",
                  objectFit: "cover",
                }}
              />
              <span id="topbarUserAvatarIcon" aria-hidden="true">
                <User size={16} strokeWidth={2} />
              </span>
            </div>
            <div className="user-meta-info">
              <span className="u-name" id="sidebarUserName">
                -
              </span>
              <span className="u-role" id="sidebarUserRole">
                -
              </span>
            </div>
          </div>
          <button
            type="button"
            id="logoutBtn"
            className="topbar-logout-btn"
            title="Keluar dari Sistem"
            aria-label="Keluar"
          >
            <LogOut size={16} strokeWidth={2} aria-hidden="true" />
            <span>Keluar</span>
          </button>
        </div>
      </div>
    </header>
  );
}
