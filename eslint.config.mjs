import nextCoreWebVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

const eslintConfig = [
  {
    ignores: [
      ".agents/**",
      ".next/**",
      "node_modules/**",
      "public/**",
      "src/generated/**",
      "src/server/legacy-api/**",
      "scripts/**",
      "test/**",
      "scratch/**",
      "stitch_si_layaka_mecha_design_system/**",
      "Gambar/**",
      "check_encoding.js",
      "*.cjs",
    ],
  },
  ...nextCoreWebVitals,
  ...nextTypescript,
  {
    rules: {
      "@next/next/no-img-element": "off",
      "@next/next/no-page-custom-font": "off",
    },
  },
  {
    // SidebarNav and TopbarHeader intentionally use native <a href> links intercepted
    // by the persistent SPA router on left-click so Ctrl/Middle-click opens new tabs
    // without unmounting stateful legacy workspace panels.
    files: ["src/components/layout/SidebarNav.tsx", "src/components/layout/TopbarHeader.tsx"],
    rules: {
      "@next/next/no-html-link-for-pages": "off",
    },
  },
];

export default eslintConfig;
