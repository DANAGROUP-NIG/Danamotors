# Dana Motors workshop system: job card and warranty guide

A tour of the workshop system for the people who will use it every day, and the script for the client dry run. It covers how a customer's visit is recorded from the first enquiry to the gate pass, and how warranty work is decided, claimed from Kia and settled.

You do not need to read it from start to finish. Read **Part 1** once, then go to the part for your role. Every step says who does it, where to click, what you should see and what to do when a button is grey.

**Contents**

- Part 1. Getting started
- Part 2. Bringing the customer in: enquiries and bookings
- Part 3. The job card, step by step
- Part 4. Warranty, recalls and claims
- Part 5. Tools you will use every day
- Part 6. Settings to check before going live
- Part 7. The dry run: accounts, data and running order
- Part 8. Questions and problems

---

## Part 1. Getting started

### 1.1 What the system does

Every vehicle visit is one **job card**. The job card moves through eight **steps**, and at each step one person holds it: the service advisor at check-in, the workshop supervisor and technician at diagnosis, the warranty officer for the warranty check, and so on. When a person finishes their step, the system hands the job to the next person and tells them with a notice. Nobody has to chase paper.

```
 Online enquiry ─┐
                 ├─> Booking ─> Job card:
 Phone or walk-in┘     1 Check-in ─> 2 Diagnosis ─> 3 Warranty ─> 4 Estimate
                       5 Repair ─> 6 Quality check ─> 7 Billing ─> 8 Delivery ─> Gate pass
                                       │
                 Warranty items ───────┴─> Warranty claim to Kia ─> Decision ─> Settlement
```

Step 3 (Warranty) only happens when the vehicle may be under warranty or in a campaign. Otherwise the job goes straight from Diagnosis to Estimate.

### 1.2 Signing in

1. Open the address your administrator gave you, for example `https://danamotors.danagroup.net`.
2. Type your email address and password and click **Sign in**.
3. You land on your **Dashboard**. Technicians land on **My jobs**.

Sign out with **Log out** at the bottom of the left menu. On a shared computer, always sign out before the next person signs in.

### 1.3 The screen

- **Left menu**: everything you are allowed to use. You only see what your role needs. On a phone the menu opens from the three-line button at the top left, and a bar at the bottom has your most used pages.
- **Branch**: the box at the top of the menu shows the branch you are working in, for example **Main Branch**. Lists show that branch only.
- **Search** at the top: type a plate, VIN, phone number, customer name or job number.
- **Bell** at the top right: your notices. A red number shows how many are new. Click a notice to open the job it is about.

### 1.4 The job card page

Open any job from **Job Cards**. Every job card has the same layout:

| Part of the page | What it tells you |
|---|---|
| **Header** (top) | Job number, plate, vehicle, customer and phone, a coloured status badge, and **Warranty** or **Non-warranty**. The line **With: (name and role) since (time)** says who holds the job now. **Promised delivery** shows the date and how long is left. |
| **Job file** button | Opens a side panel with the customer, vehicle, history and the **Activity** tab, which lists every step change with who and when. |
| **Print** button | The job card, the gate pass, the estimate, the signed approval and the picking list. |
| **Stepper** | The eight steps. Finished steps have a tick and the name of the person who did them. On a phone it folds into "Step 4 of 8: Estimate" with a progress bar. |
| **Finished steps** | One line per finished step, for example "Check-in completed by Chidi Eze, 29 Nov 2026, 12:57." Click a line to see what was recorded, read only. |
| **Current step** | The heading "Step N of 8: (name)" and the work for this step. |
| **Action bar** (bottom) | The main button for the step, for example **Send to workshop supervisor**. |

**Only the person who holds the job can change the current step.** Everybody else sees a yellow line, for example "Waiting for Chidi Eze (Service advisor). You can view this step but only the service advisor can update it."

**When the main button is grey, the reason is written beside it**, for example "Finish all work first: 2 items left." Do what it says and the button turns dark.

Money is always shown in naira with two decimals, for example ₦152,112.50. Dates and times are Lagos time, for example 29 Nov 2026, 16:00.

### 1.5 Who does what

| Role | Steps you own | Where you work |
|---|---|---|
| **Service advisor** | Receives enquiries and bookings, 1 Check-in, 4 Estimate, 7 Billing (with the billing officer), 8 Delivery | Appointments, Job Cards |
| **Workshop supervisor** (workshop manager) | Assigns the technician and bay, then confirms or returns the technician's findings in 2 Diagnosis; 6 Quality check; watches the workshop board | Job Cards (board) |
| **Technician** | Findings in 2 Diagnosis, 5 Repair | My jobs, on a phone |
| **Warranty officer** | 3 Warranty check, warranty claims to Kia, warranty settings | Job Cards, Warranty |
| **Billing officer** | Receives the advance in 4 Estimate, creates the invoice and records payment in 7 Billing | Job Cards |
| **Store officer** | Issues the parts the customer approved | Parts to issue |
| **Service manager** | Approves delivery on credit, estimation charge waivers, releasing a vehicle to someone other than the owner, advance exemptions (workshop managers can approve the last three too) | Job Cards |
| **CCU manager** | Reviews and approves online enquiries | Appointments |
| **Reception** | Campaign outreach calls, bookings | Campaigns, Appointments |

