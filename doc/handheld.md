# Handheld jobs: count sheets, picking and MIT receiving

The handheld (Motorola MC3190, legacy HHDC) does four jobs: count a stock-taking sheet, pick a branch indent, pick a
customer purchase order (CPO), and check a Mobis MIT as it is unpacked. Counting rules are in
[stock-taking.md](./stock-taking.md). The device app (Kia Motors Handheld, KMHH) and the PC program (HHDC Link) are in
[`hhdc/`](../hhdc/README.md) in this repository. The store's guide is
[handheld-storekeeper-guide.md](./handheld-storekeeper-guide.md); the device itself (memory, cold boot, scanner) is
[handheld-device.md](./handheld-device.md).

In the legacy data only CPD uses picking and MIT checking, and still does: about 1,000 indent picks a year, a few dozen
CPO picks, and every Mobis MIT since 2021 checked line by line on the device before its MRN.

## Everything happens on the document's page (since 2026-10-28)

Store staff never open a program on the PC. A browser cannot reach the handheld (it is reached over USB through
Windows Mobile Device Center), so HHDC Link runs on each store PC with a cradle as a **station**: installed once by IT,
started at Windows sign-in, a tray icon and no window, no user sign-in. It authenticates with its own key.

```
page: Send to handheld ─► QUEUED ─► a station writes it to a docked handheld ─► SENT
      picker works it and presses Finish, docks ─► station collects the result ─► RECEIVED
      page: review, Post ─► UPLOADED (shown as "Posted")          any time before: Cancel ─► CANCELLED
```

| State | Page shows | Meaning |
| --- | --- | --- |
| `QUEUED` | Waiting for handheld | Goes to the next handheld docked at the **station chosen** on Send, or at any station of the branch when "Any station" was chosen (user decisions 2026-10-28, 2026-11-30). |
| `SENT` | On handheld (MC3190-1) | Written to that handheld and read back. |
| `RECEIVED` | Finished on handheld | The raw device result is stored on the job (`result`, JSON) and **not applied**. The page shows it with what still needs a choice. |
| `UPLOADED` | Posted | Applied once, through the same code as before (`HandheldService` apply / `StockTakeService.uploadSheet`). |
| `CANCELLED` | Cancelled: remark | By hand, or by the web getting there first (below). A received result is kept on the job, never applied. |

One active job per source (partial unique indexes over `QUEUED`, `SENT`, `RECEIVED`).

**Station** (2026-11-30, user: best practice; legacy kept the download's `StoreLocation`). Send to handheld asks for
the station: each of the branch's stations with Online/Offline and the handheld docked there, or **Any station of the
branch**; a branch with one station has it chosen. `HandheldDocument.targetStationId`: only that station claims the
job (null = any). While the job waits, **Change station** (on the document's Handheld card and in Settings > HHDC,
same permission as Send; `PATCH /handheld/documents/:id/station`, `stationId` null = any) sends it to another station:
for a PC that is off or broken, or the wrong store. A station writing it at that moment loses its claim, so its
confirmation is refused and it removes the file. A job already on a handheld stays there: cancel it and send it again.
Revoking a station frees its waiting jobs to any station. Any station of the branch may collect a finished result.

**Picker** (2026-11-30): the branch's current employees, **store staff first** (a designation naming the store or spares,
e.g. Stores Staff, Store Keeper, Spares Manager, or a login with a store role); the rest behind **Show all staff**, as
on the count sheet's Checker list. Legacy CPD pickers were Stores Staff on nearly every job, now and then a supervisor,
an auditor or accounts, so nobody is left out.

**Posting** is where the store makes the choices the device cannot: the reason for picking lines the picker never
reported (default *Not found*), and ZERO or RELEASE for a sheet's uncounted parts. MIT: posting marks it **Verified**
and the page opens Generate MRN filled in from the counts.

What posting does:

| Job | Effect |
| --- | --- |
| Count sheet (`COUNT_SHEET`) | The counts are uploaded to the stock taking, once, as from the count screen. While a sheet has an active job, counts cannot be typed on its page. |
| Indent pick (`INDENT_PICK`) | Each reservation drops to what was picked. The short goes back to the indent line's back order, the same rule as dispatch. If nothing at all was picked, the picking list is cancelled and the indent can be picked again. A picking list whose pick is posted is not offered again (its lines are fixed at approval). |
| CPO pick (`CPO_PICK`) | Each reservation drops to what was picked. The short goes back to free stock. What was found becomes the line's `handheldCheckedQuantity`; a later send carries only picked units not yet checked (e.g. picked after the post), so Send to handheld is not offered while every picked unit is checked. Billing uses checked units first; releasing the pick clears them. |
| MIT check (`MIT_RECEIVE`) | The MIT becomes **Verified**. Nothing goes into stock. The store checks and posts the MRN, filled in from the device counts. Lines the checker never reached start at the invoice quantity. |

