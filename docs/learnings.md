# Engineering & Product Learnings

Living log of root causes, guardrails, and regression tests. Every bug fix,
user correction, or operational gotcha must append an entry here (see
`AGENTS.md` Section 9).

## 2026-11-25 — Edge runtime 503 on local Supabase
- **Symptom**: `generate-global-id` returned HTTP `503` in both Vitest behavioral tests and Playwright E2E.
- **Root cause**: Docker container `supabase_edge_runtime_khadayata-local` was exited; Kong stayed up and returned `503`.
- **Guardrail**: Check `docker ps --filter "name=edge_runtime"` before diagnosing edge function `503`s locally.
- **Regression test**: `src/test/global-id-behavioral.test.ts`, `e2e/global-id.spec.ts`.

## 2026-11-25 — `supabase.functions.invoke` does not throw on non-2xx
- **Symptom**: `Onboarding.tsx` wrapped `supabase.functions.invoke("generate-global-id")` in `try/catch` without inspecting `{ error }`, silently swallowing failures.
- **Root cause**: `@supabase/supabase-js` returns `{ data, error }` rather than rejecting the promise on HTTP error responses.
- **Guardrail**: Always destructure `{ data, error }` from `supabase.functions.invoke(...)` and handle `error` explicitly.
- **Regression test**: `src/test/global-id-behavioral.test.ts`.

## 2026-11-25 — Matrimonial photo upload & card rendering
- **Symptom**: `ProfileForm` had no photo upload control, and signed-in `ProfileCard` / `ProfileDetailDialog` rendered initials only, ignoring `member.photo_url`.
- **Root cause**: `AvatarUpload` was only wired on `/profile` and not reused in matrimonial components.
- **Guardrail**: Reuse `AvatarUpload` for member photo uploads and always render `member.photo_url` with an initials fallback on member/matrimonial cards and dialogs.
- **Regression test**: `src/test/matrimonial-photo.test.tsx`, `e2e/matrimonial.spec.ts`.

## 2026-11-25 — VPS Migration, Dockerfile Key Alignment & Global Admin Email OTP

1. **WSOD on VPS due to missing `VITE_SUPABASE_ANON_KEY` in `Dockerfile`**
   - **Root cause:** `src/integrations/supabase/client.ts` reads `import.meta.env.VITE_SUPABASE_ANON_KEY`, while `Dockerfile` only exposed `VITE_SUPABASE_PUBLISHABLE_KEY`. `createClient(url, undefined)` threw at module load.
   - **Guardrail:** `Dockerfile` now sets `VITE_SUPABASE_ANON_KEY=$VITE_SUPABASE_PUBLISHABLE_KEY` so builds using the GitHub Actions secret always populate both variables.
2. **Self-hosted Supabase loopback-only port binding on VPS**
   - **Root cause:** Putting `127.0.0.1:11903` into `POSTGRES_PORT` in `.env` broke `supabase-db`'s internal healthcheck because `POSTGRES_PORT` is also consumed as a plain integer port inside the container.
   - **Guardrail:** Keep `POSTGRES_PORT=11903` and `POOLER_PROXY_PORT_TRANSACTION=11905` as plain integers in `.env`, and bind `127.0.0.1:` in `docker-compose.yml` `ports:` entries. Verify with `ss -tlnp | grep 1190`.
3. **Global Admin Email OTP 2FA & 100% TDD Coverage**
   - **Guardrail:** Every Global Admin sign-in now triggers `supabase/functions/admin-login-otp` (`action: "send"`), storing a SHA-256 hashed 6-digit OTP in `public.admin_login_otps` (10-minute TTL, max 5 attempts, RLS denies all direct client access) and requiring verification before unlocking the app.
   - **Regression tests:** `src/test/admin-otp.test.ts` (100% statement/branch/function/line coverage on `src/lib/admin-otp.ts`) and `src/test/email-templates.test.ts` (`admin_login_otp` template).

## 2026-11-25 — Duplicate import WSOD & headless Chromium no-WSOD gate
- **Root cause**: Adding `import { Link } from "react-router-dom"` at the top of `src/pages/Matrimonial.tsx` when it was already imported at line 19 caused `SyntaxError: Identifier 'Link' has already been declared` at runtime in the browser (WSOD on `/`). Checking `curl` against Vite was not sufficient because Vite serves HTML before module execution.
- **Guardrail**: Before signing off on any frontend change, run a headless Chromium check (via Playwright) against `http://127.0.0.1:8080/` and modified routes asserting `document.body.innerText.trim().length > 0` and zero `console.error` / `pageerror` events. Always check existing imports before adding a new import line.
- **Verification**: Recorded in `AGENTS.md` Section 9 (No-WSOD live render check).

## 2026-11-25 — Ontology, Single Source of Truth & Khadayata One ID De-duplication
- **Rule**: Never deduplicate members by `(first_name, last_name, dob)` alone, because two real Khadayata community members can have the exact same name and date of birth.
- **Canonical Identity**: Uniqueness is governed by `members.user_id` and the permanent **Khadayata One ID** (`members.global_id`, format `KHD-<CC><ST><CITY>-<YY>-<SEQ>-<CHK>`), enforced as `UNIQUE` and immutable for life via `trg_prevent_global_id_change` even across chapter transfers.
- **Single Source of Truth**: Shared member attributes (such as `members.social_links` JSONB for LinkedIn, Instagram, Facebook, X, Website) live once on `public.members` and are referenced by downstream modules (Directory, Matrimonial, etc.) without duplication.
- **Canonical Ontology**: All categorical fields (`gender`, `diet`, `marital_status`, `education_level`, `country`, `chapters`) must use canonical Title Case / master-table values (no mixed-case or snake_case variants).
- **Persisted in**: `AGENTS.md` Section 3.2 and migrations `20261125134500_protect_global_id_immutable.sql`, `20261125135500_add_member_social_links.sql`, `20261125140500_normalize_ontology_values.sql`.

### 2026-11-26 — Matrimonial Shortlists, Member Email Threads, and Monthly PDF Ad Pages
- **Root cause / need**: Members needed to bookmark/shortlist matrimonial profiles, inspect email communication threads sent to other members, and admins needed to manage A4 ad PDFs appended to automated monthly matrimonial PDFs (NRI Boys/Girls, India Boys/Girls) without exposing candidate emails.
- **Guardrail**: Keep candidate emails strictly excluded from `scripts/generate_monthly_matrimonial_pdfs.py`, enforce RLS on `matrimonial_shortlists`, `member_email_messages`, and `matrimonial_ad_pdfs`, and keep `role-tab-matrix.test.ts` updated whenever an admin tab is added.
- **Regression tests**: `src/test/matrimonial-shortlist-messages-ads.test.ts`, `src/test/role-tab-matrix.test.ts`.

