import fs from "node:fs";
import path from "node:path";
import { SiLayakaAppShell } from "@/components/silayaka-app-shell";

const shellHtmlPath = path.join(process.cwd(), "src", "generated", "silayaka-body.html");
const cachedShellHtml = fs.readFileSync(shellHtmlPath, "utf8");

export default function HomePage() {
  return <SiLayakaAppShell html={cachedShellHtml} />;
}
