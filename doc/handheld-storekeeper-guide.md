# Handheld: storekeeper guide

For the store staff who send jobs to the handheld and post what comes back (all in Danamotors, in the browser), the
checkers and pickers who work on the handheld, and a short part for IT at the end. What the handheld itself is and
how it behaves (memory, cold boot, scanner) is in [handheld-device.md](./handheld-device.md); the server side is in
[handheld.md](./handheld.md).

## Before you start

- Everything starts and ends on the document's page in Danamotors: the count sheet, the indent, the customer order
  (CPO) or the MIT. **Nobody at the store opens a program on the PC.** A small program on the store PC (the *station*)
  moves the jobs to and from the handheld by itself.
- The handheld only gets new jobs, and only gives back finished ones, **while it sits in its cradle** on a store PC
  that runs the station. Any cradle PC of the branch will do. Wake the handheld with its power button when you dock it.
- Sending and posting are done by the people who may do it on that page today: stock taking (the store manager or a
  supervisor), dispatch for an indent, customer orders for a CPO, stock for an MIT. Checkers and pickers only work on
  the handheld; they need no Danamotors login for it.
- Counting and picking need no network. Only docking does.
- Each handheld has a name (MC3190-1, MC3190-2 …) on a label. The page tells you which handheld has the job.

## The handheld box on the page

| You see | It means |
| --- | --- |
| **Send to handheld** | Choose the checker or picker. The box shows "Handheld docked at STORE-PC1", or "Station online, no handheld docked: the job will go to the next handheld docked", or "No handheld station online at …" (then sending is not possible: call IT). |
| **Waiting for handheld** | Sent. It goes to the next handheld docked at your branch. |
| **On handheld (MC3190-1)** | It is on that handheld. Give the handheld to the checker or picker. |
| **Finished on handheld** | The handheld came back to the cradle after Finish. Check the result on the page and click **Post**. |
| **Posted** | Done. |
| **Cancelled** | With the reason. Cancel is possible until it is posted. |

You also get a notification when the job reaches a handheld, when it comes back finished, and if it waits more than
2 hours.

## 1. Send a sheet to the handheld

1. In Danamotors, create the stock taking and **Issue count sheet** to the checker, as usual.
2. Open the sheet. In the **Handheld** box click **Send to handheld**, check the checker, click **Send to handheld**.
3. Dock a handheld (or leave it docked). The box shows **On handheld (MC3190-1)** within a minute. Give that handheld
   to the checker.

While the sheet is with a handheld, counts cannot be typed on the sheet's page, so the two never add up twice.

## 2. Count (checker, handheld)

Start **Kia Motors Handheld** from the desktop (or **Start > Programs > Kia Motors Handheld**). It also switches the scanner on (DataWedge) if it is off, so the trigger works.

1. Pick the sheet in the list and press **Enter**.
2. Scan or type the **bin**, press **Enter** (or just scan: it moves on by itself).
3. Scan or type the **part**. The description appears, and the system stock if the sheet shows it.
4. Type the **quantity**, **Enter**. Type the **damaged** quantity if any, **Enter**. Add a **remark** if needed, **Enter** to save.
   Every entry is saved at once. If the battery dies, only the entry you were typing is lost.
5. The next part goes in the same bin. For a new bin press **F3**.

If you reopen a sheet, the bin of your last entry is already filled in.

### Counting by scan (no typing)

For many pieces of the same part, let each scan count 1. Press **Esc**, then **4** (Scan mode), then:

- **2** each scan adds 1: scan the bin once, then scan each piece. The screen shows the part and the total so far in that bin.
- **3** each scan removes 1: use it when a piece was scanned twice by mistake. Press Esc, 4, 2 to go back to adding.
- **1** you type the quantity (the normal way). Use this for damaged pieces and remarks.

The handheld remembers "each scan adds 1" the next time it starts. A scan with no bin chosen asks you to scan the bin first.

### What is left to count (F1)

Press **F1** (or Esc, then 2) to see the parts of the sheet that belong to the bin you are in and are not counted yet ("A-1: 3 of 12 parts left"). Type or scan the start of a part number to find that part anywhere on the sheet; it shows its bin and what is already counted. **Up/Down** to choose, **Enter** to count it, **Esc** to go back.

**Which bins are left.** With no bin chosen, F1 shows the sheet's bins instead ("40 bins, 12 with parts left"), each with "3 of 6 left" or "done". In the parts list, **F1** switches to the bins and back. Type the start of a bin to shorten the list. **Enter** on a bin makes it your bin and shows its parts left. A part kept in several bins (for example `1D3/1D2`) shows under each of them.

### Walk the sheet (the handheld asks for each part)

As on the old handheld's *Part Wise* / *Bin Location Wise* choice: press **Esc**, then **5 Walk the sheet**.

- **1 Part by part:** the handheld shows **NEXT:** the part to count, its description, its bin(s) and how many parts are
  left, and puts the bin in the Bin box. Go to the bin, scan the part and count it. Parts already counted are left out.
  The order is the sheet's order (part number order, or bin order for a sheet made from a bin range).
