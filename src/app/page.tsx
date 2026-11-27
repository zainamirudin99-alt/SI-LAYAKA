import fs from "node:fs";
import path from "node:path";
import { SiLayakaWorkspace } from "@/components/SiLayakaWorkspace";
import type { ViewSliceItem } from "@/components/views/DomainViewPanels";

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
] as const;

const generatedRoot = path.join(process.cwd(), "src", "generated");

const logosHtml = fs.readFileSync(path.join(generatedRoot, "logos.html"), "utf8");
const legacyModalsHtml = fs.readFileSync(path.join(generatedRoot, "legacy-modals.html"), "utf8");
const views: ViewSliceItem[] = VIEW_IDS.map((id) => ({
  id,
  html: fs.readFileSync(path.join(generatedRoot, "views", `${id}.html`), "utf8"),
}));

export default function HomePage() {
  return (
    <SiLayakaWorkspace
      logosHtml={logosHtml}
      views={views}
      legacyModalsHtml={legacyModalsHtml}
    />
  );
}
