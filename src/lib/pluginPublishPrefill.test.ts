import { describe, expect, it } from "vitest";
import { derivePluginPrefill } from "./pluginPublishPrefill";

function jsonFile(path: string, value: unknown) {
  return {
    path,
    file: new File([JSON.stringify(value)], path.split("/").at(-1) ?? path, {
      type: "application/json",
    }),
  };
}

describe("derivePluginPrefill", () => {
  it("uses only the selected host manifest for a bundle, without an npm envelope", async () => {
    const prefill = await derivePluginPrefill([
      jsonFile("plugin.json", { name: "wrong-root" }),
      jsonFile("examples/package.json", { name: "wrong-example", version: "9.9.9" }),
      jsonFile(".claude-plugin/plugin.json", { name: "wrong-host", version: "8.8.8" }),
      jsonFile(".codex-plugin/plugin.json", {
        name: "Release Tools",
        version: "1.2.0",
        interface: { displayName: "Release Tools for Codex" },
      }),
    ]);
    expect(prefill).toMatchObject({
      family: "bundle-plugin",
      bundleFormat: "codex",
      name: "release-tools",
      displayName: "Release Tools for Codex",
      version: "1.2.0",
    });
    expect(prefill.missingRequiredFields).toBeUndefined();
  });

  it("does not fall back to unrelated or malformed manifest files", async () => {
    await expect(
      derivePluginPrefill([jsonFile("sub/.codex-plugin/plugin.json", { name: "wrong" })]),
    ).rejects.toThrow(/manifest/i);
    await expect(
      derivePluginPrefill([
        jsonFile(".codex-plugin/plugin.json", []),
        jsonFile(".claude-plugin/plugin.json", { name: "wrong-host" }),
      ]),
    ).rejects.toThrow(".codex-plugin/plugin.json");
  });

  it("prefers the OpenClaw plugin manifest name over package.json displayName", async () => {
    const prefill = await derivePluginPrefill([
      jsonFile("package.json", {
        name: "@scope/demo-plugin",
        displayName: "Package Display Name",
        version: "1.0.0",
      }),
      jsonFile("openclaw.plugin.json", {
        id: "demo.plugin",
        name: "Manifest Display Name",
      }),
    ]);

    expect(prefill.displayName).toBe("Manifest Display Name");
  });

  it("returns manifest-derived category suggestions without selecting them", async () => {
    const prefill = await derivePluginPrefill([
      jsonFile("package.json", {
        name: "@scope/demo-plugin",
        version: "1.0.0",
      }),
      jsonFile("openclaw.plugin.json", {
        id: "demo.plugin",
        contracts: { webSearchProviders: ["demo"] },
      }),
    ]);

    expect(prefill.suggestedCategories).toEqual(["web"]);
  });
});
