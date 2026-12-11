# School Attendance Management System

A responsive attendance and student administration application for **GHS MC No. 1 Bumbay Bazar Layyah** (EMIS **32230250**). Existing plain HTML/CSS/JavaScript architecture is retained; there is no build step. Classes are ECCE and Class 1–10, with one section per class.

## Run the application

Open `index.html` in a current browser or serve this folder over HTTP (for example `python -m http.server 8000`). The local workspace works without a server or account and is clearly labeled as browser-only. It is useful for evaluation and non-sensitive testing, **not a safe permanent school records store**. Browser storage is not encrypted, shared between devices, or protected by staff authentication. Do not enter actual private student/guardian data in local mode.

## Add students and mark attendance

1. Select **Students → Add student**. Complete name, unique admission number, class, guardian name/mobile and admission date; father's name is optional. Edit or deactivate from the roster. Deactivation retains previous attendance.
2. Select **Take attendance**, choose a date and class, then mark each active student Present, Absent, Leave or Late. Use **Mark all present** if appropriate, then **Save register**.
3. Previous dates remain available for correction; each changed status adds an entry in **Change history** with old/new values, timestamp and the signed-in user. Existing dates are updated in place rather than duplicated.
4. Absent students appear in the follow-up list with guardian contact details and manual **Call** / **WhatsApp** actions. WhatsApp opens a prefilled message; staff must review and send it. No message is sent automatically.
5. Explore **Attendance calendar**, select a class/month/day, and add school holidays. **Reports** supports date range, daily, monthly, yearly, individual-student and absent-only filters, CSV download and browser print / Save as PDF. The Students page includes full JSON backup/restore and attendance CSV export.

## Configure durable cloud storage and staff sign-in

The app includes a Supabase-backed mode using Supabase Auth and PostgREST. No project URL, key or credentials were provided, so it is **not connected to a cloud database yet**. The browser UI must not be treated as authenticated until configured.

1. Create a Supabase project. In its SQL editor run [`supabase/schema.sql`](supabase/schema.sql). This creates a single school-state row protected by Row Level Security (RLS), with optimistic revision checks to reject conflicting simultaneous saves.
2. In Supabase Authentication, enable email/password, **disable public sign-ups**, invite/create accounts only for school staff, and set strong passwords/MFA according to school policy. Assign each invited user a trusted `app_metadata.school_role` claim using a privileged, administrator-only process. Supported roles are `admin` and `attendance_staff`; the app denies other accounts. For initial setup, after replacing the example address with the invited account, a Supabase SQL administrator can run `update auth.users set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{\"school_role\":\"admin\"}'::jsonb where email = 'admin@example.org';`. Never allow browser users to edit app metadata.
3. Copy the project URL and **publishable anon key** (legacy `anon` key is also accepted) from the project's API settings. In the app open the gear icon at top right → Data & security setup. Paste the URL/key and choose **Connect & sign in**. Sign in with an invited, role-assigned staff account.
4. Access is limited by the SQL RLS policies to authenticated users with the trusted `admin` or `attendance_staff` JWT role. Both allowed roles can access the school register in this version. The key is public configuration, not a secret; never put a service-role key in `app-config.js` or frontend code. RLS is essential. Review staff account access periodically and revoke former staff.
5. Configure Supabase backups/PITR and retention with your school administrator. Exported JSON/CSV contains personal records; store it encrypted and restrict access. Test backup restoration before relying on it.

Optional `app-config.js` deployment defaults are intentionally blank. Credentials entered from the setup screen are retained in this browser's local storage; for managed deployments inject public URL/key as deployment configuration and secure the device/browser. Passwords are handled by Supabase Auth; the short-lived session token is kept in session storage. If the cloud session expires, sign in again.

### Important architecture and security notes

- The cloud table stores the school's register in one JSON document. This keeps the no-build static application small and gives persistent authenticated database storage with revision conflict detection. It is a single-school/small-team implementation, not a high-concurrency multi-tenant SIS. It is not a substitute for a formal privacy/security review or institution-approved hosting.
- RLS permits only authenticated JWTs carrying trusted `app_metadata.school_role` values `admin` or `attendance_staff`; both roles currently have the same register permissions. For differentiated administrator/teacher privileges, normalize student/attendance tables and add server-enforced, role-specific policies before deployment.
- Audit entries are kept with the register and are immutable through normal app workflows, but administrators with database-level privileges can alter them. For tamper-resistant audit/compliance requirements, implement a server-side append-only audit table/function and restrict direct database access.
- Do not use this software for real records until cloud setup, RLS, account policy, backup/restore and school privacy requirements are verified. The public sample repository itself is not a secure data storage destination.

## Tests

Run `node --check app.js` for JavaScript syntax validation. App behavior can be checked in a browser: add/edit/deactivate students, check duplicate admission validation, mark all and individual statuses, save/correct a register, inspect change history, navigate calendar/holidays, run reports, export and restore a backup. Cloud persistence tests require a configured Supabase project and staff account.