### 2026-11-26 — Acumbamail Primary Transactional Email with EmailIT Fallback & Pre-Send Bounce-Risk Gate
- **Root cause / need**: EmailIT delivery was unreliable/unavailable for KhadayataOnline, while Acumbamail (verified via Acumbamail MCP with 20,000 SMTP credits) is available for responsive transactional HTML emails, and every recipient must pass high-confidence bounce-risk verification before any email is sent.
- **Guardrail**: Both `supabase/functions/send-email/index.ts` and `supabase/functions/admin-login-otp/index.ts` route through the Deno-free shared module `supabase/functions/send-email/provider.ts`, which first verifies each recipient via EmailIT `/v2/email-verifications` (failing closed unless `result === "safe"`, `risk === "low"`, `score >= 80`, and `is_disposable !== true`), then sends responsive HTML via Acumbamail (`https://acumbamail.com/api/1/sendOne/` with `ACUMBAMAIL_AUTH_TOKEN`, `response_type=json`, form-urlencoded) with automatic fallback to EmailIT (`EMAILIT_API_KEY`).
- **Regression tests**: `src/test/email-provider.test.ts`, `src/test/email-templates.test.ts`, `src/test/admin-otp.test.ts`.

### 2026-11-26 — Production Supabase is Self-Hosted on VPS (Never Use supabase.com Login)
- **Root cause / correction**: `supabase/config.toml` still contains a legacy `project_id` (`zwiewldqgfqapwuqtsqb`), which led to suggesting `supabase login` / `supabase functions deploy` against Supabase Cloud. Production Supabase is **self-hosted on the VPS**.
- **Guardrail**: Never tell the user to run `supabase login` or deploy to `supabase.com`. For production edge function changes, `deploy.yml` syncs `supabase/functions/` to `/opt/khadayataonline/app/supabase/functions/`; secrets (like `ACUMBAMAIL_AUTH_TOKEN`) belong in the VPS self-hosted Supabase `.env` and are picked up by restarting the self-hosted `edge-functions` container.

### 2026-11-26 — Admin OTP Failure RCA (Deploy Heredoc + Self-Hosted Functions Sync + OTP Verification Bypass)
- **Root causes**:
  1. `.github/workflows/deploy.yml` used a single-quoted heredoc (`<<'EOF'`) without forwarding environment variables to the remote SSH shell, causing `VITE_SUPABASE_URL: unbound variable` on every deploy so production was never updated.
  2. `deploy.yml` did not sync `supabase/functions/` or `ACUMBAMAIL_AUTH_TOKEN` into the self-hosted Supabase `functions` container on the VPS, leaving production `admin-login-otp` on the old EmailIT-only code.
  3. `admin-login-otp` inherited `requireVerification: true`, which would fail closed and lock out Global Admins if EmailIT's verification API is down.
- **Guardrail**: Forward env vars safely into SSH in `deploy.yml`, auto-sync `supabase/functions/` and `ACUMBAMAIL_AUTH_TOKEN` into the self-hosted Supabase `functions` container, and keep `requireVerification: false` on `admin-login-otp` so Global Admin 2FA OTPs always send via Acumbamail directly.

### 2026-11-27 — Admin OTP Premature Redirect Race Condition in `AuthContext`
- **Root cause**: `supabase.auth.signInWithPassword()` fires `onAuthStateChange("SIGNED_IN", session)` immediately before `admin-login-otp` responds with `{ required: true }`. Because `AuthContext` exposed `user` while `pendingAdminOtp` was still `false`, `Auth.tsx` immediately redirected to `/dashboard` before the 6-digit OTP form could be displayed.
- **Guardrail**: Track `checkingAdminOtp` in `AuthContext` before calling `signInWithPassword` and withhold `user`/`session` (`null`) whenever `checkingAdminOtp || pendingAdminOtp` is true, so neither `Auth.tsx` nor any protected route unlocks until `verifyAdminOtp()` succeeds.
- **Regression test**: `src/test/admin-otp.test.ts` (`AuthContext admin OTP gating (regression)`).

### 2026-11-29 — Password Reset 404 Error (`/auth/v1/verify` Reverse-Proxy Prefix & Missing `redirectTo`)
- **Symptom**: Users clicking the password reset email link (or visiting `/forgot-password`) landed on the SPA 404 "Page Not Found" screen.
- **Root cause**:
  1. `supabase/functions/send-reset-email/index.ts` called `adminClient.auth.admin.generateLink({ type, email })` without `options.redirectTo` and emailed GoTrue's raw `action_link`. Behind the self-hosted `/supabase` reverse-proxy prefix, GoTrue links pointing to `/auth/v1/verify` hit the SPA container instead of `/supabase/auth/v1/verify`, falling through to React Router's `<NotFound />` 404 route.
  2. `src/pages/ResetPassword.tsx` only checked `window.location.hash.includes("type=recovery")` on mount, ignoring `?token_hash=...&type=recovery` query tokens and `supabase.auth.onAuthStateChange("PASSWORD_RECOVERY")` events.
- **Guardrail**:
  - `send-reset-email` now passes `options.redirectTo`, uses `pickInviteeName` for recipient greetings, classifies already-confirmed signups cleanly, and builds direct `/reset-password?token_hash=<hashed_token>&type=recovery` and `/auth/v1/verify?token_hash=<hashed_token>&type=signup` links via `supabase/functions/send-reset-email/link-utils.ts` (avoiding `/auth/v1/verify` prefix mismatches, broken `API_EXTERNAL_URL` hosts, and email-scanner token prefetch consumption).
  - `ResetPassword.tsx` verifies `token_hash` via `supabase.auth.verifyOtp({ token_hash, type: "recovery" })` on submit and also listens for `PASSWORD_RECOVERY` auth events.
  - `App.tsx` includes `/auth/v1/verify` (`AuthVerifyRedirect`) to verify direct signup `token_hash` links via `verifyOtp` and forward any already-sent legacy verification links to `${VITE_SUPABASE_URL}/auth/v1/verify`, `/forgot-password` -> `Auth` in forgot-password mode, and recovery-hash redirection to `/reset-password`.
- **Regression tests**: `src/test/password-reset-flow.test.tsx`, `src/test/password-reset-live.test.ts`, `e2e/auth-recovery.spec.ts`.

