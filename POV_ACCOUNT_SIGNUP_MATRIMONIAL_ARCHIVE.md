# POV — Account signup, unique email, and matrimonial archive-then-delete

## Date: 2026-12-10

## Summary

A person can create one account per email and sign in with that password. A second signup for the same email, including a case-only change, is rejected. A signed-in user can remove the matrimonial profile tied to that email. The live row is copied into `matrimonial_profiles_archive` and then deleted, so it no longer appears on the site.

## Acceptance criteria

1. Create an account on `/auth` and sign in with the same email and password.
2. A second signup for that email stays on the create-account form and shows “An account with this email already exists. Sign in instead.” Exactly one auth user and one member row exist for that email.
3. At most one live matrimonial profile exists for a normalized contact email or member email. Existing duplicate rows are not deleted or merged.
4. The owner deletes the profile from My Profile. The archive row is written first, the live row is removed, and the name is gone from `/matrimonial`, `/matrimonial/manage`, and the monthly matrimonial PDFs.

## What was wrong

- `signUp` treated a GoTrue response with no error as a new account. When the address already existed, GoTrue can return a user whose `identities` array is empty. The UI then showed “Check your email.”
- `members.email` and `matrimonial_profiles.contact_email` had no uniqueness rule.
- The only delete control was moderation, and it set `is_deleted` on the live row. There was no archive table, and a member could not remove the profile tied to their email.

## Fix

- `src/lib/signup-uniqueness.ts` normalizes the email and classifies duplicate signups. `AuthContext.signUp` returns the duplicate message and does not call `send-reset-email`.
- Migration `supabase/migrations/20261210000001_archive_and_delete_own_matrimonial_profile.sql` adds `members.email`, rejects a second member email and a second live profile, and adds `archive_and_delete_own_matrimonial_profile`. That function checks the email tie, inserts the archive snapshot, then deletes the live row. Archive RLS denies all client access. The migration does not delete existing profiles.
- My Profile shows “Delete my matrimonial profile” only when the profile is tied to the session email, then calls that function.
- The monthly PDF workflow omits soft-deleted rows and any live row whose id is in `matrimonial_profiles_archive`. The generator applies the same filter before it builds the four PDFs. A profile removed by archive-then-delete is no longer in `matrimonial_profiles`, so it is not exported.

## Files

- `src/lib/signup-uniqueness.ts`
- `src/lib/matrimonial-profile-archive.ts`
- `src/contexts/AuthContext.tsx`
- `src/pages/Auth.tsx`
- `src/pages/Matrimonial.tsx`
- `supabase/migrations/20261210000001_archive_and_delete_own_matrimonial_profile.sql`
- `e2e/account-signup-login.spec.ts`
- `e2e/matrimonial-profile-archive.spec.ts`
- `src/test/signup-uniqueness.test.ts`
- `src/test/matrimonial-profile-archive.test.ts`
- `src/test/matrimonial-archive-delete.db.test.ts`
- `scripts/matrimonial_pdf_helpers.py`
- `scripts/generate_monthly_matrimonial_pdfs.py`
- `.github/workflows/monthly-matrimonial-pdfs.yml`
- `scripts/test_monthly_matrimonial_pdfs.py`

## Verification

Passed:

- `npm run typecheck`
- `npm run build`
- `npx vitest run src/test/signup-uniqueness.test.ts src/test/matrimonial-profile-archive.test.ts src/test/matrimonial-archive-delete.db.test.ts --coverage.enabled`
- Statement coverage on `src/lib/signup-uniqueness.ts` and `src/lib/matrimonial-profile-archive.ts`: 100% (44/44). Branch, function, and line coverage on those two files were also 100%.
- The local database test confirmed a second member email is rejected, a second live profile with the same contact email is rejected, a stranger and `anon` cannot archive the profile, and the owner’s call leaves one archive row and zero live rows.

Passed after local Supabase on port 54331 was up:

- `python3 -m unittest scripts/test_monthly_matrimonial_pdfs.py` — 8 passed. A rolled-back check on the local database confirmed an archived profile and a soft-deleted profile are both left out of the monthly export query.
- `npx playwright test e2e/account-signup-login.spec.ts e2e/matrimonial-profile-archive.spec.ts` — 2 passed.
- The Docker database was missing `on_auth_user_created`. The migration now creates that trigger so signup inserts the member row. It was applied to `supabase_db_khadayata-local`.

## Remaining risk

Historical rows that already share a contact email are unchanged. New inserts and email changes that would add another live profile are rejected.
