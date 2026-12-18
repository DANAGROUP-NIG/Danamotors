# Danamotors data migration technical assessment

16 December 2026 | AutoEnhancer to Danamotors | Static repository review

[Operator guide](../README.md) | [Business scope and decisions](../../../doc/data-migration.md) | [Destination schema](../../prisma/schema.prisma)

## 1. Executive summary

**Hold production cutover. Continue controlled rehearsals on isolated, disposable local databases.** Keep the existing extraction and loading design. Prioritise completeness, historical accuracy, recovery and independent reconciliation before optimising speed.

The migration covers masters, operational documents, historical transactions and stock reconstruction. Its most consequential weakness is that a run can finish successfully even when required history is absent. A second concern is that matching closing stock can conceal missing movements.

| Area | Assessment |
|---|---|
| Business coverage | Extensive, with documented exclusions and unresolved identity rules |
| Referential integrity | Database constraints protect many relationships. Optional links and skipped rows require separate checks |
| Financial and inventory accuracy | Independent verification required |
| Recovery | Simulation rebuild available. No durable batch resume identified |
| Performance | Several scaling risks. Full-volume runtime and memory use unknown |
| Release controls | Completion marker does not establish business acceptance |

The investigation reviewed repository code and documentation. It did not execute the migration, connect to either database, inspect customer records or measure runtime. Confirmed findings describe code behaviour. They do not establish that a particular production record has been affected. Line references apply to the version reviewed.

## 2. System architecture overview

```text
AutoEnhancer branch databases (SQL Server)
    |
    | PowerShell and System.Data.SqlClient
    v
export.ps1 -> JSON masters, yearly history, source totals and metadata
    |
    v
load.ts -> identity maps, transformations and Prisma writes
    |
    v
PostgreSQL -> Express and TypeScript services -> Next.js client
    |
    +-- Migration report and optional simulation review copy
```

The documented sources are CPD, Kia Plaza, Victoria Island, Abuja and Port Harcourt. The runner defaults to CPD and Kia Plaza. CPD loads first because it owns the Mobis part master. The configured customer code source is a separate decision. Confirm all stores and branch coverage before release.

The [backend](../../src/app.ts) uses Express, Prisma, Zod, JWT and bcrypt. Normal requests pass through application services and middleware for access control, audit, cost visibility and error handling. Direct Prisma imports bypass that request path. A successful insert alone cannot prove application-level validity.

