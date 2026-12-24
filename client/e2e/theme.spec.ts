import { expect, test } from "@playwright/test";

test("dark mode persists across routes and reloads but never changes print output", async ({ page }) => {
  await page.goto("/login");
  const toggle = page.getByRole("button", { name: "Dark mode", exact: true });
  const root = page.locator("html");
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  const lightBackground = await page.locator("body").evaluate((body) => getComputedStyle(body).backgroundColor);

  await toggle.press("Enter");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(root).toHaveCSS("color-scheme", "dark");
  await expect(page.locator("body")).not.toHaveCSS("background-color", lightBackground);
  await page.reload();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await page.goto("/forgot-password");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");

  await page.emulateMedia({ media: "print" });
  await expect(toggle).toBeHidden();
  await expect(page.locator("body")).toHaveCSS("background-color", lightBackground);
  await page.emulateMedia({ media: "screen" });
  await toggle.click();
  await page.reload();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("body")).toHaveCSS("background-color", lightBackground);
});

test("the finance preference carries over until the user switches to light mode", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("DanaMotors_finance_dark", "true"));
  await page.goto("/login");
  const toggle = page.getByRole("button", { name: "Dark mode", exact: true });
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await toggle.click();
  await page.reload();
  await expect(page.locator("html")).not.toHaveCSS("color-scheme", "dark");
});