### 2026-11-29 — No `support@khadayataonline.com` in Email Templates or Site Metadata (Contact Us Form Only)
- **Symptom**: Responsive transactional email templates (`password_reset`, `verification_rejected`, `contact_form_confirmation`), `send-email` `REPLY_TO`, and site metadata (`index.html`, `SEOMeta.tsx`, `public/llms.txt`) still displayed `support@khadayataonline.com` or direct email addresses instead of directing users to the `/contact` Contact Us form.
- **Root cause**: `US-137` removed `support@` from public footer and legal pages, but transactional email templates and JSON-LD/LLM metadata were not covered by a regression assertion.
- **Guardrail**: Never expose `support@khadayataonline.com` or `mailto:` links in email templates or public metadata; route all support/contact prompts to `https://khadayataonline.com/contact` (Contact Us form).
- **Regression test**: `src/test/email-templates.test.ts` (`email templates and site metadata: Contact Us form only (no support email)`).

### 2026-11-29 — Homepage "Member Member" Profiles (Lossy Member Relink SQL + Dropped Backfill + Placeholder-Leakage Gate)
- **Symptom**: Production homepage (`https://khadayataonline.com/`) "Latest Matrimonial Profiles" blocks showed multiple cards named `Member Member` (e.g., `F-n -DRI-001`, `M-93-JAY-001`, `M114`, `F49`; 144 of 278 active matrimonial profiles).
- **Root cause**:
  1. Earlier bulk invites (`supabase/functions/bulk-invite/index.ts`) created `members` rows with `first_name = 'Member'`, `last_name = 'Member'`, `onboarding_completed = false`, while Nov 25 sheet imports created separate `members` rows (`m_dup`) with real names linked to NULL/synthetic-email `auth.users`.
  2. Commit `6aee773` (`.github/workflows/verify-invite-matrimonial.yml`) relinked `matrimonial_profiles.member_id` from `m_dup` to the email-owning `m_canon` row and deleted `m_dup`, copying `photo_url`, `dob`, `gender`, and `social_links` — **but omitted `first_name`, `last_name`, and `chapter_id`**, leaving `Member Member` on `m_canon` and deleting the real names.
  3. Commit `6aee773` also dropped the `psql < /tmp/matrimonial_backfill.sql` execution step, so the Google Sheet backfill (including true join dates and field repairs) was never applied.
  4. Public UI (`src/lib/matrimonial-blocks.ts`, `src/pages/Index.tsx`, `src/pages/PublicMatrimonial.tsx`) rendered member names without filtering placeholder names, and `scripts/verify-nowsod.mjs` did not fail on leaked `"Member Member"` / `"Pending Verification"` text.
- **Guardrail**:
  - Whenever merging or relinking duplicate `members` rows, preserve non-placeholder `first_name`, `last_name`, and `chapter_id` before deleting duplicates and assert zero `profiles_with_placeholder_name` post-relink.
  - `scripts/audit-and-backfill-matrimonial-sheets.mjs` repaired all 144 placeholder member names from the canonical Google Sheets (yielding `profiles_with_placeholder_name = 0` in production Postgres), and Google Sheets was then retired from `.github/workflows/verify-invite-matrimonial.yml` so Postgres is the sole source of truth.
  - Filter `isPlaceholderMemberName` from `@/lib/test-members` on public homepage and matrimonial listings, and keep `scripts/verify-nowsod.mjs` asserting zero `"Member Member"` / `"Pending Verification"` text in rendered DOM.
  - Never execute `DELETE FROM` against any database table without explicit user permission (non-negotiable); removed all `DELETE FROM` statements from `.github/workflows/verify-invite-matrimonial.yml`.
- **Regression tests**: `src/test/home-matrimonial-blocks.test.tsx`, `src/test/matrimonial-backfill-integrity.test.ts`, `scripts/verify-nowsod.mjs`.

### 2026-11-29 — Homepage Matrimonial Images Prioritization & Broken-Image Gate
- **Symptom**: After backfilling true Google Sheet join dates onto `matrimonial_profiles`, 7 of the 8 Indian homepage cards rendered initials instead of photos even though all 268 sheet-imported profiles have valid `HTTP 200` storage photos.
- **Root cause**: 10 older `2026-11-01` India records with `photos = null` and `member.photo_url = null` sorted ahead of earlier sheet submissions (`2024`–`2026-10`) in `Latest Indian Boys` and `Latest Indian Girls`, and `verify-nowsod.mjs` did not check rendered `<img>` elements for broken loads.
- **Guardrail**:
  - `categorizeLatestMatrimonialProfiles` (`src/lib/matrimonial-blocks.ts`) runs a two-pass fill so photo-bearing profiles always populate the homepage showcase blocks ahead of photo-less profiles.
  - `scripts/verify-nowsod.mjs` fails on any rendered `<img>` with `!img.complete || img.naturalWidth === 0` (`broken_image`).
  - `verify-invite-matrimonial.yml` relink merges preserve `COALESCE(NULLIF(m_canon.photo_url, ''), m_dup.photo_url)`.
- **Regression tests**: `src/test/home-matrimonial-blocks.test.tsx`, `src/test/matrimonial-backfill-integrity.test.ts`.

### 2026-11-30 — Admin Members Last Login Column & `.limit(200)` Truncation Fix
- **Symptom / Requirement**: Site Admin (`Global Admin`) needed a sortable "Last Login" date column in Admin -> Members with the latest logged-in users shown on top by default, while `Admin.tsx` capped the `members` query at `.limit(200)` ordered by `created_at DESC` — dropping 105 of 150 logged-in members on the 537-member database.
- **Guardrail**:
  - Fetch `auth.users.last_sign_in_at` exclusively via the additive `SECURITY DEFINER` RPC `public.get_member_last_sign_in()` (`SET search_path = public, auth`, internal `has_role(auth.uid(), 'Global Admin')` gate, `REVOKE ALL` from `PUBLIC` and `anon`, `GRANT EXECUTE` to `authenticated`) rather than modifying `get_member_emails()`'s return signature.
  - Do not cap `Admin.tsx`'s `allMembers` query at 200 rows; sort members client-side via `sortMembers()` in `src/lib/admin-utils.ts` with `NULLS LAST` in both ascending and descending directions and stable `0` comparison on ties.
  - Hide the `Last Login` column and skip the RPC for non-Global Admin roles.
- **Regression tests**: `src/test/members-last-login.test.tsx`, `src/test/rls-invariants.test.ts`, `src/test/local-db/rls-by-role.test.ts`, `e2e/admin-members-last-login.spec.ts`.

