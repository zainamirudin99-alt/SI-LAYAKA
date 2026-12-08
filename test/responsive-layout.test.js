"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const REPO_ROOT = path.resolve(__dirname, "..");

describe("Responsivitas Sidebar Footer, Zoom In/Out, dan Mobile-Desktop", () => {
  it("sidebar memakai 3-zone flex container terkunci (overflow: hidden + 100dvh) agar footer tidak pernah menumpuk menu", () => {
    const legacyCss = fs.readFileSync(
      path.join(REPO_ROOT, "src", "styles", "silayaka-legacy.css"),
      "utf8"
    );
    const globalsCss = fs.readFileSync(
      path.join(REPO_ROOT, "src", "app", "globals.css"),
      "utf8"
    );

    // Zona 1 & Container Sidebar (silayaka-legacy.css hasil sync-ui dari Stylesheet v1.txt)
    assert.match(
      legacyCss,
      /\.sidebar\s*\{[\s\S]*?height:\s*100dvh;[\s\S]*?max-height:\s*100dvh;[\s\S]*?display:\s*flex;[\s\S]*?flex-direction:\s*column;[\s\S]*?overflow:\s*hidden;/
    );
    assert.match(
      legacyCss,
      /\.sidebar-brand\s*\{[\s\S]*?flex:\s*0\s+0\s+auto;[\s\S]*?flex-shrink:\s*0;/
    );

    // Zona 2: Daftar navigasi scroll internal (flex: 1 1 0%; min-height: 0; overflow-y: auto)
    assert.match(
      globalsCss,
      /\.sidebar-nav-tree\s*\{[\s\S]*?flex:\s*1\s+1\s+0%;[\s\S]*?min-height:\s*0;[\s\S]*?overflow-y:\s*auto;[\s\S]*?overflow-x:\s*hidden;/
    );

    // Zona 3: Footer sidebar solid menempel di bawah tanpa margin-top: auto
    assert.match(
      globalsCss,
      /\.sidebar-framework-footer\s*\{[\s\S]*?flex:\s*0\s+0\s+auto;[\s\S]*?flex-shrink:\s*0;[\s\S]*?margin-top:\s*0;[\s\S]*?background:/
    );
    assert.match(globalsCss, /body\.theme-dark\s+\.sidebar-framework-footer\s*\{[\s\S]*?#060911/);
  });

  it("shell utama mendukung zoom-out (max-width terpusat), anti horizontal-overflow, container queries zoom-in, dan modal scrollable", () => {
    const globalsCss = fs.readFileSync(
      path.join(REPO_ROOT, "src", "app", "globals.css"),
      "utf8"
    );
    const dashboardHtml = fs.readFileSync(
      path.join(REPO_ROOT, "src", "generated", "views", "view-dashboard-utama.html"),
      "utf8"
    );
    const kp4Css = fs.readFileSync(
      path.join(REPO_ROOT, "src", "components", "kp4", "kp4.css"),
      "utf8"
    );
    const logCss = fs.readFileSync(
      path.join(REPO_ROOT, "src", "components", "logs", "activity-log.css"),
      "utf8"
    );

    // Anti horizontal bleed tanpa merusak sticky
    assert.match(globalsCss, /html\s*\{[\s\S]*?overflow-x:\s*clip;/);
    assert.match(globalsCss, /body\s*\{[\s\S]*?overflow-x:\s*clip;/);

    // Zoom-out aesthetic centering mencakup seluruh view-panel (termasuk display: contents DomainViewPanels)
    assert.match(
      globalsCss,
      /\.main-content\s*>\s*\.topbar,\s*\r?\n\.main-content\s+\.view-panel,\s*\r?\n\.main-content\s+#kp4MainDashboardSection\s*\{[\s\S]*?max-width:\s*1520px;[\s\S]*?margin-inline:\s*auto;/
    );

    // Container queries untuk zoom-in desktop & tablet
    assert.match(globalsCss, /container-name:\s*workspace-main;/);
    assert.match(globalsCss, /@container\s+workspace-main\s*\(max-width:\s*960px\)/);
    assert.match(globalsCss, /@container\s+workspace-main\s*\(max-width:\s*640px\)/);
    assert.match(globalsCss, /@container\s+workspace-main\s*\(max-width:\s*440px\)/);

    // Modal aman terhadap tinggi layar pendek & zoom 150%-200%
    assert.match(globalsCss, /\.guide-modal-card\s*\{[\s\S]*?max-height:\s*min\(92dvh,\s*92vh\);/);
    assert.match(logCss, /\.slog-modal-card\s*\{[\s\S]*?max-height:\s*min\(92dvh,\s*92vh\);[\s\S]*?overflow-y:\s*auto;/);

    // Grid chart tidak meluber di viewport sempit / zoom-in
    assert.match(dashboardHtml, /minmax\(min\(100%,\s*310px\),\s*1fr\)/);
    assert.match(kp4Css, /@container\s+workspace-main\s*\(max-width:\s*920px\)/);
    assert.match(kp4Css, /@container\s+workspace-main\s*\(max-width:\s*620px\)/);

    // iOS Safari auto-zoom guard & touch targets mobile <= 768px
    assert.match(globalsCss, /@media\s*\(max-width:\s*768px\)[\s\S]*?font-size:\s*max\(16px,\s*1rem\);/);
  });
});
