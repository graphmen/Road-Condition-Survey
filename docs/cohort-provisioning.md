# Cohort account provisioning

Use `scripts/provision-cohort-users.mjs` to create cohort accounts with one temporary password supplied as `COHORT_TEMP_PASSWORD`. The script requires Node 22.18+ to import the existing TypeScript auth helpers, plus `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (or `SUPABASE_SERVICE_KEY`) from the process environment or the existing ignored `.env.local` file.

## Set the temporary password

Set `COHORT_TEMP_PASSWORD` in the operator shell or its secret manager before running the script. Do not put it in the CSV, a command-line argument, source control, or logs. For PowerShell, enter it without echoing it to the terminal:

```powershell
$secure = Read-Host "Cohort temporary password" -AsSecureString
$pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try { $env:COHORT_TEMP_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
```

After the preview and provisioning runs, clear it from the shell with `Remove-Item Env:COHORT_TEMP_PASSWORD`.

The password is hashed using the same scrypt format as app accounts. Deliver it to cohort users separately through an approved out-of-band channel; never send it in the CSV or ask the script to print it.

## CSV format

Start from [`data/cohort-users.example.csv`](../data/cohort-users.example.csv), replacing the fake `example.invalid` rows. Required columns are `email`, `full_name`, and `role`. Optional columns are `phone_number` and `username`. `province` is required for `provincial_coordinator`, `district_coordinator`, and `data_collector`; `district` is also required for `district_coordinator` and `data_collector`. Role values are the app keys (`provincial_coordinator`, etc.), not their display labels.

`is_training_account` is accepted only as an exclusion marker: rows marked `true`, `yes`, or `1` are skipped. The configured `TRAINING_EMAIL` is always skipped as well. `master_admin` and rows requesting `is_super_admin=true` are refused. `id`, `password`, and `password_hash` columns are forbidden. Invalid rows are reported and skipped; `--strict` still processes valid rows but exits non-zero if any invalid row was skipped.

## Validate and provision

Run a read-only preview first. Dry-run validates the CSV and required environment, checks existing emails, and performs no database writes:

```powershell
npm run provision:cohort -- data/cohort-users.example.csv --dry-run
```

When the preview is correct, run without `--dry-run` to create accounts. Existing emails are skipped without changing their passwords, so rerunning the same CSV is safe. New accounts are active, have `must_change_password=true`, and omit `created_by` unless a future project requirement changes that default. The command summarizes created, skipped, and failed rows without printing passwords or hashes.

Accounts marked `must_change_password` must change their password before entering the web dashboard or mobile survey app. This gate applies on fresh login and on restored sessions; the API also refuses `POST /api/auth/db-token` with HTTP 403 until the password is changed. The login and change-password endpoints remain available so the user can complete the flow.

## Verify the forced-change flow

The optional `npm run check:must-change-password` smoke check exercises login, the expected `db-token` 403, password change, and a successful `db-token` request afterward. Point it at a dedicated, disposable flagged account (never the training account) by setting `AUTH_CHECK_MUST_CHANGE_USER`, `AUTH_CHECK_MUST_CHANGE_PASSWORD`, and `AUTH_CHECK_MUST_CHANGE_NEW_PASSWORD`; set `MUST_CHANGE_PASSWORD_CHECK_URL` to the FastAPI or Next API base when needed (otherwise it uses `AUTH_API_URL` or `http://127.0.0.1:8001`). The check changes that account's password and clears its flag, so restore the test account's flagged state and credentials before running it again.