---

## Part 2. Bringing the customer in: enquiries and bookings

A customer reaches the workshop in one of three ways. All three end on a job card at **Step 1 of 8: Check-in**.

| How the customer came | Where it starts | Section |
|---|---|---|
| Asked online on the website | **Appointments**, **Enquiry Appointments** | 2.1 |
| Phoned or walked in to book a day | **Appointments**, **Service Appointments**, **New Walk-in** | 2.2 |
| Drove in today with no booking | **Job Cards**, **Open job card** | 2.5 |

### 2.1 Online enquiries (CCU manager, administrator)

An enquiry is a request the customer sent from the website: name, phone, vehicle, what they need and a preferred date. It is not a booking until someone approves it.

1. In the left menu click **Appointments**, then **Enquiry Appointments**.
   You see the **Enquiry Queue**: customer, phone, vehicle, branch, preferred date, status and when it was sent. The status filter starts on **Pending** (waiting for review).
2. Click a row (or **Actions**, **View**) to open the enquiry.
3. Read the request. Then either approve it or reject it.

**To approve and book it:**

1. Click **Approve & Schedule**.
2. **Customer**: start typing the customer's name, phone or code and choose them from the list. If they are new, click **Add new customer**; the form is filled from the enquiry, so check it and save.
3. **Vehicle**: click the box and choose the vehicle by plate. If it is not on record, click **Add new vehicle** and enter the plate, VIN and model.
4. **Scheduled Date & Time**: it starts at the customer's preferred date. Type the date and time as `dd/mm/yyyy hh:mm` and use the **am/pm** button beside it. Book inside working hours.
5. **Service** (optional) and **Review Notes** (optional, for staff only).
6. Click **Review & Confirm**. Check the line "This will create a new appointment for (customer) scheduled for (date and time)."
7. Click **Confirm & Approve**.
   The enquiry shows **Approved** and "This enquiry has been approved." A booking now exists under **Service Appointments**, and the customer's words become the booking's customer request.

**To reject it**: click **Reject**, write the reason and confirm. Use this for messages that are not workshop visits, for example a price list request.

If the vehicle already has an open booking, the system says so and does not create a second one.

### 2.2 A booking by phone or at the desk (service advisor, reception)

1. Click **Appointments**, then **Service Appointments**, then **New Walk-in**.
2. Fill in:
   - **Customer** and **Vehicle Reg No** (search as in 2.1, or add new);
   - **Workshop service type** (optional), for example PAID SERVICE (RG), FIRST SERVICE (1F);
   - **Branch** and **Scheduled date & time**;
   - the **customer requests**, one per line, in the customer's words, for example "60,000 km service" and "Squealing from the front brakes when stopping". At least one is required;
   - **Notes** (optional).
3. Click **Book appointment**.
   The booking appears in the list with its **booking number** (for example 2026000020) and the status **Booked**.

### 2.3 The booking list and statuses

**Service Appointments** lists every booking at your branch. Search by customer, plate or booking number, filter by date, status and source (**Walk-in** or **Online**).

| Booking status | Meaning |
|---|---|
| **Booked** | Waiting for the vehicle to arrive |
| **Job card opened** | The vehicle arrived and has a job card |
| **Booking cancelled** | Cancelled, with the reason |
| **Did not come** | The customer did not come on the day |

### 2.4 Opening a job card from a booking (service advisor)

When the vehicle arrives:

1. Find the booking in **Service Appointments**. Before the vehicle arrives, the **Booking details** button on its row opens the booking: change the time and requests (**Save booking details**), **Cancel booking** with a reason, or click **Customer did not come**. There is no separate appointment page; links to a booking open this window over the list.
2. Click **Check in vehicle** on the booking's row (or in **Booking details**). The **Check in vehicle** window shows the customer, the vehicle and the booked time. The customer, vehicle, service type and requests come from the booking; you do not type them again.
3. Complete:
   - **Current mileage (km)**: the reading on the odometer now. It cannot be lower than the last recorded reading, which is shown under the box. If the odometer was replaced, tick **The odometer was replaced** and give the reason.
   - **Workshop service type** and **Customer request**: asked for only when the booking does not have them.
   - **Received by (service advisor)**: filled with your name when you are a service advisor.
   - **Warranty and campaigns**: if the vehicle is under warranty or in an open campaign (recall), a card says so. Tell the customer, then tick the box. The job cannot be opened until you do.
4. Click **Check in and open job card**.
   You see "Job card 2026000083 opened. Continue with check-in." and the job is at **Step 1 of 8: Check-in**, on the **Details** tab. Write the job number on the key tag.
