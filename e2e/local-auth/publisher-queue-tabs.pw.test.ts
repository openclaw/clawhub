import { expect, test } from "@playwright/test";
import { signInAsLocalPersona } from "./helpers";

test.skip(process.env.VITE_ENABLE_DEV_AUTH !== "1", "requires the local admin persona");

test("keeps publisher queue focus visible with larger text on a narrow screen", async ({
  page,
}) => {
  await signInAsLocalPersona(page, "admin");
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/management?view=abuse");
  const queue = page.getByRole("tablist", { name: "Publisher abuse queue" });
  const selected = queue.getByRole("tab", { name: /^Potential ban/ });
  const target = queue.getByRole("tab", { name: /^All flagged/ });
  await expect(selected).toHaveAttribute("aria-selected", "true");
  await expect(selected.getByLabel("Loading")).toHaveCount(0);
  const url = page.url();

  await page.addStyleTag({ content: ":root { font-size: 200%; }" });
  await expect
    .poll(() =>
      page.evaluate(() => {
        const root = document.documentElement;
        return root.scrollWidth <= Math.ceil(root.getBoundingClientRect().width);
      }),
    )
    .toBe(true);

  const search = page.getByRole("button", { name: "Search", exact: true });
  const gap = await search.evaluate((button) => {
    const wordmark = document.querySelector(".navbar .brand-name")!;
    const text = document.createRange();
    text.selectNodeContents(wordmark);
    return button.getBoundingClientRect().left - text.getBoundingClientRect().right;
  });
  expect(gap, "The wordmark must not paint under Search").toBeGreaterThan(0);
  await search.click();
  const searchInput = page.getByRole("combobox", { name: "Search", exact: true });
  await expect(searchInput).toBeFocused();
  await searchInput.press("Escape");
  await expect(searchInput).not.toBeVisible();

  // Focus a tab whose bottom edge is just inside the viewport. Native focus
  // scrolling need not move the page when the button itself is already visible.
  await page.addStyleTag({ content: ":root { font-size: 150%; }" });
  await selected.focus();
  await page.keyboard.press("ArrowRight");
  await target.evaluate((tab) =>
    window.scrollBy(0, tab.getBoundingClientRect().bottom - innerHeight),
  );
  await page.keyboard.press("ArrowRight");
  await expect(target).toBeFocused();
  await expect(selected).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(url);

  const ringVisible = await target.evaluate((tab) => {
    const { outlineStyle, outlineWidth, outlineOffset } = getComputedStyle(tab);
    const extent = parseFloat(outlineWidth) + parseFloat(outlineOffset);
    const rect = tab.getBoundingClientRect();
    return (
      tab.matches(":focus-visible") &&
      outlineStyle !== "none" &&
      parseFloat(outlineWidth) > 0 &&
      Math.round(rect.bottom + extent) <= innerHeight &&
      Math.round(rect.top - extent) >= 0 &&
      Math.round(rect.left - extent) >= 0 &&
      Math.round(rect.right + extent) <=
        Math.ceil(document.documentElement.getBoundingClientRect().width)
    );
  });
  expect(ringVisible).toBe(true);
});

for (const width of [320, 390]) {
  test(`keeps keyboard-focused queue tabs below the sticky header at ${width}px`, async ({
    page,
  }) => {
    await signInAsLocalPersona(page, "admin");
    await page.setViewportSize({ width, height: 568 });
    await page.goto("/management?view=abuse");
    const queue = page.getByRole("tablist", { name: "Publisher abuse queue" });
    const selected = queue.getByRole("tab", { name: /^Potential ban/ });
    await expect(selected.getByLabel("Loading")).toHaveCount(0);
    const url = page.url();
    for (const scale of [200, 250]) {
      await page.evaluate((size) => {
        document.documentElement.style.fontSize = `${size}%`;
      }, scale);
      await selected.focus();
      await page.keyboard.press("End");
      // Put the first row behind the sticky header before navigating back to it.
      await queue.evaluate((list) => window.scrollBy(0, list.getBoundingClientRect().top));
      for (const key of ["Home", "ArrowRight", "End", "ArrowLeft", "Home"]) {
        await page.keyboard.press(key);
        const focused = queue.locator(":focus");
        await expect(focused).toHaveCount(1);
        await expect
          .poll(() =>
            focused.evaluate((tab) => {
              const box = tab.getBoundingClientRect();
              const header = document.querySelector(".navbar")!.getBoundingClientRect();
              const style = getComputedStyle(tab);
              const extent = Math.max(
                0,
                parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset),
              );
              return (
                tab.matches(":focus-visible") &&
                box.top - extent >= header.bottom &&
                box.bottom + extent <= innerHeight &&
                box.left - extent >= 0 &&
                box.right + extent <= document.documentElement.clientWidth
              );
            }),
          )
          .toBe(true);
        await expect(selected).toHaveAttribute("aria-selected", "true");
        await expect(page).toHaveURL(url);
      }
    }
  });
}

test("distinguishes selected queue from keyboard focus in forced colors", async ({ page }) => {
  await signInAsLocalPersona(page, "admin");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/management?view=abuse");
  await page.emulateMedia({ forcedColors: "active" });
  const queue = page.getByRole("tablist", { name: "Publisher abuse queue" });
  const selected = queue.getByRole("tab", { name: /^Potential ban/ });
  const next = queue.getByRole("tab", { name: /^On the brink/ });
  // Absence alone can pass before the tabs mount; measure only settled labels.
  await expect(selected).toHaveAttribute("aria-selected", "true");
  await expect(queue.getByLabel("Loading")).toHaveCount(0);
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await selected.focus();
  await page.keyboard.press("ArrowRight");
  await expect(next).toBeFocused();
  await expect(selected).toHaveAttribute("aria-selected", "true");
  await expect(selected).toHaveCSS("border-bottom-width", "2px");
  await expect(next).toHaveCSS("border-bottom-width", "0px");
  await expect(next).toHaveCSS("outline-style", "dashed");
  const before = await next.boundingBox();
  expect(before).not.toBeNull();
  await page.keyboard.press("Enter");
  await expect(next).toHaveAttribute("aria-selected", "true");
  await expect(next).toBeFocused();
  await expect(next).toHaveCSS("border-bottom-width", "2px");
  await expect(selected).toHaveCSS("border-bottom-width", "0px");
  const after = await next.boundingBox();
  expect(after?.width, "Selection must not resize the focused tab").toBe(before?.width);
  expect(after?.height, "Selection must not resize the focused tab").toBe(before?.height);
});
