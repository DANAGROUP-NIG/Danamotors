import { expect, test } from "@playwright/test";

test.use({ storageState: { cookies: [], origins: [] } });

const id = "2cf20105-2ac9-4c58-803e-7fb88fc28634";
const branchId = "d664d270-2860-4acd-ab30-c07cc654ed93";
const contact = {
  firstName: "Synthetic",
  lastName: "Customer",
  email: "booking@example.test",
  phoneNumber: "08012345678",
};
const vehicles = [
  {
    registrationNumber: "ABC 123 DE",
    make: "Kia",
    model: "Rio",
    year: 2020,
    vin: "KN123456789012345",
  },
  {
    registrationNumber: "DEF 456 AB",
    make: "Kia",
    model: null,
    year: null,
    vin: "KN987654321012345",
  },
];
const customer = {
  id,
  customerId: "A000001",
  firstName: contact.firstName,
  lastName: contact.lastName,
};
const envelope = (data: unknown) => ({
  status: "success",
  statusCode: 200,
  data,
});

test("a guest can look up a customer ID and fill editable contacts", async ({
  page,
}, testInfo) => {
  const searched: string[] = [];
  let releaseStale = () => {};
  const stale = new Promise<void>((resolve) => {
    releaseStale = resolve;
  });
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/booking-customers/search")) {
      const { customerId: code, email } = route.request().postDataJSON() as {
        customerId: string;
        email: string;
      };
      expect(email).toBe(contact.email);
      searched.push(code);
      if (code === "A000002") {
        await stale;
        await route.fulfill({ json: envelope([]) }).catch(() => {});
        return;
      }
      if (code === "A000003") return route.fulfill({ json: envelope([]) });
      if (code === "A000004") return route.fulfill({ status: 500, json: {} });
      return route.fulfill({ json: envelope([customer]) });
    }
    if (url.pathname.endsWith(`/booking-customers/${id}`))
      return route.fulfill({ json: envelope({ ...contact, vehicles }) });
    return route.fulfill({ json: envelope({ branches: [] }) });
  });

  await page.goto("/#book");
  const input = page.getByPlaceholder("Customer Id");
  await input.fill("A000001");
  await expect(
    page.getByText("Enter the email address on your customer record below", {
      exact: false,
    }),
  ).toBeVisible();
  expect(searched).toEqual([]);
  await input.clear();
  await page.locator("#enquiry-email").fill(contact.email);
  await input.fill("A0");
  await expect(page.getByText("Enter your full customer ID")).toBeVisible();
  await page.waitForTimeout(450);
  expect(searched).toEqual([]);
  await input.fill("A00");
  await input.fill("A000");
  await input.fill("a000002");
  await expect.poll(() => searched).toEqual(["A000002"]);
  await expect(page.getByText("Searching for your customer ID")).toBeVisible();
  await input.fill(" a000001 ");
  await expect(
    page.getByRole("option", { name: /Synthetic Customer/ }),
  ).toBeVisible();
  releaseStale();
  await input.evaluate((element) =>
    element.scrollIntoView({ block: "center", behavior: "instant" }),
  );
  await expect(
    page.getByRole("option", { name: /Synthetic Customer/ }),
  ).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath("desktop-match.png") });
  await input.press("ArrowDown");
  await input.press("Enter");
  await expect(page.locator("#enquiry-first-name")).toHaveValue(
    contact.firstName,
  );
  await expect(page.locator("#enquiry-last-name")).toHaveValue(
    contact.lastName,
  );
  await expect(page.locator("#enquiry-email")).toHaveValue(contact.email);
  await expect(page.locator("#enquiry-phone")).toHaveValue(contact.phoneNumber);
  const savedVehicle = page.getByLabel("Saved vehicle registration");
  await savedVehicle.selectOption(vehicles[0].registrationNumber);
  await expect(page.locator("#enquiry-reg")).toHaveValue(
    vehicles[0].registrationNumber,
  );
  await expect(page.locator("#enquiry-make")).toHaveValue("Kia");
  await expect(page.locator("#enquiry-model")).toHaveValue("Rio");
  await expect(page.locator("#enquiry-year")).toHaveValue("2020");
  await expect(page.locator("#enquiry-vin")).toHaveValue(vehicles[0].vin);
  await savedVehicle.evaluate((element) =>
    element.scrollIntoView({ block: "center", behavior: "instant" }),
  );
  await page.screenshot({
    path: testInfo.outputPath("desktop-saved-vehicle.png"),
  });
  await savedVehicle.selectOption(vehicles[1].registrationNumber);
  await expect(page.locator("#enquiry-reg")).toHaveValue(
    vehicles[1].registrationNumber,
  );
  await expect(page.locator("#enquiry-model")).toBeEmpty();
  await expect(page.locator("#enquiry-year")).toBeEmpty();
  await expect(page.locator("#enquiry-vin")).toHaveValue(vehicles[1].vin);
  await page.locator("#enquiry-model").fill("Edited model");
  await page.locator("#enquiry-first-name").fill("Edited");
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(input).toBeEmpty();
  await expect(savedVehicle).toHaveCount(0);
  await expect(page.locator("#enquiry-first-name")).toHaveValue("Edited");
  expect(searched).toEqual(["A000002", "A000001"]);
  await input.fill("A000003");
  await expect(page.getByText("No matching customer ID")).toBeVisible();
  await input.press("Escape");
  await expect(input).toHaveAttribute("aria-expanded", "false");
  await input.fill("A000004");
  await expect(
    page.getByText("Could not search for your customer ID.", { exact: false }),
  ).toBeVisible();
  await page.locator("#enquiry-last-name").click();
  await expect(input).toHaveAttribute("aria-expanded", "false");
});

test("a guest can submit the service request with customer ID empty", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname.endsWith("/branches"))
      return route.fulfill({
        json: envelope({ branches: [{ id: branchId, name: "Test branch" }] }),
      });
    if (
      pathname.endsWith("/enquiries") &&
      route.request().method() === "POST"
    ) {
      return route.fulfill({
        status: 201,
        json: envelope({ enquiry: { id } }),
      });
    }
    return route.fulfill({ json: envelope({}) });
  });

  await page.goto("/#book");
  const input = page.getByPlaceholder("Customer Id");
  await expect(input).toBeEmpty();
  await expect(page.getByLabel("Saved vehicle registration")).toHaveCount(0);
  await input.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("mobile-guest.png") });
  await page.locator("#enquiry-first-name").fill(contact.firstName);
  await page.locator("#enquiry-last-name").fill(contact.lastName);
  await page.locator("#enquiry-phone").fill(contact.phoneNumber);
  await page.locator("#enquiry-branch").selectOption(branchId);
  await page.locator("#enquiry-description").fill("Please check the brakes");
  const book = page.locator("#book");
  await book
    .getByRole("grid")
    .locator("button:not([disabled])")
    .first()
    .click();
  await book.locator('input[type="time"]').fill("23:59");
  const submitted = page.waitForRequest(
    (request) =>
      request.url().endsWith("/api/enquiries") && request.method() === "POST",
  );
  await book
    .getByRole("button", { name: "Send Service Request", exact: true })
    .click();
  expect((await submitted).postDataJSON()).toMatchObject({
    firstName: contact.firstName,
    branchId,
  });
  expect((await submitted).postDataJSON()).not.toHaveProperty("customerId");
});
