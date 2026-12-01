# AGENTS.md

Single-package React 19 + Vite 8 SPA (TypeScript, Tailwind v4) for the STI Ortigas-Cainta scholarship application/renewal portal. Supabase is the only backend; there is no server code in this repo.

## SIM Rule (Self-Improvement Memory)

Memory file: `SIM.md` in the repo root. Shared by all models. Append-only.

- After a failure, search `SIM.md` for the same command, tool, or problem before changing anything. Read only matching entries, not the whole file.
- Do not remove or weaken anything an earlier entry added without reading why it was added.
- When a command fails or behaves unexpectedly, create `SIM.md` if missing, then append an entry in this format (wrap Command and Output in code fences):

---
Date: <YYYY-MM-DD HH:MM>
Problem: <short recurring-problem name>
Model/Domain: <model name, OS/tool, task area>
Command: <exact command>
Output: <actual output or error>
Expected: <what should have happened>
Root cause: <cause, or "unknown">
Fix tried + why: <what you changed and the reasoning>
Predicted outcome: <what you expect the fix to do>
Observed outcome: <worked / failed / not tested>
Supersedes: <date of the older entry this replaces, or "none">
---

- A new attempt with a different fix is a new entry. Skip it only if the same failure with the same fix is already logged.
- Log facts (commands, outputs, results), not general advice.
- Never delete, rename, truncate, or edit existing entries.

## Commands

- `npm run dev` — Vite dev server.
- `npm run lint` — oxlint. This is the only linter; there is no ESLint/Prettier.
- `npm run build` — `tsc -b && vite build`. This is the only typecheck; there is no separate `typecheck` script.
- `npm run preview` — serve the production build.
- Verify changes with `npm run lint && npm run build`. There is no test runner, no CI, and no pre-commit config — do not claim tests were run.
- Supabase CLI is not on `PATH`; use `npx --no-install supabase`. This repo is not linked, so pass `--remote=lrmlqbyuithzyuxhehvu`. Hosted writes and deploys require `--yes`.
- Apply migrations: `npx --no-install supabase db query --remote=lrmlqbyuithzyuxhehvu --file <file> --yes` (there is no `db push` history here).
- Deploy the parser: `npx --no-install supabase functions deploy parse-grade --remote=lrmlqbyuithzyuxhehvu --use-api --yes`.
- Read-only inspection: `npx --no-install supabase db query --remote=lrmlqbyuithzyuxhehvu --read-only "<sql>"`.

## Setup

- `.env` must define `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`. `src/lib/supabase.ts` throws on import if either is missing, so the whole app fails at startup.
- `.env` is tracked in git (not gitignored). Treat existing values as sensitive; don't add new secrets to tracked files.
- Use npm (`package-lock.json` present).

## Structure

- Entry: `src/main.tsx` → `src/Router.tsx` (`createBrowserRouter`) → `src/Layout.tsx` (Navbar, Breadcrumbs, Footer, `<Outlet />`).
- Routes are declared only in `src/Router.tsx`; there is no file-based routing. Paths use inconsistent casing: `/Programs`, `/ApplicationGuide`, `/Requirements`, `/Application`, `/tracker`, `/admin`, `/dashboard`, `/help`, `/privacy`, `/visit-campus`. Breadcrumbs are generated from the raw pathname, so link casing matters.
- Pages live in `src/Pages`, shared UI in `src/Components`, Supabase client in `src/lib/supabase.ts`.
- No path alias is configured (`@/...` will not resolve). Use relative imports.
- Tailwind v4 is wired through `@tailwindcss/vite` with `@import "tailwindcss"` in `src/styles/index.css`; there is no `tailwind.config`. Styling is inline utility classes plus the custom `.animate-fadeIn` keyframe in `index.css`.
- React Compiler is enabled via `babel-plugin-react-compiler` in `vite.config.ts`.
- `shadcn`, `cn`, `class-variance-authority`, and `lucide-react` are installed but unused. There is no `components/ui` directory — don't assume shadcn components exist.

## Supabase backend

