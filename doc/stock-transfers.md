# Stock Transfers (CPD and inter-branch)

This is the workflow for moving existing stock from CPD or another branch to a requesting
branch. It replaces the legacy indent, picking list, STN, case, packing list, BIT and SRN
screens. Mobis purchasing (purchase request, MIT upload, MRN) is a separate process and is
not covered here. See issue #62.

**MIT is only for Mobis.** A transfer does not create a material-in-transit record: the goods
travel on the STN. When they arrive, the receiving branch generates an **SRN** (stock receipt note, legacy
"Stock Receipt From Branches"). An SRN is stored with Mobis and vendor MRNs, marked as a branch transfer,
but has its own number series.

The legacy system asked users to re-enter the same order at each stage. Here, users take
four actions and the system creates every document in between.

| Step | Who | Endpoint | What the system does |
| --- | --- | --- | --- |
| 1. Request | Requesting branch | `POST /api/inventory/indents` | Creates the indent with a number, prefills rate, amount and current stock from Part Master, fills vehicle details from a job card, and notifies the supplying branch and general store manager. |
| 2. Approve | Supplying branch | `PATCH /api/inventory/indents/:id/approve` | Records the approval, creates the picking list, reserves available stock, and puts the rest on back order. The general store manager is told about missing parts. |
| 3. Dispatch | Supplying branch | `PATCH /api/inventory/indents/:id/dispatch`, or `POST /api/inventory/stn/dispatch` for several indents | Creates the STN, cases and packing list cum gate pass in one transaction. It deducts source stock once and records `TRANSFER_OUT`. The goods are now in transit on the STN. |
| 4. Generate SRN | Requesting branch | `POST /api/inventory/stn/:id/receive` (or `PATCH /api/inventory/indents/:id/receive` with `stnId`) | Generates an SRN against the STN, posts good quantities to the requesting branch as `TRANSFER_IN`, and records damaged and short quantities. Every indent on the STN is updated. |

CPD works this way in the legacy data (CPDAutoEnhancer, 2024 to 2026), and the workflow follows it:

- **Split deliveries.** 38% of indents ship over two or more STNs as stock arrives, on average 70 days
  apart. Whatever is not picked or not shipped stays on the indent's back order. **Pick back order**
  (`PATCH /indents/:id/pick`) reserves it again, and the next dispatch creates another STN. When stock
  arrives at the supplier (Mobis MRN or transfer receipt), the supplier is told which back orders it can now pick.
- **Cancel lines.** Data Management → **Indent From / To Branch Cancellation** cancels what is still to
  supply on chosen lines, across several indents, with one reason (legacy `cancelledQty`). The line
  records the cancelled quantity, who and why; see [data-management.md](./data-management.md).
- **Close back order.** `PATCH /indents/:id/close` with a reason stops supplying the rest of a partly
  shipped indent. Any open pick is released, and the indent completes once its STNs are received.
- **Several indents on one STN.** 30% of CPD STNs carry two or more indents of the same branch (legacy
  Pick List "Fill Orders"). **Dispatch to branch** ships every picked indent you tick on one STN, in one
  case, with one gate pass.
- **Direct STN.** 10% of CPD STNs have no indent, such as the monthly Microcat Live recharge, and Kia Plaza
  and Abuja send direct STNs only. `POST /api/inventory/stn/direct` sends free stock from any branch to any
  branch with a stated purpose. The branch is notified and receives it with an SRN like any other STN.
  **Any part source can go on a direct STN**, including local (L), used (U) and repaired (R) records: Kia Plaza
  sent 1,996 local-part lines on direct STNs since 2021 (to VI, QS, UG and CPD). The direct STN part search
  passes `allSources=true`; indents to CPD still refuse branch-bought sources (CPD supplies Mobis parts).
- **Cases.** Every dispatch (single indent, Dispatch to branch, Direct STN) can split the goods into several
  cases with a weight each (legacy Case Creation; 23 of 4,776 CPD STNs since 2021). Left alone, everything
  goes in one case. The packer is chosen from the supplying branch's current employees (the handheld picker
  list, `GET /api/handheld/pickers`), or typed.

## Tax form and VAT

Each STN carries a legacy tax form, chosen per STN from a dropdown: **X** (transfer without VAT, the default;
99.8% of legacy STNs), **L**, **Z**, **Y** or **P**. Under **L** and **Z** the STN charges 7.5% VAT on taxable
parts, as legacy did (ABJ 2021000132 and 2025000027, CPD 2023000616); X, Y and P carry none. The STN keeps
`totalValue` (goods at the dealer rate) and `taxAmount` separately, and prints the net amount. The receiving
branch's SRN books the goods **without** the VAT, as legacy did: CPD received ABJ's VAT STN 2025000027 at
₦78,477.11 on form X. The rule matches legacy's tax master (`ctaxmast`) in all three databases. STN VAT is printed
only; nothing posts it to accounts yet (Tally is deferred).

