import type { Page } from "@playwright/test";
import { expect, test } from "./helpers/productionSmoke";
import { expectHealthyPage, trackRuntimeErrors, waitForHydration } from "./helpers/runtimeErrors";

const navLabels = ["Skills", "Plugins"];

async function headerLink(page: Page, label: string) {
  let link = page.getByRole("link", { name: label, exact: true }).first();
  if (await link.isVisible().catch(() => false)) return link;

  const menuButton = page.getByRole("button", { name: "Open menu" });
  if (await menuButton.isVisible().catch(() => false)) {
    await menuButton.click();
    link = page.getByRole("link", { name: label, exact: true }).first();
  }

  await expect(link).toBeVisible();
  return link;
}

test("skills loads without error", async ({ page }) => {
  const errors = trackRuntimeErrors(page);
  await page.goto("/skills", { waitUntil: "domcontentloaded" });
  await expect(page.locator("h1", { hasText: "Skills" })).toBeVisible();
  await expectHealthyPage(page, errors);
});

for (const label of navLabels) {
  test(`header menu ${label.toLowerCase()} route renders`, async ({ page }) => {
    const errors = trackRuntimeErrors(page);
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await waitForHydration(page);

    const link = await headerLink(page, label);
    await link.click();

    if (label === "Skills") {
      await expect(page).toHaveURL(/\/skills/);
      await expect(page.locator("h1", { hasText: "Skills" })).toBeVisible();
    }

    if (label === "Plugins") {
      await expect(page).toHaveURL(/\/plugins(\?|$)/);
      await expect(page.locator("h1", { hasText: "Plugins" })).toBeVisible();
    }

    await expectHealthyPage(page, errors);
  });
}

test("header More menu preserves keyboard navigation and wide-screen links", async ({ page }) => {
  const errors = trackRuntimeErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await waitForHydration(page);
  const navigation = page.getByRole("navigation", { name: "Primary navigation" });
  for (const name of ["Skills", "Plugins", "Templates", "Docs", "Support"]) {
    await expect(navigation.getByRole("link", { name, exact: true })).toBeVisible();
  }
  await expect(navigation.getByRole("link", { name: "Docs", exact: true })).toHaveAttribute(
    "href",
    "https://docs.openclaw.ai/clawhub/",
  );
  await expect(navigation.getByRole("link", { name: "Support", exact: true })).toHaveAttribute(
    "href",
    "https://community.openclaw.ai/",
  );
  const trigger = page.getByRole("button", { name: "More navigation" });
  await expect(trigger).toBeHidden();

  await page.setViewportSize({ width: 1000, height: 900 });
  await expect(trigger).toBeVisible();
  await trigger.focus();
  await trigger.press("Enter");
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  const docs = menu.getByRole("menuitem", { name: "Docs", exact: true });
  const support = menu.getByRole("menuitem", { name: "Support", exact: true });
  await expect(menu.getByRole("menuitem")).toHaveCount(2);
  await expect(docs).toHaveJSProperty("tagName", "A");
  await expect(docs).toHaveAttribute("href", "https://docs.openclaw.ai/clawhub/");
  await expect(support).toHaveJSProperty("tagName", "A");
  await expect(support).toHaveAttribute("href", "https://community.openclaw.ai/");
  await expect(docs).toBeFocused();
  await docs.press("ArrowDown");
  await expect(support).toBeFocused();
  await support.press("ArrowUp");
  await expect(docs).toBeFocused();
  await docs.press("End");
  await expect(support).toBeFocused();
  await support.press("Home");
  await expect(docs).toBeFocused();
  await docs.press("Escape");
  await expect(menu).toBeHidden();
  await expect(trigger).toBeFocused();
  await trigger.press("ArrowDown");
  await expect(docs).toBeFocused();
  await docs.press("Escape");
  await expect(trigger).toBeFocused();
  await expectHealthyPage(page, errors);
});
