# SI-LAYAKA Design System — Master Specification

## 1. Visual Direction
- **Product**: Enterprise HR & Personnel Administration Dashboard (DOSDM Universitas Diponegoro)
- **Light Mode ("Gundam Corporate")**: Royal Cobalt (`#0037b0` / `#1d4ed8`), crisp white cards (`#ffffff`), cool slate surfaces (`#edf2f9`), gold active indicator (`#fbbf24`).
- **Dark Mode ("Godzilla Atomic Kaiju")**: Deep obsidian navy (`#070a12` / `#0e1526`), neon atomic cyan primary (`#00f0ff`), dorsal magenta pulse accent (`#ff007f`), glassmorphic surfaces.
- **Signature Geometry**: 2px L-shaped Mecha corner accents (`tl` / `br`) on primary cards and modals.

## 2. Typography (Self-Hosted via `next/font/google`)
- **Display (Light)**: `Sora` (`600`, `700`, `800`)
- **Display (Dark)**: `Orbitron` (`600`, `700`, `800`)
- **Body**: `Inter` (`400`, `500`, `600`, `700`) — 14px–16px base, 1.5 line-height
- **Technical / NIP / Code**: `JetBrains Mono` (`500`, `600`) — tabular figures

## 3. CSS Architecture & Scoping
- Cascade order: `@layer theme, base, components, utilities;` followed by unlayered `silayaka-legacy.css`.
- No global `*` Tailwind preflight reset so all 12 legacy SI-LAYAKA modules keep exact layout, border, and form behavior.
- New React components opt into `.mecha-ui-scope` (`@scope (.mecha-ui-scope)`) and semantic OKLCH variables (`--background`, `--foreground`, `--primary`, `--secondary`, `--accent`, `--destructive`, `--border`, `--ring`).

## 4. Accessibility & UX Guardrails
- Contrast minimum 4.5:1 across both light and dark themes.
- Minimum 44x44px interactive touch target (`min-h-11`) on new React buttons/inputs (`MechaActionButton`).
- Root `:root { color-scheme: light dark }` + `html:has(body.theme-dark)` syncs native scrollbars, date pickers, and form controls automatically.
