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

## Requirements

- Windows PowerShell, and SQL Server LocalDB holding a restored backup of each legacy database
  (`AutoEnhancer` = Kia Plaza, `CPDAutoEnhancer` = CPD). The export only reads; it never writes to legacy.
- A local Postgres (the dev setup in `server/`), with `npm install` and `npx prisma generate` done in `server/`.
- About 10 GB of free disk for a full run (`-AllHistory`).

## Running the simulation

From `server/migration`:

```powershell
$env:MIGRATION_CHECK_PASSWORD = "<a password you choose>"   # optional: makes the migration user a login
.\run.ps1 -AllHistory                                        # every customer, vehicle and transaction; about 50 minutes
.\run.ps1 -AllHistory -DataDir D:\migration-data             # exports kept in another folder
.\run.ps1 -Export -AllHistory                                # re-export from legacy first
```

`run.ps1` drops and rebuilds `danamotors_migration_sim` on the local Postgres every time, then loads it. The report is
written to `reports/`. To look at the result in the app, start the API with
`DATABASE_URL=postgresql://postgres:postgres@localhost:5432/danamotors_migration_sim`. If you set
`MIGRATION_CHECK_PASSWORD`, sign in as `migration@kiaplaza.local` (or `MIGRATION_CHECK_EMAIL`) with that password.
Without it, the migration user is created switched off.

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
