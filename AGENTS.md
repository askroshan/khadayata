# AGENTS.md — KhadayataOnline Build Rules

Working rules for any AI agent or developer contributing to this repository.
The product is a membership platform for the worldwide Khadayata community:
chapters, events, directory, matrimonial, finance, heritage, and role-gated
administration. Non-negotiable priorities, in order: **data safety, role
authorization correctness, then features**.

---

## 1. Source of truth documents

Read these before working in an area — they define intended behavior:

| Document | Scope |
|---|---|
| `USER_STORIES.md` | Admin panel acceptance criteria (US-001…) |
| `todo-*.md` (one per role) | What each role must be able to do |
| `POV_*.md` | Verification flows, bulk invites, chapter navigation, notifications |
| `docs/dbschema.md` | Database schema reference |
| `docs/seed-data.md` | Master/taxonomy data and test accounts |
| `docs/migration.md`, `docs/api.md` | Migration and API conventions |

If code and a source document disagree, flag the discrepancy to the user
before changing either side.

## 2. Roles and authorization model

Ten roles: Global Admin, Chapter Admin, Data Steward, Directory Manager,
Event Manager, Finance Admin, Global Publisher, Publisher, Moderator,
regular member (plus unverified members).

- Frontend role state: `src/hooks/useRoles.ts`; permission map:
  `usePermissions()`; tab access: `canAccessTab()` in `src/lib/admin-utils.ts`.
- **Every UI gate must have a matching server-side enforcement.** UI hiding is
  UX, not security. For any mutation, name the RLS policy or SECURITY DEFINER
  check that blocks an unauthorized caller, or do not ship the feature.
- Privilege columns (verification levels, verified/suspended/blocked flags,
  content status) are protected by BEFORE triggers
  (`add_privileged_column_guards_20260915.sql`). If you add a new privilege
  column to any table, add it to the relevant guard trigger in the same
  migration that adds the column.
- Chapter-scoped roles: a Chapter Admin's powers must be limited to their own
  chapter at the **database** layer. New policies must include the chapter
  predicate, not rely on UI filtering.
- Global Admin masquerade swaps the Supabase session so `auth.uid()` is the
  target user, and stores the admin session in `localStorage` so switch-back
  works in every tab. It is never a client-only user id override. The
  `masquerade` edge function allows it only after `has_role(auth.uid(),
  'Global Admin')`, refuses another Global Admin, and writes
  `masquerade_sessions` with the service role. Browser policies cannot insert,
  update, or delete those rows. Sign-out discards the stashed admin session
  instead of restoring it.

## 3. Database (Supabase)

### 3.1 No fake data in production

- **Never seed fake user accounts, demo content, or test members into the
  production database.** This includes test auth users (e.g.
  `@khadayataonline.com`, `@test.local`), demo events/news/businesses,
  fake emergency contacts, and sample matrimonial/scholarship/mentorship
  entries.
- Migrations that create test accounts or demo content for development
  must be clearly marked as non-production and must NOT be applied to the
  live database. Test data belongs in local development environments only.
- If a migration needs reference/master data (geography, chapters, roles,
  funds, platform settings), that is legitimate production seed data and
  is exempt — but it must never include individual user accounts or
  member-specific content.
- The `local-install/` directory contains a snapshot for local development
  only. Never apply it to production.

### 3.2 Schema and migrations

- Schema changes only through versioned migrations in
  `supabase/migrations/` (apply via the Supabase MCP tools, never the CLI).
- Every table: RLS enabled, four separate policies (SELECT/INSERT/UPDATE/DELETE),
  scoped `TO authenticated` unless genuinely public.
- Never DROP/DELETE columns, rename tables, or change column types destructively.
- **Never delete database records without explicit user permission (non-negotiable).** Never execute `DELETE FROM`, `TRUNCATE`, or destructive `DROP` against any database table (production or local) in migrations, workflows, or scripts without first asking the user and receiving explicit approval. Prefer non-destructive updates or soft-delete columns (`deleted_at` / `is_deleted`).
- `has_role(uuid, text)` is the canonical role check. New SECURITY DEFINER
  functions must: set `search_path`, include an internal authorization check,
  and REVOKE EXECUTE from PUBLIC/anon (Postgres grants EXECUTE to PUBLIC by
  default — revoking only `anon` is not enough, see migration
  `audit_fixes_revoke_public_execute_20260915.sql`).
- Taxonomy tables (`countries`, `states`, `cities`, `chapters`, `roles`,
  `funds`) are master data. Seeding changes go in migrations, are idempotent
  (`WHERE NOT EXISTS`), and must keep `chapters.country_id/state_id/city_id`
  complete — location filters and chapter pages depend on it.