## Cancel or change an STN (before any SRN)

Legacy let the sending branch cancel or edit an STN until it was received (cancelled: CPD 2022 and 2024, Lagos
2022, Abuja 2021; edited: Lagos 13 times in 2025). Both need `transfer:dispatch` at the sending branch, and
both are refused once the receiving branch has generated any SRN.

- **Cancel** (`PATCH /api/inventory/stn/:id/cancel`, `{ reason }`): the stock goes back to the sender, indent
  lines go back on back order (the indent returns to Approved and can be picked again), and the cases, packing
  list and gate pass become void. The STN keeps its number with status Cancelled. A positive `TRANSFER_OUT`
  movement offsets the dispatch, so stock and consumption reports net to zero. The receiving branch and the
  requesters are notified.
- **Change** (`PATCH /api/inventory/stn/:id/edit`, `{ reason, taxForm?, lines?: [{ stnLineId, quantity }] }`):
  the legacy edit of the issued quantity and tax form. Extra units come from the indent line's back order (or
  free stock on a direct STN); fewer go back to it. A line set to 0 leaves the STN; every line at 0 is refused
  (cancel instead). Cases follow: extra units go into the first case holding the part, removed units come out
  of the last case first, and an emptied case is removed. VAT is worked out again. Each change is kept in
  `StockTransferNoteEdit` (legacy `CSSTNEditLog`) and shown on the STN.
- After a **closed back order**, cancelling or reducing the STN puts those units back on back order (the indent
  reopens); the units written off when the back order was closed stay closed.
- An edit and a handheld pick of the same indent lock the indent row and run one after the other.

## Cancel an SRN

Legacy SRN cancel (`countersale` trantype R, cancel = Y): CPD 12 (last August 2024), KP 34 (last 2020), always by the
supervisor login within a few days, with the reason stamped in the remark ("Wrong Store Selected", "Recorded Twice",
"Double Entry"). The record stayed, its stock left, and a new SRN was posted.

`POST /api/inventory/transfer-mrns/:id/cancel`, `{ reason }`, the Cancel SRN button on the STN; permission
`stock:mrn:cancel` (Admin, General Store Manager, SuperAdmin) at the receiving branch. The SRN keeps its number and is
marked cancelled with who, when and why; its received stock is taken back out by dated `TRANSFER_IN` reversals; the
STN lines give back the received, damaged and short quantities; the STN reopens (Dispatched, or Partly Received if
other SRNs stand) with its cases back to Dispatched; and the indents are re-derived (In Transit, or Partly Received),
with the reason in their history. The STN is then received again on a new SRN. A pending shortage approval is
dropped. Refused once any received unit has left stock. A cancelled SRN does not block the sender from cancelling or
changing the STN. A migrated SRN with no STN just has its stock taken back out. Cancelled SRNs are left out of the SRN
register and shortage report.

## Printed documents

The STN page prints the **STN** (the paper that travels at Kia Plaza and Abuja: both branches with addresses,
indents, tax form, lines at the dealer rate, VAT, net amount in words, signatures) and the **packing list cum
gate pass** (CPD: gate pass number, courier, waybill, courier date, weight, and each case with its packer and
contents). The indent page prints the **pick list** in bin order with a blank Picked column, the paper fallback
when the handheld is not used. A cancelled STN prints as cancelled and its gate pass as void. All three use the
shared print pieces in `client/components/print/`.

Every request body is optional except the indent itself and a rejection reason. An empty
approve, dispatch or receive call handles the common case: approve everything, ship
everything in one case, and receive everything in good condition.

On the Stock Transfers list, **To supply** shows the indents other branches raised on your branch (legacy
Branch Indent From Other Branches) and **Requested** the ones your branch raised.

## Statuses

```
DRAFT → SUBMITTED → APPROVED → PICKED → IN_TRANSIT → PARTIALLY_RECEIVED → COMPLETED
                                    │   ▲
                                    ▼   │ pick back order
                             PARTLY_DISPATCHED ──(close back order)──► IN_TRANSIT / COMPLETED
SUBMITTED → REJECTED
DRAFT | SUBMITTED | APPROVED | PICKED → CANCELLED   (only before anything ships; reserved stock is released)
```

The status history also records the stages that happen inside dispatch and receipt:
`STN_CREATED`, `PACKED`, `DISPATCHED`, `MRN_CREATED` and `RECEIVED`. `GET /indents/:id`
returns a `progress` array built from that history, ready for a stepper.

