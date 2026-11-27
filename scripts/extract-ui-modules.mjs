import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

const indexPath = path.join(repoRoot, "Index v2.txt");
const stylesheetPath = path.join(repoRoot, "Stylesheet v1.txt");
const jsClientPath = path.join(repoRoot, "JavaScriptClient v2.txt");

if (!fs.existsSync(indexPath) || !fs.existsSync(stylesheetPath) || !fs.existsSync(jsClientPath)) {
  console.log("[extract-ui-modules] Legacy source templates absent; using pre-generated UI slices.");
  process.exit(0);
}

const rawHtml = fs.readFileSync(indexPath, "utf8");
const generatedDir = path.join(repoRoot, "src", "generated");
const viewsDir = path.join(generatedDir, "views");
ensureDir(viewsDir);

function extractBalancedDiv(html, startIdx) {
  if (startIdx === -1) return "";
  const tagRegex = /<\/?div\b[^>]*>/gi;
  tagRegex.lastIndex = startIdx;
  let depth = 0;
  let match;
  while ((match = tagRegex.exec(html)) !== null) {
    if (match[0].startsWith("</")) {
      depth -= 1;
      if (depth === 0) {
        return html.slice(startIdx, tagRegex.lastIndex);
      }
    } else {
      depth += 1;
    }
  }
  return "";
}

// 1. Extract inline base64 Undip + DOSDM logos block (balanced <div> nesting) for LoginScreen.tsx
const logoStart = rawHtml.indexOf('<div class="login-logos">');
const logosHtml = extractBalancedDiv(rawHtml, logoStart);
fs.writeFileSync(path.join(generatedDir, "logos.html"), logosHtml, "utf8");

// 2. Slice each of the 11 domain view panels into discrete generated view fragments
const VIEW_IDS = [
  "view-dashboard-utama",
  "view-jas",
  "view-kenaikan-pangkat",
  "view-check-kgb",
  "view-pensiun",
  "view-kontrak",
  "view-profil-saya",
  "view-pmk",
  "view-buat-sk",
  "view-peran-akun",
  "view-template",
];

const markers = VIEW_IDS.map((id) => {
  const needle = `id="${id}"`;
  const idx = rawHtml.indexOf(needle);
  if (idx === -1) throw new Error(`Missing view panel ${id} in Index v2.txt`);
  const divStart = rawHtml.lastIndexOf("<div", idx);
  return { id, start: divStart };
});

const modalOverlayComment = rawHtml.indexOf("<!-- ======================= MODAL PREVIEW / DOWNLOAD");
const mainContentCloseLimit = modalOverlayComment !== -1 ? modalOverlayComment : rawHtml.indexOf('id="modalOverlay"');
if (mainContentCloseLimit === -1) {
  throw new Error("Could not locate modalOverlay boundary in Index v2.txt");
}

// Trim the two closing </div> tags that belonged to .main-content and .app-layout/#appShell
let viewsEndBoundary = mainContentCloseLimit;
for (let i = 0; i < 2; i++) {
  const lastClose = rawHtml.lastIndexOf("</div>", viewsEndBoundary - 1);
  if (lastClose !== -1) viewsEndBoundary = lastClose;
}

for (let i = 0; i < markers.length; i++) {
  const start = markers[i].start;
  let end = i + 1 < markers.length ? markers[i + 1].start : viewsEndBoundary;
  // Strip trailing HTML comment belonging to the next view section
  const slice = rawHtml
    .slice(start, end)
    .replace(/<!--\s*=+\s*VIEW:[\s\S]*?-->\s*$/i, "")
    .replace(/(<img\b[^>]*?)\s+src=""/gi, "$1")
    .trim();
  fs.writeFileSync(path.join(viewsDir, `${markers[i].id}.html`), slice, "utf8");
}

// 3. Extract legacy workflow modals (excluding #modalReadOnlyDocViewer which is a native React <dialog>)
const modalsStart = rawHtml.lastIndexOf("<div", rawHtml.indexOf('id="modalOverlay"'));
const roModalComment = rawHtml.indexOf("<!-- 6. Modal Pratinjau Dokumen Evaluasi & SKP");
const jsIncludeIdx = rawHtml.indexOf("<?!= include('JavaScriptClient'); ?>");
const modalsEnd = roModalComment !== -1 ? roModalComment : jsIncludeIdx;
const legacyModalsHtml = rawHtml
  .slice(modalsStart, modalsEnd)
  .replace(/(<img\b[^>]*?)\s+src=""/gi, "$1")
  .trim();