### 2026-11-30 — Single Source of Truth for Member Photos, Interstitial `useMember()` Bug & Photo Completion Criterion
- **Symptom**: Chapter pages (e.g., `/chapters/dallas-texas-chapter`, `/chapters/ahmedabad`) showed initials fallbacks instead of avatars for some members, and `ProfileCompletionInterstitial` never reflected a member's real onboarding/chapter/Global ID status or prompted for a profile photo.
- **Root cause**:
  1. `ProfileCompletionInterstitial.tsx` destructured `const { data: member } = useMember()` instead of `const { member } = useMember()`, leaving `member` permanently `undefined`.
  2. `matrimonial-blocks.ts`, `Matrimonial.tsx`, `MatrimonialProfileDetail.tsx`, and `scripts/generate_monthly_matrimonial_pdfs.py` preferred `matrimonial_profiles.photos[0]` over canonical `members.photo_url`, while `Profile.tsx` / `AvatarUpload.tsx` wrote only to `members.photo_url`.
  3. `members.photo_url` was not part of the profile completeness criteria in `Profile.tsx` or `ProfileCompletionInterstitial.tsx`.
  4. In `.github/workflows/verify-invite-matrimonial.yml`, soft-archiving coverage-seed rows ran *after* `CREATE TEMP TABLE tmp_relink`, and `NOT EXISTS` did not exclude `is_deleted = true`, blocking email-based relinking of duplicate rows when an archived seed existed.
- **Guardrail**:
  - Resolve member avatars everywhere through `resolveMemberPhotoUrl(member.photo_url, profile.photos)` (`src/lib/member-photo.ts`), treating `members.photo_url` as the canonical single source of truth.
  - Evaluate profile completeness and interstitial requirements via `calculateProfileCompleteness` and `getInterstitialRequirements` (`src/lib/profile-completion.ts`), including `hasMemberPhoto(member)` so photo-less profiles are prompted to upload a photo.
  - Keep `AvatarImage` (`src/components/ui/avatar.tsx`) styled with `object-cover` so non-square uploads do not distort.
  - In `verify-invite-matrimonial.yml`, soft-archive seed rows before `tmp_relink`, exclude `is_deleted = true` in `NOT EXISTS`, and non-destructively sync `members.photo_url` <-> `matrimonial_profiles.photos[1]` (with zero `DELETE FROM`).
- **Regression tests**: `src/test/member-photo-and-completion.test.tsx`, `src/test/home-matrimonial-blocks.test.tsx`, `src/test/matrimonial-photo.test.tsx`, `src/test/matrimonial-backfill-integrity.test.ts`.

### 2026-11-30 — Candidate Photo Upload Failures (Storage RLS `SELECT` Gap), Stale Matrimonial Photos & Portrait Cropping
- **Symptom**: Candidates reported that their matrimonial photos were wrong/unframed and they could not upload or replace their photos.
- **Root causes**:
  1. `20260419182519_fix_rls_security_issues.sql` dropped broad `SELECT` policies on `storage.objects` for `avatars` and `matrimonial-photos` without adding owner-scoped `SELECT` policies. Supabase Storage's `upsert: true` executes `INSERT ... ON CONFLICT DO UPDATE ... RETURNING`, which fails with `403 new row violates row-level security policy` unless owner-scoped `SELECT`, `INSERT`, `UPDATE` (with `WITH CHECK`), and `DELETE` policies are all present.
  2. Updating a photo in `Profile.tsx` or `ProfileForm.tsx` only updated `members.photo_url` and left stale `matrimonial_profiles.photos` entries behind (266/266 profiles had mismatched URLs), with no UI to remove extra gallery photos or update photos directly from the Matrimonial `My Profile` tab or own `/matrimonial/:id` detail page.
  3. `AvatarUpload.tsx` hid its upload control behind `opacity-0 group-hover:opacity-100` (invisible on mobile touchscreens), did not `await onUploadComplete` before showing `"Photo uploaded!"`, hardcoded `avatar.webp` even on non-WebP canvas fallbacks, and lacked `onError` fallback to initials.
  4. `AvatarCropDialog.tsx` defaulted tall portraits to vertical center (`y = 0`, cropping faces off), lacked pointer capture during drag, and several `<img>` tags (`avatar.tsx`, `PublicMatrimonial.tsx`, `Index.tsx`, `Search.tsx`) lacked `object-top`, while `Directory.tsx` and `MemberProfile.tsx` omitted `photo_url`.
- **Guardrail**:
  - Maintain owner-scoped `SELECT`, `INSERT`, `UPDATE`, and `DELETE` policies on `storage.objects` for both `avatars` and `matrimonial-photos` (`supabase/migrations/20261130120000_fix_avatar_and_matrimonial_storage_rls.sql`, applied automatically in `.github/workflows/deploy.yml`).
  - Route all member/candidate photo updates through `syncMemberPhotoEverywhere()` (`src/lib/member-photo-sync.ts`) and `buildUpdatedMatrimonialPhotos()` (`src/lib/member-photo.ts`) so `members.photo_url` and `matrimonial_profiles.photos[0]` stay synchronized and stale primary duplicates are removed.
  - Keep `AvatarUpload` visible on mobile and desktop (`>=44px` touch target), await `onUploadComplete`, default portrait crops to upper-portrait framing (`computeInitialOffset`), and render all member portraits with `object-cover object-top`.
- **Regression tests**: `src/test/avatar-storage-rls.test.ts`, `src/test/avatar-crop.test.ts`, `src/test/avatar-upload-crop.test.tsx`, `src/test/matrimonial-photo.test.tsx`, `src/test/member-photo-and-completion.test.tsx`, `e2e/matrimonial-photo-update.spec.ts`.

### 2026-12-02 — Monthly Matrimonial PDF Workflow Missing Secrets & Acumbamail Attachment Dispatch
- **Symptom**: The scheduled December 1st run (`46782197101`) of `Monthly Matrimonial PDFs` failed immediately with `Error: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required`.
- **Root cause**: `.github/workflows/monthly-matrimonial-pdfs.yml` referenced unconfigured `secrets.SUPABASE_URL` / `secrets.SUPABASE_SERVICE_ROLE_KEY` instead of querying the self-hosted VPS Postgres container via SSH, and `scripts/generate_monthly_matrimonial_pdfs.py` only dispatched via EmailIT (with no Acumbamail SMTP primary, attachment size batching, EXIF transpose, or artifact upload).
- **Guardrail**: Export active matrimonial profiles and active ad PDFs from the VPS `supabase-db` container via SSH into `DATA_JSON_FILE` (explicitly omitting candidate emails and excluding `E2E` / suspended / soft-deleted rows), generate the 4 PDFs into `OUTPUT_DIR` (uploaded as a 90-day workflow artifact), use `pypdf.PdfWriter(clone_from=...)` in `add_pagination` (required by `pypdf` 7+), and dispatch via Acumbamail SMTP (`smtp.acumbamail.com:587`) primary with EmailIT fallback and automatic per-PDF batching when combined attachments exceed 8 MB.
- **Regression test**: `src/test/matrimonial-shortlist-messages-ads.test.ts`.

