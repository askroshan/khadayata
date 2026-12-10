---
name: khadayata-delivery-guardrails
description: Non-negotiable product, engineering, testing, and continuous-learning checklist for KhadayataOnline. Use on every feature, bug fix, or refactor in this repository.
---

# KhadayataOnline Delivery Guardrails

## Before Writing Code
1. Read the governing spec (`USER_STORIES.md`, `POV_*.md`, or `todo-*.md`) and `docs/learnings.md`.
2. Identify every UI gate and its matching **server-side** RLS policy, `BEFORE` trigger, or `SECURITY DEFINER` check.
3. Write a failing Vitest test (red) reproducing the bug or asserting the acceptance criteria.

## Implementation Rules
- **No fake/test data in production migrations.**
- **Never delete any database record without explicit user permission (non-negotiable)**: always confirm with the user before running or shipping any `DELETE FROM` / `TRUNCATE` / destructive `DROP` against a database table.
- **Supabase functions**: always destructure `{ data, error }` from `supabase.functions.invoke(...)`.
- **Photos/media**: reuse `AvatarUpload`, render `photo_url` with initials fallback, prioritize photo-bearing profiles in homepage showcases (`categorizeLatestMatrimonialProfiles`), preserve `photo_url` on member merges, and keep `scripts/verify-nowsod.mjs` asserting zero broken `<img>` elements (`naturalWidth > 0`).
- **No placeholder-name leakage**: filter `isPlaceholderMemberName` (`@/lib/test-members`) on public rosters/cards, and keep `scripts/verify-nowsod.mjs` asserting zero `"Member Member"` / `"Pending Verification"` text.
- **Member merge/relink SQL**: preserve non-placeholder `first_name`, `last_name`, and `chapter_id` before deleting duplicate rows, execute generated backfill SQL before deleting temp files, and assert zero placeholder names post-relink.
- **No emojis** in UI copy or agent responses.
- **Global Admin masquerade**: only `has_role(auth.uid(), 'Global Admin')` inside `supabase/functions/masquerade` may start it. Never spoof `user.id` in the client. Never target another Global Admin. `generateLink` must not send email. Audit rows go in `masquerade_sessions` and clients cannot write that table. Keep the switch-back session in `localStorage` (the auth session is already shared across tabs). Sign-out discards that stash. Banner copy and the offer live behind `src/lib/masquerade.ts` and `supabase/functions/masquerade/policy.ts`, both gated at 100% coverage. Read `session?.user?.id` in the auth listener. Parse non-2xx function JSON from `FunctionsHttpError.context`. Local edge functions are registered in the container env, not by dropping a folder in. E2E targets the live `members.user_id` for the fixture email.

## Before Finishing (Non-Negotiable)
1. Run `npm run typecheck`.
2. Run `npm run build`.
3. Run `npx vitest run` (and targeted suites for live DB / edge runtime).
4. Add or update Playwright E2E specs in `e2e/` for any new or modified user flow and run `npx playwright test <spec>`.
5. Append any new root cause, gotcha, or user correction to `docs/learnings.md`.
