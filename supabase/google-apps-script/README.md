# Google Drive sync deployment

The Apps Script web app accepts the app's direct sync requests and the existing
CSV report requests sent through the `save-google-drive` Supabase Edge Function.
It creates or updates native Google spreadsheets in a `Young Scholars Reports`
folder:

- `Student Directory - Young Scholars` → `Students`
- `Fees Register - YYYY` → one tab per month, such as `December 2026`
- `Attendance Register - YYYY` → separate `December 2026 - Morning` and
  `December 2026 - Evening` tabs

## Configure the direct sync

1. Open the Apps Script project for the deployed web app and replace its code
   with `Code.gs`.
2. In **Project Settings → Script properties**, set `GOOGLE_DRIVE_SECRET` to
   the same value as `VITE_DRIVE_SYNC_SECRET`.
3. Set `VITE_DRIVE_SYNC_URL` to the web app deployment URL and
   `VITE_DRIVE_SYNC_SECRET` to the same secret in the app environment.
4. In **Deploy → Manage deployments**, deploy a new web app version. Keep it
   accessible to the app's signed-in users and execute it as the Google account
   that owns the reports.

## Existing CSV report route

The existing Supabase Edge Function forwards legacy `{ monthYear, filename,
csvContent }` requests to this same Apps Script endpoint. Configure its
`GOOGLE_DRIVE_SECRET` Supabase secret with the matching Apps Script secret.
Its deployment URL is set in `supabase/functions/save-google-drive/index.ts`;
update that constant if the Apps Script deployment URL changes.

The first successful request creates the `Young Scholars Reports` folder.
Subsequent syncs update the matching workbook tab rather than creating duplicate
tabs. The app's current Supabase schema stores fee payments in `amount_paid`;
it does not contain student `monthly_fee` or fee `notes` columns, so those
optional values are sent as defined defaults unless those fields are added to
the database.