### 2026-12-02 — Admin Verification "Member Member" Names & Single Source of Truth (`public.members`)
- **Symptom**: `https://khadayataonline.com/admin?tab=verification` (Pending Member Onboarding) showed `Member Member` in the first and last name display.
- **Root cause**:
  1. `supabase/functions/bulk-invite/index.ts` defaulted unnamed bulk invites to `first_name = "Member"` and hardcoded `last_name = "Member"`, and `ensureMemberRow` unconditionally overwrote existing `public.members` rows with those placeholder strings; `supabase/functions/invite-member/index.ts` also defaulted blank `last_name` to `"Member"`.
  2. `first_name_not_empty` / `last_name_not_empty` CHECK constraints forced `handle_new_user()` and invite functions to write fake placeholder strings (`'Pending'` / `'Verification'`, `'Member'` / `'Member'`) on non-onboarded rows.
  3. The Nov 29 backfill only repaired `matrimonial_profiles`-linked rows, while `VerificationDashboard.tsx` and `MembersTab.tsx` rendered `{m.first_name} {m.last_name}` raw, and `MatrimonialProfileDetail.tsx` read `user.user_metadata.first_name` instead of canonical `public.members`.
- **Guardrail**:
  - `public.members` (`first_name`, `last_name`) is the single source of truth for member names. Never persist `"Member"`, `"Pending"`, or `"Verification"` into `public.members` or `auth.users.raw_user_meta_data` (enforced via `supabase/functions/bulk-invite/name-utils.ts` and relaxed `onboarding_completed = false` CHECK constraints + updated `handle_new_user()` in `supabase/migrations/20261202000001_single_source_of_truth_member_names.sql`).
  - Never overwrite an existing non-placeholder `public.members` name on re-invite.
  - Format all member names in admin and member UI through `formatMemberName` / `cleanMemberNameParts` / `getMemberInitials` (`src/lib/member-name.ts`), displaying email or `"Pending Onboarding"` for unnamed pending accounts and opening edit dialogs with blank name inputs.
  - Self-hosted Supabase Postgres has `rolsuper = f` on `postgres` and `rolsuper = t` on `supabase_admin`; DDL migrations in `.github/workflows/deploy.yml` (such as `ALTER TABLE public.members` and `CREATE OR REPLACE FUNCTION public.handle_new_user()`) must connect as `supabase_admin`.
- **Regression tests**: `src/test/member-name.test.ts`, `src/test/verification-dashboard-names.test.tsx` (100% statement/branch/function/line coverage on `src/lib/member-name.ts` and `supabase/functions/bulk-invite/name-utils.ts`).

### 2026-12-02 — Missing Matrimonial PDF Fields, Raw Phone Formats & Stdlib Helper TDD
- **Symptom**: Monthly Matrimonial PDFs omitted 10 imported profile fields (`glasses`/Eyes, `driving`, `health_disclosure`, `citizenship`/Current Passport, `weight_kg`, `languages_spoken`, `first_language`, and `preferences` Partner Age Range, Partner Citizenship, Partner Education) and displayed phone/WhatsApp numbers without country codes.
- **Root causes**:
  1. All 10 fields were already stored in `public.matrimonial_profiles` (266/266 sheet profiles) and exported in `DATA_JSON_FILE`, but `scripts/generate_monthly_matrimonial_pdfs.py` (`build_category_pdf`) never rendered 9 of them and hid `citizenship` behind `visa_type` (`visa_type or visa_status or citizenship`).
  2. `contact_number` and `whatsapp_number` contain raw 10-digit local numbers, `00`-prefixed international numbers, domestic `0`-trunk numbers, and un-prefixed Indian parent numbers on NRI rows, and the PDF script printed them without country-code normalization.
- **Guardrail**: Keep pure formatting and phone-normalization logic in stdlib-only `scripts/matrimonial_pdf_helpers.py` (`build_profile_sections`, `format_phone_field`, `format_partner_age_range`), separate `Current Passport` from `Overseas Visa Status`, keep `Family & Partner Preferences` full-width below the 2-column photo table, preserve `0` counts, deduplicate `partner_preferences_summary` against `preferences.other_aspects`, and run `python3 -m unittest scripts/test_monthly_matrimonial_pdfs.py` from `src/test/matrimonial-shortlist-messages-ads.test.ts` on every CI run.
- **Regression tests**: `scripts/test_monthly_matrimonial_pdfs.py`, `src/test/matrimonial-shortlist-messages-ads.test.ts`.

### 2026-12-02 — Single Source of Truth for `members.dob` vs Partial `birth_year` / `birth_month`
- **Symptom**: `172` sheet-imported matrimonial members (`164` NRI + `8` India) stored fabricated `YYYY-01-01` values in `public.members.dob` when only `Year Born` had been provided in Google Sheets, falsely showing "January 1" as their Date of Birth across the portal and monthly PDFs.
- **Root cause**: `public.members` only had a full `date` column (`dob`), so partial year/month imports defaulted to `-01-01` and duplicated/improvised `computeAge` across UI and Python scripts.
- **Guardrail**: Keep `public.members` as the single source of truth with `dob` (nullable full `date`), additive `birth_year` (`smallint`), and `birth_month` (`smallint`), synced by trigger `trg_sync_member_birth_fields` (`supabase/migrations/20261203000001_member_birth_year_month_single_source_of_truth.sql`). Import full DOB only when provided, otherwise store `birth_year` (+ optional `birth_month`) with `dob = NULL`; render `Date of Birth` -> `Birth Month & Year` -> `Year of Birth` via `src/lib/member-dob.ts` and `scripts/matrimonial_pdf_helpers.py`; and require full `dob` during `Onboarding.tsx` and `ProfileCompletionInterstitial.tsx`.
- **Regression tests**: `src/test/member-dob.test.ts`, `src/test/member-photo-and-completion.test.tsx`, `scripts/test_monthly_matrimonial_pdfs.py`.


### 2026-12-02 — NRI Matrimonial Photo Mismatch (`The IMGUR URL` vs `Photo URL`)
- **Symptom**: NRI matrimonial profile pages and generated monthly PDFs showed another candidate's photo (e.g., Neev Shah `M-01-NEE-001` displayed Het Shah's snow photo, while NRI Het Shah `M-99-HET-001` displayed Shrey Kothari's photo).
- **Root cause**: The Nov 25, 2026 initial import from the NRI Matrimonial Google Sheet downloaded photos from column `The IMGUR URL` (which was scrambled/shifted across candidates on 24 of 166 rows) instead of the canonical `Photo URL` column matching each candidate's `Photo Upload for Record Keeping` Google Drive upload.
- **Guardrail**:
  - Always read `Photo URL` via keyed per-row records (`scripts/lib/nri-photo-repair-utils.mjs`), never positional indexing.
  - Skip any row with missing, non-direct (album/gallery), or duplicate `Photo URL` without falling back to `The IMGUR URL` or shifting subsequent rows.
  - Validate every downloaded image with `Content-Type: image/*` + magic-byte checks, protect candidate-uploaded photos via SHA-256 + timestamp comparison, and sync both `members.photo_url` and `matrimonial_profiles.photos[0]` non-destructively with `x-upsert` (zero `DELETE FROM`).
