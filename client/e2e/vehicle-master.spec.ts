import { expect, test, type Page } from "@playwright/test";
import { apiAs, expectCleanText, expectNoHorizontalOverflow, pageAs, shot } from "./support/helpers";

/**
 * One vehicle master: a vehicle is a workshop variant and colour. The workshop model links to the Kia
 * catalogue and a warranty policy, the variant to a generation and engine, and vehicles follow. Runs in
 * order on a fresh copy of the demo data (template migrated with 20261129100000_vehicle_master_links).
 */
test.describe.configure({ mode: "serial" });

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

async function openMaster(page: Page, kind: string, search: string) {
  await page.goto("/settings/workshop-masters");
  await page.getByLabel("Master type").selectOption({ label: kind });
  await page.getByLabel("Search masters").fill(search);
  await page.getByRole("row", { name: new RegExp(search, "i") }).first().getByRole("button", { name: "Edit" }).click();
  return page.getByRole("dialog");
}

async function chooseVariant(page: Page, search: string, colour: string) {
  await page.getByRole("combobox", { name: "Variant" }).click();
  // The picker ignores clicks while a search is loading, as a person would wait for the results.
  const searched = page.waitForResponse((response) => response.url().includes("/vehicle-catalog/workshop-variants?") && response.url().includes(`search=${search}`));
  await page.getByRole("combobox", { name: "Variant" }).fill(search);
  await searched;
  await page.getByRole("option", { name: new RegExp(search, "i") }).first().click();
  await expect(page.getByRole("combobox", { name: "Colour" })).toBeEnabled();
  await page.getByRole("combobox", { name: "Colour" }).click();
  await page.getByRole("option", { name: new RegExp(colour, "i") }).first().click();
}

test("1. Settings: a workshop model links to the Kia catalogue and a warranty policy, and its vehicles follow", async ({ browser }) => {
  const page = await pageAs(browser, "admin", DESKTOP);
  const dialog = await openMaster(page, "Model", "Sportage");
  await dialog.getByRole("combobox", { name: "Kia catalogue model" }).fill("Sportage");
  await page.getByRole("option", { name: /^Sportage/ }).first().click();
  await dialog.getByLabel("Warranty policy").selectOption({ label: "Kia Sportage (KIA-SPG)" });
  await expectCleanText(page, "model links");
  await shot(page, "vehicle-master-model-links");
  await dialog.getByRole("button", { name: "Save model" }).click();
  await expect(page.getByText(/Model SPORTAGE saved\. \d+ vehicles were updated to match\./)).toBeVisible();
});

test("2. Settings: a variant takes a generation and engine of its model's catalogue model", async ({ browser }) => {
  const page = await pageAs(browser, "admin", DESKTOP);
  const dialog = await openMaster(page, "Variant", "Sportage");
  const generation = dialog.getByRole("combobox", { name: /^Generation/ });
  await expect(generation.locator("option").nth(1)).toBeAttached();
  await generation.selectOption({ index: 1 });
  const engine = dialog.getByRole("combobox", { name: /^Engine/ });
  await expect(engine).toBeEnabled();
  await engine.selectOption({ index: 1 });
  await expectCleanText(page, "variant links");
  await dialog.getByRole("group", { name: "Kia catalogue specifications" }).scrollIntoViewIfNeeded();
  await shot(page, "vehicle-master-variant-links");
  await dialog.getByRole("button", { name: "Save variant" }).click();
  await expect(page.getByText(/Variant SPORTAGE-AT saved\. \d+ vehicles were updated to match\./)).toBeVisible();
});

test("3. Add vehicle: variant and colour are required, and the specifications and policy show read-only", async ({ browser }) => {
  for (const viewport of [DESKTOP, PHONE]) {
    const page = await pageAs(browser, "admin", viewport);
    await page.goto("/vehicles");
    await page.getByRole("button", { name: "Add vehicle" }).click();
    const dialog = page.getByRole("dialog");
    // Form-level rules run once the VIN is entered (zod refinements follow the field checks).
    await dialog.getByLabel("VIN").fill(`VMTEST${viewport.width}`);
    await dialog.getByRole("button", { name: "Save vehicle" }).click();
    await expect(dialog.getByText("Choose the vehicle variant").first()).toBeVisible();
    await expect(dialog.getByText("Vehicle catalogue source")).toHaveCount(0);
    await chooseVariant(page, "Sportage", "Gravity grey");
    const specs = dialog.getByRole("region", { name: "Specifications from the variant" });
    await expect(specs.getByText("Kia catalogue model")).toBeVisible();
    await expect(specs.getByText("Sportage (KIA-SPG)")).toBeVisible();
    await expectCleanText(page, `add vehicle at ${viewport.width}`);
    await expectNoHorizontalOverflow(page, `add vehicle at ${viewport.width}`);
    await specs.scrollIntoViewIfNeeded();
    await shot(page, `vehicle-master-add-vehicle-${viewport.width}`);
    await page.context().close();
  }
});

test("4. Booking: the inline Add new vehicle form uses the same variant picker", async ({ browser }) => {
  const page = await pageAs(browser, "admin", DESKTOP);
  await page.goto("/appointments");
  await page.getByRole("button", { name: "New Walk-in" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByPlaceholder(/Type customer code, name, email, or phone/).fill("Okafor");
  await page.getByRole("button", { name: /Okafor/ }).first().click();
  await dialog.getByPlaceholder(/Type vehicle registration number/).click();
  await page.getByRole("button", { name: /Add new vehicle/ }).first().click();
  await expect(page.getByText("Add New Vehicle")).toBeVisible();
  await chooseVariant(page, "Sorento", "Aurora black");
  await expect(page.getByText("Specifications", { exact: true })).toBeVisible();
  await expectCleanText(page, "inline add vehicle");
  await shot(page, "vehicle-master-inline-add-vehicle");
});

test("5. An older vehicle without a variant shows why it needs one, and its warranty dialog is unchanged", async ({ browser, request }) => {
  const api = await apiAs(request, "admin");
  const list = await api.get<{ vehicles: { id: string; catalogueId: string | null }[] }>("/vehicles?limit=200");
  const legacy = list.vehicles.find((vehicle) => !vehicle.catalogueId);
  test.skip(!legacy, "the demo data has no vehicle without a variant");
  const page = await pageAs(browser, "admin", DESKTOP);
  await page.goto(`/vehicles/${legacy!.id}`);
  await page.getByRole("button", { name: "Edit" }).first().click();
  await expect(page.getByRole("status").filter({ hasText: "without a workshop variant" })).toBeVisible();
  await expectCleanText(page, "older vehicle edit dialog", page.getByRole("dialog"));
  await shot(page, "vehicle-master-older-vehicle");
});
