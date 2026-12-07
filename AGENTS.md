<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## SI-LAYAKA Project Map & Context Loading Guide

To minimize indexing overhead and context bloat, read only the modules relevant to the active task:

### Core Architecture
- `src/app/` — Next.js App Router pages, layout, API routes (`/api/rpc`, `/api/kp4/*`, `/api/auth/*`).
- `src/components/` — Modular React UI (`auth/`, `layout/`, `modals/`, `views/`, `kp4/`).
- `src/lib/` — Domain utilities, canonical `routes.ts`, auth helpers, KP4 domain modules (`src/lib/kp4/*`).
- `src/server/` — Server session (`auth-session.ts`) & legacy RPC engine (`src/server/legacy-api/rpc.js`, ~18.7k lines — search with `rg -n` before reading slices).
- `supabase/migrations/` — SQL schema, RLS policies, and module migrations.

### Generated UI Pipeline (Do Not Edit `src/generated/` or `public/si-layaka-client.js` Directly)
- Edit source files `Index v2.txt` (603 KB), `Stylesheet v1.txt` (179 KB), or `JavaScriptClient v2.txt` (1.38 MB), then run `npm run sync-ui` (`scripts/extract-ui-modules.mjs`) to regenerate `src/generated/*` and `public/si-layaka-client.js`.
- Always use targeted line-range reads (`StartLine`/`EndLine`) or regex search on large files (`JavaScriptClient v2.txt`, `Index v2.txt`, `src/server/legacy-api/rpc.js`, `Logo.txt`).

### Verification Commands
- Sync UI slices: `npm run sync-ui`
- Client syntax check: `node --check public/si-layaka-client.js`
- Typecheck & Lint: `npm run typecheck` && `npm run lint`
- Automated tests: `npm test`

