# Backups and restore

The free Supabase plan does not back up your data. This repository has a
nightly GitHub Action (`.github/workflows/backup.yml`) that does it for free:

- **What:** the whole database (logins, bookings, sitters, check-ins, rates,
  bank details) and every stored photo (pets, sitters, visits).
- **When:** every night at 03:00, and whenever you press **Run workflow**.
- **Where:** in GitHub, under **Actions > Nightly backup**, as a download
  called `fur-kids-backup-YYYY-MM-DD`. Each one is kept for 30 days.
- **How it's protected:** the file is encrypted with AES-256 using your
  backup passphrase before it's stored. The repository is public, so anyone
  can see that a backup exists, but nobody can open it without the
  passphrase. The log only shows file counts and sizes, never names or data.

## One-time setup (about 10 minutes)

In GitHub, open the repository, then **Settings > Secrets and variables >
Actions > New repository secret**. Add these four:

| Secret | Where to find it |
|---|---|
| `SUPABASE_DB_URL` | Supabase > **Connect** (top of the dashboard) > **Session pooler**. Copy the URI and replace `[YOUR-PASSWORD]` with your database password. Use the session pooler, not the direct connection: GitHub can't reach the direct one. Forgot the password? Reset it in Supabase under **Database > Settings**. |
| `SUPABASE_URL` | `https://<your-project-ref>.supabase.co` (Supabase > Settings > API). |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase > Settings > API Keys > **Secret keys** (`sb_secret_...`). Keep this only in GitHub secrets. Never put it in the website or Cloudflare. |
| `BACKUP_PASSPHRASE` | Make up a long passphrase (at least 16 characters, ideally 5 or 6 random words). **Write it down and keep it somewhere safe offline**, such as a password manager. If you lose it, the backups can't be opened, by you or anyone. |

Then go to **Actions > Nightly backup > Run workflow** to make the first
backup now. It takes 2 to 5 minutes. A green tick means it worked.

## Good habits

- **Once a month,** download the latest backup and keep a copy off GitHub,
  for example on an external drive or in your Google Drive. GitHub only keeps
  each one for 30 days.
- **Check it works** every few months by doing the test restore below.
- GitHub pauses scheduled workflows in public repositories after 60 days with
  no commits. If you get an email from GitHub about it, press "Enable
  workflow" under Actions.
- If the passphrase or the secret key is ever exposed, change it: update the
  GitHub secret, and in Supabase, roll the secret key.

## Opening a backup

You need `gpg` (on Windows, install Gpg4win; on a Mac, GPG Suite).

```bash
gpg --decrypt fur-kids-backup-2026-12-01.tar.gz.gpg > backup.tar.gz
tar -xzf backup.tar.gz
```

You get:

```
backup/db/roles.sql     database roles
backup/db/schema.sql    tables, functions and security rules
backup/db/data.sql      all the rows, including logins
backup/storage/<bucket>/...   every photo, in its bucket and folder
backup/storage/buckets.json   bucket settings
```

Treat the opened files like the live data: they contain personal
information (POPIA). Delete them when you're done.

## Restoring

### Into a new Supabase project (if the old one is lost)

1. Create a new Supabase project. Note its database password.
2. Install `psql` (PostgreSQL 17 client tools).
3. Take the **Session pooler** connection string of the **new** project and run:

   ```bash
   psql --single-transaction --variable ON_ERROR_STOP=1 \
     --file backup/db/roles.sql \
     --file backup/db/schema.sql \
     --command 'SET session_replication_role = replica' \
     --file backup/db/data.sql \
     --dbname "postgresql://postgres.<new-ref>:<password>@<pooler-host>:5432/postgres"
   ```

   This is Supabase's own documented restore method for these dump files.

4. Re-create the photo buckets and upload the photos: in the new project,
   create the buckets listed in `buckets.json` (all private), then drag each
   folder from `backup/storage/<bucket>/` into the bucket in the Supabase
   dashboard. The folder structure must stay the same.
5. Point the website at the new project: in Cloudflare Pages, update
   `SUPABASE_URL` and `SUPABASE_ANON_KEY` (the new publishable key), and
   redeploy. Update the four GitHub secrets too.
6. In the new project, set **Authentication > URL Configuration** again (Site
   URL and the `/sitter/` redirect) and turn off sign-ups.

### Bringing back a few rows (if something was deleted by mistake)

Don't restore the whole backup over the live database. Instead, open
`backup/db/data.sql`, find the `COPY public.<table>` block for the lost rows,
and ask for help writing an `INSERT` for just those rows. Or restore into a
new, temporary project (steps above) and copy the rows across.

### Test restore (every few months)

Do steps 1 to 3 into a new, temporary free project, check that the admin
dashboard numbers look right when you point a local copy of the site at it,
then delete the temporary project.