- **Ontology, Single Source of Truth, and De-duplication**:
  - Always normalize categorical fields to canonical ontology values (`Male`/
    `Female`, `Never Married`/`Divorced`/`Widowed`, `Vegetarian`/`Jain`/
    `Eggetarian`/`Non-Vegetarian`, `PhD`/`Masters`/`Bachelors`/`Diploma`,
    canonical country/chapter master records) — never mix casing or snake_case.
  - Maintain a **single source of truth** with zero cross-table duplication
    (e.g., member social links live canonically in `members.social_links` JSONB
    and are read from there by directory, profile, and matrimonial pages).
  - **Person uniqueness & de-duplication**: Never assume `(first_name,
    last_name, dob)` uniquely identifies a person — two real community members
    can share the same name and date of birth. Person identity and uniqueness
    are anchored on `members.user_id` and the permanent, checksum-verified
    **Khadayata One ID (`members.global_id`, `KHD-XXXXXXX-YY-NNNNNN-C`)**,
    which is immutable for life even across chapter transfers.

## 4. Edge functions

- Directory: `supabase/functions/<slug>/index.ts`; every function must have a
  `[functions.<slug>]` table in `supabase/config.toml` with `verify_jwt` set
  (`false` only for genuinely public: password-reset, sitemap).
- Every response, including OPTIONS preflight and error paths, must include
  the standard CORS headers (see existing functions).
- Functions holding service-role power (send-email, delete-user, invite-*)
  must validate the caller's JWT/role server-side before acting.

### Email templates (supabase/functions/send-email/templates.ts)

- All email HTML is built in `templates.ts`, which is intentionally Deno-free
  so the Vitest suite (`src/test/email-templates.test.ts`) can import it
  directly. Never add `Deno.*`, `fetch`, or env reads to that file.
- Escaping model: paragraph/alert helpers escape every string they receive;
  trusted template markup (`<strong>`, `<br/>`, our own links) may only enter
  through `{ raw: ... }` segments, and raw segments must never contain
  interpolated variables. Build dynamic values as
  `["text ", vars.x, " more"]` — never by concatenating a variable into a raw
  segment.
- Adding/renaming a template: update the `EmailTemplate` union, add the slug
  to `ALL_TEMPLATES` in `src/test/email-templates.test.ts`, and give the
  template a recipient greeting (`Hi <name>`) unless genuinely inapplicable
  (e.g. obituary notices use "Dear <name>").
- Recipient greeting names must go through `pickInviteeName` (member row
  first, auth `user_metadata` fallback, stub names never shown). Do not
  hand-roll "Pending Verification" checks — that is how the
  emails-greeted-everyone-"Member" bug happened.
- Regression suite `src/test/email-templates.test.ts` must stay green: it
  asserts no escaped-own-markup, no double-escaped entities, hostile
  variables stay escaped, and every template greets the recipient.

## 5. Testing (TDD)

- Tests live in `src/test/` (Vitest). Run: `npx vitest run`.
- **Red → green**: for every bug fix, first add a failing test that reproduces
  the bug, then fix, then re-run. For every new feature, write the acceptance
  test before the implementation.
- Existing suites to keep green: authorization, role-assignment, admin
  navigation, navigation-integrity, rls-invariants, chapter-nav-utils,
  file-validation, bulk-invite, family-invitations, notification-utils,
  role-tab-matrix, permissions-matrix, route-guards.
- `navigation-integrity.test.ts` statically asserts every internal link target
  resolves to a route in `App.tsx`. When adding a route, add it to
  `ROUTE_PATTERNS` in that test in the same change.
- `rls-invariants.test.ts` runs against the live database; it must pass after
  any migration. If a migration intentionally changes an invariant, update the
  test in the same PR with a justification note.
- `role-tab-matrix.test.ts` asserts every role x tab access combination. When
  adding a new admin tab or changing a role's tab access, update
  `EXPECTED_ACCESS` in that test in the same change.
- `permissions-matrix.test.ts` asserts every permission x role combination for
  `usePermissions()`. When adding a permission, update `EXPECTED` in that test.
- `route-guards.test.ts` asserts every route has the correct auth guard. When
  adding a route, add it to the `ROUTES` array with the correct category.
- **Never re-implement authorization logic in tests.** Always import
  `canEditMember`, `canAccessTab`, `getAdminShortcuts` from
  `@/lib/admin-utils`. Parallel implementations drift and hide real bugs.

## 6. Frontend conventions

- React + TypeScript + Vite; shadcn/ui components in `src/components/ui/`;
  Tailwind tokens only (no raw hex in pages); `PublicLayout` for public pages,
  `AppLayout`/`ChapterLayout` for signed-in pages; every page sets `SEOMeta`.
- Routes: public listing and role-gated management are separate paths
  (e.g. `/events` vs `/events/manage`). Do not stack unrelated edit states on
  one screen; use dialogs/drawers for secondary actions.
