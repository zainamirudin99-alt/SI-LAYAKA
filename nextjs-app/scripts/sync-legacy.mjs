import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const nextRoot = path.resolve(__dirname, "..");
const repoRoot = path.resolve(nextRoot, "..");

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

// Skip sync cleanly if building standalone (e.g. Vercel Root Directory = nextjs-app without parent access)
const hasParentSources =
  fs.existsSync(path.join(repoRoot, "Index v2.txt")) &&
  fs.existsSync(path.join(repoRoot, "Stylesheet v1.txt")) &&
  fs.existsSync(path.join(repoRoot, "JavaScriptClient v2.txt"));

if (!hasParentSources) {
  const requiredSynced = [
    path.join(nextRoot, "src", "generated", "silayaka-body.html"),
    path.join(nextRoot, "src", "styles", "silayaka-legacy.css"),
    path.join(nextRoot, "public", "si-layaka-client.js"),
    path.join(nextRoot, "src", "server", "legacy-api", "rpc.js"),
  ];
  const missing = requiredSynced.filter((p) => !fs.existsSync(p));
  if (missing.length > 0) {
    throw new Error(`Missing synced artifacts in standalone mode: ${missing.join(", ")}`);
  }
  console.log("[sync-legacy] Parent source files absent; using pre-synced files.");
  process.exit(0);
}

// 1. Sync backend legacy API modules unmodified
const apiFiles = [
  "rpc.js",
  "jas-core.js",
  "jas-google-auth.js",
  "jas-google-callback.js",
  "keep-alive.js",
  "health.js",
];
const targetApiDir = path.join(nextRoot, "src", "server", "legacy-api");
ensureDir(targetApiDir);
for (const fileName of apiFiles) {
  const src = path.join(repoRoot, "api", fileName);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(targetApiDir, fileName));
  }
}

// 2. Sync DOCX templates for server-side rendering
const srcTemplatesDir = path.join(repoRoot, "templates");
const dstTemplatesDir = path.join(nextRoot, "templates");
if (fs.existsSync(srcTemplatesDir)) {
  ensureDir(dstTemplatesDir);
  for (const entry of fs.readdirSync(srcTemplatesDir)) {
    const full = path.join(srcTemplatesDir, entry);
    if (fs.statSync(full).isFile()) {
      fs.copyFileSync(full, path.join(dstTemplatesDir, entry));
    }
  }
}

// 3. Sync static assets from ../public (skipping compiled index.html)
const srcPublicDir = path.join(repoRoot, "public");
const dstPublicDir = path.join(nextRoot, "public");
ensureDir(dstPublicDir);
if (fs.existsSync(srcPublicDir)) {
  for (const entry of fs.readdirSync(srcPublicDir)) {
    if (entry.toLowerCase() === "index.html") continue;
    const full = path.join(srcPublicDir, entry);
    if (fs.statSync(full).isFile()) {
      fs.copyFileSync(full, path.join(dstPublicDir, entry));
    }
  }
}

// 4. Sync unit tests pointing to synced jas-core.js
const srcTestFile = path.join(repoRoot, "test", "jas-core.test.js");
const dstTestDir = path.join(nextRoot, "test");
if (fs.existsSync(srcTestFile)) {
  ensureDir(dstTestDir);
  const rawTest = fs.readFileSync(srcTestFile, "utf8");
  const rewrittenTest = rawTest.replaceAll(
    "../api/jas-core",
    "../src/server/legacy-api/jas-core"
  );
  fs.writeFileSync(path.join(dstTestDir, "jas-core.test.js"), rewrittenTest, "utf8");
}

// 5. Extract Stylesheet v1.txt without outer <style> tags or render-blocking @import,
// mapping font families to self-hosted next/font/google CSS variables
const rawCss = fs.readFileSync(path.join(repoRoot, "Stylesheet v1.txt"), "utf8");
const cleanedCss = rawCss
  .replace(/^\s*<style[^>]*>/i, "")
  .replace(/<\/style>\s*$/i, "")
  .replace(/@import\s+url\([^)]+\)\s*;/gi, "/* Self-hosted via next/font/google */")
  .replaceAll("'Sora'", "var(--font-sora), 'Sora'")
  .replaceAll("'Orbitron'", "var(--font-orbitron), 'Orbitron'")
  .replaceAll("'Inter'", "var(--font-inter), 'Inter'")
  .replaceAll("'JetBrains Mono'", "var(--font-jetbrains-mono), 'JetBrains Mono'")
  .replace(/url\(\s*(['"]?)(?!\/|https?:|data:)([^'")]+)\1\s*\)/gi, "url('/$2')");
const dstStylesDir = path.join(nextRoot, "src", "styles");
ensureDir(dstStylesDir);
fs.writeFileSync(path.join(dstStylesDir, "silayaka-legacy.css"), cleanedCss, "utf8");

// 6. Extract inner <body> DOM from Index v2.txt + Logo.txt
let rawHtml = fs.readFileSync(path.join(repoRoot, "Index v2.txt"), "utf8");
const logoPath = path.join(repoRoot, "Logo.txt");
if (fs.existsSync(logoPath) && rawHtml.includes("<?!= include('Logos'); ?>")) {
  rawHtml = rawHtml.replace("<?!= include('Logos'); ?>", fs.readFileSync(logoPath, "utf8"));
}
const bodyStartMatch = rawHtml.match(/<body[^>]*>/i);
const jsIncludeIdx = rawHtml.indexOf("<?!= include('JavaScriptClient'); ?>");
if (!bodyStartMatch || jsIncludeIdx === -1) {
  throw new Error("Unexpected structure in Index v2.txt: missing <body> or JavaScriptClient include");
}
const bodyStartIdx = bodyStartMatch.index + bodyStartMatch[0].length;
let innerBodyHtml = rawHtml.slice(bodyStartIdx, jsIncludeIdx).trim();

// Enhance above-the-fold brand logo with explicit dimensions and high fetchpriority (LCP/CLS friendly)
innerBodyHtml = innerBodyHtml.replace(
  'id="loginBrandLogo" src="logo-silayaka.png"',
  'id="loginBrandLogo" src="logo-silayaka.png" width="26" height="26" fetchpriority="high"'
);

const dstGeneratedDir = path.join(nextRoot, "src", "generated");
ensureDir(dstGeneratedDir);
fs.writeFileSync(path.join(dstGeneratedDir, "silayaka-body.html"), innerBodyHtml, "utf8");

// 7. Extract polyfill from build.ps1 + JavaScriptClient v2.txt into public/si-layaka-client.js
const buildPs1 = fs.readFileSync(path.join(repoRoot, "build.ps1"), "utf8");
const polyfillMatch = buildPs1.match(/\$polyfill\s*=\s*@"([\s\S]*?)"@/);
const gasPolyfill = polyfillMatch ? polyfillMatch[1].trim() : "";

const rawJsClient = fs.readFileSync(path.join(repoRoot, "JavaScriptClient v2.txt"), "utf8");
const cleanedJsClient = rawJsClient
  .replace(/^\s*<script[^>]*>/i, "")
  .replace(/<\/script>\s*$/i, "");

const readyStateBootstrap = `/* SI-LAYAKA Next.js Hydration & ReadyState Bridge */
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

fs.writeFileSync(path.join(dstPublicDir, "si-layaka-client.js"), readyStateBootstrap, "utf8");
console.log("[sync-legacy] Synced API handlers, templates, assets, styles, HTML shell, and JS client.");