5. On **Details**, set the **Promised delivery date** and **time** with the customer, then carry on with Walk-around and Customer consent. The customer signs the job card terms on **Customer consent**; there is no separate terms window before the job card opens.

If the vehicle is under warranty, a **warranty case** is opened automatically now. The warranty officer sees it under **Warranty** (Part 4).

### 2.5 A customer who drove in without a booking

1. Click **Job Cards**, then **Open job card** at the top right.
2. Leave **Booking (optional)** empty. Search the vehicle by plate or VIN under **Registration or VIN** (or add it), then fill the form as in 2.4 step 5.
3. Click **Open job card**.

---

## Part 3. The job card, step by step

Each section says who owns the step, what to do, and what happens next. The examples come from the dry run data.

### Step 1. Check-in (service advisor)

Check-in has three tabs. Each one gets a tick when it is complete. It saves by itself as you go ("Saved 10:42" in the bar).

**Details**

1. Check the customer, the vehicle and **Bill to** (the owner, or the company for a fleet car).
2. Check **Mileage**, **Service** and the **customer requests**. Each request can carry an optional **Defect code**.
3. Under **Instructions to technician**, write what you want checked, for example "Check the AC compressor and the brakes."
4. Click **Continue to walk-around**. You see "Details saved".

**Walk-around** (do it with the customer at the vehicle, on a tablet)

1. Choose the **fuel level**.
2. Tap the car picture where there is damage and choose the type (scratch, dent, crack) and add a note.
3. Go through the 25 checklist items (spare wheel, jack, tool kit, service book, floor mats and so on): **Present**, **Missing** or **Not working**. **Mark the rest present** ticks every item you have not answered.
4. Record **belongings** left in the vehicle, for example "Umbrella in boot", and valuables. These are checked again at delivery.
5. Add photos if useful.

**Customer consent**

1. Hand the tablet to the customer. They choose **Owner** or **Representative** (a representative gives their name and phone).
2. They tick "I have read and accept the terms and conditions." and sign in the box with a finger.
3. Click **Sign and accept**. You see "Customer consent signed for job (number)" and "Signed by (name), (date), (time)", with **View signed copy** and **Print**.

**Send to workshop supervisor**: click it in the bar. The job moves to **Step 2 of 8: Diagnosis** and the supervisor gets the notice "Job sent to you".

If you cannot finish, click **Save draft**. To cancel the visit, click **More**, then **Cancel job**, and give the reason.

### Step 2. Diagnosis (workshop supervisor and technician)

**2a. Assign the technician (workshop supervisor)**

1. Open the job from the notice or from the **Diagnosis** column of the board. It says "Waiting for a technician to be assigned".
2. Read **What the customer asked for**.
3. Choose a **Technician**. Each one shows **Available** or **Busy**.
4. Choose a **Bay**. Free bays say "(free)".
5. Add a note for the technician if needed, and click **Assign and send to (technician)**.
   The header now says "With: Tunde Akinyemi (Technician)". You can still click **Change technician or bay** until the technician sends you the findings.

**2b. Findings (technician, on a phone)**

1. Open **My jobs** and tap the job. The customer requests are shown as cards. You never see prices.
2. For each request, type what you found under **What did you find?**, in plain words, for example "AC compressor clutch does not engage; the compressor is seized."
3. Tap **Add work** and choose the job from the labour list (search "compressor": **Replace AC compressor and recharge the system**). Tap **Add part** for parts (search "compressor": **AC compressor**), and set the quantity.
4. If the manufacturer may cover it, switch on **Possible warranty**. The warranty officer will decide.
5. Add a photo if it helps.
6. Found something the customer did not mention? Tap **Add a finding the customer did not mention**, for example "Front brake pads worn to 3 mm", and add its work and parts.
7. It saves by itself. Tap **Send to workshop supervisor**. The button stays grey until every request has a finding, and says how many are left.

**2c. Review the findings (workshop supervisor)**

1. You get a notice. Open the job. It says "Workshop supervisor is reviewing the findings".
2. Read each finding, its work and parts, and the photos.
3. If the findings are right, click **Confirm and send to warranty officer** (when anything may be under warranty or in a campaign) or **Confirm and send to service advisor** (when nothing is).
4. If something must be checked again, click **Return to technician**, write what to check, and click **Return to technician**. The note is required; the technician sees it at the top.

### Step 3. Warranty check (warranty officer)

Only for vehicles that may be under warranty or in a campaign. See Part 4 for how coverage and the service history rule work.

1. Open the job. You see:
   - **Coverage**: Active or Expired, the sale date and expiry ("Sold 24 Mar 2026. Expires 23 Mar 2031."), time and distance used;
   - **Service history** by warranty year and quarter, each service **On time**, **Late** or **Missed**, and "Service history is regular. No missed services." or how many were missed;
   - **Open campaigns** (recalls, free fixes) for this VIN;
   - **Items to decide**: every piece of work and every part from the findings.
