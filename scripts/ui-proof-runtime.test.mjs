/* @vitest-environment node */

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";
import { describe, expect, it, vi } from "vitest";
import { createProofContext, runUiProofScenario, sanitizeStepName } from "./ui-proof-runtime.mjs";

describe("ui-proof-runtime", () => {
  it.each([
    ["page creation fails", true, false, false],
    ["the scenario fails", false, true, false],
    ["close fails after the scenario fails", false, true, true],
    ["the scenario succeeds", false, false, false],
  ])("closes the browser when %s", async (_, pageFails, scenarioFails, closeFails) => {
    const outputDir = await fs.mkdtemp(path.join(os.tmpdir(), "clawhub-proof-lifecycle-"));
    const scenario = path.join(outputDir, "scenario.mjs");
    await fs.writeFile(
      scenario,
      `export default async ({ proof }) => {
      await proof.step("fixture", async () => { ${scenarioFails ? 'throw new Error("scenario failed");' : ""} });
    };\n`,
    );
    const calls = [];
    const pageError = new Error("page creation failed");
    const page = { screenshot: vi.fn().mockResolvedValue(undefined) };
    const browser = {
      newPage: vi.fn(async () => {
        calls.push("newPage");
        if (pageFails) throw pageError;
        return page;
      }),
      close: vi.fn(async () => {
        calls.push("close");
        if (closeFails) throw new Error("close failed");
      }),
    };
    const launch = vi.spyOn(chromium, "launch").mockResolvedValue(browser);
    try {
      const result = runUiProofScenario({
        baseURL: "http://localhost:3000",
        lane: "candidate",
        outputDir,
        scenario,
      });
      if (pageFails) await expect(result).rejects.toBe(pageError);
      else if (scenarioFails) await expect(result).rejects.toThrow("scenario failed");
      else await expect(result).resolves.toBeUndefined();
      expect(calls).toEqual(["newPage", "close"]);
      expect(browser.newPage).toHaveBeenCalledExactlyOnceWith({
        viewport: { height: 900, width: 1280 },
      });
      const summaryPath = path.join(outputDir, "proof-steps.json");
      if (pageFails) await expect(fs.access(summaryPath)).rejects.toMatchObject({ code: "ENOENT" });
      else {
        const status = scenarioFails ? "fail" : "pass";
        expect(JSON.parse(await fs.readFile(summaryPath, "utf8"))).toEqual({
          baseURL: "http://localhost:3000",
          ...(scenarioFails ? { error: "scenario failed" } : {}),
          lane: "candidate",
          scenario,
          status,
          steps: [
            {
              lane: "candidate",
              name: "fixture",
              screenshot: "screenshots/fixture.png",
              slug: "fixture",
              status,
              ...(scenarioFails ? { error: "scenario failed" } : {}),
            },
          ],
        });
      }
    } finally {
      launch.mockRestore();
      await fs.rm(outputDir, { recursive: true, force: true });
    }
  });

  it("sanitizes step names into stable screenshot filenames", () => {
    expect(sanitizeStepName("01 Skills / List")).toBe("01-skills-list");
    expect(sanitizeStepName("   ")).toBe("step");
  });

  it("captures a screenshot and manifest entry for every proof step", async () => {
    const outputDir = await fs.mkdtemp(path.join(os.tmpdir(), "clawhub-proof-runtime-"));
    const calls = [];
    const page = {
      async screenshot(options) {
        calls.push(options);
        await fs.writeFile(options.path, "png");
      },
    };
    const proof = createProofContext({ lane: "candidate", outputDir, page });

    await proof.step("01 Skills / List", async () => {
      calls.push({ action: "visited" });
    });

    expect(proof.steps).toEqual([
      {
        lane: "candidate",
        name: "01 Skills / List",
        screenshot: "screenshots/01-skills-list.png",
        slug: "01-skills-list",
        status: "pass",
      },
    ]);
    expect(calls[0]).toEqual({ action: "visited" });
    expect(calls[1]).toMatchObject({ fullPage: true });
    await expect(
      fs.readFile(path.join(outputDir, "screenshots", "01-skills-list.png"), "utf8"),
    ).resolves.toBe("png");
  });
});
