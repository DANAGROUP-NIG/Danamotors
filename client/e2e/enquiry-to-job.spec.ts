import { expect, test } from "@playwright/test";
import { apiAs, expectCleanText, expectNoHorizontalOverflow, jobIdByPlate, pageAs } from "./support/helpers";

/**
 * An online enquiry becomes a numbered booking, and the booking becomes a job card at check-in. The
 * rest of the job (check-in to delivery) is the phase 12 journey. Runs in order on a fresh copy of
 * the demo data: the pending enquiry from Amaka Okafor is scheduled for LSR-548ST, which has no booking.
 */
test.describe.configure({ mode: "serial" });

const PLATE = "LSR-548ST";
const DESKTOP = { width: 1440, height: 900 };
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const BRANCH_ID_IN_TEXT = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

let bookingId = "";

test("1. Enquiry: the reviewer approves it and schedules a numbered booking", async ({ browser, request }) => {
  const api = await apiAs(request, "admin");
  const enquiries = await api.get<{ enquiries: { id: string; firstName: string; lastName: string; status: string }[] }>("/enquiries?status=Pending&limit=10");
  const enquiry = enquiries.enquiries.find((row) => row.firstName === "Amaka" && row.lastName === "Okafor");
  expect(enquiry, "the pending demo enquiry").toBeTruthy();
  const vehicles = await api.get<{ vehicles?: { registrationNumber: string; customer?: { firstName: string; lastName: string } }[] }>(`/vehicles?search=${PLATE}&limit=5`);
  const owner = vehicles.vehicles?.find((row) => row.registrationNumber === PLATE)?.customer;
  expect(owner, `the owner of ${PLATE}`).toBeTruthy();

  const page = await pageAs(browser, "admin", DESKTOP);
  await page.goto(`/enquiries/${enquiry!.id}`);
  await page.getByRole("button", { name: "Approve & Schedule" }).click();
  await page.getByPlaceholder(/Type customer code, name, email, or phone/).fill(owner!.lastName);
  await page.getByRole("button", { name: new RegExp(`${owner!.firstName} ${owner!.lastName}`) }).first().click();
  await page.getByPlaceholder(/Type vehicle registration number/).click();
  await page.getByRole("button", { name: new RegExp(PLATE) }).first().click();
  const day = new Date(Date.now() + 3 * 86_400_000);
  // The date starts at the customer's preferred date: replace it with 10:00 am.
  const digits = `${String(day.getDate()).padStart(2, "0")}${String(day.getMonth() + 1).padStart(2, "0")}${day.getFullYear()}1000`;
  await page.getByPlaceholder("dd/mm/yyyy hh:mm").fill("");
  await page.getByPlaceholder("dd/mm/yyyy hh:mm").pressSequentially(digits);
  const meridiem = page.getByRole("button", { name: /^(am|pm)$/i }).first();
  if (/pm/i.test((await meridiem.textContent()) ?? "")) await meridiem.click();
  await page.getByRole("button", { name: "Review & Confirm" }).click();
  await page.getByRole("button", { name: "Confirm & Approve" }).click();
  await expect(page.getByText("This enquiry has been approved.")).toBeVisible();

  const bookings = await api.get<{ appointments: { id: string; bookingNumber: string | null; bookingStatus: string; source: string; vehicle?: { registrationNumber?: string } }[] }>(`/service/appointments?search=${PLATE}&limit=10`);
  const booking = bookings.appointments.find((row) => row.vehicle?.registrationNumber === PLATE && row.source === "OnlineBooking");
  expect(booking?.bookingStatus).toBe("BOOKED");
  expect(booking?.bookingNumber, "a numbered booking").toBeTruthy();
  bookingId = booking!.id;
  const number = booking!.bookingNumber!.split("/").pop()!;

  // The list shows the number staff use, never the branch id it is stored with, and readable statuses.
  await page.goto("/appointments");
  const row = page.getByRole("row").filter({ hasText: PLATE });
  await expect(row).toContainText(number);
  await expect(row).toContainText("Booked");
  await expect(row).toContainText("Online");
  await expect(page.locator("main")).not.toContainText(BRANCH_ID_IN_TEXT);
  await expectCleanText(page, "appointments list");
  await expectNoHorizontalOverflow(page, "appointments list");
  await page.context().close();
});

test("2. Booking: the advisor opens the job card from the approved booking", async ({ browser, request }) => {
  const page = await pageAs(browser, "advisor", DESKTOP);
  await page.goto(`/appointments/${bookingId}`);
  await expect(page.locator("main")).not.toContainText(BRANCH_ID_IN_TEXT);
  await page.getByRole("button", { name: "Convert to job card" }).click();
  const consent = page.getByRole("dialog");
  await consent.getByRole("region", { name: "Job card opening terms and conditions" }).hover();
  await page.mouse.wheel(0, 5000);
  await consent.getByRole("checkbox").check();
  await consent.getByRole("button", { name: "Continue to job card" }).click();
  const form = page.getByRole("dialog", { name: "Open job card" });
  // The vehicle's last reading is 50,240 km; an online enquiry has no workshop service type, so the advisor picks one.
  await form.getByLabel("Mileage").fill("50600");
  const service = form.getByRole("combobox", { name: "Service", exact: true });
  await service.click();
  await service.fill("SECOND SERVICE");
  await page.getByRole("option", { name: /SECOND SERVICE/ }).first().click();
  const ack = form.getByRole("checkbox", { name: /acknowledge|informed/i });
  if (await ack.count()) await ack.first().check();
  // The booking is in 3 days; the promise must come after it.
  const target = new Date(Date.now() + 5 * 86_400_000);
  await page.getByRole("button", { name: "Choose promised date" }).first().click();
  const calendar = page.getByRole("region", { name: "Promised date calendar" });
  const day = calendar.getByRole("button", { name: new RegExp(`${MONTHS[target.getMonth()]} ${target.getDate()}(st|nd|rd|th)`) });
  if (!(await day.isVisible())) await calendar.getByRole("button", { name: /next month/i }).click();
  await day.click();
  await page.getByRole("button", { name: "Choose promised time" }).first().click();
  const picker = page.getByRole("region", { name: "Promised time picker" });
  await picker.getByRole("group", { name: "Hour" }).getByRole("button", { name: "04", exact: true }).click();
  await picker.getByRole("group", { name: "Minute" }).getByRole("button", { name: "00", exact: true }).click();
  await picker.getByRole("group", { name: "AM or PM" }).getByRole("button", { name: "PM" }).click();
  await picker.getByRole("button", { name: "Done" }).click();
  await form.getByRole("combobox", { name: /Received by/ }).click();
  await page.getByRole("option", { name: /Chidi Eze/ }).first().click();
  await form.getByRole("button", { name: "Open job card" }).click();
  await expect(page.getByText(/^Job card \d+ opened\. Continue with check-in\.$/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Step 1 of 8: Check-in" })).toBeVisible();

  // The customer's words from the enquiry arrive as the job's customer request.
  const jobId = await jobIdByPlate(request, PLATE);
  const { jobCard } = await (await apiAs(request, "advisor")).get<{ jobCard: { complaints: { description: string | null }[] } }>(`/service/job-cards/${jobId}`);
  expect(jobCard.complaints.map((row) => row.description)).toContain("Engine is making a knocking sound when idling. Needs diagnostics.");
  await expectNoHorizontalOverflow(page, "new job card from the enquiry");
  await page.context().close();
});
