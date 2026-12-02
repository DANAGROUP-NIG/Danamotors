/**
 * The staff quick guides shown on the Help page, one per role. Words in **double asterisks** are
 * the exact labels staff see on screen and print in bold. Keep these in step with the screens:
 * when a button or menu label changes, change it here too.
 */

export type GuideKey = "overview" | "advisor" | "supervisor" | "technician" | "warranty" | "store" | "billing";

export interface GuideSection {
  heading: string;
  /** A sentence before the steps, when the section needs one. */
  intro?: string;
  /** Numbered steps, in order. */
  steps?: string[];
  /** Points that are not in order. */
  points?: string[];
}

export interface StaffGuide {
  key: GuideKey;
  /** The tab label. */
  title: string;
  /** One sentence: what this person does on the job card. */
  summary: string;
  sections: GuideSection[];
}

export const STAFF_GUIDES: StaffGuide[] = [
  {
    key: "overview",
    title: "How a job moves",
    summary: "Every job goes through 9 steps. Each step has one owner, and the job card always says who has it.",
    sections: [
      {
        heading: "Words used on the job card",
        points: [
          "**Job card**: the record of one visit of one vehicle, from arrival to the gate pass.",
          "**Step**: where the job is. The heading on the job says, for example, \"Step 5 of 9: Estimate\".",
          "**With**: the line under the job number that says who has the job now. Only that person can work on the step; everyone else can look but not change it.",
          "**Estimate**: the work and parts, with prices, that the customer approves before work starts. A **supplementary estimate** is a second one for extra work found during the repair.",
          "**Advance**: the part payment the customer makes before work starts.",
          "**Gate pass**: the slip the security post checks before the vehicle leaves.",
        ],
      },
      {
        heading: "The 9 steps",
        steps: [
          "**Check-in**, service advisor: details, walk-around and the customer's signature.",
          "**Diagnosis**, workshop supervisor and technician: the supervisor assigns, the technician writes the findings, the supervisor confirms them.",
          "**Parts check**, store and workshop supervisor: the store checks every part asked for (in stock, to order, an alternate or the correct part number); the supervisor confirms the store's answers. Skipped when no parts are needed.",
          "**Warranty**, warranty officer: who pays for each item. Skipped when nothing can be warranty.",
          "**Estimate**, service advisor and billing officer: customer approval (the advisor can ask the store for cheaper parts first); the billing officer holds the job until the advance is paid, then hands it back; the advisor releases it to the workshop.",
          "**Repair**, workshop supervisor, store and technician: the store issues the approved parts from the job card; the supervisor tells the technician to start; the technician collects the parts and does the approved work.",
          "**Quality check**, workshop supervisor: pass, or fail back to the technician.",
          "**Billing**, service advisor and billing officer: ready notice, invoice, payment.",
          "**Delivery**, service advisor: belongings, the collector's signature and the gate pass.",
        ],
      },
      {
        heading: "Finding your work",
        points: [
          "**Job Cards** in the menu shows every job. Supervisors see the **Board**, one column per step; others see the table. Press **Board** or **Table** to switch.",
          "Technicians use **My jobs**, made for a phone.",
          "The bell at the top right shows a notice whenever a job is sent to you.",
          "A grey button always says why underneath, for example \"Ask the billing officer to record the advance.\" Do what it says, then try again.",
        ],
      },
    ],
  },
  {
    key: "advisor",
    title: "Service advisor",
    summary: "You meet the customer, check the vehicle in, prepare the estimate, bill and hand the vehicle back. You own steps 1, 5, 8 and 9.",
    sections: [
      {
        heading: "Every day",
        steps: [
          "Open **Job Cards** in the menu. Jobs waiting for you have your name in the **With** column.",
          "Click a job number to open it. The heading says the step; the button at the bottom right is the next thing to do.",
        ],
      },
      {
        heading: "When a booked customer arrives",
        steps: [
          "Open **Appointments**, then **Service Appointments**, and find the booking.",
          "Click **Check in vehicle** on its row.",
          "Enter the **Current mileage (km)**, read the warranty and campaign check and tick it, and check who received the vehicle under **Received by (service advisor)**. It starts as you; service managers are in the list too.",
          "Press **Check in and open job card**. The job card opens on Check-in.",
        ],
      },
      {
        heading: "When a customer walks in without a booking",
        steps: ["Open **Job Cards** and press **Open job card**. Choose the customer and vehicle, fill in the form and press **Open job card** at the bottom. The job opens on Check-in."],
      },
      {
        heading: "Step 1: Check-in",
        steps: [
          "**Details**: check the customer requests, enter the **Promised delivery date** and **Promised delivery time**, and write the **Instructions to technician**. Press **Continue to walk-around**.",
          "**Walk-around**: choose the fuel level, tap the car picture to mark damage, check the 25 items (or press **Mark the rest present**) and add photos. It saves by itself.",
          "**Customer consent**: hand the screen to the customer. They choose **Owner** or **Representative**, tick the terms and sign. Press **Sign and accept**.",
          "Press **Send to workshop supervisor**.",
        ],
      },
      {
        heading: "Step 5: Estimate",
        steps: [
          "When the job comes back to you, press **Prepare estimate** and check the quantities. Each part shows what the store found, for example **In stock** or **To order, expected 5 Dec 2026**, so you can tell the customer.",
          "Under **Suggested advance**, type the amount the customer should pay before work starts in **Advance amount (₦)**, or press **30%**, **50%**, **60%** or **100%** to fill it in. The screen shows what share of the customer total it is.",
          "Press **Present to customer** and hand over the tablet. The customer can **Decline** any item, ticks \"I approve the work above at the prices shown\", signs and presses **Approve and sign**.",
          "If the customer approves by phone, use **Record phone approval** instead. They sign for it at delivery.",
          "If the customer cannot afford a part, press **Ask store for other parts** before they answer. Tick the parts, say what the customer needs and press **Send to store**. The store has the job until it answers; you get a notice. Under **Parts from the store**, press **Use this part** on the option the customer prefers, then present the estimate again.",
          "If an advance is needed, press **Notify billing officer**. The job is with the billing officer until the advance is paid in full; then it comes back to you with a notice.",
          "Press **Release to workshop**. The workshop supervisor gets the job and tells the technician when to start.",
        ],
      },
      {
        heading: "During the repair",
        points: [
          "When the technician finds something new, a banner says \"New finding from ...\". Press **Prepare supplementary estimate**, then present it or record a phone approval. Approved work carries on meanwhile.",
        ],
      },
      {
        heading: "Step 8: Billing",
        steps: [
          "Press **Mark ready and notify customer** and choose **Phone call** or **SMS** (the app records the call; it does not send SMS yet).",
          "The billing officer creates the invoice and holds the job until the balance is paid (or a manager approves credit). Then it comes back to you with a notice: press **Send to delivery**.",
        ],
      },
      {
        heading: "Step 9: Delivery",
        steps: [
          "Show the customer the work done and anything they declined.",
          "Tick each belonging returned and choose who is collecting. If it is not the owner, a manager must approve.",
          "The customer signs. Press **Complete delivery and print gate pass**. The gate pass prints.",
        ],
      },
    ],
  },
  {
    key: "supervisor",
    title: "Workshop supervisor",
    summary: "You give each job to a technician and a bay, confirm the technician's findings and the store's parts check, watch the workshop on the board, and do the quality check. You own step 2 with the technician, step 3 with the store, and step 7.",
    sections: [
      {
        heading: "The workshop board",
        steps: [
          "Open **Job Cards** in the menu. You see the **Board**: one column per step.",
          "Each card shows the plate, the customer request, who has it and how long it has been there. Amber means the step is close to its time target, red means it is over.",
          "Use the filters at the top for advisor, technician or date. Press **Table** to see the same jobs as a list.",
        ],
      },
      {
        heading: "Step 2: assign the technician",
        steps: [
          "Open a job in the Diagnosis column that says \"Waiting for a technician to be assigned\".",
          "Read \"What the customer asked for\".",
          "Choose a technician. Each one shows **Available** or **Busy**.",
          "Choose a **Bay**. Each bay says \"(free)\" or which job is in it.",
          "Add a note for the technician if needed and press **Assign and send to** (the technician's name).",
        ],
        points: ["You can still press **Change technician or bay** until the technician sends the findings to you."],
      },
      {
        heading: "Step 2: confirm the technician's findings",
        steps: [
          "When the technician presses **Send to workshop supervisor**, you get a notice and the job shows \"Workshop supervisor is reviewing the findings\".",
          "Open the job and read each finding, the work and parts added, and any photos. You can correct a finding.",
          "If anything is flagged \"Possible warranty\", or the vehicle is under warranty, the job goes to the warranty officer next.",
          "If the findings ask for parts, press **Confirm and send to store**. The store checks every part next.",
          "If no parts are needed and the findings are right, press **Confirm and send to warranty officer** (or **Confirm and send to service advisor** when nothing can be warranty).",
          "If something must be checked again, press **Return to technician**, write what to check and press **Return to technician**. The note is required.",
        ],
      },
      {
        heading: "Step 3: confirm the store's parts check",
        steps: [
          "When the store presses **Send to workshop supervisor**, you get a notice and the job shows \"Workshop supervisor is confirming the store's answers\".",
          "Read each part: **In stock**, **Part in stock**, **To order** (with the expected date) or **Not available**. A part the store changed shows what the technician asked for and why it changed (**Alternate part** or **Part number corrected**).",
          "If the answers will do the job, press **Confirm and send to warranty officer** (or **Confirm and send to service advisor**).",
          "If a changed part will not fit, press **Return to store** and say why. If the repair has to change because a part cannot be had, press **Return to technician**.",
        ],
      },
      {
        heading: "Step 6: tell the technician to start",
        steps: [
          "When the service advisor presses **Release to workshop**, you get a notice and the job shows \"Waiting for the workshop supervisor to tell the technician to start\".",
          "Check the work list and that the technician and bay are right.",
          "Press **Tell technician to start**. The technician gets a notice and can start the work and collect the parts.",
        ],
      },
      {
        heading: "Step 7: quality check",
        steps: [
          "Open a job in the Quality check column.",
          "Mark every work item **Pass** or **Fail**.",
          "Tick the general checks and enter the road test **End km** (Start km is the check-in reading).",
          "To fail: mark the item **Fail**, press **Fail and return to technician**, write what must be fixed and press **Return to technician**. No road test is needed to fail.",
          "To pass: sign the certification (\"Vehicle checked and certified as roadworthy in all respects\") and press **Pass quality check**. The service advisor gets the job.",
        ],
      },
    ],
  },
  {
    key: "technician",
    title: "Technician",
    summary: "You find what is wrong, do the approved work and collect parts. You use a phone. You own part of step 2 and step 6.",
    sections: [
      {
        heading: "My jobs",
        steps: [
          "Open **My jobs** in the menu. Jobs are under **Today**, **Waiting parts** and **Done**.",
          "Each job says what to do next. Tap it to open.",
        ],
      },
      {
        heading: "Step 2: findings",
        steps: [
          "Read the note from the workshop supervisor.",
          "Tap each customer request and write what you found under \"What did you find?\".",
          "Press **Add work** and **Add part** to add what is needed. You never see prices.",
          "If the manufacturer may cover it, switch on **Possible warranty**. Add a photo if it helps.",
          "Found something the customer did not mention? Press **Add a finding the customer did not mention**.",
          "It saves by itself. Press **Send to workshop supervisor**.",
        ],
        points: ["If the workshop supervisor sends it back, their note is at the top. Fix it and send it again."],
      },
      {
        heading: "Step 6: repair",
        steps: [
          "Start when the workshop supervisor tells you to. Until then the job says \"Wait for the workshop supervisor to tell you to start this job\".",
          "**Your work** lists each approved job. Press **Start**, then **Done** when it is finished. Done records your time and labour.",
          "Work that needs parts shows where they are: **Waiting for parts**, **Part issued, collect at store**, then **Part collected**. It updates by itself as the store issues each part and you collect it. With more than one part it counts them, for example \"Waiting for parts, 1 of 2 collected\", and the note under **Done** names the part still to come. **Done** stays grey until you have collected all its parts. The **Parts** card lists every part, including the ones you have collected. Work without parts never waits for parts.",
          "When the store has issued your parts, press **Collect and sign**, tick the parts you took, sign and press **Sign and collect**.",
          "Need another part? Press **Need a part**, say why, choose the part and press **Send to service advisor**. Do not start that work until the customer approves it.",
          "Waiting for a part the store has not issued yet? Press **Pause job**, then **Resume repair** when it comes.",
          "When everything is done, press **Send for quality check**.",
        ],
      },
      {
        heading: "Returned from quality check",
        points: [
          "The job comes back with \"Returned from quality check\" and the supervisor's note. Only the failed items need redoing. Press **Start**, **Done**, then **Send for quality check** again.",
        ],
      },
    ],
  },
  {
    key: "warranty",
    title: "Warranty officer",
    summary: "You decide who pays for each item on a job that may be under warranty. You own step 4.",
    sections: [
      {
        heading: "Step 4: warranty check",
        steps: [
          "Open **Job Cards** and look for jobs with **With: Warranty officer**. You get a notice when one arrives.",
          "Open the job. At the top you see the vehicle's warranty (5 years or 100,000 km), the service history and any open campaigns.",
          "The service history shows each warranty year by quarter. The rule is a service at least every 3 months or 5,000 km, about 4 a year.",
          "If the customer serviced elsewhere, add it from the stamped service book: dealer name, date and mileage. Removing a record needs a reason.",
          "Under \"Items to decide\", choose who pays for each item: **Warranty**, **Customer pay**, **Goodwill** or **Campaign**.",
          "If the service history is not regular and you choose warranty or goodwill, write a reason. It saves by itself (\"Reason saved\").",
          "Press **Return to service advisor**. The advisor prepares the estimate with your decisions.",
        ],
        points: ["The service history rule is under **Settings**, **Warranty**, **Service history rule**."],
      },
    ],
  },
  {
    key: "store",
    title: "Store",
    summary: "You check every part the technician asks for before the estimate, answer the advisor's requests for cheaper parts, and issue approved parts from the job card. You own step 3 with the workshop supervisor.",
    sections: [
      {
        heading: "Step 3: parts check",
        steps: [
          "You get a notice \"Job sent to you\" with \"Step: Parts check\". Open the job from the bell or from **Job Cards**.",
          "Each part shows the part number, quantity, what is **On hand**, **Reserved**, **Available**, the **Rack** and the price.",
          "Choose what the store has: **In stock**, **Part in stock**, **To order** (add the **Expected arrival** date if you know it) or **Not available** (say why). Press **Save answer**.",
          "Wrong part number, or the part cannot be had? Press **Change part**. Choose from **Alternates and other sources** or **Search all parts**, say why (**Alternate part** or **Correct part number**) and press **Use this part**. **Use the requested part** undoes it.",
          "When many parts are on the shelf, **Mark in-stock parts as in stock** answers them in one go.",
          "When every part has an answer, press **Send to workshop supervisor**, with a note if needed. If the supervisor returns it, their note is at the top.",
        ],
      },
      {
        heading: "Cheaper parts for the estimate",
        steps: [
          "When a customer cannot afford a part, the advisor asks you. You get a notice with their note and the job is with you.",
          "Open the job. Under **Parts from the store**, each part asked about lists its alternates and other sources, cheapest first, with what each saves the customer.",
          "Tick up to 5 parts to offer, or **Search all parts**. If there is nothing else, tick **No other part**.",
          "Press **Send answer to service advisor**. The advisor gets a notice and the job goes back to them.",
        ],
      },
      {
        heading: "Issuing approved parts",
        steps: [
          "When the customer approves the estimate you get \"Parts requested\", and when the job is released to the workshop \"Issue parts now\". Both open the job card.",
          "On the job card, **Parts to issue** lists each part with what was **Approved**, already **Issued**, still **To issue**, what is **In stock** and the **Rack**.",
          "Under **Issue now**, enter the quantity you are handing over and press **Issue parts for job** (the job number). The technician is told to collect and signs for them.",
        ],
        points: ["**Parts to issue** in the menu, under Workshop, still lists every job with parts to issue at your branch."],
      },
    ],
  },
  {
    key: "billing",
    title: "Billing officer",
    summary: "You take the advance before work starts and the payment before the vehicle leaves. Anyone with the receipt permission can do this.",
    sections: [
      {
        heading: "Advance (step 5)",
        steps: [
          "The service advisor presses **Notify billing officer**; you get a notice with the job number and the job is with you.",
          "Open the job and press **Receive advance**.",
          "Enter **Amount received (NGN)** and choose the **Mode**: Cash, Bank transfer, POS or Cheque. Cheques cannot be used as advances until they clear.",
          "Press **Save receipt**. The screen says \"Advance received and reserved for job ...\".",
          "If the customer paid only part, the Advance card shows what was received and what is still to pay. Press **Receive advance** again when they pay the rest.",
          "Once the suggested advance is paid in full, **Receive advance** turns grey and the job goes back to the service advisor with a notice. Take any further money on the invoice at billing.",
          "If the rest of the advance is coming later, press **Return to service advisor** and write a note, for example when the customer will pay.",
        ],
      },
      {
        heading: "Invoice and payment (step 8)",
        steps: [
          "When the vehicle is ready, open the job and press **Create invoice** on the Invoice card.",
          "If a storage charge is due (more than 48 hours after the customer was told, ₦2,000.00 a day), accept it or remove it with a reason.",
          "Press **Create invoice**. The card shows the invoice number and **Unpaid**. The job stays with you until the balance is collected.",
          "When the customer pays, press **Record payment**. The amount due is filled in. Choose the **Mode** and press **Save receipt**.",
          "The card shows **Paid** and the job goes back to the service advisor with a notice to send it to delivery.",
        ],
        points: ["Money always shows in naira with two decimals, for example ₦152,112.50."],
      },
    ],
  },
];
