/* @vitest-environment jsdom */
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { expect, it } from "vitest";
import { TemplatePersonality } from "./TemplateReleaseInventory";

it("caps the collapsed SOUL.md before any effect or resize measurement", () => {
  const sheet = document.createElement("style");
  sheet.textContent = readFileSync("src/components/template-catalog-detail.css", "utf8");
  const root = document.createElement("div");
  document.head.append(sheet);
  document.body.append(root);
  try {
    root.innerHTML = renderToString(
      <TemplatePersonality markdown={"A long personality. ".repeat(120)} />,
    );
    const toggle = root.querySelector<HTMLButtonElement>(".template-catalog-toggle")!;
    const preview = document.getElementById(toggle.getAttribute("aria-controls")!)!;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(getComputedStyle(preview).maxHeight).toBe("96px");
    expect(getComputedStyle(preview).overflow).toBe("hidden");
  } finally {
    root.remove();
    sheet.remove();
  }
});
