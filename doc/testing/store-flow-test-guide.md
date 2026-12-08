# Testing guide: store in the job card flow (2 Dec 2026)

Use test vehicles only. Each step names the role to sign in as.

## A. Parts check (job with parts)
1. Advisor: check in a booked vehicle. The **Received by** picker starts on you and also lists service managers. Send to workshop supervisor.
2. Supervisor: assign a technician. Technician: write findings with one labour line and two parts, send to supervisor.
3. Supervisor: the button reads **Confirm and send to store**. Press it. The stepper shows step 3 **Parts check**.
4. Store: a "Job sent to you, Step: Parts check" notice arrives. Open the job. Each part shows on hand, reserved, available, rack and price.
   - Try **Send to workshop supervisor** before answering: grey, with "Answer the stock check for ...".
   - Mark one **Not available** without a note: "Say why the part cannot be had".
   - Mark one **To order** with a past date: "The expected arrival date cannot be in the past".
   - **Change part** on the other: choose an alternate, reason **Alternate part**, **Use this part**. The card shows what the technician asked for. **Use the requested part** undoes it; change it again.
   - Answer every part, press **Send to workshop supervisor** with a note.
5. Supervisor: notice "Job sent to you ... Note: 2 parts: ...". Try **Return to store** (note required), store answers again and sends back. Then **Confirm and send to warranty officer** (or service advisor).
6. Advisor: prepare the estimate. The changed part is on it and each part line shows **In stock** or **To order, expected ...**.

## B. Job without parts
Findings with labour only: the supervisor sees **Confirm and send to service advisor**; the stepper shows **Parts check** skipped ("No parts to check").

## C. Cheaper part for the customer
1. Advisor: present the estimate. Press **Ask store for other parts**, tick the expensive part, write the customer's budget, **Send to store**. The job shows "Store is looking for other parts for the estimate".
2. Advisor: try **Approve and sign** or **Record phone approval**: refused until the store answers or the query is withdrawn.
3. Store: notice with the note. Under **Parts from the store**, tick one or two options (cheapest first, with "Saves ₦... each") and **Send answer to service advisor**.
4. Advisor: notice "Job returned to you ... The store offered ...". Press **Use this part**: the estimate total drops and it must be presented again. Customer approves.

## D. Parts issue on the job card and repair
1. On approval the store gets "Parts requested"; after the advance and **Release to workshop**, "Issue parts now". Both open the job card, where **Parts to issue** is shown to the store. Issue the parts.
2. Technician: work without parts has no **Waiting parts** button. Work with parts: **Done** stays grey ("Collect and sign for the parts at the store ...") until **Collect and sign**.

## E. Balance before delivery
1. On a free service (1F, 3F) with a customer-approved repair: after QC and **Mark ready**, the billing step must ask for payment (it used to say nothing to pay). Billing officer creates the invoice: total = approved customer lines with VAT; the advance is applied; the balance is collected with **Record payment**. Only then **Send to delivery** is enabled.
2. Repeat on a warranty job with one customer-pay part: the warranty lines are not billed to the customer; the customer part is.
3. Print menu on the job: **Print invoice ...**, **Print advance receipt ...**, **Print payment receipt ...**. Each opens and prints; ₦ shows correctly.

## F. Notices and toasts
Every handoff above shows on the bell within about 10 seconds. A toast never covers the bell.