fs.writeFileSync(path.join(generatedDir, "legacy-modals.html"), legacyModalsHtml, "utf8");

// 4. Extract Stylesheet v1.txt -> src/styles/silayaka-legacy.css (self-hosted next/font + root-relative asset URLs)
const rawCss = fs.readFileSync(stylesheetPath, "utf8");
const cleanedCss = rawCss
  .replace(/^\s*<style[^>]*>/i, "")
  .replace(/<\/style>\s*$/i, "")
  .replace(/@import\s+url\([^)]+\)\s*;/gi, "/* Fonts loaded via next/font/google */")
  .replaceAll("'Sora'", "var(--font-sora), 'Sora'")
  .replaceAll("'Orbitron'", "var(--font-orbitron), 'Orbitron'")
  .replaceAll("'Inter'", "var(--font-inter), 'Inter'")
  .replaceAll("'JetBrains Mono'", "var(--font-jetbrains-mono), 'JetBrains Mono'")
  .replace(/url\(\s*(['"]?)(?!\/|https?:|data:)([^'")]+)\1\s*\)/gi, "url('/$2')");
ensureDir(path.join(repoRoot, "src", "styles"));
fs.writeFileSync(path.join(repoRoot, "src", "styles", "silayaka-legacy.css"), cleanedCss, "utf8");

// 5. Generate public/si-layaka-client.js (RPC polyfill + DOMContentLoaded bridge + native React <dialog> hook)
const buildPs1 = fs.readFileSync(path.join(repoRoot, "build.ps1"), "utf8");
const polyfillMatch = buildPs1.match(/\$polyfill\s*=\s*@"([\s\S]*?)"@/);
const gasPolyfill = polyfillMatch ? polyfillMatch[1].trim() : "";

let cleanedJsClient = fs
  .readFileSync(jsClientPath, "utf8")
  .replace(/^\s*<script[^>]*>/i, "")
  .replace(/<\/script>\s*$/i, "");

// Hook read-only viewer modal into React's native <dialog> component when mounted
cleanedJsClient = cleanedJsClient.replace(
  "function bukaModalReadOnlyDocViewer({ title, previewUrl, pdfUrl }) {",
  "function bukaModalReadOnlyDocViewer({ title, previewUrl, pdfUrl }) {\n  if (typeof window.__SILAYAKA_OPEN_RO_DIALOG__ === 'function') { window.__SILAYAKA_OPEN_RO_DIALOG__({ title, previewUrl, pdfUrl }); return; }"
);
cleanedJsClient = cleanedJsClient.replace(
  "function tutupModalReadOnlyDocViewer() {",
  "function tutupModalReadOnlyDocViewer() {\n  if (typeof window.__SILAYAKA_CLOSE_RO_DIALOG__ === 'function') { window.__SILAYAKA_CLOSE_RO_DIALOG__(); return; }"
);

const clientRuntime = `/* SI-LAYAKA Next.js App Router Client Engine Bridge */
(function() {
  if (window.__SILAYAKA_DOM_BRIDGE__) return;
  window.__SILAYAKA_DOM_BRIDGE__ = true;
  var origDocAdd = document.addEventListener.bind(document);
  document.addEventListener = function(type, listener, options) {
    if (type === 'DOMContentLoaded' && document.readyState !== 'loading' && typeof listener === 'function') {
      Promise.resolve().then(function() {
        listener(new Event('DOMContentLoaded'));
      });
      return;
    }
    return origDocAdd(type, listener, options);
  };
})();
${gasPolyfill}
${cleanedJsClient}
`;

ensureDir(path.join(repoRoot, "public"));
fs.writeFileSync(path.join(repoRoot, "public", "si-layaka-client.js"), clientRuntime, "utf8");
console.log(`[extract-ui-modules] Extracted logos, ${VIEW_IDS.length} modular view slices, modals, CSS, and client bridge.`);