The [server startup](../../src/server.ts#L12) starts overdue-account checks, handheld station monitoring and promised-service reminders. Keep these services disconnected from the staging target during loading. Tally is the documented source for customer and vendor opening balances. The [separate legacy utilities](../../prisma/legacy/) cover other tasks such as warranty and reporting cohorts.

## 3. Migration execution flow

| Step | Implementation | Behaviour |
|---|---|---|
| 1 | [run.ps1, lines 17-58](../run.ps1#L17) | Select databases, home stores, stock locations, code precedence, cutover, history mode and destination. The default date is 6 October 2026 |
| 2 | [target.ts, lines 18-38](../target.ts#L18) | Recognise simulation names and require confirmation for other targets. The runner protects the review database |
| 3 | [run.ps1, lines 60-65](../run.ps1#L60) | Reuse an export when metadata exists unless extraction is explicitly requested |
| 4 | [export.ps1](../export.ps1#L76) | Read SQL Server using configured server settings. Extract masters and open documents with a shared cutover |
| 5 | [export.ps1, lines 365-767](../export.ps1#L365) | Partition requested history by category and year. Use SQL Server JSON where supported and PowerShell on older versions. Write metadata last |
| 6 | [run.ps1, lines 67-84](../run.ps1#L67) | Recreate simulation targets, deploy Prisma migrations and run the [reference seed](../seed_reference.ts#L15) for roles, workshop data and the Kia catalogue |
| 7 | [load.ts, lines 172-195](../load.ts#L172) | Validate available cutover metadata, initialise maps, check six target entity counts and pause selected audit and notification triggers. The runner also enables database-wide legacy loading mode |
| 8 | [load.ts, lines 198-2453](../load.ts#L198) | Resolve identities, transform records and write parents and children through Prisma |
| 9 | [load.ts, lines 2508-2626](../load.ts#L2508) | Write a Markdown report from counters, warnings and selected destination queries. Log errors and attempt trigger restoration |
| 10 | [run.ps1, lines 88-102](../run.ps1#L88) | Call [trigger recovery](../resume_triggers.ts), reset legacy mode, mark the database finished and optionally create a [review copy](../review_copy.ts#L30) |

Ordinary extraction commands allow 600 seconds and historical commands allow 1,800 seconds. These are timeouts, not measured runtimes. The review helper retries certain database access conflicts. That retry does not resume failed import batches.

### Load order

| Loader lines | Dependency group |
|---|---|
| 198-653 | Branches, staff, departments, categories, parts, catalogue and vendors |
| 654-901 | Customers, vehicles, ownership and cutover inventory |
| 902-1272 | Open jobs, bookings, estimates, customer orders, materials in transit and outstanding transfers |
| 1273-1809 | Workshop history, counter sales, returns, receipts and purchases |
| 1810-2243 | Transfers, indents, historical orders, estimates and stock adjustments |
| 2244-2430 | Packing lists, cases, challans and returns |
| 2431-2453 | Opening quantities and the 24-month stock movement window |

## 4. Legacy vs modern data model

The source identifiers below come from extraction joins. Physical SQL Server keys, constraints, triggers and complete application rules were unavailable for verification.

| Legacy source | Destination | Main transformation |
|---|---|---|
| storelocation | Branch and locations | Consolidate codes and establish hierarchy |
| Employee, UserHead | Employee, User | Create disabled staff accounts and link document makers |
| Customer, customerold | Customer | Recover historical identities and handle code collisions |
| vehiclemaster, job history | Vehicle, VehicleOwnership | Match VIN and infer ownership |
| partmast | SparePart | Consolidate part numbers and flags across databases |
| PARTBAL | InventoryStock | Reconstruct balances by selected store and part |
| Job, jobtrouble | JobCard and complaints | Convert transaction type, status, stage and relationships |
| requisitionpartdetail, joblabordetail | Job card lines | Translate issued parts, labour, charges and rates |
| servbook | ServiceAppointment | Convert booking lifecycle and times |
| estimate | Estimate, EstimateLine | Rebuild parts, labour, charges, discounts, VAT and rounding |
| jobbill | Invoice | Translate billing amounts and settlement state |
| countersale, csissue | Sales, transfers and lines | Interpret transaction type and parent document |
| rechead | Receipt | Preserve historical references without structured allocation |
| MATERIALINTRANSITHEAD and details | MaterialInTransit and lines | Resolve purchasing relationships |
| mrnhead, mrndetail | Goods receipts and lines | Associate purchasing records and stock movements |
| CUSTOMERORDERHEAD and details | CustomerOrder and lines | Aggregate quantities and derive outstanding amounts |
| Adjustment notes | StockTransaction | Convert movement signs |
| Challans and returns | DispatchChallan and related records | Rebuild issues and returns |

The [Prisma schema](../../prisma/schema.prisma) uses generated identifiers and explicit relations. Customer email is optional and unique (lines 543-546). Job customer and vehicle links are optional, while job numbers are unique (802-864). VIN is unique and registration is optional and unique (1172-1176). Parts are unique by number and flag (1412). Inventory is unique by branch and part (1548). Invoices require a customer and unique invoice number (1882-1896).

## 5. Existing migration code assessment

**Retain** the separation of extraction and loading, annual history partitions, parent-first sequencing, bulk historical inserts and explicit handling of legacy exceptions. Open job stages agree with [application stage mapping](../../src/modules/service/job-stage.logic.ts#L93). The migration has a [dedicated TypeScript configuration](../tsconfig.json) and [CI typecheck](../../../.github/workflows/ci.yml#L73).

**Strengthen** the large central loader, dynamically typed input rows, processing-order dependencies, in-memory maps and warning-based handling. Some writes use transactions, such as alternate-part updates at line 597. No comprehensive recovery boundary covers the full load. The empty-target check discourages duplicate imports but also prevents straightforward restart after partial writes.

The [ignore rules](../.gitignore) exclude local data, reports and backups. Access controls, retention and redaction still need operational enforcement.

## 6. Data mapping assessment

| Domain | Observed behaviour | Review required |
|---|---|---|
| Customers, lines 654-699 and 1266 | Keep sources separate. The larger customer collection retains a conflicting code. Other codes receive prefixes. Some missing customers receive placeholders | Preserve source keys and distinguish placeholders. Scope changes can change precedence |
| Vehicles, 703-815 | Match VIN, infer owner from job data, clear duplicate registrations and sometimes substitute a date | Review conflicting owners and distinguish inferred dates from verified events |
| Parts, 463-624 | Legacy joins include make, number and flag. Modern uniqueness omits make | Identify cross-make collisions before consolidation |
| Stock, 822-897 | Use latest financial year, reverse selected late movements, correct hidden store characters and preserve negative stock | Prove coverage of posting types, rejected receipts, fallback rates and unresolved parts |
| Jobs, 902-966 and 1290-1310 | Open jobs map to repair or billing. Historical jobs can default to delivered | Reconstruct billing, cancellation and delivery as of cutover |
| Invoices and receipts, 1349-1365 and 1645-1651 | Non-cancelled workshop invoices become paid with zero outstanding. Historical receipts are treated as used without allocations | Agree how Tally balances and historical reports coexist |
| Transfers, 1118-1227 | Match references, quantities, amounts, timing and partial receipts | Separate exact matches from ambiguous candidates |
| Staff, 279-312 and 420 | Unmatched makers can fall back to a migration user. A configured checking password activates a Super Admin account | Restrict checking access to rehearsals and audit privileged accounts |

### Cutover example

Suppose a job opens on 4 October, the cutover is 6 October, billing occurs on 9 October and the backup is taken on 12 October. The job was open at cutover. The [open-job query](../export.ps1#L341) sees the later bill number and excludes it. The [historical bill query](../export.ps1#L482) excludes the later invoice. The [historical status fallback](../load.ts#L1305) can then classify the job as delivered. Test this path against dated fixtures. Its frequency in actual data is unknown.

### Exclusions and open decisions

The [business scope](../../../doc/data-migration.md#L51) assigns opening balances to Tally, excludes picking lists and preserves some preparer names in remarks. Cross-database customer consolidation, K4 and QB store ownership and department descriptions require explicit decisions. Preserve original values and document approved exceptions.

## 7. Bottlenecks and risks

Confirmed findings describe implementation behaviour. Potential issues require data or runtime verification. Unknowns require additional evidence. File references below are relative to the migration directory.

| ID | Priority | Evidence level | Finding and impact | Location |
|---|---|---|---|---|
| R01 | Critical | Confirmed | Missing history can still lead to completion | load.ts 1278, 1648-1650 |
| R02 | Critical | Confirmed | Partial imports lack durable resume | load.ts 189-2508 |
| R03 | Critical | Confirmed | Later events can distort cutover status | export.ps1 341, 482 and load.ts 1295-1306 |
| R04 | Critical | Confirmed | Derived openings can absorb missing movements | load.ts 2431-2453 |
| R05 | Critical | Confirmed | Cleanup lacks a verified release gate | run.ps1 85-95 |
| R06 | Critical | Confirmed | Simulation recreation depends on database naming, exposing similarly named targets | run.ps1 49-76 |
| R07 | High | Confirmed | Metadata existence permits stale export reuse | run.ps1 60-65 |
| R08 | High | Confirmed | Unresolved stock, order lines and bills can be skipped | load.ts 868, 1045, 1350 |
| R09 | High | Confirmed | Assumed settlement affects finance reporting | load.ts 1365 |
| R10 | High | Potential | Cross-make part collisions could merge unrelated inventory | export.ps1 168 and schema.prisma 1412 |
| R11 | High | Potential | Ambiguous transfer matches could distort in-transit stock | load.ts 1170-1172 |
| R12 | High | Confirmed | Floating-point calculations and manual rounding create precision exposure | load.ts 33, 67, 1054, 1362 |
| R13 | High | Confirmed | Six-table occupancy check follows target preparation and seeding | target.ts 40-51 and run.ps1 80-87 |
| R14 | High | Potential | Concurrent application services could alter staging data | server/src/server.ts 12-14 |
| R15 | Medium | Confirmed | Synchronous JSON parsing and retained caches increase memory demand | load.ts 172-177 |
| R16 | Medium | Confirmed | Sequential writes add database round trips | load.ts 939, 978, 1009, 1063, 1104 |
| R17 | Medium | Confirmed | Repeated array searches can approach quadratic work | load.ts 671, 2378, 2409 |
| R18 | Medium | Confirmed | Reused report names can overwrite evidence | load.ts 2614-2617 |
| R19 | High | Unknown | Complete legacy posting rules and cutover coverage | SQL Server definitions required |
| R20 | High | Unknown | Full-volume runtime and infrastructure capacity | Benchmark required |

### Performance and operational implications

Historical batches range from 1,000 headers to 5,000 lines or transactions. At an illustrative 10 ms per sequential call, 100,000 calls take about 16 minutes 40 seconds before other work. Measure actual latency, peak memory, SQL Server plans, index maintenance and PostgreSQL throughput before changing batch sizes.

The [quantity safeguard](../../prisma/migrations/20261210090000_decimal_stock_quantities/migration.sql#L51) allows legacy loading mode to bypass ordinary quantity restrictions. Verify restoration independently. The [review copy replacement](../review_copy.ts#L44) drops the old copy before renaming the new one, so a failed rename can leave reviewers without the previous copy.

## 8. Recommended corrections

### Priority 1. Critical release controls

| ID | Change and owner | Prerequisite | Proof |
|---|---|---|---|
| C01 | Exporter, runner and loader should require an immutable manifest with run ID, version, backup provenance, source, cutover, mode, datasets, years, counts, checksums and completion state | Approved branch inventory | Missing, altered or mismatched files stop the run before destination changes |
| C02 | Runner and report writer should distinguish extracted, validated, loading, loaded, reconciled, approved and released states | Acceptance rules and approvers | A discrepancy blocks approval even after a successful process exit |
| C03 | Exporter and loader should evaluate dated events at cutover. Quarantine uncertain states or require synchronised backups | Available event dates | Later billing, cancellation or delivery cannot alter earlier state |
| C04 | Exporter and reconciliation report should independently compare stock movements by type, store, part, period and value | Complete posting rules | A missing movement fails reconciliation even with matching closing stock |
| C05 | Loader should use isolated staging and consistent parent-child transaction boundaries. Record source, entity, year, batch, checksum, outcome and completion if resume is required | Stable identities and validated inputs | Interrupted and clean runs produce equivalent results |
| C06 | Runner, target and recovery helpers should verify local host, disposable target, occupancy before seeding, exclusive access and original trigger and setting states | Agreed staging and recovery procedure | Unsafe targets and failed cleanup block release |

### Why closing stock alone is insufficient

The loader derives opening quantity by subtracting imported net movements from cutover book stock.

| Quantity | Complete history | Missing movement |
|---|---:|---:|
| Source closing stock | 100 | 100 |
| Actual net movements | 40 | 40 |
| Imported net movements | 40 | 30 |
| Derived opening stock | 60 | 70 |
| Reconstructed closing stock | 100 | 100 |

Both examples close at 100. Only an independent movement comparison reveals the missing 10 units.

### Priority 2. High

| ID | Required action | Verification |
|---|---|---|
| C07 | Persist source, entity, original key and destination identity | Every accepted identity resolves consistently |
| C08 | Obtain Finance approval for historical settlement and Tally rules | Reconcile invoices, receipts, allocations and balances |
| C09 | Use shared decimal helpers and agree storage precision | Exact agreement at approved currency precision |
| C10 | Audit part identity across makes before loading | Account for every conflicting combination |
| C11 | Classify transfer matches by confidence | Balance sender, receiver and stock in transit |
| C12 | Record structured rejections, reasons and severity | Every eligible record has a documented outcome |
| C13 | Restrict privileged migration accounts | No unexpected active accounts at handover |
| C14 | Verify common backup coverage and cutover | Every approved branch covers the same boundary |

These changes primarily affect the exporter, loader and runner at the locations in sections 6 and 7. Persistent provenance or precision changes may require additive destination schema changes. Establish legacy evidence before considering source changes.

### Priorities 3 and 4. Performance and maintenance

Batch suitable writes, index repeated lookups, bound caches, validate typed export contracts, separate pure domain transformations and capture per-stage measurements. Benchmark each change against fixed inputs and compare reconciled outputs. Give each report a unique run identifier, preserve exception evidence, document inferred fields and make review-copy replacement recoverable.

## 9. Implementation roadmap

| Phase | Work | Exit condition |
|---|---|---|
| 1. Scope | Confirm branches, stores, historical periods, identity rules, Tally boundaries and exclusions | Every dataset has an approved treatment |
| 2. Safety | Implement C01, C06 and C14 | Invalid inputs and unsafe targets cannot reach loading |
| 3. Transformations | Resolve parts, customers and vehicles before dependent documents, finance, transfers and stock | Dated business fixtures pass |
| 4. Recovery and reconciliation | Implement C02, C04, C05 and C12 | Interrupted runs recover and missing records are detectable |
| 5. Performance | Measure extraction, transformation, writes, memory, storage and reconciliation | Full run fits the agreed window with contingency |
| 6. Rehearsal | Run functional, interruption and production-volume rehearsals locally | Repeatable business results and no unresolved critical defects |
| 7. Acceptance | Confirm freeze, recovery, Finance and branch approval, access review and rollback ownership | Authorised release decision recorded |

## 10. Testing and validation plan

### Before migration

Use synthetic fixtures and an isolated disposable local PostgreSQL target. Cover duplicate customer codes, missing names, invalid emails, placeholder parties, conflicting VINs, duplicate registrations, cross-make parts, alternates, unknown logins, disabled accounts, Lagos time boundaries and missing timestamps.

Exercise post-cutover events, discounts, VAT, rounding, partial payments, cancellations, unallocated receipts, negative and fractional inventory, rejected receipts, partial transfers, ambiguous references and partially fulfilled orders. Include overlapping identifiers across branches and missing parents.

### During migration

For every source, entity and period, capture source, extracted, eligible, imported, rejected, skipped, duplicate and unmatched counts. Check missing relationships and compare source and destination quantities and monetary totals independently.

For direct mappings, eligible records must equal imported records plus approved exclusions within scope plus rejected records, with mutually exclusive outcomes. For splits and consolidations, reconcile using a mapping ledger. Track records per second, batch duration, memory, query time, write time, storage growth and recovery time.

Test absent files, corrupted JSON, stale metadata, wrong cutover, missing years, duplicate keys, connection loss, process termination, cleanup failure, insufficient disk, repeated input and concurrent runs. Unsafe inputs must fail before writes. Interrupted runs must never be approved.

### After migration

- Compare inventory by branch, store, make, part, flag, movement category and month. Reconcile quantity and value separately, including branch-specific rates.
- Compare invoice gross amounts, taxes, discounts, rounding, cancellations, counter sales, returns, receipts, credits, outstanding amounts and Tally openings by branch and period.
- Verify required relationships, job stages, owner provenance, staff attribution, application usability, access privileges, triggers and database settings.
- Use aggregate totals, keyed hashes of normalised identifiers, restricted exception reports and redacted logs. Keep personal data out of general reports and enforce retention limits.

### Recommended release criteria

| Measure | Required outcome |
|---|---|
| Required files, periods and source coverage | 100% verified |
| Unexplained missing records or duplicates | 0 |
| Invalid required relationships | 0 |
| Unexplained quantity or financial discrepancies | 0 |
| Unapproved critical rejections | 0 |
| Unexpected privileged accounts or unrestored settings | 0 |
| Failed recovery tests | 0 |
| Required business approvals | Complete |

Document preserved legacy irregularities separately so approved exceptions remain distinguishable from migration errors.

## 11. Unanswered questions

| Area | Evidence or decision needed |
|---|---|
| Legacy database | SQL Server schema, keys, indexes, triggers, posting procedures, event date coverage and document numbering rules |
| Identity | Cross-make part collisions, cross-branch customer policy and reliable proof of vehicle ownership |
| Branch scope | Backup coverage for every branch, K4 and QB ownership and included stock locations |
| Business rules | Treatment of older undelivered jobs, exclusions, historical settlement and Tally integration |
| Scale | Aggregate row counts, largest history files, sanitised rehearsal reports, previous durations and peak memory |
| Operations | Available hardware and storage, downtime window, freeze procedure, rollback responsibilities and approval owners |

Aggregate counts and sanitised evidence are sufficient for the next review. Customer-level personal information is unnecessary.

## 12. Final technical assessment

The offline, file-based migration is a reasonable foundation for a one-time transition across several branch databases. Its domain-specific transformations are worth retaining. Production approval should wait until the team can demonstrate complete inputs, correct historical state, independently reconciled stock and finance, reliable recovery and verified restoration of database safeguards.

**Decision:** Continue isolated rehearsals. Hold production release until the acceptance criteria are met and documented.
