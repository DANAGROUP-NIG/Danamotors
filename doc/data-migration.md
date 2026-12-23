# Data migration from the legacy system

How the legacy AutoEnhancer data comes into Danamotors at go-live, and the decisions behind it. The tooling and how to
run it are in [server/migration/README.md](../server/migration/README.md).

## The rule: a replica of legacy

The migration copies the legacy system as it is. Users must never need the legacy software to look anything up after
go-live.

- **Nothing is cleaned up, written off or adjusted.** If legacy shows stale stock in a store untouched for years, we
  load it with the same value. What to do with the data afterwards is for Finance and audit.
- **No age limits on open documents.** Every open job card, customer order, material in transit and indent loads,
  whatever its age. We never ask branches to "close it in legacy first".
- **When our system cannot hold legacy data as it is, the system changes, not the data.** For example, stock
  quantities became decimals to hold fuel and oil in litres, and counter-sale cases were added.
- **Notes and remarks carry legacy text only.** Legacy remarks, plus legacy details with plain labels (for example
  "Gate pass", "Prepared by"). No generated wording such as "migrated from legacy".

## Sources and order

| Legacy database | Branch | When |
|---|---|---|
| `CPDAutoEnhancer` | Central Parts Department (CPD) | go-live; loads first, it owns the Mobis part master |
| `AutoEnhancer` | Kia Plaza (KP) | go-live |
| VI database | Victoria Island | go-live (backup still needed) |
| Abuja, Port Harcourt databases | Abuja, Port Harcourt | go-live, all data |

Branches are matched across databases on the legacy `BranchCode`. Store codes differ per database (A is Kia Plaza in
`AutoEnhancer` and CPD in `CPDAutoEnhancer`). Only Kia Plaza, CPD, VI, Abuja and Port Harcourt appear in the branch
switcher, and only when their database has been loaded.

The go-live load runs from **a backup taken after legacy is frozen**, restored locally. It never reads the live
legacy server.

## What is loaded

- **Masters:** branches and store locations, the part master (with part sources and alternate-part families), the
  Mobis catalogue, vendors, customers, vehicles, vehicle models with their warranty terms, staff and bays.
- **Staff accounts:** every legacy employee gets a switched-off account with no usable password and a placeholder
  email (`code.branch@kiamotors.com`), so documents can name the person who made them. An administrator gives
  access by setting the real email and password and switching the account on.
- **Opening stock:** legacy book stock (`PARTBAL`) per store, reconciled to the legacy quantity and value. Stock
  movements are loaded for the last 24 months, and the opening is set at the start of that window.
- **History:** job cards with their complaints, lines, estimates and bills; counter sales and returns; receipts;
  purchases (MITs, MRNs, MRN returns); transfers (indents, STNs, SRNs, cases and packing lists); customer orders;
  stock adjustment notes; consumable issues (challans) and their returns.
- **Who made each record:** taken from the legacy login (`UserHead`) and matched to the employee's account. Where a
  login matches no one, or legacy kept no login, the migration user stands in and shows as "Not recorded"; the report
  lists the login.

## What is not loaded

| Item | Why |
|---|---|
| Customer and vendor opening balances | They come from Tally, not legacy (legacy party balances stopped being kept years ago) |
| Picking lists | Barely used in legacy |
| Who made estimates and bills | Our estimates and bills have no "made by" field: the name goes in the notes as "Prepared by" |

Every gap from a run is listed in the run's report.

## Open decisions

- Customers that exist in more than one legacy database load once per database: whether to merge them.
- Kia Plaza 4 (PDI) and CPD's QSB store for Kia Plaza (store codes K4 and QB): whether their stock moves to Kia Plaza.
- Department names: legacy has letters only, loaded as "Department A" and so on.

## Rehearsal figures are not the go-live position

The rehearsals use old backups. Counts, totals and lists of open documents from a rehearsal are not the go-live
figures. The real cutover needs a fresh backup and a fresh run.