After approval the status follows the quantities: `PICKED` while a picking list is open,
`PARTLY_DISPATCHED` while part of the approved quantity is still to ship, then `IN_TRANSIT`,
`PARTIALLY_RECEIVED` and `COMPLETED` as the STNs are received. An indent stays `APPROVED` when
nothing was available to pick. `PATCH /indents/:id/pick` retries once stock arrives.

## Stock rules

- **Reserve at picking.** Picked quantities move into `reservedQuantity`. Part issuance and
  the older transfer dispatch now check available stock, so they cannot use reserved units.
- **Deduct once at dispatch.** The indent status is claimed with a conditional update before
  any stock is touched. A second or concurrent dispatch fails with 409 and changes nothing.
- **Post once at receipt.** Receipts lock the indent row. Each STN line keeps running received,
  damaged and short totals, and a database check constraint stops a line from ever being
  received for more than was dispatched.
- **Partial receipts.** Each receipt generates its own SRN. The indent stays
  `PARTIALLY_RECEIVED` until everything is accounted for.
- **Shipping less than picked.** The unshipped difference is released and added to the
  line's back order, to go on a later STN.
- **One open pick per indent.** A partial unique index allows only one `OPEN` picking list per
  indent. Each indent line tracks `dispatchedQuantity`, and a check keeps it within the approved quantity.
- **Damaged items** are recorded on the SRN but not added to stock. `closeShort: true`
  records anything still outstanding as missing and closes the transfer.

## Alternate parts

On approve or pick, set `supplyPartId` on a line to send an alternate from the same
main-and-alternate family. The picking list and STN lines both keep
`requestedPartId` and the supplied `partId`, plus an `isAlternate` flag.
`GET /indents/part-lookup` lists the alternates with their stock at the supplying branch.

## Documents

Documents are created only by the actions above. These endpoints are read-only:
`/picking-lists`, `/stn`, `/stn/:id`, `/cases/:id`, `/packing-lists/:id` and `/transfer-mrns`.
Each packing list carries a gate pass number from the shared gate pass series (legacy "Packing
List cum Gate Pass"), the courier, waybill, consignment weight and courier date (legacy Courier Date; the
dispatch date when left blank). The picking list records the picker's name.
An SRN has `source = BRANCH_TRANSFER` and points to the STN and the supplying branch;
a Mobis MRN has `source = MOBIS` and points to its MIT. A database check keeps the two apart.
SRNs are numbered from the `SRN` counter and MRNs from the `MRN` counter, as legacy kept them in separate
tables, so the same number can be both an MRN and an SRN: a receipt number is unique per `source`.
Transfer receipts made before 2026-12-04 kept their MRN-series numbers; the SRN counter starts after them.

Document numbers follow the legacy format: the year followed by six digits, such as
`2026000132`. Each document type has its own counter in `DocumentSequence`. When legacy
documents are migrated, set each counter to the highest migrated number for that year so
new numbers do not collide.

## Notifications

Dashboard notifications only. There is no XLS download and no email step. Each person gets
one notification per event, even if they qualify more than one way.

Recipients are chosen by **permission, not role name** (`server/src/shared/notificationAudience.ts`): the users
who hold the permission needed to act, at the branch that has to act. Per-user grants and denials count, so a
user given `transfer:dispatch` on their own account is told and a user denied it is not. "Cross-branch" adds
users who hold the permission with `inventory:cross-branch` (general store managers) at any branch. Super
admins are not sent these day-to-day notices.

