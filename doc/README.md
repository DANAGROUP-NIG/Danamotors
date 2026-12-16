# Dana Motors Documentation

Dana Motors is the service workshop platform. It is a monorepo containing a
Next.js web client and an Express + Prisma API server.

## Monorepo layout

```
danamotors/
├── client/   # Next.js 16 (App Router) + React 19 + TypeScript frontend
├── server/   # Express 4 + Prisma 6 + PostgreSQL + TypeScript backend
├── doc/      # Project documentation (this folder)
└── Readme.md # Top-level project readme
```

## Docs index

| Document | Contents |
| --- | --- |
| [setup.md](./setup.md) | Prerequisites, environment variables, local development, migrations, seeding |
| [architecture.md](./architecture.md) | System overview, monorepo structure, backend layering, frontend structure |
| [backend.md](./backend.md) | Backend modules, REST API routes, auth model, branch isolation, error handling |
| [frontend.md](./frontend.md) | Frontend routes, feature folders, data fetching, state, auth flow |
| [vehicle-catalog.md](./vehicle-catalog.md) | Kia catalogue seed, vehicle search, data assumptions and verification |
| [database.md](./database.md) | Prisma data model, core entities and relations |
| [roles-and-permissions.md](./roles-and-permissions.md) | Roles, permissions, and seed mappings |
| [audit-log.md](./audit-log.md) | Audit log: field-level change log filled by database triggers (who changed what, in or outside the app), summary, retention |
| [labour-rates.md](./labour-rates.md) | Model labour rates: grid, inline edit, bulk change, add a labour to models, copy a model's rates (replaces the legacy XLS utility) |
| [books-closed.md](./books-closed.md) | Books closed (year end): company and branch closed dates, the database lock on finance and stock entries, reopening |
| [vehicle-identity.md](./vehicle-identity.md) | Vehicle identity: VIN, registration, engine, model and sale date changes need `vehicle:identity:update` and a reason; identity history |
| [backup-and-restore.md](./backup-and-restore.md) | Nightly backup script, point-in-time recovery, off-site copies, retention, the tested restore runbook; why there is no restore button |
| [stock-transfers.md](./stock-transfers.md) | CPD and inter-branch transfer workflow: indent, picking, STN, cases, MRN |
| [barcode-labels.md](./barcode-labels.md) | Part barcode labels on the Zebra at a handheld station PC: the page, the 2" × 2" label, how the station prints |
| [handheld.md](./handheld.md) | Handheld picking for indents and CPOs, and checking Mobis MITs on the handheld before the MRN |
| [handheld-storekeeper-guide.md](./handheld-storekeeper-guide.md) | Store staff guide to the handheld: send, count, pick, post, switching it off, problems, station install for IT |
| [handheld-device.md](./handheld-device.md) | The MC3190 itself: what survives a cold boot, where the app keeps its files, DataWedge |
| [mobis-receiving.md](./mobis-receiving.md) | Receiving purchases: Mobis MIT file upload and MRN to CPD stock; vendor receipts for local, used and repaired parts |
| [mobis-pricing.md](./mobis-pricing.md) | Finance: Mobis conversion rate, dealer factor, price bulletins and rate-change revaluation (prices only go up) |
| [part-sale.md](./part-sale.md) | CPD part sale: customer purchase order, picking, counter-sale bill, sale return |
| [masters.md](./masters.md) | Legacy Masters menu mapped to the new system: shared code lists, employees, defects, checklists, terms |
| [stock-taking.md](./stock-taking.md) | Physical stock taking: annual/perpetual batches, count sheets (handheld stand-in), S/E confirmation adjusting stock, bin update; stock audit (report only) |
| [data-management.md](./data-management.md) | Data Management: cancelling pending CPO and indent lines (legacy CPO and Branch Indent From / To Other Branch Cancellation), Part List, and why Parts Posting is not needed |
| [utilities.md](./utilities.md) | Utilities: why the legacy SRN, STN, counter sale, SAN and part deletion uploads need no new screens, and where each is handled now |
| [demo-data.md](./demo-data.md) | Demo data seed: dummy job cards, estimates, bills, part issues, warranty and TEST cases, campaigns; run, re-run, `--reset-test`, safety rules. Testing guide: [demo-data-testing-walkthrough.md](./demo-data-testing-walkthrough.md) |
| [parts-reports.md](./parts-reports.md) | Parts reports: counter sales, CPO, purchase, picking, STN/SRN, indents, consumption, issues, SAN, the stock reports (ledger, summary, balances, ageing, blocked) and the MIS reports (levels, consumption, profitability, fill, rate and bin history, packing lists) |

## Quick start

```bash
# Backend (port 8000)
cd server
cp .env.example .env   # if provided; otherwise set the vars in doc/setup.md
yarn install
npx prisma migrate deploy
yarn dev

# Frontend (port 3000)
cd client
yarn install
yarn dev
```

Open [http://localhost:3000](http://localhost:3000). The API health check is at
[http://localhost:8000/api/health](http://localhost:8000/api/health).

## Author

Built by **buildwithzeke** (Aye Oluwaseyi) — <ayeoluwaseyi@gmail.com>

- [Workshop: customers, vehicles and job cards](workshop.md) ? workflow, migration, APIs and #64 dependency.