2. If the customer serviced elsewhere, add it from the service book stamp: dealer name, date and mileage. This can turn a missed quarter into a regular one.
3. For each item choose who pays: **Warranty**, **Customer pay**, **Goodwill** or **Campaign**.
4. If the service history is not regular and you choose **Warranty** or **Goodwill**, write the **Reason**. It saves by itself ("Reason saved").
5. Click **Return to service advisor**. The bar shows how many items are not decided yet.

The advisor gets the notice and prepares the estimate with your decisions. Warranty items are recorded on the job's warranty case for the claim.

### Step 4. Estimate (service advisor, customer, billing officer)

**Prepare and present**

1. Click **Prepare estimate**. You see "Estimate, revision 1, draft" with every line priced: service, labour and parts, VAT on labour (7.5%), and who pays. Warranty and campaign lines are at ₦0.00 for the customer.
2. Check the quantities. Then click **Present to customer** and hand over the tablet. The heading reads "Your estimate for (plate)".
3. The customer can **Decline** any item. Declined items leave the total and are remembered for the next visit.
4. The customer chooses **Owner** or **Representative**, ticks "I approve the work above at the prices shown", signs, and taps **Approve and sign**.
   You see "Estimate approved and signed for job (number)".

**By phone**: if the customer is not at the desk, click **Record phone approval**. **Approved by** and the time of the call are filled in; untick any item they declined and save. They sign for it at delivery.

**If the customer declines everything**: the estimation charge applies (₦25,000.00 or 10% of the estimate, whichever is larger). Add it, or click **Request waiver** with the reason; a service manager or workshop manager approves or declines the waiver. Then **Send to billing**.

**Advance**

1. Under **Before work starts** you see the approved total, the suggested advance and "Advance not received". **Release to workshop** is grey with "Ask the billing officer to record the advance. Billing officer on duty: (name)."
2. Click **Notify billing officer**. The billing officer gets a notice.
3. **Billing officer**: open the job, click **Receive advance**, type **Amount received (NGN)**, choose the **Mode** (Cash, Bank transfer, POS or Cheque) and click **Save receipt**. You see "Advance received and reserved for job (number)."
4. When the customer pays nothing (warranty, campaign or free service only), no advance is needed. A service manager, workshop manager or administrator can also record **No advance needed** with a reason (for example an internal job or agreed credit).

**Release**: the advisor clicks **Release to workshop**. The job moves to **Step 5 of 8: Repair**, the technician is told, and the store gets the approved parts in **Parts to issue**.

### Parts to issue (store officer)

When the customer approves an estimate with parts, the store gets the notice "Parts requested", and the job appears on **Parts to issue** (left menu, under Workshop).

1. Click **Parts to issue**, or the notice (it opens the page at that job).
2. Each job shows the job number, plate, vehicle, technician and when the parts were requested, and a table: **Part number**, **Part**, **Approved**, **Issued**, **To issue**, **In stock**, **Rack** and **Issue now**.
3. **Issue now** is filled with what is still needed, as far as the stock allows. Change it if you are issuing fewer. If there is not enough stock, the number turns red with the reason, for example "Only 1 in stock at this branch."
4. Pick the parts from the rack and click **Issue parts for job (number)**.
   You see "2 parts issued for job (number). Tunde Akinyemi can collect them now." The stock goes down and the technician is told "Parts ready to collect".

### Step 5. Repair (technician on a phone, service advisor)

**Technician**

1. Open **My jobs**. Jobs are under **Today**, **Waiting parts** and **Done**, each with the next thing to do.
2. **Parts**: "2 of 3 ready to collect at store". At the store, tap **Collect and sign**, tick the parts you took, sign, and tap **Sign and collect**.
3. **Your work** lists each approved job, with a **Warranty** tag where Kia pays. Tap **Start** when you begin and **Done** when you finish. Done records your time and the labour.
4. Waiting for a part? Tap **Pause job**, then **Resume repair** when it comes.
5. Found another problem? Tap **Need a part** (say why, choose the part and quantity) or **Add a finding**, then **Send to service advisor**. Do not start that work until the customer approves it; the rest of the work carries on.
6. When everything is done, tap **Send for quality check**. It stays grey until all work is done ("Finish all work first: 2 items left.").

**Service advisor**: you see **Work progress**, **Parts** (requested, issued by the store, collected by the technician) and **Labour recorded**. When the technician finds something new, a banner says "New finding from (technician)". Click **Prepare supplementary estimate**, then present it or record a phone approval, as in Step 4.

### Step 6. Quality check (workshop supervisor, on a tablet)

