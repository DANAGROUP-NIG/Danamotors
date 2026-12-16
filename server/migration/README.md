# Legacy data migration

Loads the legacy AutoEnhancer databases (SQL Server) into a Danamotors database: masters, opening stock and the
transaction history. Used now to rehearse go-live against a simulation database, and at go-live to load the real one.
The approach and the decisions behind it are in [doc/data-migration.md](../../doc/data-migration.md).

| File | What it does |
|---|---|
| `export.ps1` | Reads one legacy database (SELECT only) and writes its rows as JSON under the data folder |
| `seed_reference.ts` | Seeds the reference data the live server has: roles and permissions, workshop masters, Kia catalogue |
| `load.ts` | Loads the JSON exports into the target database and writes the report |
| `target.ts` | Decides which database may be written to (see Safety) |
| `run.ps1` | Does it all: export if needed, schema, reference seed, load |

## Data never goes in git

The exports (`data/`) and the reports (`reports/`) hold real customer, staff and stock records. Both folders are
git-ignored; keep them on your own machine or a restricted company drive. Never paste report rows into issues or
pull requests.

## First-time set-up

You need the legacy data in one of two forms. Both are real customer data: you get them from the project lead through
a restricted company drive.

| You have | You need | Platform |
|---|---|---|
| **The exports** (the `data` folder from someone who already exported) | PowerShell, Node, Postgres | Windows; Mac and Linux with PowerShell 7 (`pwsh`) |
| **The legacy backups** (`.bak` files), to export yourself | The above, plus SQL Server LocalDB and `sqlcmd` | Windows only |
| **A SQL Server on another PC** that holds a restored copy, to export from over the network | PowerShell, Node, Postgres, and a read-only login on that server | Windows |

Every set-up also needs:

- `npm install` and `npx prisma generate` in `server/`.
- A Postgres on your machine (the dev set-up in `server/`).
- About 10 GB of free disk for a full run.

### Restoring a legacy backup into LocalDB (only if you export yourself)

1. Install SQL Server Express LocalDB and `sqlcmd` (both come with the SQL Server Express installer).
2. Check what the backup holds, to see its logical file names:
   ```powershell
   sqlcmd -S "(localdb)\mssqllocaldb" -Q "RESTORE FILELISTONLY FROM DISK = 'C:\backups\AutoEnhancer.bak'"
   ```
3. Restore it under the database name the scripts use (`AutoEnhancer` for Kia Plaza, `CPDAutoEnhancer` for CPD),
   moving each logical file from step 2 to a folder of your own:
   ```powershell
   sqlcmd -S "(localdb)\mssqllocaldb" -Q "RESTORE DATABASE AutoEnhancer FROM DISK = 'C:\backups\AutoEnhancer.bak' WITH MOVE '<data logical name>' TO 'C:\legacy\AutoEnhancer.mdf', MOVE '<log logical name>' TO 'C:\legacy\AutoEnhancer_log.ldf'"
   ```
4. The export only reads (SELECT, read-only connection); it never writes to the legacy database.

### Where the legacy data comes from

`export.ps1` picks the SQL Server in this order: `-Server`, else `LEGACY_SQL_SERVER` (environment variable or
`server/.env`), else LocalDB on your PC. Each developer chooses:

**Option 1: LocalDB on your PC.** Restore the backups as above and set nothing.

**Option 2: a SQL Server on another PC.** Add these lines to `server/.env`. Git ignores that file, so the password
never reaches the repo:

```dotenv
LEGACY_SQL_SERVER=<host or IP>[,<port>]
LEGACY_SQL_USER=<read-only login>
LEGACY_SQL_PASSWORD=<its password>
```

Leave out `LEGACY_SQL_PASSWORD` to type it at a hidden prompt on each export instead. Without `LEGACY_SQL_USER` the
export signs in with your Windows account.

Rules for the server PC:

- It holds a **restored copy** under the names the scripts use (`AutoEnhancer`, `CPDAutoEnhancer`), never a live
  legacy server.