The handheld counts whole units only: a scan is one unit, and the device's quantity field takes whole numbers. A part
whose unit allows decimals (litres, for example; see [masters.md](masters.md#simple-code-lists)) is counted, picked or
received on the web screens when a fraction is needed.

A picker who scans a part that does not match the line is asked, as in legacy ("picked part does not match the required
part, continue?"): **pick it in its place**, or only note that it was found. Picked in its place, scans of that part
count on the line and posting moves the line's reservation to it: an indent's picking line supplies it as an alternate
(it ships on the STN, the requested part kept for traceability), and a CPO moves the picked quantity to a line for it at
its own retail rate, so the bill shows the part that went. Legacy did the same (`TICKETDETAIL.part` is the picked part,
`partordered` the ordered one): 2019 to 2026 at CPD, 2,258 indent and CPO lines had a part that did not match, and on
2,047 of them it was picked (on the other 211 nothing was). One line
picks one part: the device refuses to switch a line that already has units picked. Posting is refused when the part is
not in Part Master, is blocked, cannot be indented from CPD (local, used or repaired), or is not free in stock.

Each picking line shows the ordered part's **flag** (source, legacy `PartFlagOrdered`) beside the bin, and the document
date is in the header (legacy BI date). Menu > **Pick another flag of this part** lists the part's other source records
that the document may take (an indent offers only sources CPD supplies); choosing one is the same as picking a
substitute. A source record has its main part's number (since 15 Dec 2026), so the device keeps the flag picked with
the substitute ("96611P2700 flag L"), scans of the label count for it, and the upload sends `scannedPartFlag`; a
scanned number without a flag is the main part. A device on the earlier app sends no flag and its flag pick comes
back as the ordered part, so update every device to this version when the change goes live. Legacy kept the flag picked apart from the flag ordered; it differed on 24 of about 150,000 CPD lines.

**Part not found** (legacy HHDC, since 2026-12-01): a picking scan that is no part in Part Master is refused with
"Part not found: <code>. Scan again." and a beep; nothing is recorded and no substitute question is asked. A Kia label's
other barcode (29169240000) used to become a substitute. Legacy refused such codes from its device part table: none of
CPD's 189,488 picked lines carries a part missing from Part Master. The station puts every part number on the handheld
(`parts.txt` next to the app, about 0.5 MB, letters and digits only, sorted) whenever the heartbeat's `partsVersion`
(part count / latest change) differs from the handheld's copy, before it delivers jobs. The line's own part and flag records
always count. With no list (an older station), nothing is refused: the code's shape proves nothing, as Part Master
has all-digit part numbers of 10, 11 and 12 digits (23110237801 at CPD). Posting still refuses a part missing from Part
Master.

A part found in an MIT case that is not on the MIT is recorded as an exception and never posted.

As on the legacy BI and CPO pick screens, each picking line shows its **rate** beside the description (the indent
line's unit rate, the CPO line's retail rate; the line's `rate`, a trailing field of the device file since 2026-11-30;
hidden while another part is picked in its place, which has its own rate; none on an MIT). Menu > **Order lines by
part no.** / **Order lines by bin** is the legacy "Pick Part by BIN / by Part No." choice: lines arrive in bin order,
the same line stays on screen, the F1 list says which order is in use, and nothing saved changes.

Posting and dispatch stay two steps, as in legacy: the upload (Branch Indent from HHDC) and the STN (Pick from STN) were
separate there too. At CPD in 2024 to 2026 the STN came minutes to days after the upload, and about a third of STNs
combined several picked indents of one branch, which Dispatch to branch does.

### Why count sheets are a job type, not fields on the sheet

Count sheets reuse `HandheldDocument` (type `COUNT_SHEET`, source `stockTakeSheetId`) so there is one queue, one
station protocol, one result store and one status card for all four jobs. A sheet job has no `HandheldDocumentLine`
rows: its lines are the sheet's own, and the device file is built from the sheet as before. The checker stays a user
on `StockTakeSheet.checkerId` (the send dialog may change it); the job keeps the name in `pickerName`.

## When the web gets there first

If the source changes on the web while its job is active, the job is cancelled with a remark, so a stale result can
never be posted over the change: the picking list dispatched or its lines cancelled, the CPO billed or released, the MIT
received on an MRN or cancelled, the count sheet or its stock taking cancelled, or the sheet's counts uploaded
directly. Posting is also refused if a reserved quantity changed after the job was sent.

On the device: a cancelled job that was never started is removed at the next dock. One with entries is kept there and
the page says so; nothing from it is posted.

## Stations

Registered on **Settings > HHDC** by `handheld:stations` (seeded for SuperAdmin and Admin): branch and PC name.
The key (`<stationId>.<secret>`) is shown once; only the sha-256 of the secret is stored. **New key** replaces it,
**Revoke** stops the PC at once. The page (a card on Settings, no longer in the Inventory menu) first lists what is **ready for the handheld** and not sent yet (count sheets, indents to pick for transfer, CPOs, MITs), each linking to the page it is sent from, for the types the user may send. It also shows each station (online when it sent a heartbeat in the last 2
minutes, the docked handheld, HHDC Link version, last problem), the handhelds (named MC3190-1, -2 … at first dock,
renamable, app version, failed app updates) and every job not yet posted. Anyone who can read one of the four screens
sees it.

The station, while a handheld is docked: reads its id from `\Application\Danamotors\device.txt` (written at first
contact), installs the bundled device app if the device copy differs, reports the job files on the device, then does
what the server answers per file (COLLECT, REMOVE, KEEP), and writes the branch's waiting jobs. It never overwrites a
device file that has entries and never deletes a result before the server has it. Every 20 s it sends a heartbeat,
docked or not.

### Station protocol (`/api/handheld/station/*`, `Authorization: Station <key>`)

| Call | What |
| --- | --- |
| `POST /heartbeat` | Link version; the docked handheld (id, app version, app status) and its job files (`DOC` = job id, `SHEET` = sheet id; started, finished). Reply: the handheld's id and name, how many jobs wait, per file COLLECT / REMOVE / KEEP, and `partsVersion`. |
| `GET /parts` | Every part number in Part Master (`{ version, count, parts }`), fetched when `partsVersion` is not the docked handheld's. |
| `POST /deliveries/claim` | Takes every waiting job of the branch for the docked handheld under a 5-minute lease (`FOR UPDATE SKIP LOCKED`: two stations never take the same job). Returns what to write. |
| `POST /deliveries/:id/confirm` | Written and read back: `SENT`. Answers `CANCELLED` if it was cancelled meanwhile (the station removes the file). |
| `POST /deliveries/:id/release` | Could not write it (e.g. a file with entries in the way): back to the queue. |
| `POST /results` | A finished result. Stored as `RECEIVED`. The same result again changes nothing (a sheet's `countedAt` times are left out of the comparison, as the station stamps them when the device clock is wrong); a different result for a received job is refused (409). `clear: true` lets the station delete the device copy. A sheet the old HHDC Link wrote (no job) gets a job created as received. |
| `POST /devices/:deviceId/cleared` | Cancelled jobs removed from the device. |

## Notifications (in-app, `HANDHELD_NOTIFICATION_TYPES`)

| Type | When | To |
| --- | --- | --- |
| `HANDHELD_WAITING_NO_STATION` | Sent while no station of the branch is online | Sender, branch store officers |
| `HANDHELD_WAITING_LONG` | Still waiting after 2 h (once) | Sender, branch store officers |
| `HANDHELD_DELIVERED` | On a handheld | Sender |
| `HANDHELD_RECEIVED` | Finished on the handheld, with a summary ("2 line(s) short") | Sender, users of the branch whose role may post that job |
| `HANDHELD_POSTED` | Posted by someone else | Sender |
| `HANDHELD_CANCELLED` | Cancelled by the web or by someone else, with the remark | Sender |
| `HANDHELD_STATION_OFFLINE` | A station missed heartbeats for 2 minutes **while jobs of its branch wait** (once per outage; PCs are off at night) | Branch store officers, Admin |
| `HANDHELD_INSTALL_FAILED` | The device app could not be installed on a handheld | Branch store officers, Admin |

A sweep runs every minute (`startHandheldSweep` in `server.ts`) for the timed notices and the cancel notices (cancels
happen inside other modules' transactions, so the sweep tells the sender after they commit).

## Permissions

Each job uses the permissions of the web screen it stands in for (unchanged):

| Type | Read | Send, post, cancel |
| --- | --- | --- |
| `COUNT_SHEET` | `stocktake:read` (an audit's sheet `stockaudit:read`) | `stocktake:manage` (`stockaudit:manage`) |
| `INDENT_PICK` | `transfer:read` | `transfer:dispatch` |
| `CPO_PICK` | `partsale:read` | `partsale:order` |
| `MIT_RECEIVE` | `stock:read` | `stock:update` |

Station keys: `handheld:stations`. Pickers and checkers do not sign in; they are chosen when the job is sent.

## API (users)

`GET /api/handheld/sources?type=`, `GET /api/handheld/pickers`, `GET /api/handheld/documents` (filters `type`, `status`,
`branchId`, `sourceId`, `indentId`, `stockTakeId`), `POST /api/handheld/documents` (queues; `manual: true` is the IT
tool, which writes the device itself), `GET /api/handheld/documents/:id` (with `review` when received),
`POST /api/handheld/documents/:id/post`, `POST /api/handheld/documents/:id/upload` (IT tool: receive and post in one
step), `PATCH /api/handheld/documents/:id/cancel`, `GET /api/handheld/stations/status`, `GET|POST /api/handheld/stations`,
`POST /api/handheld/stations/:id/rotate-key`, `PATCH /api/handheld/stations/:id/revoke`, `PATCH /api/handheld/devices/:id`.
See Swagger (`/api/docs`, tags Handheld and Handheld Station).

HHDC Link's window remains the IT tool (register the station, fault finding, manual send and receive); its CLI has
`station key|once|run` besides the earlier commands.

## Legacy mapping

| Legacy | New |
| --- | --- |
| `HHDCDownloadHead` / `HHDCDownloadDetail` with `DownloadType` BI or CPO (`Picker`, `QtyAllotted`, `QtyUploaded`, `PartOrdered` vs `Part`, `PickDate`) | `HandheldDocument` (`INDENT_PICK`, `CPO_PICK`) and `HandheldDocumentLine` (`expectedQuantity`, `quantity`, `scannedPartNumber` = the part picked in place of the ordered one) |
| `PartFlagOrdered` / `PartFlag` (flag ordered, flag picked) | The line's `partFlag` and `flagParts` (other source records) sent to the device; the flag picked is the substitute's own flag |
| Rate on the BI and CPO pick screens; "Pick Part by BIN" / "Pick Part by Part No." | The line's `rate` beside the description; Menu > Order lines by part no. / by bin |
| Short indent number typed on the legacy screen (141 expands to 2026000141) | The indent search: a number of up to six digits matches indent numbers ending in it |
| Physical stock download / upload to the HHDC | `HandheldDocument` (`COUNT_SHEET`) over a `StockTakeSheet` |
| Count screen "Bin Location Wise" / "Part Wise" (legacy `PerpetualStockParts`, "Part scanned does not match with the required part", "check/pick this part from its other Bin Locations?") | Count menu > **Walk the sheet** (device `SheetWalk`, 2026-12-01): part by part in sheet order, or bin by bin from the bin list; counted parts drop out; F4 skips; another part asks first; a part in several bins is offered bin by bin. Device only, no server change |
| Device part table and "Part not found." on the BI / CPO pick screens | `parts.txt` from `GET /handheld/station/parts`; see **Part not found** above |
| Legacy device main menu: Customer Purchase Order, Branch Indent, Material In Transit, Branch In Transit, Perpetual Stock Taking, Annual Stock Taking, Stock Audit, Exit | Home: **Stock count**, **Branch indent picking**, **CPO picking**, **MIT receiving**; **Esc** exits. The three stock buttons (one device file each in legacy) are one Stock count list: each sheet's row says **Annual count**, **Perpetual count** or **Stock audit** (sheet header `countType`, optional, ignored by older apps; since 2026-11-28). Branch In Transit is not carried over (below) |
| Cancelling a download (`CancelledDt`; `allottedcancel` keeps the allotment) | Cancel on the page; reservations stay with the picking list or CPO, which have their own release |
| Device File Details / Deletion of Downloaded … from HHDC (totals of lines and quantity to be checked and checked, Remarks, Cancel Download) | Each job on the handheld card: lines to pick, receive or count and quantity to pick or receive, then lines and quantity checked once the handheld reports; **Cancel** takes a remark. A count sheet's quantity to check (system stock) is not shown: audits count blind |
| MIT `pctohhdc` / `hhdctopc`, `Downloadno`, `AllottedTo`, `RCVDQTY`, `DMGDQTY`, `Newpart` on `MATERIALINTRANSITDETAIL` | `HandheldDocument` (`MIT_RECEIVE`): lines carry received and damaged; `extra` lines are the legacy new parts |
| MIT "Update Bin" (`Newlocation`) | Not carried over: never used (the new bin always equals the old one) |
| BIT receiving on the device (`AEBIT.sdf`) | Not carried over: no use since 2014; branches receive the STN on the web |
| "Load Parts from HHDC" on the Pick List for Countersale/Challan | The counter-sale bill takes picked CPO lines first |
| The PC download/upload screens, run by the store | The page's Send / Post; the station moves the files unattended |