1. Open the job from the **Quality check** column. You see **Approved work**, **General checks**, **Road test** and **Certification**.
2. Mark every work item **Pass** or **Fail**.
3. Tick the general checks: No warning lights on dashboard, Fluid levels correct, Wheel nuts torqued, Vehicle interior clean. **AC outlet temperature** is optional.
4. **Road test**: **Start km** is the check-in reading; type the **End km** after the drive.
5. **To pass**: sign under "Vehicle checked and certified as roadworthy in all respects" and click **Pass quality check**. The advisor gets the job at **Step 7 of 8: Billing**.
6. **To fail**: mark the item **Fail**, click **Fail and return to technician**, write what must be fixed and click **Return to technician**. Only the failed items go back; the job returns to Repair with your note at the top.

### Step 7. Billing (service advisor, billing officer, service manager)

1. **Advisor**: click **Mark ready and notify customer**, choose how you told them (**Phone call** or **SMS**, the system records it), add a note and save. "Phone call to (number) on (date), (time)" appears. Storage charge starts 48 hours after this notice (₦2,000.00 a day, terms clause 3). Tick **Vehicle washed** when it is done.
2. **Estimated and actual** compares the approved estimate with the work and parts actually used.
3. **Billing officer**: on the **Invoice** card click **Create invoice**. If storage days are due, keep the charge or remove it with a reason. Click **Create invoice**. The invoice lists **customer pay** lines only: warranty, goodwill and campaign lines are never billed to the customer. The advance is deducted.
4. **Billing officer**: click **Record payment**. The balance is filled in; choose the **Mode** and click **Save receipt**. The card shows **Paid**.
5. **Credit customers**: a service manager clicks **Approve delivery on credit** and writes the reason.
6. **Advisor**: click **Send to delivery**. It is grey until the invoice is paid, credit is approved, or there is nothing to pay.

### Step 8. Delivery (service advisor, with the customer)

1. **Work done** lists the work. **Declined, recommended for next visit** lists what the customer declined.
2. **Your belongings**: tick **Returned** for each item recorded at check-in as you hand it back, or **Tick all returned**.
3. **Collected by**: choose the owner, the person who signed at check-in, or **Someone else**. For someone else, type their name and click **Ask a manager to approve**; a service manager or workshop manager clicks **Approve release to someone else** (name and phone). Ask for ID if you do not know them.
4. If the job is late (past the promised time), tick one or more **Reasons for late delivery** and add a remark.
5. The person collecting signs under "I am taking delivery of the vehicle and I am satisfied with the repairs."
6. Click **Complete delivery and print gate pass**. You see "Job (number) delivered. Gate pass (number) issued." and the small gate pass prints. Security checks it at the gate.
7. **Back to job card** shows **Closed job**, "Delivered to (name), (date, time)" and the follow-up call date (two days later).

---

## Part 4. Warranty, recalls and claims

### 4.1 How coverage works

- Each vehicle model has a warranty policy, for example **Sportage: 5 years or 100,000 km**, **Rio and Picanto: 3 years or 100,000 km**. Coverage is worked out from the vehicle's **sale date** and the **mileage** at the visit; nobody types "in warranty" by hand.
- **Active** means both time and distance are inside the policy. **Expired** says which limit was passed.
- A warranty officer can give an **extended warranty** or **goodwill** on the vehicle's warranty screen, with a reason.
- The job card keeps a snapshot of the coverage on the day it was opened.

### 4.2 The service history rule

Warranty depends on the vehicle being serviced regularly: **a service at least every 3 months or 5,000 km, whichever comes first, about 4 a year**. The warranty step shows each warranty year in quarters:

- **On time**: a service was done in that quarter;
- **Missed**: no service in a quarter that has passed;
- **Upcoming**: not due yet.

When the history is not regular, the officer can still choose Warranty or Goodwill, but must write the reason. The rule is set under **Settings**, **Warranty**, **Service history rule**.

### 4.3 Who pays

| Choice | Who pays | On the customer invoice? |
|---|---|---|
| **Customer pay** | The customer | Yes |
| **Warranty** | Kia, through a claim | No |
| **Goodwill** | Dana Motors (needs the warranty officer and a reason) | No |
| **Campaign** | The recall or free-fix campaign | No |

### 4.4 Recalls and campaigns

A campaign (recall, field fix or service campaign) lists the VINs it covers and the labour and parts it pays for. When a job card is opened for one of those vehicles, the opening form and the job show the campaign, and the warranty officer can charge items to it. The vehicle's campaign status moves to **Scheduled** when its job opens and **Completed** when the job passes the quality check.

**Campaigns** (left menu) shows each campaign's progress: affected vehicles, pending, contacted, scheduled and completed. Reception can **Log contact** (phone, outcome) and schedule an appointment from there. The warranty officer can **Upload manual** (the manufacturer's campaign manual: PDF, PNG or JPEG, up to 10 MB), and everyone can download the manuals and the **Download affected VINs** list.

When a vehicle on a campaign's affected list is opened (its vehicle page, the job card opening form, or check-in from a booking), a pop-up says "This vehicle has an open campaign" with what to do next. Read it, tell the customer, and click **Continue**.