- **2 Bin by bin:** choose the bin from the list (type its start to find it). The handheld asks for that bin's parts one by
  one. When the bin is done it goes on to the next bin with parts left.
- **F4 Next** skips the part. Skipped parts come round again at the end. (With something typed in the Part box, F4 clears
  it first.)
- Scan another part and the handheld asks **Not the part asked for. Count it anyway?** Press 1 to count it, Esc not to.
- A part kept in several bins (`1D3/1D2`): after you count it, **Other bins** offers the next bin. Press 1 to go there,
  2 for the next part. Bin by bin asks for it in each bin.
- **Esc, 5** again: **Previous part**, or **Stop walking** to scan freely.

Things the handheld tells you (a bad scan, a part not on the sheet, or a different bin also makes the handheld beep):

| Message | Meaning |
| --- | --- |
| **NOT ON THIS SHEET** (red) | The part is not on your sheet. It asks before saving. Press 1 to count it anyway. It will be reported to the store. |
| **Sheet bin is ...** / **Sheet bins are ...** (red) | The part is in none of the bins the sheet has for it. You can still count it; the store moves it with **Update bins** after the count. A part with several bins (`1D3/1D2`) is fine in any of them. |
| **No bin** | You are saving with the Bin box empty. Press Esc and scan the bin label; press 1 only if the part really has no bin. |
| **Already counted here** | You counted this part in this bin before. Press **1** to add to it, **2** to replace it. (Not asked in the scan modes: the scan just adds or removes 1.) |
| **Is this a bin?** | You scanned a part label into the Bin box. Press **1** to count it as the part in the bin you are in (usually what you meant), **2** only if it really is a bin, or Esc to scan the bin again. |
| **The bin cannot be UNDEFINED** | Shown as soon as you enter it. Type or scan the real bin. |

The same part in two different bins is two entries. That is normal.

Keys: **Enter** next, **F1** what is left / bins / find a part, **F2** review, **F3** new bin, **F4** clear the part, quantity and note (the bin stays; while walking: next part), **Esc** menu. In dialogs press the number shown.

### Review and finish

- **F2** shows all entries. **Enter** (or 1) edits, **F3** (or 2) deletes.
- When the sheet is done press **F4** (or 3) on the review screen to **Finish sheet**. It shows how many parts have no count. After finishing, the sheet is **locked**.
- Finish only when you are sure. If you finish by mistake, tell the store before the sheet is received.

## 3. Bring it back and post

1. The checker puts the handheld back in the cradle after **Finish sheet**. Within a minute the sheet's page shows
   **Finished on handheld**, and you get a notification.
2. On the sheet's page check the counts and the list of parts with no count.
3. Choose what happens to parts nobody counted. You must choose:
   - **ZERO**: they were not found. They are counted as none and show as a shortage. Use this when the checker counted everything on the sheet.
   - **RELEASE**: not counted yet. They go back so another sheet can count them. Use this when the sheet was only part of the job.
4. Click **Post**. It is posted once; the handheld copy is removed by itself.

A sheet is posted once only: the system adds counts up, so a second post would double the quantities. The page and the
server refuse a second post.

If the stock taking or the sheet is cancelled while the sheet is on a handheld, the job is cancelled. If the checker
had not started, it disappears from the handheld at the next dock; if they had, their counts stay on the handheld and
are not posted.

After posting, check the counts on the Stock Taking screen, then continue as usual (correct counts, complete, S/E confirmation).

## Picking an indent or a CPO, and checking a Mobis MIT

The same handheld does three more jobs: pick the parts reserved for a branch indent or a customer order
(CPO), and check a Mobis MIT case by case as it is unpacked.

**Send.** On the indent (with stock reserved on its picking list), the CPO (with stock picked) or the MIT (in transit),
click **Send to handheld** in the **Handheld** box and choose who will pick or check it. It goes to the next handheld
docked at the branch. One job can be on only one handheld at a time.

**Pick or check (handheld).** Open Kia Motors Handheld. Jobs are listed after the count sheets (*PICK Indent ...*,
*PICK CPO ...*, *CHECK MIT ...*). The screen shows one line at a time, in bin order (an MIT in case order): the bin or
case, the part and how many to pick.

- Scan the part: each scan adds 1. When the line is complete the next line comes up by itself. You cannot pick more
  than is reserved, or receive more than the invoice says.
- Picking: a code that is no part (for example the other barcode on a Kia label) shows **Part not found. Scan again.**
  Nothing is recorded. Scan the part number barcode.