- Give developers a login with only `db_datareader` on those databases. Never hand out `sa`.
- Open its SQL Server port only to the office network. Check it from your PC first:
  `Test-NetConnection <host> -Port 1433`.

The password is never printed, and it is never written to the exports or `meta.json` (which records only the server
name). Clearing `LEGACY_SQL_SERVER` from `.env` switches you back to LocalDB.

### Your Postgres login

`run.ps1` assumes user `postgres`, password `postgres` on `localhost:5432`. With another login, pass the whole URL.
The database name must stay `danamotors_migration_sim`:

```powershell
.\run.ps1 -AllHistory -Target "postgresql://<user>:<password>@localhost:5432/danamotors_migration_sim"
```

## Running the simulation

From `server/migration`:

```powershell
$env:MIGRATION_CHECK_PASSWORD = "<a password you choose>"   # optional: makes the migration user a login
.\run.ps1 -AllHistory                                        # every customer, vehicle and transaction; about 50 minutes
.\run.ps1 -AllHistory -DataDir D:\migration-data             # exports kept in another folder
.\run.ps1 -Export -AllHistory                                # export from the legacy databases first (adds about 15 minutes)
.\run.ps1 -Export -AllHistory -LegacyServer <host>           # ...from that SQL Server, overriding server/.env for this run
```

`run.ps1` drops and rebuilds `danamotors_migration_sim` on the local Postgres every time, then loads it. The report is
written to `reports/`. A full run is mostly disk writes: other heavy disk users (file sync, torrents, large copies)
can make it twice as slow.

### The review copy

A successful run into `danamotors_migration_sim` ends by copying it to **`danamotors_migration_review`**. Review in
that copy: later runs rebuild the simulation, but the review copy changes only when another full run succeeds (and a
failed copy leaves the old one as it was). Refreshing it disconnects anything connected to it. Skip it with
`-NoReview`.

`review_copy.ts` copies only a simulation that `run.ps1` marked finished. Run by hand during a load, it refuses rather
than cutting the load off and copying half of it.

To look at it in the app, start the API with
`DATABASE_URL=postgresql://postgres:postgres@localhost:5432/danamotors_migration_review`. If you set
`MIGRATION_CHECK_PASSWORD`, sign in as `migration@kiaplaza.local` (or `MIGRATION_CHECK_EMAIL`) with that password.
Without it, the migration user is created switched off.

### Kia Plaza only

Name only the Kia Plaza database in `-Sources` (`<database>:<home store>:<stock stores>`). You need only its backup
or export:

```powershell
.\run.ps1 -AllHistory -Sources "AutoEnhancer:A:A,QS,AV,RV" -Database danamotors_migration_sim_kp
```

`-Database danamotors_migration_sim_<name>` runs into a test copy of its own, so the full simulation and the review
copy stay as they are.

This is enough for workshop work (jobs, estimates, bills, customers, vehicles). It differs from the full run:

- **Part master:** it comes from Kia Plaza's own part list. Normally CPD loads first because it owns the Mobis
  part master.
- **CPD:** it exists as a branch, with none of its own data.
- **Kia Plaza's receipts from CPD:** they load as SRNs without an STN.
- **Branch switcher:** shows only Kia Plaza.

For parts, stock or transfers between branches, load both databases (the default).

## Safety

- Without confirmation, the scripts write only to `danamotors_migration_sim`, and only that database is ever dropped.
- Any other database needs `-Target <url> -ConfirmTarget <database name>`: it is never dropped, and `load.ts`
  refuses it if it already holds branches, parts, customers, vehicles, staff or job cards.
- Errors name the database and host only, never the whole URL (it carries the password).
- Never point it at the live database until the go-live run is agreed.

## Changing the schema

`load.ts` writes straight into the Prisma schema, so CI type-checks it (`npm run migration:typecheck` in `server/`).
If your schema change breaks the loader, CI fails in your pull request: update `load.ts` in the same pull request.
Note that a new per-branch flag that a migration backfills must also be set in `load.ts`: backfills run on an empty
database, before the loader creates the branches.

## After go-live

This code is used once for real. After the go-live load is signed off, tag the commit that was used and delete this
folder; the tag keeps it recoverable.