### 4.5 The warranty claim (warranty officer)

A warranty case is opened automatically when a job card is opened for a covered vehicle (for example WTY2026000016). The warranty items decided at Step 3 are recorded on it. Build and send the claim after the repair, when the parts are issued and the work is done.

1. Click **Warranty** in the left menu. The cards at the top count cases **Open**, **In review**, **Submitted to Kia** (with the amount claimed), **Approved (30 days)** and **Rejected / Returned**. Filter by status, dates, branch, or search by case, job, VIN or customer.
2. Open the case. The header links to the job card and shows the vehicle, customer and mileage.
3. Click the pencil beside the claim details (**Edit claim details**): choose the **Complaint code** (for example C305 Air conditioning not cooling) and check the complaint text. **Save**.
4. Click **Import job card lines**. The job's warranty lines are copied in: the failed part becomes the **causal part**, other parts are consequential, plus the labour. You can also **Add causal part**, **Add consequential part** and **Add labour** by hand. Only parts marked warranty applicable can be claimed; their warranty rate is used.
5. For each part line, use **Line actions**, **Edit line** to set the **Defect code** (required for parts, for example D50 Seized), the **Position** and **Batch no.** if known.
6. Click **Start review**.
7. Submit the claim on the Kia portal. Then click **Submit to Kia**, type the **Kia claim no.** and click **Submit claim**. The lines are locked.
8. When Kia answers, click **Record decision**: **Approved**, **Partially approved** (type the approved amount Kia shows for each line on its portal; the percentage is worked out for you) or **Rejected** (choose the reason). **Save decision**.
9. If Kia asks for corrections, click **Return for correction** with what they asked, fix the lines, **Resume review** and submit again.
10. Click **Record settlement** with the amount and the **Settled on** date. The credit note or payment reference is optional at this point. If Kia has already paid, mark the reimbursement received; otherwise it stays **Reimbursement pending**.
11. Click **Close case** to finish. A settled case can be closed while the reimbursement is still pending: when the money arrives, open the case and click **Record reimbursement** with the reference, amount and date. An open case that should not be claimed can be withdrawn with a reason.

The case page also compares the parts issued from our store for the job (less returns) with what was claimed and approved, with the difference per part and in total. On the case list, the **Awaiting reimbursement** card and filter show settled claims Kia has not paid yet.

The **Status History** at the bottom lists every change with who, when and remarks.

### 4.6 Warranty settings (warranty officer, admin)

**Settings**, **Warranty** (or **Warranty**, **Settings**):

| Tab | What it holds |
|---|---|
| **Model policies** | Each model's warranty days and km, and whether it is covered. Changing a policy re-calculates coverage for those vehicles; existing job cards keep their snapshot. |
| **Complaint codes** | For example C104 Engine misfire, C305 Air conditioning not cooling, C230 Battery not charging, C240 Engine overheating, C415 Power window not working. |
| **Defect codes** | For example D07 Internal short, D30 Leaking, D42 Worn prematurely, D50 Seized, D55 Open circuit. |
| **Position codes** | Where on the vehicle. |
| **Reject reasons** | For example R01 Not a manufacturing defect, R02 Outside warranty period. |
| **Service history rule** | Months and km between services, services a year, grace. |

**Parts**: in **Part Master**, open a part and edit its **Warranty** section: tick **Warranty applicable** and enter the **warranty rate**. Only these parts can be claimed.

**Labour**: warranty labour is any operation from the labour catalogue placed on a claim line, for example **Replace AC compressor and recharge the system** (DM-AC-CMP), **Replace alternator**, **Replace starter motor**, **Replace water pump and refill coolant**, **Replace radiator fan motor**, **Replace front window regulator**, **Electrical fault diagnosis**.

---

## Part 5. Tools you will use every day

- **Job Cards** opens the **Workshop board** for supervisors (one column per step, each card with the plate, request, who has it and how long; amber means close to the time target, red means over) and the **table** for advisors. Switch with **Board** and **Table**. Filter by advisor, technician or date. The **With** column says who has each job.
- **My jobs** (technicians): Today, Waiting parts, Done.
- **Parts to issue** (store): the store's queue (see Part 3).
- **Notifications** (bell): every hand-over, parts requested and issued, findings during repair, quality check results, ready for delivery.
- **Job file**, **Activity**: the full history of a job.
- **Print**: job card (A4, with the terms on the back), gate pass (A6), estimate, signed job-opening approval, picking list.
- **Cancel a job**: **More**, **Cancel job**, with the reason. The cancellation is recorded in Activity.
- **Phone and tablet**: every step works on a phone (technicians) and tablet (walk-around, estimate approval, quality check, delivery). Nothing scrolls sideways.
- **No connection**: if the network drops, the system says the change was not saved; what you typed stays on screen. Try again when you are back online.

---

## Part 6. Settings to check before going live

Sign in as an administrator and check, without changing anything unless the business has decided otherwise:

