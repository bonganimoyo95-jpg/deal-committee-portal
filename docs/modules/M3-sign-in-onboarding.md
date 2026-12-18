# M3: Sign-in and onboarding

## Purpose
Take a person from "I've been invited" to "I can see the pipeline", with every step explicit: sign in, complete a profile, wait for approval, then get in. Access is granted by the database, not the page, so this module controls what people experience, not what they are allowed to see.

## Location
- `assets/app.js`: `viewSignIn`, `viewProfile`, `viewMessage`, `route`
- `supabase/migrations/0001_schema.sql`: `handle_new_user` trigger, `members_guard` trigger, `members` table

## Flow

| Step | Condition | Screen |
|---|---|---|
| 1. Not signed in | No session | Sign-in page: email link, optional Google button |
| 2. Signed in, not invited | No `members` row | "Not invited" message |
| 3. Suspended | `status = suspended` | "Access suspended" message |
| 4. Profile incomplete | `profile_completed_at` empty | Profile form (with banner) |
| 5. Profile complete, pending | `status = pending` | "Awaiting approval" message |
| 6. Approved | `status = approved` | Pipeline (or the page in the URL hash) |

Routing is based on the database state every time the page loads or the sign-in state changes, so a returning person lands on the right screen.

## Sign-in options
- **Email link (default):** the person enters their email, receives a link, and returns to the portal signed in. The link returns to the same page address.
- **Google (optional):** requires the Google provider to be enabled in Supabase. Until it is, the button shows an error message. Google sign-in is still subject to the invite list, because the same database trigger applies.

## Rules
1. **Invite first.** An account can only be created if the email is on the invite list (`handle_new_user` raises an error otherwise). The sign-in page shows a generic message: "Could not send the link. Check that this email has been invited."
2. **Members can't approve themselves.** The `members_guard` trigger stops anyone except an admin from changing their own `status`, `is_admin` flag or `email`.
3. **Profile is required before approval.** Required fields: full name, role or title, hours per week, capital range, and at least one industry. Optional: organisation, skills, guarantee comfort, bio.
4. **Re-sign-in is safe.** Signing in again returns the person to the screen matching their state. Nobody is put on a blank page.
5. **Sign out** is always available once signed in, and clears the session.

## Acceptance tests
1. **Uninvited email:** the sign-in attempt is refused and no `members` row is created. *Done (tested).*
2. **Invited, first sign-in:** the profile form appears. Required-field validation blocks saving with any field missing.
3. **Profile saved:** the "Awaiting approval" screen appears. The member cannot reach the pipeline by typing `#pipeline` in the address bar.
4. **Approved by admin:** the next page load goes straight to the pipeline. The admin link appears only for admins.
5. **Suspended:** the "Access suspended" message appears, with no pipeline access, even with a valid session.
6. **Self-approval blocked:** as a non-admin, a direct update of your own `status` is ignored by the database. (Run this during the partner-account checks in M2.)
7. **Sign out:** the session is cleared and the sign-in page returns.
8. **Google button (if enabled):** signs in an invited Google account, and is refused for an uninvited one.

## Known gaps to close in the build
- **Required fields are checked only in the browser.** The database doesn't enforce them. Acceptable for a small committee, but worth noting in M11.
- **Error messages are generic** for sign-in failures, so a typo and a missing invite look the same. This is deliberate, to avoid confirming which emails are invited.
- **The "Awaiting approval" screen has no notification.** A member has to refresh to see a change. Email notification of approval belongs to M12.

## Out of scope for M3
- The admin approval queue and invite management (M4)
- Creating the Google OAuth client in Google Cloud (a manual setup step; see README)
- Editing the profile after approval beyond the existing form
