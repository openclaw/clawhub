/* @vitest-environment node */

import { describe, expect, it } from "vitest";
import { buildPluginOgSvg } from "./pluginOgSvg";

describe("plugin OG card", () => {
  it("labels the card as a ClawHub plugin rather than with the publisher handle", () => {
    const svg = buildPluginOgSvg({
      markDataUrl: "data:image/png;base64,AAA=",
      title: "Suno",
      description: "Create songs.",
      packageName: "@openclaw/suno",
      ownerLabel: "@openclaw",
      stats: [{ value: "2", label: "Downloads" }],
    });

    expect(svg).toContain(">ClawHub / Plugin<");
    expect(svg).not.toContain("@openclaw / Plugin");
    expect(svg).not.toContain("Audit");
  });
});