| Menu | What you should see |
|---|---|
| **Settings**, **Terms & Conditions**, document **Job card** | 12 numbered clauses |
| **Settings**, **Warranty**, **Service history rule** | A service every 3 months or 5,000 km, 4 services a year |
| **Settings**, **Warranty**, **Model policies** | Every model with its days and km |
| **Settings**, **Workshop Masters**, Service type | FIRST SERVICE (1F) and PAID SERVICE (RG) marked "Periodic maintenance" |
| **Settings**, **Company & Branch Settings**, Main Branch | Estimation charge ₦25,000.00 or 10%; storage free for 48 hours then ₦2,000.00 a day; follow-up call after 2 days; step time targets 30, 120, 120, 120 and 60 minutes |
| **Part Master** | The parts Kia covers are marked warranty applicable with a warranty rate |
| **Users** | One account per person, with the right role and branch. Each person signs in with their own account. |
| **Settings**, **Roles** | **ServiceAdviser** can create bookings and customers (Appointment create, Customer create and update). Added on the dry run site on 29 Nov 2026; advisors who were signed in before then sign out and in again to see **New Walk-in**. |

---

## Part 7. The dry run: accounts, data and running order

### 7.1 Accounts on the dry run site

Your administrator gives each person their password. All accounts are at **Main Branch**. Everyone signs out and in again on the day, so their menus show the latest permissions.

| Role | Account | Name you will see |
|---|---|---|
| Service advisor | advisor1@danamotors.com | Chidi Eze |
| Workshop supervisor | wm.lagos@danamotors.com | Rotimi Ajayi |
| Technician | tech1@danamotors.com | Tunde Akinyemi |
| Warranty officer | warranty@kiamotors.com | Madam Kemi |
| Billing officer | financemgr@kiamotors.com | Joseph Stan |
| Store officer | store.lagos@danamotors.com | Amina Bello |
| Service manager | servicemanager@kiamotors.com | Mark Folorusho |
| Administrator, enquiry review | admin.lagos@danamotors.com | Adaeze Okonkwo |

### 7.2 The data prepared for the dry run

All customers and vehicles are fictional. Plates ending in **DR** were made for the dry run.

**Online enquiries waiting for review** (Appointments, Enquiry Appointments)

| Customer | Vehicle | What they asked | Use it for |
|---|---|---|---|
| Ifeoma Nnadi | Sportage KJA-611DR, in warranty, regular services | "The AC blows warm air even on the coldest setting. Also due for its 10,000 km service." | Scenario A: enquiry to booking to a warranty repair and a claim |
| Uchenna Ibekwe | Rio LSR-614DR, in warranty, **one missed service** | "The check engine light came on yesterday and the car hesitates when I accelerate." | Scenario D: the service history rule |
| Kayode Bamidele | New Sportage LSR-615DR, not on record | "First free service for my new Sportage." | Adding a new customer and vehicle while approving |
| Femi Adebayo | Picanto KTU-616DR | "Please send me your price list for tyres and batteries." | Rejecting an enquiry |

**Bookings ready to open** (Appointments, Service Appointments)

| Booking | Customer and vehicle | Requests | Use it for |
|---|---|---|---|
| 2026000021, LSR-612DR | Segun Oladipo, Sorento, **out of warranty** | 60,000 km service; squealing front brakes | Scenario B: customer pay, phone approval, a declined item |
| 2026000022, KJA-613DR | Chiamaka Obi, Sportage, in warranty and in **recall RC-DM-2601** | 20,000 km service; dashboard rattle | Scenario C: a recall at job opening and in the warranty step |

**Job cards already at each step** (Job Cards, search the plate)

| Job | Plate | Step | What to show |
|---|---|---|---|
| 2026000074 | KJA-482DR | Check-in, walk-around | Fuel, damage on the car picture, the 25 items, belongings |
| 2026000075 | KJA-521DR | Check-in, customer consent | The customer signs on the tablet, then Send to workshop supervisor |
| 2026000076 | LSR-512DR | Diagnosis, no technician yet | The supervisor assigns a technician and a free bay |
| 2026000077 | LSR-524DR | Diagnosis, supervisor review | Findings with an AC item flagged Possible warranty; confirm to the warranty officer |
| 2026000078 | KJA-527DR | Warranty check, one missed service | The service history rule: a reason is needed to choose Warranty |
| 2026000079 | KJA-528DR | Warranty check, in the recall | Charge the harness rerouting to the campaign |
| 2026000080 | KJA-530DR | Estimate, warranty decided | Prepare estimate: warranty lines at ₦0.00 for the customer |
| 2026000081 | LSR-532DR | Estimate, presented | The customer declines everything: estimation charge or waiver |
| 2026000082 | KJA-534DR | Repair, work in progress | Parts to collect, Start and Done, the AC compressor waiting at the store (Parts to issue) |
| 2026000084 | LSR-535DR | Repair, new finding | The advisor's banner and the supplementary estimate |
| 2026000085 | LSR-537DR | Quality check | Pass or fail each item, road test, certification |
| 2026000086 | LSR-540DR | Billing, quality check passed | Mark ready and notify customer |
| 2026000087 | LSR-541DR | Billing, ready with storage due | The storage charge on the invoice |
| 2026000088 | LSR-542DR | Billing, invoiced and unpaid | The billing officer records payment, then Send to delivery |
| 2026000089 | LSR-543DR | Billing, for credit | The service manager approves delivery on credit |
| 2026000090 | LSR-544DR | Delivery, paid | Declined items, belongings, signature, gate pass |
| 2026000091 | LSR-546DR | Delivery, someone else collects | The person who signed at check-in, or Someone else with a manager's approval |