- No emojis in UI copy or agent responses. Plain-language summaries for the
  user; code comments only for non-obvious constraints.
- **Responsive design**:
  - Mobile-first: every page must be usable on a 375px viewport; test layouts
    at 375px, 768px, 1024px, and 1280px widths using Tailwind breakpoints
    (`sm:`, `md:`, `lg:`, `xl:`).
  - Collapse navigation to a hamburger/sheet on mobile; never let nav links
    overflow horizontally.
  - Minimum 44x44px touch targets for interactive elements; set explicit image
    `width`/`height` or `aspect-ratio` to prevent layout shift (CLS), and use
    WebP for generated images.
- **WCAG 2.2 AA compliance**:
  - Maintain >= 4.5:1 contrast for body text (3:1 for large text/UI controls),
    including hover/active transition states.
  - Visible focus indicators (`focus-visible:ring`); never remove outlines
    without a replacement. Full keyboard navigation with no keyboard traps.
  - Semantic HTML (`<nav>`, `<main>`, `<section>`, `<article>`, `<button>`,
    `<a>`; avoid `<div onClick>`), strict heading hierarchy (no skipped levels),
    descriptive `alt` text (`alt=""` for decorative images), associated
    `<label>`/`aria-label` on inputs, `aria-describedby` + `role="alert"` on
    form errors, a "Skip to main content" link, `lang` on `<html>`, and
    `prefers-reduced-motion` support.

## 7. Workflow for any change

1. Locate the governing user story / role doc; restate the acceptance
   criteria.
2. Write the failing test (red).
3. Implement the smallest correct change (green), matching neighboring code
   style.
4. If the change touches the DB, run the security advisors afterward and fix
   new findings in the same change.
5. `npm run build` + full `npx vitest run` must pass before finishing.
6. Report honestly: what was verified, what could not be verified, and any
   remaining risk. Never mark failing checks as green.

## 8. Agent harness notes

- Playwright/browser automation is not available in the build sandbox;
  end-to-end click-path checks are done statically (the navigation-integrity
  suite) plus live-DB behavior tests. When a browser environment is available,
  add Playwright specs under `e2e/` mirroring the role matrices in
  `todo-*.md` (login per role → per-tab access → mutation attempt → expect
  success/failure).
- The Supabase MCP connection runs as a superuser: `SET ROLE`/RLS simulation
  through it is NOT reliable for verifying policies. Verify RLS behaviorally
  via the anon/authenticated REST clients (as `rls-invariants.test.ts` does),
  and verify trigger logic by checking trigger existence plus function
  compilation errors.

## 9. Non-negotiable continuous learning & guardrails

- **Continuous learning log (`docs/learnings.md`)**: Every bug fix, user
  correction, failed assumption, or production/local-infra gotcha MUST add a
  short entry to `docs/learnings.md` (date, root cause, guardrail/rule, and
  regression test path) before the task is considered complete.
- **Definition of done (enforced)**: Every new feature or bug fix must pass:
  1. `npm run typecheck` (`tsc --noEmit`)
  2. `npm run build`
  3. `npx vitest run` (with a failing-then-passing regression test for bugs)
  4. **5-pillar harness chain**: `npm run verify:harness` (and `npm run test:coverage:100` for 100% V8 coverage enforcement) covering:
     - Server functions & BFF (`supabase/functions/*`)
     - Routes & pages (`src/pages/*`, `navigation-integrity`, `route-guards`, `role-tab-matrix`)
     - UI components (`src/components/*`)
     - Database & RLS policies (`npm run test:db`, `rls-invariants.test.ts`)
     - Security (`npm run test:security`)
  5. **Mandatory local E2E pre-deployment guardrail**: Before pushing or merging
     to `main` (triggering production deploy), run `npm run verify:harness`
     (which executes local Playwright E2E `e2e/account-signup-login.spec.ts`
     and `e2e/role-authenticated.spec.ts` against local GoTrue/Postgres) plus
     any relevant E2E spec in `e2e/` for modified UI flows. Never deploy without
     a passing local E2E run first.
  6. **No-WSOD live render + visual check**: Before signing off or asking the
     user to test on localhost, run `npm run verify:nowsod` (headless Chromium
     asserting visible body text, zero `console.error`/`pageerror`, and
     screenshots in `.tmp/nowsod/` for visual inspection).
  7. **Pre-signoff code review**: Review the `git diff` (or delegate to the
     `code-reviewer` subagent) for duplicate imports, design patterns, RLS/auth
     correctness, and best practices before signing off.
- **Workspace skills (`.gemini/skills/`)**: Read relevant workspace skills
  before working in their domain, and update them whenever architecture,
  security, or testing patterns evolve.
- **CI gate**: `.github/workflows/ci.yml` enforces typecheck, build, and
  tests on every push and pull request; never bypass or weaken CI checks.