- Live public schema (verified 2026-12-01 via `npx supabase gen types typescript --remote lrmlqbyuithzyuxhehvu`):
  - `application`: `id`, `student_number`, `status`, `form_data`, `updated_at`.
  - `student_info`: `id`, `student_number`, `student_name`, `student_email`, `program`, `contact_number`, `address`, `scholarship_history`, `created_at`.
  - RPC `evaluate_student_application(target_student_id)` → `{ passes: boolean, failed_subjects: string[] }[]`. The eligibility filter lives in Postgres; the frontend never calls it.
- Migrations live in `supabase/migrations/`; they are applied manually with `db query` (no migration history is tracked remotely). Regenerate types with `npx --no-install supabase gen types typescript --remote lrmlqbyuithzyuxhehvu`.
- Schema additions: `grade_reports` (`application_id` unique FK, `student_number`, `storage_path`, `status`, `parsed`, `raw_text`, `error`, `model`, timestamps) and `app_settings` (service-role-only key/value fallback for `GEMINI_API_KEY`).
- Schema drift: `AdminDashboard` and `StudentDashboard` query columns/relationships that do not exist live — `application.created_at`, `application.student_id`, `reviewer_notes`, `validator_notes`, `rejection_reason`, and a nested `student_info(...)` join (there is no FK). Those pages error against the real database. `Application` and `TrackerPage` match the live columns.
- `application.form_data` is a JSON snapshot of the submitted form; details are nested under `form_data.formData` (e.g. `form_data.formData.firstName`, `form_data.formData.gradePath`).
- Applications are upserted with `onConflict: "student_number"` — one application per student number.
- Status strings are exact and drive the admin workflow: `Pending Filter` → `Under Review` → `Pending Validation` → `Approved` / `Declined`.
- `scholarship-docs` is a **private** bucket. An anon INSERT policy allows uploads; the Edge Function reads with the service role. Do not rely on `getPublicUrl` — store the object path and generate signed URLs server-side if a document must be shown.
- Grade flow: `Application.tsx` uploads to `scholarship-docs/<sanitized_student_number>/Grades_<timestamp>.<ext>`, stores `form_data.formData.gradePath`, then calls the `parse-grade` Edge Function with `{ studentNumber }` unless `VITE_GRADE_PARSING=off`. The function downloads the file, calls Gemini `gemini-3.1-flash-lite` (fixed, no stronger fallback), and upserts `grade_reports`. Parsing failures never block submission.
- `parse-grade` reads `GEMINI_API_KEY` from function secrets first, then `public.app_settings` (the current CLI token cannot write function secrets). Prefer moving it to a real function secret when possible.

## Known gaps

- **Pending operator actions** — infrastructure/deployment, not code. None of these are done yet:
  - **Rotate the Gemini API key.** It was exposed in chat. The current key sits in `public.app_settings` in plaintext because the CLI token cannot write function secrets. After rotating, store it as a real function secret and delete the `app_settings` row so there is exactly one source of truth.
  - **Redeploy the SPA.** The storage policy is live, but students keep hitting the upload error until a build containing the `Application.tsx` fix reaches production.
  - **No admin UI shows uploaded grade documents.** `scholarship-docs` is private with no SELECT policy, so displaying a document requires a service-role signed URL (`createSignedUrl`) — e.g. an Edge Function that reads `grade_reports.storage_path`. Until then, staff browse the bucket in the dashboard.
  - **Real-photo parsing is unverified.** Tests used generated images. At least one real submission came back `failed` with "No readable grades found", so treat extraction accuracy as open work; fix the prompt before reaching for a stronger model.
- There is no `/login` route or login UI, but `ProtectedRoute` and `StudentDashboard` sign-out redirect to `/login`, and `/admin` and `/dashboard` are not guarded. Auth is not wired end-to-end; don't assume it works.
- `src/Components/Newstudent.tsx` and `Oldstudent.tsx` are duplicate, unused components that both export `Tracker`. The active component is `src/Components/Tracker.tsx`.
- TypeScript constraints that break the build: `noUnusedLocals`/`noUnusedParameters` (remove unused imports/vars), `verbatimModuleSyntax` (use `import type` for types), and `erasableSyntaxOnly` (no enums, namespaces, or parameter properties).