- Scan a bin or case label to jump to its line. **Up/Down** moves between lines; **F1** lists all lines.
- **F2** types the quantity instead of scanning.
- Picking: if you find fewer than needed, **F3** asks why: *Not found*, *Damaged*, *Less in the bin* or *Other*. The
  short quantity goes back (to the indent's back order, or to free stock for a CPO).
- Picking: if you find a different part (a new part number), scan it and choose **Record it as found instead**. It is
  not picked; the store decides whether to send it.
- MIT: **F3** switches scans to *damaged* and back. A part in the case that is not on the MIT can be recorded as an
  extra part; it does not go into stock.
- **F4** finishes. Picking asks the reason for every short line first. After finishing, the job is locked.

There are no prices on the handheld.

**Post.** Dock the handheld after **F4** (Finish). The page shows **Finished on handheld** with the lines that need a
look (short, damaged, a part found instead, notes, parts not on the MIT). If the picker did not report some lines,
choose the reason for them. Click **Post**. It is posted once.

- Indent: the picking list now holds what was really picked; the short goes to the back order. Dispatch as usual.
- CPO: the short goes back to free stock. Bill as usual; the bill takes the picked quantities.
- MIT: Post marks the MIT **Verified** and opens **Generate MRN**, filled in from the handheld. Check it and post it.

If the indent was dispatched, the CPO billed or released, or the MIT received or cancelled on the web first, the job is
cancelled (you get a notification) and its result is never posted.

## Switching the handheld off

The handheld cannot be shut down like a phone. It has no "Power off" menu.

- **To switch it off, press the power button once.** The screen goes dark and the handheld sleeps. Press it again to
  wake it. Nothing is lost: the handheld saves after every scan. Asleep, it uses very little battery.
- **At the end of the day,** put it to sleep and leave it in the cradle or on charge.
- **If it hangs, restart it:** hold the power button for about 5 seconds, then let go. Its programs and saved work
  stay. After a restart, check that the trigger gives a red light (see Problems below).
- **Never press 1 + 9 + power together.** That is a *cold boot*: it wipes the handheld's memory. Only IT does it,
  and only when holding the power button does not help.
- **Do not take the battery out, and do not let it run flat.** Without a battery the handheld keeps its memory for
  only a short time, then it is wiped as in a cold boot: the old HHDC program on it is lost. Kia Motors Handheld and
  its jobs come back by themselves, but the old program does not.
- **Before putting it away for weeks,** charge it fully and put it to sleep.

## Problems

| Problem | What to do |
| --- | --- |
| "No handheld station online" on the page | The store PC with the cradle is off, or nobody is signed in to Windows on it, or the station is not running. Switch it on and sign in; if it persists, call IT. **Settings > HHDC** shows the stations. |
| The job stays **Waiting for handheld** | No handheld has been docked since. Dock one and wake it. |
| The job stays **On handheld** after the picker finished | Dock that handheld (the page names it) and wake it. The picker must have pressed **F4** (Finish). |
| The trigger gives no red light | The scanner program (DataWedge) is off, usually after a restart. Close Kia Motors Handheld (**Esc** on its home screen) and open it again: it starts the scanner. If that does not help: Windows Explorer > Program Files > DataWedge > DataWedge.exe. |
| The red light comes on but no beep and nothing appears | The scanner cannot read that label. Hold it 10 to 20 cm away, straight, with the line across the whole barcode. If a label never reads, type the part number. |
| The handheld does not react (screen frozen) | Restart it: hold the power button for about 5 seconds, then let go. Do not press 1 + 9 + power and do not take the battery out. If it still hangs, call IT. |
| The handheld switches off in the cradle | On the handheld: Control Panel > Power > Schemes > AC Power > Suspend: Never. |
| "Could not save" on the handheld | Free space is low or the file is damaged. Tell the store. Do not keep counting. |
| Date or time on the handheld looks wrong | Ignore it. The PC's time is used. |
| The result cannot be posted (red message on the page) | Cancel the job with a reason and send it again. |

## For IT: install and register a station

Once per store PC that has the cradle. The store never touches it afterwards. How the setup works inside is in
[hhdc/README.md](../hhdc/README.md) (`setup/`, and the Windows 7 notes).

1. In Danamotors open **Settings > HHDC > Register station** (needs `handheld:stations`), choose the branch, enter
   the PC name, and copy the key it shows (shown once).
2. On the PC, signed in as the Windows user that stays signed in at the store: extract `HHDC_Station_Setup.zip`
   (built by `hhdc\make_station_kit.ps1`) and double-click **HHDC Station Setup.exe** (on Windows 7 first
   **Windows 7 - Start here.cmd**). The key is filled in from the clipboard. Click **Set up this PC**. It installs
   Windows Mobile Device Center if missing, installs HHDC Link, starts the station and waits for a handheld.
3. Dock each handheld once: it is named (MC3190-1, -2 …) and the app is installed or updated by itself. Put a label
   with that name on the handheld (rename it on the web if you prefer another name).
4. On each handheld set Control Panel > Power > Schemes > **AC Power > Suspend: Never**, so it does not sleep in the cradle in the middle
   of a transfer.

If the antivirus removes the setup or HHDC Link, ask for an exclusion of the folder; do not switch the antivirus off.

The PC must stay switched on and signed in to Windows while the store works (the cradle link needs a signed-in user).
The tray icon: **Status…**, **Open HHDC Link (IT)** for manual send and receive and fault finding, **Open log folder**
(`%APPDATA%\Danamotors\HHDC Link\logs`, one file a day, kept 30 days), **Stop the station**. If the PC is replaced,
issue a new key on the web (**New key**) and enter it on the new PC; **Revoke** a PC that is no longer used.