- **Regression test**: `src/test/repair-nri-matrimonial-photos.test.ts`.

### 2026-12-03 — Matrimonial Sheet-vs-Postgres Full Audit, Guardian Relink Overwrites, Dual Citizenship & PDF Formatting Bugs
- **Symptom**: Parent reported India Girls PDF listed mother `Jigisha Shah` instead of daughter `Nidhi Shah` (`KHD-INGLGLO-26-000156-9`). Full 274-row × all-column QA audit against live production Postgres and the `2026-12-03` PDFs uncovered additional parent-account overwrites (including 2 female profiles placed in Boys PDFs), 7 decimal heights corrupted 10x/100x (`1651`–`17526 cm`), cross-region `Member-ID` collision (`M-00-DHR-001`), 4 coverage-seed fake NRI rows, 4 NRI `Gujarat` states, truncated dual citizenships, `ProfileForm` wiping imported `preferences` keys, 13 NRI profiles showing Indian mobiles as `+1`/`+44`/`+61`, 3 Gujarati strings rendering as `IIII` tofu in ReportLab Helvetica, and 1 un-deduplicated duplicate profile (`M95`/`M96`).
- **Root causes**:
  1. **Source form entry mistakes (Cause A)**: Parents occasionally entered their own name or DOB into candidate fields on the Google Form (`Jigisha Shah -> Nidhi Shah` India R95, `rohit shah -> Viraj Shah` NRI R158, `Dhrumil Shah` DOB `1958 -> Year Born 1994` India R27).
  2. **Email-based `tmp_relink` parent overwrites (Cause B)**: `.github/workflows/verify-invite-matrimonial.yml` relinked `matrimonial_profiles.member_id` to any `public.members` row sharing `contact_email` without verifying matching identity/gender, replacing 7 candidates' names, genders, ages, and photos with their parents' member records (`Khevna -> Vipul`, `Maitree -> Tushar`, `Jeel -> TEJAS`, `Parth -> KETU`, `Rajvi -> Dr Nayana`, `Meet -> Shah Pratesh`, `Nirmit -> Girish`) and corrupting 2 self-accounts (`Nisha Nisha`, `Saloni Saloni`).
  3. **Import & UI schema gaps (Cause C)**: Decimal points were stripped on 7 India `Height in Cms` values; cross-region `M-00-DHR-001` collided across NRI/India; `ProfileForm.tsx` replaced `preferences` instead of merging `...prefs` and only supported a single citizenship string (`USA, Canada` and `Canada, India` had been truncated); ReportLab Helvetica rendered Gujarati Unicode as `IIII`; and `matrimonial_pdf_helpers.py` / `MatrimonialProfileDetail.tsx` defaulted impossible-NANP/UK/AU 10-digit Indian mobile numbers to `+1`/`+44`/`+61`.
- **Guardrails**:
  - **Guardian model (`guardian_member_id`)**: Never relink a matrimonial profile onto another member row when non-placeholder `first_name` or `gender` differs; link the parent via `matrimonial_profiles.guardian_member_id` (with matching RLS `UPDATE` policy and UI support in `Matrimonial.tsx` and `MatrimonialProfileDetail.tsx`) so parents keep their own member login while managing their child's distinct `public.members` profile.
  - **Dual & multiple citizenship**: Support multi-select and custom comma-separated citizenships everywhere via `src/lib/citizenship.ts` (`CITIZENSHIP_OPTIONS`, `parseCitizenships`, `formatCitizenships`) and `ProfileForm.tsx`, and never truncate multi-value citizenships in imports or PDFs.
  - **Preferences preservation**: Always spread existing `preferences` (`...prefs`) and preserve `partner_preferences_summary` when editing a profile in `ProfileForm.tsx`.
  - **PDF phone & Gujarati safety**: Detect impossible NANP (`N9X` + unassigned prefixes) / invalid UK (`8`/`9`) / invalid AU (`6`–`9`) 10-digit Indian mobile numbers as `+91` without misclassifying valid US/CA/UK/AU numbers, and transliterate Gujarati Unicode to Latin inside `scripts/matrimonial_pdf_helpers.py` so ReportLab never emits `IIII` tofu.
  - **Migration & verification**: Repaired all confirmed rows non-destructively in `supabase/migrations/20261204000001_repair_matrimonial_data_integrity_and_guardian_rls.sql` (zero `DELETE FROM` / `TRUNCATE`; duplicate `Rajkumar Shah` `M96` soft-archived via `is_deleted = true`).
- **Regression tests**: `src/test/citizenship.test.ts`, `src/test/matrimonial-profile-form-prefs.test.tsx`, `src/test/matrimonial-backfill-integrity.test.ts`, `scripts/test_monthly_matrimonial_pdfs.py`.

