/* @vitest-environment node */
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { runWorkerCommand } from "../lib/runWorkerCommand";
import { ORIGINAL038_SOURCE } from "./clawscan-diagnostic-fixed038";
import {
  installOriginalRuntime,
  validateOriginalProfile,
  validateOriginalScannerBounds,
} from "./clawscan-diagnostic-runtime";
import runtime from "./fixtures/judge-original-038-runtime.json";

vi.mock("../lib/runWorkerCommand", () => ({ runWorkerCommand: vi.fn() }));

it("stages the complete compatibility installer bundle before executing it", async () => {
  const root = await mkdtemp(join(tmpdir(), "clawscan-diagnostic-bundle-"));
  try {
    vi.mocked(runWorkerCommand).mockImplementationOnce(async () => {
      for (const file of [
        "clawscan-install-source.sh",
        "aig-test-requirements.txt",
        "skillspector-test-requirements.txt",
        "skillspector-pydantic-requirements.txt",
        "test_skillspector_serialization.py",
      ]) {
        expect(await readFile(join(root, "installer", file), "utf8")).toBe(
          await readFile(new URL(file, import.meta.url), "utf8"),
        );
      }
      throw new Error("Verified private installer bundle; stop before installation");
    });
    await expect(installOriginalRuntime(root, "e".repeat(40), false, {})).rejects.toThrow(
      "Verified private installer bundle; stop before installation",
    );
  } finally {
    vi.clearAllMocks();
    await rm(root, { recursive: true, force: true });
  }
});

it("stages the frozen qualified test tools for the fixed-original runtime", async () => {
  const root = await mkdtemp(join(tmpdir(), "clawscan-diagnostic-fixed-bundle-"));
  try {
    vi.mocked(runWorkerCommand).mockImplementationOnce(async () => {
      for (const kind of ["aig", "skillspector"] as const) {
        const staged = await readFile(
          join(root, "installer", `${kind}-test-requirements.txt`),
          "utf8",
        );
        expect(staged).toBe(
          await readFile(
            new URL(`fixtures/judge-original-038-${kind}-test-tools.txt`, import.meta.url),
            "utf8",
          ),
        );
        // Every frozen pin must be the version recorded in the fixed-original contract.
        const pins = [...staged.matchAll(/^([a-z0-9-]+)==(\S+) /gm)];
        expect(pins.length).toBeGreaterThan(0);
        const expected: Record<string, string> = runtime.expectedPackages[kind];
        for (const [, name, version] of pins) expect(expected[name!]).toBe(version);
      }
      throw new Error("Verified fixed-original installer bundle; stop before installation");
    });
    await expect(installOriginalRuntime(root, ORIGINAL038_SOURCE, true, {}, true)).rejects.toThrow(
      "Verified fixed-original installer bundle; stop before installation",
    );
  } finally {
    vi.clearAllMocks();
    await rm(root, { recursive: true, force: true });
  }
});

const state = "DEFAULT_MAX_WORKFLOW_SECONDS = 600.0\n";
const mcp = "TP4_MAX_FILES = 128\n";
const lock = "86da392895db777270d9f1e2390c6956df2beaae31578235389d584fafe10adc";
const baseline = "9662307780b2834791e2b0be8b166b44f4144ef4";
const profile = `profiles:
  clawhub:
    scanners: [skillspector, clawscan-static, aig]
    scannerEnvDefaults:
      SKILLSPECTOR_PROVIDER: openai
      SKILLSPECTOR_MODEL: gpt-6.1-sol
      SKILLSPECTOR_REASONING_EFFORT: medium
      DEFAULT_MODEL: gpt-6.1-sol
      REASONING_EFFORT: medium
    judge:
      command: >-
        codex exec --model gpt-6.1-sol --sandbox {{ judge_sandbox }}
        --ignore-user-config -c model_reasoning_effort=high
        -c 'service_tier="default"' --ephemeral --json
`;

it("fails closed on changed production budgets, count caps, locks, models, reasoning and tier", () => {
  expect(() => validateOriginalScannerBounds(state, mcp, lock, baseline)).not.toThrow();
  for (const [nextState, nextMcp, nextLock] of [
    [state.replace("600", "900"), mcp, lock],
    [state, mcp.replace("128", "512"), lock],
    [state, mcp, "0".repeat(64)],
  ])
    expect(() =>
      validateOriginalScannerBounds(nextState!, nextMcp!, nextLock!, baseline),
    ).toThrow();
  expect(() => validateOriginalProfile(profile)).not.toThrow();
  for (const change of [
    profile.replaceAll("gpt-6.1-sol", "PRIVATE"),
    profile.replace("effort=high", "effort=low"),
    profile.replace('tier="default"', 'tier="priority"'),
    profile.replace("[skillspector, clawscan-static, aig]", "[skillspector]"),
    profile.replace("--ignore-user-config", ""),
    "{}",
  ])
    expect(() => validateOriginalProfile(change)).toThrow();
});

it("binds dependency locks to exact sources while retaining both incident diagnostic runtimes", () => {
  const modernSource = "ff67692a1b58882a398449a1a5cdba620c88ad57";
  const modernLock = "b8d19c16020091af248ec1566d6666de4cf408e4dca193f0c9ead67072da785e";
  const javascriptSource = "c0731bff55f735957dda18d3fc29e54d7b9f3b13";
  const validatorSource = "aff544dc623c9b2d420bbd13a2c8aab46a90738c";
  const pcmSource = "cafdd8a5766fa82874a805a4af369cfd0a038018";
  const inlineJsonSource = "e14f9960cc290d47f99fd3416b0589bbc0080f24";
  const diagnosticSource = "c0b813f1001062257758f079795cdd176b7e31a4";
  const javascriptLock = "f4bfc4c3d226c4be309e01b7c5043ca34c53a40975a1ba39cae4c0463c98fb7f";
  const originalCandidate = "fd5f18ad3365f623d4165740b124cd7f142d0556";
  for (const [source, expectedLock] of [
    [baseline, lock],
    [originalCandidate, lock],
    [modernSource, modernLock],
    [javascriptSource, javascriptLock],
    [validatorSource, javascriptLock],
    [pcmSource, javascriptLock],
    [inlineJsonSource, javascriptLock],
    [diagnosticSource, javascriptLock],
  ]) {
    expect(() => validateOriginalScannerBounds(state, mcp, expectedLock!, source!)).not.toThrow();
    for (const otherLock of [lock, modernLock, javascriptLock]) {
      if (otherLock !== expectedLock)
        expect(() => validateOriginalScannerBounds(state, mcp, otherLock, source!)).toThrow();
    }
  }
  for (const unknownSource of ["0".repeat(40), "main", "", "toString"])
    expect(() => validateOriginalScannerBounds(state, mcp, lock, unknownSource)).toThrow();
});

it("retains reviewed host installers, exact pinned sources and locked production dependency resolution", async () => {
  const original = await readFile("scripts/security/clawscan-diagnostic-runtime.ts", "utf8");
  const installer = await readFile("scripts/security/install-clawscan-scanners.sh", "utf8");
  expect(installer).toContain("uv sync --locked --no-dev");
  expect(original).toContain('const SKILLSPECTOR_REF = "95a52d89fa16f608f0b18ccee76b0918ea4b7eef"');
  expect(original).toContain('const AIG_REF = "a5c5a72c2e5b88fc6e5b27e0c86110943c4d350b"');
  expect(original).toContain('runtimeImage: "N/A"');
  expect(original).not.toMatch(/docker run|@latest|uv sync --upgrade/);
});
