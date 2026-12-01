import { expect, test, type Page } from "@playwright/test";
import { authFile } from "./support/accounts";
import { expectCleanText, expectNoHorizontalOverflow, pageAs, shot } from "./support/helpers";

/** The Help page: staff quick guides, one tab per role, opening on the person's own guide. */
test.use({ storageState: authFile("advisor") });

const tab = (page: Page, name: string) => page.getByRole("tab", { name, exact: true });

test("the advisor finds Help in the menu and lands on the service advisor guide", async ({ page }) => {
  await page.goto("/dashboard");
  await page.getByRole("link", { name: "Help", exact: true }).click();
  await expect(page).toHaveURL(/\/help$/);
  await expect(page.getByRole("heading", { name: "Help", exact: true })).toBeVisible();
  await expect(tab(page, "Service advisor")).toHaveAttribute("aria-selected", "true");
  const panel = page.getByRole("tabpanel");
  await expect(panel.getByRole("heading", { name: "When a booked customer arrives" })).toBeVisible();
  await expect(panel.locator("strong", { hasText: "Check in vehicle" }).first()).toBeVisible();
  await expect(panel).not.toContainText("**");
  await expectCleanText(page, "Help, advisor guide");
  await expectNoHorizontalOverflow(page, "Help at 1440 px");
  await shot(page, "help-advisor-1440");
});

test("tabs switch with a click and with the arrow keys, and the address bar keeps the guide", async ({ page }) => {
  await page.goto("/help");
  await tab(page, "Billing officer").click();
  await expect(page).toHaveURL(/\?guide=billing$/);
  await expect(page.getByRole("tabpanel")).toContainText("Receive advance");
  await expect(page.getByRole("tabpanel")).toContainText("₦2,000.00");
  await page.keyboard.press("ArrowLeft");
  await expect(tab(page, "Store")).toHaveAttribute("aria-selected", "true");
  await expect(tab(page, "Store")).toBeFocused();
  await expect(page.getByRole("tabpanel")).toContainText("Parts to issue");
  await page.keyboard.press("Home");
  await expect(tab(page, "How a job moves")).toHaveAttribute("aria-selected", "true");
  await page.goto("/help?guide=technician");
  await expect(tab(page, "Technician")).toHaveAttribute("aria-selected", "true");
  await page.goto("/help?guide=nobody");
  await expect(tab(page, "Service advisor")).toHaveAttribute("aria-selected", "true");
});

test("other roles open on their own guide; a technician on a phone reads it without sideways scrolling", async ({ browser }) => {
  const technician = await pageAs(browser, "technician", { width: 390, height: 844 });
  await technician.goto("/help");
  await expect(tab(technician, "Technician")).toHaveAttribute("aria-selected", "true");
  await expect(technician.getByRole("tabpanel")).toContainText("Send to workshop supervisor");
  await expectNoHorizontalOverflow(technician, "Help at 390 px");
  await expectCleanText(technician, "Help, technician guide");
  await shot(technician, "help-technician-390");
  await technician.context().close();

  const supervisor = await pageAs(browser, "workshopManager", { width: 1024, height: 768 });
  await supervisor.goto("/help");
  await expect(tab(supervisor, "Workshop supervisor")).toHaveAttribute("aria-selected", "true");
  await expectNoHorizontalOverflow(supervisor, "Help at 1024 px");
  await supervisor.context().close();

  const admin = await pageAs(browser, "admin");
  await admin.goto("/help");
  await expect(tab(admin, "How a job moves")).toHaveAttribute("aria-selected", "true");
  await admin.context().close();
});

test("printing shows only the open guide, without the menu, tabs or print button", async ({ page }) => {
  await page.goto("/help?guide=billing");
  await expect(page.getByRole("tabpanel")).toContainText("Receive advance");
  await page.emulateMedia({ media: "print" });
  await expect(page.getByRole("tablist")).toBeHidden();
  await expect(page.getByRole("button", { name: "Print this guide" })).toBeHidden();
  await expect(page.getByText("Dana Motors quick guide")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Billing officer" })).toBeVisible();
  await shot(page, "help-billing-print");
  const pdf = await page.pdf({ format: "A4" });
  expect(pdf.length).toBeGreaterThan(1000);
});
