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
      <TemplatePersonality markdown={"# Purpose\n\n- **Verify** the API contract."} />,
    );
    const preview = root.querySelector('.template-catalog-well-body[data-expanded="false"]')!;
    expect(preview.querySelector("h1")?.textContent).toBe("Purpose");
    expect(preview.querySelector("ul li strong")?.textContent).toBe("Verify");
    expect(getComputedStyle(preview).maxHeight).toBe("96px");
    expect(getComputedStyle(preview).overflow).toBe("hidden");
  } finally {
    root.remove();
    sheet.remove();
  }
});