The jobs were made on 29 Nov 2026, so their promised dates are relative to that day.

**Warranty set-up**: 8 model policies; complaint codes C101 to C520 plus C230, C240, C330, C415; defect codes D07 to D55; 8 position codes; 5 reject reasons. Claimable parts with stock at Main Branch: AC compressor, alternator, starter motor, water pump, radiator fan motor, front window regulator, ignition coil, spark plug, oil filter, front brake pads. Warranty labour as listed in 4.6.

### 7.3 Running order (about 2 hours)

Before you start, on the morning of the dry run, the administrator runs the dry run data again so the bookings are for that day (see 8.4).

| Time | Scenario | Who drives |
|---|---|---|
| 10 min | Tour: sign in, the menu, the job card page (Part 1) | Presenter |
| 25 min | **Scenario A**: approve Ifeoma Nnadi's enquiry, convert the booking, check-in with walk-around and consent, diagnosis with **Possible warranty** on the AC compressor, warranty officer chooses **Warranty** for the compressor and **Customer pay** for the rest, estimate, advance, release | Advisor, supervisor, technician, warranty officer, billing officer |
| 15 min | **Parts and repair**: store issues the parts on **Parts to issue**, technician collects and signs, Start and Done, sends for quality check | Store, technician |
| 15 min | **Quality check, billing and delivery**: fail once and return, pass, mark ready, invoice (only customer-pay lines), payment, delivery with belongings and signature, gate pass | Supervisor, advisor, billing officer |
| 15 min | **Warranty claim** for Scenario A: import lines, codes, review, submit, record decision, settlement, close | Warranty officer |
| 15 min | **Scenario B**: open LSR-612DR's booking, phone approval with one declined item, then jump to the ready-made jobs to show the supplementary estimate (DR-S24), the second quality check, credit approval (DR-S32) and release to someone else (DR-S35) | Advisor, service manager |
| 10 min | **Scenarios C and D**: the recall on KJA-613DR at job opening; the missed service on LSR-614DR at the warranty step (reason required) | Advisor, warranty officer |
| 10 min | Questions | All |

---

## Part 8. Questions and problems

### 8.1 A button is grey

The reason is written beside it. The most common ones:

| Message | What to do |
|---|---|
| "Acknowledge the warranty and campaign check to open the job card." | Tick the warranty and campaign box on the opening form after telling the customer. |
| "Mileage cannot be lower than the last recorded ..." | Check the odometer, or tick **Odometer was replaced** with the reason. |
| "Write what you found for every customer request (1 of 2 still empty)." | Each request needs a finding. |
| "Choose who pays for every item (2 of 4 not decided yet)." | The warranty officer decides every item. |
| "Ask the billing officer to record the advance." | **Notify billing officer**; the billing officer clicks **Receive advance**. |
| "A new finding is waiting for the service advisor's supplementary estimate." | The advisor prepares the supplementary estimate and the customer approves it. |
| "Finish all work first: 2 items left." | Tap **Done** on every work item. |
| "Check every work item: 3 left." | Mark each item **Pass** or **Fail**. |
| "Create the invoice before sending the job to delivery." | The billing officer creates the invoice. |
| "Tick Returned for every belonging ..." | Tick each belonging at delivery. |

### 8.2 I cannot see a job or a button

- Only the person who holds the step can change it. Check the **With** line.
- Your role decides your menu. For example technicians do not see prices or estimates, and the store does not see the estimate.
- Jobs belong to a branch. Check the branch at the top of the menu.

### 8.3 Something went wrong

Note the job number, the step, what you clicked and the exact message, and tell the administrator. Nothing you typed is lost when a save fails; try again.

### 8.4 For the administrator: refreshing the dry run data

The dry run data is loaded by the demo seed and can be run again safely; it only adds what is missing and never changes what people have done:

```bash
cd server
npm run prisma:seed:demo -- --dry-run-only --allow-database=danagroup_danamotors_dev
```

Run it on the morning of the dry run: used enquiries and bookings are created again for that day, and the stock for the dry run parts is topped up. The run prints the job numbers, the enquiries and bookings, and who signs in.