| Event | Recipients |
| --- | --- |
| Indent submitted | `transfer:approve` at the supplying branch, plus cross-branch |
| Indent approved or rejected | Requester, `transfer:receive` at the requesting branch |
| Missing parts (back order) | `transfer:approve`, cross-branch only |
| Picking list ready | `transfer:dispatch` at the supplying branch |
| Dispatched (STN, cases, packing list and gate pass in one message, naming every indent on the STN and any back order still to come), and direct STN dispatched | Requesters, `transfer:receive` at the receiving branch |
| Stock arrived for a back order | `transfer:dispatch` at the supplying branch, plus cross-branch |
| Back order closed | Requester, `transfer:receive` at the requesting branch |
| Indent lines cancelled | Requester, `transfer:receive` at the requesting branch, `transfer:dispatch` at the supplying branch |
| SRN generated or transfer received | `transfer:dispatch` at the supplying branch, plus cross-branch |
| Damaged or short quantities | Users who may approve the shortage (see [Shortage / damage approval](#shortage--damage-approval-legacy-se-approval)) |
| Indent cancelled | Requester, and `transfer:approve` / `transfer:dispatch` at the supplying branch if it was already submitted |
| STN cancelled or changed before receipt | Requesters, `transfer:receive` at the receiving branch |
| Low stock (at or below minimum stock) | **Store staff only**: StoreOfficer and BranchStoreManager at the branch, and every GeneralStoreManager. No other role, whatever its permissions. The dashboard's low-stock banner is likewise shown to store roles only. |

## Shortage / damage approval (legacy S/E approval)

Legacy let only users with **Can Approve Shortage/Excess in MIT/BIT** approve the shortage on a receipt
(`SEApprovedBy`). The branch used it on 47 of 862 BIT receipts, Abuja on 51 of 108, and CPD on 21 MITs.

- An MRN for a Mobis MIT or an SRN for a branch STN that records damaged or short units starts as **awaiting approval**
  (`discrepancyStatus = PENDING`). Stock is posted at receipt as before; approval accepts the shortage, it does
  not hold the goods. Receipts cannot exceed what was invoiced or sent, so there is no excess to approve.
  Vendor receipts are not included.
- Users with `stock:discrepancy:approve` for the receiving branch (or with `inventory:cross-branch`) are notified.
  They approve from the MRN card on the MIT page or the SRN card on the STN page, or from the **Shortage Approvals** queue (`/inventory/discrepancies`, reached from the notice on the MIT and STN
  lists, not the sidebar), with an
  optional remark. The receipt then shows who approved it and when. Audited as `STOCK_DISCREPANCY_APPROVED`.
- Granted by default to Admin and General Store Manager (and every SuperAdmin).
- `GET /api/inventory/discrepancies` lists pending receipts; `PATCH /api/inventory/mrn/:id/approve-discrepancy`
  (`{ remark? }`) approves one. Only a pending receipt can be approved, so two approvers cannot both approve it.
- Existing Mobis and transfer MRNs with damaged or short units were set to pending by the migration.

## Permissions and branch access

The existing transfer permissions apply: `transfer:create`, `transfer:approve`,
`transfer:reject`, `transfer:cancel`, `transfer:dispatch`, `transfer:receive` and
`transfer:read`. Branch users can create, submit and receive only for their own branch.
They can approve, pick, reject and dispatch only when their branch is the supplier. Users
with `inventory:cross-branch` and super admins can act on any branch.

## Legacy mapping

| Legacy | New |
| --- | --- |
| `BranchIndentDetail` (orderid, UrgentQty, Qty, BackOrdQty, Rate, VIN, Registrationno, Model, Jobno, JobDate, AuthorisedBy, ApprovalDate, partflag) | `BranchIndent` and `BranchIndentLine` |
| `PickingHead`, `PickingDetail` | `PickingList`, `PickingListLine` |
| `countersale` with trantype `M`, and `csissue` (parts STN; `OrderNo` = indent, empty on a direct STN) | `StockTransferNote` (linked to its indents), `StockTransferNoteLine` |
| HHDC `BI` picking downloads (one indent each; picker recorded) | `PickingList` with `pickerName`; picking on the handheld: [handheld.md](./handheld.md) |
| `CaseHeader` and `CaseDetail` with trantype `CB` | `TransferCase`, `TransferCaseLine` |
| `CaseHeader` with trantype `PB` (PackId, WayBillNo, CourierName, ConsignmentWeight) | `PackingList` |
| `CaseHeader` / `CaseDetail` with trantype `CC` / `PC` (counter-sale cases and packing lists) | The same `TransferCase` / `PackingList` tables with `counterSaleId` instead of `stnId`; see [part-sale.md](./part-sale.md#cases-and-packing-list) |
| `branchInTransithead`, `branchInTransitDetail` (PartOrdered vs PARTNO, QTYRECIEVED, QtyRejected) | The STN and its lines: the received, damaged and short totals on `StockTransferNoteLine` |
| SRN number on the BIT tables | `MaterialReceiptNote` with `source = BRANCH_TRANSFER`: an SRN with its own number series (legacy `countersale` trantype `R`, "Stock Rec. No.") |

The legacy `STN` and `SRN` tables hold vehicle transfers (VIN, engine and key numbers), not
parts, so they are not part of this mapping.

## Tests

`stockTransfer.logic.test.ts` covers the business rules without a database. The database
tests in `stockTransfer.integration.test.ts` run the full flow, including races and partial
receipts. `stnChanges.integration.test.ts` covers VAT (reproducing ABJ STN 2025000027), local parts on a
direct STN, cancel and change before receipt, split cases on a direct STN and the courier date. They are skipped unless `TEST_DATABASE_URL` points at a separate, migrated
database:

```bash
cd server
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/danamotors_test npx prisma migrate deploy
TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/danamotors_test npx jest
```