### 2026-12-03 — React Error #300 (`Rendered fewer hooks than expected`) on `/matrimonial/:id` (Sentry `7880547674`)
- **Symptom**: Visiting `/matrimonial/:id` while signed out (e.g., from a shared link or mobile browser without an active session) threw `Rendered fewer hooks than expected. This may be caused by an accidental early return statement.` (React error #300) when auth loading finished.
- **Root cause**: `src/pages/MatrimonialProfileDetail.tsx` called `useEffect(() => { setImgError(false); }, [resolvedPrimaryPhoto])` after the conditional early return `if (!authLoading && !user) return <Navigate to="/auth" replace />;`. On the initial render (`authLoading === true`), the hook executed; on the second render (`authLoading === false`, `user === null`), the early return skipped the hook. `.github/workflows/ci.yml` also did not run ESLint (`react-hooks/rules-of-hooks`).
- **Guardrails**:
  - Always invoke every React hook unconditionally before any early `return` statement, and gate unauthenticated data queries (`enabled: !!id && !!user`).
  - Enforce `eslint` (`react-hooks/rules-of-hooks`) across `src/App.tsx`, `src/pages`, `src/components`, `src/hooks`, `src/contexts`, and `src/lib` in `.github/workflows/ci.yml`.
- **Regression tests**: `src/test/matrimonial-profile-detail-hooks.test.tsx`, `e2e/public-routes.spec.ts`.

### 2026-12-10 — Signup duplicates and matrimonial delete-without-archive
- **Symptom**: A second signup for an existing email could be treated as a new account, because GoTrue sometimes returns no error and a user with an empty `identities` array. `members.email` and `matrimonial_profiles.contact_email` did not reject a second live profile. Members could not remove their own matrimonial profile; moderation only set `is_deleted`.
- **Root cause**: `AuthContext.signUp` treated any error-free `signUp` response as success and sent another verification email. There was no archive table and no owner delete path. Client `DELETE` on `matrimonial_profiles` stays limited to Global Admin and Data Steward.
- **Guardrail**: Normalize the signup email, treat “already registered” and an empty `identities` array as a duplicate, and do not send another verification email. Keep `on_auth_user_created` attached to `auth.users` so signup inserts the member row. One normalized email has one member row and at most one live matrimonial profile. An owner delete runs only inside `archive_and_delete_own_matrimonial_profile`, which inserts `matrimonial_profiles_archive` and then deletes the live row in the same transaction. Do not add a client `DELETE` policy for members. Monthly PDF export must also drop `is_deleted`, `deleted_at`, and any id present in `matrimonial_profiles_archive`.
- **Regression tests**: `src/test/signup-uniqueness.test.ts`, `src/test/matrimonial-profile-archive.test.ts`, `src/test/matrimonial-archive-delete.db.test.ts`, `e2e/account-signup-login.spec.ts`, `e2e/matrimonial-profile-archive.spec.ts`, `scripts/test_monthly_matrimonial_pdfs.py`.

### 2026-12-10 — Global Admin masquerade
- **Symptom / Requirement**: A Global Admin needs to act as another user, save changes as that user, and switch back to the admin session.
- **Root cause**: Every authorization check follows the Supabase session (`auth.uid()`, RLS, `useRoles`, `audits.actor_user_id`). A magic-link session for the target is indistinguishable from that person's own login, so the target's JWT can do anything that person can do. A stash kept only in `sessionStorage` would leave other tabs logged in as the target with no switch-back control, because the auth client already stores its session in `localStorage`.
- **Guardrail**: Start masquerade only from `supabase/functions/masquerade` after `has_role(auth.uid(), 'Global Admin')`. Refuse the caller and any Global Admin target so a masquerade session cannot start another one. Do not send the magic link. Record the real admin in `masquerade_sessions` (service role writes only). Keep the admin refresh token in `localStorage` under `khadayata_masquerade_admin_session` and never log it. Switch-back calls `setSession` before clearing the stash. Sign-out discards the stash and does not restore the admin. A lost stash is not auto-restored; the next Global Admin sign-in calls `abandon` to close open audit rows. While masquerading, row changes stay attributed to the target user.
- **Regression tests**: `src/test/masquerade.test.ts` (100% on `src/lib/masquerade.ts`), `src/test/masquerade-policy.test.ts` (100% on `supabase/functions/masquerade/policy.ts`), `src/test/masquerade-ui.test.tsx`, `src/test/masquerade-layout.test.tsx`, `src/test/edge-functions-contracts.test.ts`, `src/test/rls-invariants.test.ts`, `e2e/masquerade.spec.ts`.
- **Follow-up (same day)**: `onAuthStateChange` can emit a session object with no `user` (`PASSWORD_RECOVERY` tests pass `{}`). Read `next?.user?.id`, not `next?.user.id`. supabase-js puts a non-2xx function body on `FunctionsHttpError.context` (a `Response`), so the dialog must parse that JSON or it only shows "Edge Function returned a non-2xx status code". Local edge runtime registers functions from `SUPABASE_INTERNAL_FUNCTIONS_CONFIG` baked into the container; adding a folder and `config.toml` entry does not serve it until that container is recreated. E2E must look up `members.user_id` by the fixture email. `scripts/seed-e2e-role-users.mjs` does not reuse the cafe UUIDs in the SQL seed. The live operator also signs in as `roshan@cogdina.com`. That account is a real member and needs its own Global Admin `role_assignments` row. The seeded `roshan@khadayataonline.com` role does not cover it. An imported matrimonial profile is already that person's profile: they can update and delete it with no vouch. A vouch is required only when creating a profile that does not exist yet. Do not show the L1 wall while the own-profile query is still loading or has failed.

### 2026-12-10 — Matrimonial manage hid Edit, preferences, and Delete
- **Symptom**: `/matrimonial/manage` stayed on the browse view. Edit Profile, Partner preferences, and Delete my matrimonial profile never appeared for an account that already had an imported profile.
- **Root cause**: The own-profile lookup put `contact_email.ilike.user@example.com` inside a PostgREST `or` filter. `or` splits unquoted values on `.`, so every real email made the request fail. The page then treated the member as having no profile.
- **Guardrail**: Keep member and guardian ids in the `or` filter. Match `contact_email` with a separate `.ilike()` call (`ownMatrimonialProfileFilters`). Open `/matrimonial/manage` on My Profile, with Edit Profile, Partner preferences, and archive-then-delete visible there. Do not relink an imported profile onto a different member row.
- **Regression test**: `src/test/matrimonial-profile-archive.test.ts` at 100% on `src/lib/matrimonial-profile-archive.ts`, enforced in CI. `src/test/matrimonial-profile-form-prefs.test.tsx` opens the partner-preferences step and saves it.

### 2026-12-10 — Matrimonial edit form left saved values blank
- **Symptom**: Edit Profile opened with empty selects and missing imported columns, so a sheet profile looked unsaved.
- **Root cause**: Selects only listed the built-in options, so a stored value such as `Masters`, `Veg`, or `Normal` had no matching item and the control rendered blank. Columns such as WhatsApp, languages, health, and partner age text were not fields on the form. Partner number fields also substituted 21/35/150/185 when the saved profile used a written age range.
- **Guardrail**: `matrimonialFormDraft` fills every editable field from the saved row, including values outside the option lists, and leaves a blank blank. Create defaults apply only when there is no profile. Saving an unchanged citizenship or location list keeps the original array.
- **Regression test**: `src/test/matrimonial-form-draft.test.ts` at 100% on `src/lib/matrimonial-form-draft.ts`. `src/test/matrimonial-profile-form-prefs.test.tsx` asserts every field on all five steps.

### 2026-12-14 — 5-Pillar Harness Chain & 100% Coverage Gate
- **Symptom / Requirement**: Coverage thresholds in `vitest.config.ts` only gated `src/lib/**` and 5 individual files, leaving Server functions & BFF, Routes & pages, UI components, Database & RLS policies, and Security without a unified harness runner or strict 100% coverage gate.
- **Guardrail**: Added `scripts/verify-harness.mjs` (`npm run verify:harness`), `npm run test:security`, and `npm run test:coverage:100` (`COVERAGE_STRICT_100=1` in `vitest.config.ts`), wired into `.github/workflows/ci.yml` and `AGENTS.md` Section 9. Closed statement/line/function gaps on `supabase/functions/send-email/templates.ts` (100% stmts/funcs/lines) and `src/lib/admin-utils.ts`.
- **Regression tests**: `src/test/email-templates.test.ts`, `src/test/admin-utils-coverage.test.ts`, `scripts/verify-harness.mjs`.

### 2026-12-14 — Zero Signups Since Dec 2 (`REVOKE ALL` Revoked `supabase_auth_admin` on `handle_new_user()`)
- **Symptom**: No new members were able to sign up on production after Dec 2–3, 2026.
- **Root cause**: Migrations `20261202000001_single_source_of_truth_member_names.sql` and `20261210000001_archive_and_delete_own_matrimonial_profile.sql` ran `REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC` without re-granting `EXECUTE` to `supabase_auth_admin` (GoTrue's non-superuser DB role). Because `on_auth_user_created` fires `AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_user()`, GoTrue failed every new signup with `permission denied for function handle_new_user`.
- **Guardrail**: Whenever a migration recreates or revokes `PUBLIC` on `public.handle_new_user()`, always run `GRANT EXECUTE ON FUNCTION public.handle_new_user() TO supabase_auth_admin;` (while keeping `anon` and `authenticated` revoked). Fixed in `supabase/migrations/20261214000001_grant_handle_new_user_to_supabase_auth_admin.sql` and wired into `.github/workflows/deploy.yml`.
- **Regression test**: `src/test/local-db/auth-signup-trigger.test.ts`.







### 2026-12-14 — Admin Masquerade Left User on `/admin?tab=members` Showing Access Denied
- **Symptom**: When a Global Admin chose "Act as this member" from `/admin?tab=members`, the session switched to the target member while remaining on `/admin?tab=members`, showing "Access Denied (Your current roles: None)" instead of the member's dashboard.
- **Root cause**: `Admin.tsx` passed `startMasquerade` directly to `MembersTab` without navigating to `/dashboard` on success, and its `!isAnyAdmin || !canAccessAdmin(userRoles)` guard always rendered the Access Denied view even when `masquerade.active` was true.
- **Guardrail**: Navigate to `/dashboard` (`replace: true`) immediately after `startMasquerade` succeeds in `Admin.tsx`, and redirect any non-admin user (`!isAnyAdmin || !canAccessAdmin(userRoles)`) on `/admin` directly to `/dashboard` instead of rendering Access Denied.
- **Regression test**: `src/test/admin-masquerade-redirect.test.tsx`.

## 2026-12-16 — Join form First/Last Name, Verification tab dates, and Emailit `Permission denied: full`
- **Root cause**:
  1. The Join (`Auth.tsx`) signup form only collected Email and Password, so `handle_new_user()` created `members` rows with empty names that displayed as `Pending Onboarding` until `/onboarding` was completed.
  2. `VerificationDashboard.tsx` did not select `created_at` or query `get_member_last_sign_in` for pending onboarding members.
  3. Emailit `POST /v2/email-verifications` returned `403 ForbiddenError ("Permission denied: full")` because the configured `EMAILIT_API_KEY` had Sending-Only scope rather than Full Access scope.
- **Guardrail / fix**:
  1. Added required First Name and Last Name inputs to the Join form in `src/pages/Auth.tsx` and passed `{ first_name, last_name }` in `supabase.auth.signUp({ options: { data } })` via `AuthContext.signUp`, which `handle_new_user()` already persists into `public.members`.
  2. Added `created_at` (`Joined <dd MMM yyyy>`) and Global Admin `get_member_last_sign_in` (`Last sign-in: <formatted>`) to `VerificationDashboard.tsx`.
  3. Documented that `EMAILIT_API_KEY` must be a Full Access key in Emailit for `/v2/email-verifications` to succeed (otherwise `provider.ts` falls back to DNS MX + Acumbamail).
- **Regression tests**: `src/test/join-names-verification-dates.test.tsx`, `src/test/password-reset-flow.test.tsx`, `src/test/pages/pass16-auth-flows.test.tsx`, `e2e/account-signup-login.spec.ts`, `e2e/auth-recovery.spec.ts`.

## 2026-12-19 — Join Free button opened Sign In mode instead of Sign Up
- **Root cause**: Every `Join Free` / `Join Community` / `Register Free` CTA in `PublicLayout.tsx` and `Index.tsx` linked to `/auth`, and `src/pages/Auth.tsx` defaulted `isSignUp` to `false`, so clicking `Join Free` opened the Sign In form without the First Name / Last Name inputs.
- **Guardrail / fix**: Initialize and sync `isSignUp` in `src/pages/Auth.tsx` from `?mode=signup`, and link all Join / Register CTAs in `PublicLayout.tsx` and `Index.tsx` to `/auth?mode=signup`.
- **Regression tests**: `src/test/join-names-verification-dates.test.tsx`, `src/test/navigation-integrity.test.ts`.

## 2026-12-25 — Sentry structured logging, PII scrubbing, and `@sentry/agent-plugin` on Node 25
- **Context / gotcha**:
  1. `npx @sentry/agent-plugin install` updated/verified Cursor's local Sentry plugin, but failed on Claude Code under Node.js v25.8.2 (`TypeError: Cannot read properties of undefined (reading 'prototype')` inside `@anthropic-ai/claude-code/cli.js`).
  2. `@sentry/react` (`^11.17.0`) was already initialized in `src/instrument.ts` with `enableLogs: true`, so logging enhancements must extend that single `Sentry.init` call instead of initializing a second time.
- **Guardrail / fix**:
  1. Added `src/lib/sentry-logging.ts` (`appLogger`, `setSentryUser`, `beforeSendLog`, `scrubLogAttributes`, `extractSafeErrorAttributes`) to enforce `khadayata.<domain>.<field>` naming, drop `debug`/`trace` logs in production, omit `null`/`undefined` attributes, keep `sendDefaultPii: false`, and redact sensitive keys (preserving safe metadata suffixes like `*_status` and `*_required`).
  2. Wired `consoleLoggingIntegration({ levels: ["warn", "error"] })` and `beforeSendLog` in `src/instrument.ts`, and added live examples in `src/contexts/AuthContext.tsx`, `src/lib/error-utils.ts`, and `src/components/ErrorBoundary.tsx` (plus `docs/sentry-logging.md`).
  3. In Vitest, ESM module namespaces cannot be spied on with `vi.spyOn(Sentry, "setUser")`; use `vi.hoisted` + `vi.mock("@sentry/react", importOriginal)` when mocking top-level Sentry exports.
- **Regression test**: `src/test/sentry-logging.test.ts` (100% statement/branch/function/line coverage on `src/lib/sentry-logging.ts` and `src/lib/error-utils.ts`).
