/* @vitest-environment node */
import { createHash } from "node:crypto";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createTestTempDirectories } from "../lib/testTempDirectories";
import { validateDecisionsRun } from "./clawscan-decisions";
import * as dockerCleanup from "./clawscan-docker-cleanup";
import { clawScanExposure, type ClawScanExposure } from "./clawscan-exposure";
import {
  processJob,
  runClawScan,
  validateClawScanArtifactForClawHubProfile,
} from "./run-codex-scan-worker";
import type { ClaimedJob, StoredLlmAnalysis } from "./run-codex-scan-worker";
import { runNativeClawScan } from "./run-prepublication-worker";

const runtimeFixture = vi.hoisted(() => ({
  qualified: false,
  templateQualified: false,
  command: "",
}));
const TEMPLATE_TEST_IMAGE = "ghcr.io/openclaw/clawscan-runtime@sha256:" + "e".repeat(64);
vi.mock("./clawscan-template-runtime", () => ({
  resolveTemplateScanForTarget: async (kind: string, pkg: { family?: string }) =>
    runtimeFixture.templateQualified &&
    kind === "packageRelease" &&
    (pkg?.family === "claw" || pkg?.family === "template")
      ? {
          command: runtimeFixture.command,
          source: "f".repeat(40),
          image: "ghcr.io/openclaw/clawscan-runtime@sha256:" + "e".repeat(64),
        }
      : undefined,
}));
vi.mock("./clawscan-plugin-runtime", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./clawscan-plugin-runtime")>();
  return {
    ...actual,
    usesWholePluginScanForTarget: async (kind: string, pkg: { family?: string }) =>
      runtimeFixture.qualified &&
      kind === "packageRelease" &&
      (pkg?.family === "code-plugin" || pkg?.family === "bundle-plugin"),
    qualifiedPluginCommand: async () => runtimeFixture.command,
  };
});
import { QUALIFIED_PLUGIN_IMAGE } from "./clawscan-plugin-runtime";

// Wire shape from #148 JudgeResult/JudgeAttempt and #149 ScannerResult/SARIF.
// Synthetic provider response: proves the consumer seam, not live qualification.
function fixture(verdict = "benign") {
  const result = {
    verdict,
    confidence: "high",
    dimensions: Object.fromEntries(
      [
        "purpose_capability",
        "instruction_scope",
        "install_mechanism",
        "environment_proportionality",
        "persistence_privilege",
      ].map((key) => [key, { status: "ok", confidence: 0.9 }]),
    ),
    scan_findings_in_context: [],
    decision: {
      api: "decisions",
      endpointHost: "api.openai.com",
      requestedModel: "requested-model",
      model: "provider-returned-model",
      latencyMs: 30,
      httpAttempts: 1,
      usage: {},
      input: {},
      verdict: { choice: verdict, confidence: 0.9, probabilities: {} },
      signals: {},
    },
  };
  return {
    schemaVersion: "clawscan-run-v1",
    configSource: "built-in",
    profile: "clawhub",
    status: "completed",
    complete: true,
    startedAt: "2026-11-03T00:00:00Z",
    completedAt: "2026-11-03T00:00:01Z",
    scanners: {
      "aig-mcp": {
        status: "completed",
        error: "",
        exitCode: 0,
        durationMs: 10,
        startedAt: "2026-11-03T00:00:00Z",
        completedAt: "2026-11-03T00:00:01Z",
        command: ["aig-mcp-scan", "--repo", "plugin"],
        raw: {
          version: "2.1.0",
          runs: [
            {
              tool: { driver: { name: "aig-mcp-scan", version: "0.2.0" } },
              results: [],
              properties: { scanNote: "complete" },
              invocations: [{ executionSuccessful: true }],
            },
          ],
        },
      },
    },
    judge: {
      status: "completed",
      commandStarted: true,
      command: "clawscan-decisions-judge --workspace workspace",
      configuredModel: "not-the-provider-model",
      error: "",
      result,
      outputSchemaSha256: "a".repeat(64),
      promptSha256: "b".repeat(64),
      attempts: [{ status: "completed", commandStarted: true, error: "", durationMs: 30, result }],
    },
  };
}
const dirs = createTestTempDirectories("decisions-consumer-");
afterEach(async () => {
  vi.restoreAllMocks();
  runtimeFixture.qualified = false;
  runtimeFixture.templateQualified = false;
  runtimeFixture.command = "";
  vi.unstubAllEnvs();
  await dirs.cleanup();
});
async function runFixture(
  artifact: unknown,
  targetKind: ClaimedJob["job"]["targetKind"] = "packageRelease",
  qualified = false,
  rescan = false,
  family: "code-plugin" | "claw" | "template" = "code-plugin",
  requireDockerConnection = false,
  expectedPublisherTrust?: boolean | "absent",
  options: {
    templateQualified?: boolean;
    layout?: "package";
    exitCode?: number;
    fullProcess?: boolean;
  } = {},
) {
  let exposure: ClawScanExposure | undefined;
  const workspace = await dirs.create();
  await mkdir(join(workspace, "artifact"));
  await writeFile(join(workspace, "artifact", "openclaw.plugin.json"), '{"id":"fixture"}');
  await writeFile(join(workspace, "artifact", "SKILL.md"), "# Embedded skill at plugin root\n");
  if (options.layout === "package") {
    await mkdir(join(workspace, "artifact/package/nested"), { recursive: true });
    await writeFile(
      join(workspace, "artifact/package/package.json"),
      JSON.stringify({
        openclaw: { template: "nested/CLAW.md" },
        dependencies: { "unfetched-fixture": "https://dependency.invalid/package.tgz" },
      }),
    );
    await writeFile(join(workspace, "artifact/package/nested/CLAW.md"), "# Template\n");
  }
  if (qualified || options.templateQualified) {
    const bin = join(workspace, "bin");
    await mkdir(bin);
    const docker = join(bin, "docker");
    await writeFile(
      docker,
      "#!/bin/sh\n" +
        (requireDockerConnection
          ? '[ "$DOCKER_CONTEXT" = scoped-test ] && [ "$DOCKER_CONFIG" = /private/docker-fixture ] || exit 89\n'
          : "") +
        '[ "$1 $2" = "container ls" ] || exit 91\nexit 0\n',
    );
    await chmod(docker, 0o755);
    vi.stubEnv("PATH", bin + ":" + process.env.PATH);
  }
  const command = join(workspace, "clawscan-fixture");
  await writeFile(
    command,
    "#!/usr/bin/env node\n" +
      'require("node:fs").writeFileSync("invocation.json",JSON.stringify(process.argv.slice(2)));\n' +
      (expectedPublisherTrust === undefined
        ? ""
        : 'const fs=require("node:fs");const i=process.argv.indexOf("--context");if(i<0)throw new Error("missing verified publisher context");const c=JSON.parse(fs.readFileSync(process.argv[i+1],"utf8"));require("node:assert/strict").deepEqual(c,{trustedOpenClawPlugin:EXPECTED});\n'.replace(
            "EXPECTED",
            String(expectedPublisherTrust === true),
          )) +
      (requireDockerConnection
        ? 'if(process.env.DOCKER_CONTEXT!=="scoped-test"||process.env.DOCKER_CONFIG!=="/private/docker-fixture")process.exit(88);\n'
        : "") +
      'require("node:fs").writeFileSync(process.argv[process.argv.indexOf("--output")+1], ' +
      JSON.stringify(JSON.stringify(artifact)) +
      ");\n" +
      (options.exitCode ? "process.exit(" + options.exitCode + ");\n" : ""),
  );
  runtimeFixture.qualified = qualified;
  runtimeFixture.templateQualified = options.templateQualified === true;
  runtimeFixture.command = command;
  await chmod(command, 0o755);
  vi.stubEnv("PREPUBLICATION_CLAWSCAN_COMMAND", command);
  vi.stubEnv("CODEX_SECURITY_SCAN_CLAWSCAN_COMMAND", command);
  if (options.fullProcess) {
    const files = {
      "package.json": JSON.stringify({
        openclaw: { template: "nested/CLAW.md" },
        dependencies: { "unfetched-fixture": "https://dependency.invalid/package.tgz" },
      }),
      "nested/CLAW.md": "# Template with an external dependency\n",
      "skills/embedded/SKILL.md": "# Bundled content must not start another scanner\n",
    };
    const actualFetch = globalThis.fetch;
    const downloads: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = String(input);
      downloads.push(url);
      if (!url.startsWith("data:")) throw new Error("Unexpected dependency/audit fetch");
      return actualFetch(input, init);
    });
    vi.stubEnv("CODEX_SECURITY_SCAN_ENDOR_ENABLED", "1");
    const client = { action: vi.fn(async (..._args: unknown[]) => ({})) };
    const result = await processJob(
      client,
      "fixture",
      {
        job: {
          _id: "template-fixture",
          targetKind,
          source: "manual",
          leaseToken: "fixture",
          hasMaliciousSignal: false,
        },
        target: {
          package: { family },
          release: {
            artifactKind: "legacy-zip",
            pluginManifestSummary: { bundledSkills: [{ rootPath: "skills/embedded" }] },
          },
          files: Object.entries(files).map(([path, text]) => ({
            path,
            url: "data:text/plain," + encodeURIComponent(text),
            size: Buffer.byteLength(text),
            sha256: createHash("sha256").update(text).digest("hex"),
          })),
        },
      },
      undefined,
    );
    expect(result).toMatchObject({ completed: true, hardFailed: false });
    expect(downloads).toHaveLength(3);
    expect(client.action).toHaveBeenCalledTimes(1);
    const payload = client.action.mock.calls[0][1] as {
      llmAnalysis: StoredLlmAnalysis;
      skillSpectorAnalysis?: unknown;
      endorAnalysis?: unknown;
    };
    expect(payload.llmAnalysis.verdict).toBe("benign");
    expect(payload.skillSpectorAnalysis).toBeUndefined();
    expect(payload.endorAnalysis).toBeUndefined();
    return { analysis: payload.llmAnalysis, check: { status: "process", summary: undefined } };
  }
  if (rescan) {
    let invocation: string[] | undefined;
    const job: ClaimedJob = {
      job: {
        _id: "fixture",
        targetKind,
        source: "manual",
        leaseToken: "fixture",
        hasMaliciousSignal: false,
      },
      target: {
        trustedOpenClawPlugin:
          expectedPublisherTrust === "absent" ? undefined : expectedPublisherTrust,
        package: { family, name: "@openclaw/unverified-name" },
        release: {
          artifactKind: options.layout === "package" ? "npm-pack" : "legacy-zip",
          endorAnalysis: { private: "must not pass" },
        },
      },
    };
    const mapped = await runClawScan(job, workspace, (diagnostic) => {
      if (diagnostic.args) invocation = diagnostic.args;
      if (diagnostic.exposure) exposure = diagnostic.exposure;
    });
    expect(invocation).toContain(
      targetKind === "skillVersion"
        ? "./artifact/SKILL.md"
        : family === "claw" || family === "template"
          ? options.layout === "package"
            ? "./artifact/package"
            : "./artifact"
          : "./artifact/openclaw.plugin.json",
    );
    if (targetKind !== "skillVersion" && family !== "claw" && family !== "template")
      expect(invocation).toContain(QUALIFIED_PLUGIN_IMAGE);
    expect(invocation).not.toContain("--scanner-result");
    if (options.templateQualified) {
      expect(invocation).toContain("clawhub-template");
      expect(invocation).toContain(TEMPLATE_TEST_IMAGE);
      expect(invocation).not.toContain("--context");
      expect(exposure).toEqual(templateExposure);
    }
    return { analysis: mapped.llmAnalysis, check: { status: "rescan", summary: undefined } };
  }
  const result = await runNativeClawScan(
    {
      job: {
        _id: "fixture",
        targetKind,
        source: "pre-publication",
        leaseToken: "fixture",
        hasMaliciousSignal: false,
      },
      target: {
        trustedOpenClawPlugin:
          expectedPublisherTrust === "absent" ? undefined : expectedPublisherTrust,
        package: { family, name: "@openclaw/unverified-name" },
        release: {
          artifactKind: options.layout === "package" ? "npm-pack" : "legacy-zip",
          endorAnalysis: { private: "must not pass" },
        },
      },
    },
    workspace,
    (next) => {
      exposure = next;
    },
  );
  if (options.templateQualified) {
    const invocation: string[] = JSON.parse(
      await readFile(join(workspace, "invocation.json"), "utf8"),
    );
    expect(invocation[0]).toBe(options.layout === "package" ? "./artifact/package" : "./artifact");
    expect(invocation).toContain("clawhub-template");
    expect(invocation).toContain(TEMPLATE_TEST_IMAGE);
    expect(invocation).not.toContain("--scanner-result");
    expect(invocation).not.toContain("--context");
    if (result.analysis) expect(exposure).toEqual(templateExposure);
  }
  return result;
}
async function partialSkillFixture(verdict: string, exitCode: number) {
  const artifact = fixture(verdict) as Record<string, any>;
  delete artifact.judge.result.decision;
  delete artifact.judge.command;
  artifact.judge.outputSchemaPath = "evidence-judge.schema.json";
  artifact.judge.promptPath = "evidence-judge.md";
  const raw = JSON.parse(
    await readFile(new URL("./fixtures/skillspector-usable-partial.json", import.meta.url), "utf8"),
  );
  const execution = artifact.scanners["aig-mcp"];
  artifact.scanners = {
    skillspector: {
      ...execution,
      status: "partial",
      reportPolicy: "judge-gaps",
      exitCode,
      command: ["skillspector", "analyze"],
      raw,
    },
    aig: {
      ...execution,
      command: ["aig-skill-scan"],
      raw: {
        ...execution.raw,
        runs: [
          {
            ...execution.raw.runs[0],
            tool: { driver: { name: "aig-skill-scan", version: "fixture" } },
          },
        ],
      },
    },
  };
  return artifact;
}

async function completedSkillFixture(verdict = "benign") {
  const artifact = await partialSkillFixture(verdict, 1);
  const scanner = artifact.scanners.skillspector;
  scanner.status = "completed";
  delete scanner.reportPolicy;
  // Native SkillSpector uses exit 1 for findings and retains process stderr.
  scanner.error = "exit status 1: UserWarning: Pydantic serializer warnings";
  scanner.raw = {
    execution_successful: true,
    metadata: { skillspector_version: "fixture" },
    components: [{ path: "SKILL.md", type: "markdown" }],
    issues: [{ id: "fixture-finding", severity: "HIGH", description: "Controlled finding" }],
    analysis_completeness: {
      execution_successful: true,
      is_complete: true,
      status: "complete",
      total_components: 1,
      scanned_components: 1,
      fully_inspected_files: 1,
      partially_inspected_files: 0,
      entirely_uninspected_files: 0,
      coverage_percent: 100,
    },
  };
  return artifact;
}

function analyzerStatus(analyzer_id: string, status: string, planned_work: number) {
  return {
    analyzer_id,
    status,
    planned_work,
    completed: planned_work,
    partial: 0,
    skipped: 0,
    failed: 0,
    unaccounted: 0,
  };
}

// Synthetic report in the shape SkillSpector 2.13.7 emits when SKILL.md mentions
// a file-like reference (for example a backticked domain) that is not uploaded.
async function referenceCaveatFixture(verdict = "benign") {
  const artifact = await completedSkillFixture(verdict);
  const raw = artifact.scanners.skillspector.raw;
  raw.components = [
    { path: "SKILL.md", type: "markdown" },
    { path: "scripts/run.py", type: "python" },
    { path: "assets/logo.png", type: "binary" },
  ];
  raw.issues = [
    { id: "fixture-finding-1", severity: "MEDIUM", description: "Controlled finding" },
    { id: "fixture-finding-2", severity: "LOW", description: "Controlled finding" },
  ];
  const missingReference = (start_line: number, path: string) => ({
    outcome: "partial",
    phase: "reference_resolution",
    reason_code: "reference_missing",
    message: "Referenced file was not present in the artifact.",
    path,
    start_line,
    end_line: start_line,
    fatal: false,
  });
  raw.analysis_completeness = {
    execution_successful: true,
    is_complete: true,
    status: "complete_with_caveats",
    total_components: 2,
    scanned_components: 2,
    fully_inspected_files: 2,
    partially_inspected_files: 0,
    entirely_uninspected_files: 0,
    coverage_percent: 100,
    findings_before_filtering: 3,
    findings_after_filtering: 2,
    ledger_exceptions: [missingReference(12, "SKILL.md"), missingReference(30, "SKILL.md")],
    scope_exclusions: [
      {
        outcome: "out_of_scope",
        phase: "static",
        reason_code: "binary_content",
        message: "Binary content is outside static analysis scope.",
        path: "assets/logo.png",
        start_line: null,
        end_line: null,
        fatal: false,
        analyzers: ["behavioral_ast"],
      },
    ],
    analyzer_statuses: [
      analyzerStatus("artifact_integrity", "completed", 3),
      analyzerStatus("behavioral_ast", "completed", 1),
      analyzerStatus("bundled_execution_surface", "not_applicable", 0),
      analyzerStatus("semantic_developer_intent", "completed", 2),
    ],
    references: [
      {
        source_path: "SKILL.md",
        line: 12,
        column: 3,
        evidence: "`docs.example.invalid`",
        status: "missing",
        disposition: "caveat",
        reference_kind: "inline_code",
      },
    ],
    limitations: [],
    dependency_inspection: { status: "not_applicable" },
  };
  return artifact;
}

describe("Scanner-report-only Codex publication consumer", () => {
  it.each([false, true, "absent"] as const)(
    "passes only backend-verified publisher trust into both native judge lanes (trusted=%s)",
    async (trusted) => {
      const artifact = fixture() as Record<string, any>;
      artifact.sandbox = { mode: "docker", image: QUALIFIED_PLUGIN_IMAGE };
      for (const rescan of [false, true]) {
        expect(
          (
            await runFixture(
              artifact,
              "packageRelease",
              true,
              rescan,
              "code-plugin",
              false,
              trusted,
            )
          ).analysis?.verdict,
        ).toBe("benign");
      }
    },
  );

  it("accepts the typed native Codex verdict without inventing Decisions evidence or artifact inspection", async () => {
    const artifact = fixture() as Record<string, any>;
    delete artifact.judge.result.decision;
    delete artifact.judge.command;
    artifact.judge.outputSchemaPath = "evidence-judge.schema.json";
    artifact.judge.promptPath = "evidence-judge.md";
    artifact.judge.configuredModel = "gpt-6.1-sol";
    artifact.sandbox = { mode: "docker", image: QUALIFIED_PLUGIN_IMAGE };
    delete artifact.judge.commandStarted;
    delete artifact.judge.attempts[0].commandStarted;
    const mapped = validateClawScanArtifactForClawHubProfile(artifact, ["aig-mcp"]);
    expect(mapped.llmAnalysis).toMatchObject({
      status: "clean",
      verdict: "benign",
      confidence: "high",
      model: "gpt-6.1-sol",
    });
    expect(mapped.llmAnalysis).not.toHaveProperty("decision");
    expect(mapped.llmAnalysis).not.toHaveProperty("artifact_inspection");
    expect(clawScanExposure(artifact)).toMatchObject({
      eligibleScanAttempt: true,
      judgeInvocations: 1,
      judgeOperationalFailures: 0,
    });
    const published = await runFixture(artifact, "packageRelease", true);
    expect(published.analysis).toMatchObject({ status: "clean", verdict: "benign" });
  });
  it.each([false, true])(
    "accepts Template ordinary scanner evidence (qualified=%s)",
    async (qualified) => {
      const artifact = fixture() as Record<string, any>;
      delete artifact.judge.result.decision;
      delete artifact.judge.command;
      artifact.judge.outputSchemaPath = "evidence-judge.schema.json";
      artifact.judge.promptPath = "evidence-judge.md";
      const execution = artifact.scanners["aig-mcp"];
      artifact.scanners = {
        skillspector: { ...execution, command: ["skillspector", "analyze"], raw: { issues: [] } },
      };
      const result = await runFixture(artifact, "packageRelease", qualified, false, "claw");
      expect(result.check.status).toBe("clean");
      expect(result.analysis?.verdict).toBe("benign");
      expect("aigAnalysis" in result ? result.aigAnalysis : undefined).toBeUndefined();
    },
  );
  it.each(["benign", "suspicious", "malicious"])(
    "preserves native %s for completed SkillSpector findings exits",
    async (verdict) => {
      const artifact = await completedSkillFixture(verdict);
      const scanner = artifact.scanners.skillspector;
      const result = await runFixture(artifact, "skillVersion");
      expect(result.check.status, JSON.stringify(result.check)).toBe(
        verdict === "malicious" ? "blocked" : "clean",
      );
      expect(result.analysis?.verdict).toBe(verdict);
      expect(
        JSON.parse(validateClawScanArtifactForClawHubProfile(artifact).scannerReportsJson)
          .skillspector,
      ).toEqual(scanner.raw);
    },
  );

  it.each(["benign", "suspicious", "malicious"])(
    "preserves %s verdict and native complete-with-caveats findings on both worker paths",
    async (verdict) => {
      const artifact = await referenceCaveatFixture(verdict);
      const raw = artifact.scanners.skillspector.raw;
      const before = structuredClone(raw);
      for (const rescan of [false, true]) {
        const result = await runFixture(artifact, "skillVersion", false, rescan);
        expect(result.analysis?.verdict).toBe(verdict);
        if (!rescan)
          expect(result.check.status).toBe(verdict === "malicious" ? "blocked" : "clean");
      }
      expect(
        JSON.parse(validateClawScanArtifactForClawHubProfile(artifact).scannerReportsJson)
          .skillspector,
      ).toEqual(before);
    },
  );

  it.each([
    ["missing ledger", { ledger_exceptions: undefined }],
    ["empty ledger", { ledger_exceptions: [] }],
    ["unknown reason", { ledger_exceptions: [{ reason_code: "other", fatal: false }] }],
    [
      "mixed reasons",
      {
        ledger_exceptions: [
          { reason_code: "reference_missing", fatal: false },
          { reason_code: "read_error", fatal: false },
        ],
      },
    ],
    ["fatal exception", { ledger_exceptions: [{ reason_code: "reference_missing", fatal: true }] }],
    ["missing limitations", { limitations: undefined }],
    ["analyzer limitation", { limitations: ["fixture limitation"] }],
    ["partially inspected file", { fully_inspected_files: 1, partially_inspected_files: 1 }],
    ["entirely uninspected file", { fully_inspected_files: 1, entirely_uninspected_files: 1 }],
    ["unscanned component", { scanned_components: 0 }],
    ["incomplete coverage", { coverage_percent: 99 }],
    ["unknown status", { status: "completed_with_caveats" }],
    ["not complete", { is_complete: false }],
    ["unsuccessful accounting", { execution_successful: false }],
    ["partial status", { status: "partial" }],
    ["aliased completeness flag", { isComplete: false }],
    [
      "zero components",
      {
        total_components: 0,
        scanned_components: 0,
        fully_inspected_files: 0,
        coverage_percent: 100,
      },
    ],
    ["missing analyzer accounting", { analyzer_statuses: undefined }],
    ["empty analyzer accounting", { analyzer_statuses: [] }],
    [
      "no analyzer that completed work",
      { analyzer_statuses: [analyzerStatus("bundled_execution_surface", "not_applicable", 0)] },
    ],
    ["fatal scope exclusion", { scope_exclusions: [{ outcome: "out_of_scope", fatal: true }] }],
    ["unclassified scope exclusion", { scope_exclusions: [{ outcome: "failed", fatal: false }] }],
  ] as const)("rejects a complete-with-caveats findings exit with %s", async (_, fields) => {
    const artifact = await referenceCaveatFixture();
    Object.assign(artifact.scanners.skillspector.raw.analysis_completeness, fields);
    expect(() => validateClawScanArtifactForClawHubProfile(artifact)).toThrow(
      "skillspector did not complete with execution provenance",
    );
  });

  it.each([
    ["failed analyzer", { status: "failed", completed: 0, failed: 1 }],
    ["degraded analyzer", { status: "degraded" }],
    ["partially completed analyzer", { completed: 0, partial: 1 }],
    ["skipped analyzer work", { completed: 0, skipped: 1 }],
    ["unaccounted analyzer work", { completed: 0, unaccounted: 1 }],
    ["analyzer missing planned work", { planned_work: 1, completed: 0 }],
    ["analyzer missing a counter", { unaccounted: undefined }],
    ["not-applicable analyzer with planned work", { status: "not_applicable" }],
  ] as const)("rejects a complete-with-caveats findings exit with %s", async (_, fields) => {
    const artifact = await referenceCaveatFixture();
    const statuses = artifact.scanners.skillspector.raw.analysis_completeness.analyzer_statuses;
    Object.assign(statuses[1], fields);
    expect(() => validateClawScanArtifactForClawHubProfile(artifact)).toThrow(
      "skillspector did not complete with execution provenance",
    );
  });

  type ScannerMutation = (scanner: Record<string, any>) => void;
  it.each<[string, ScannerMutation]>([
    ["absent component inventory", (scanner) => void delete scanner.raw.components],
    ["short component inventory", (scanner) => void scanner.raw.components.splice(1)],
    ["crash exit", (scanner) => void (scanner.exitCode = 2)],
    ["unrecognized process error", (scanner) => void (scanner.error = "scanner crashed")],
    ["no findings", (scanner) => void (scanner.raw.issues = [])],
    ["unsuccessful report", (scanner) => void (scanner.raw.execution_successful = false)],
  ])("rejects a complete-with-caveats findings exit with %s", async (_, mutate) => {
    const artifact = await referenceCaveatFixture();
    mutate(artifact.scanners.skillspector);
    expect(() => validateClawScanArtifactForClawHubProfile(artifact)).toThrow(
      "skillspector did not complete with execution provenance",
    );
    expect((await runFixture(artifact, "skillVersion")).check.status).toBe("failed");
  });

  it("admits caveats without classified scope exclusions", async () => {
    const artifact = await referenceCaveatFixture();
    const raw = artifact.scanners.skillspector.raw;
    raw.components.pop();
    delete raw.analysis_completeness.scope_exclusions;
    expect(validateClawScanArtifactForClawHubProfile(artifact).llmAnalysis.verdict).toBe("benign");
  });

  it.each([
    "crash exit",
    "unrecognized process error",
    "unsuccessful report",
    "unsuccessful accounting",
    "missing accounting",
    "incomplete accounting",
    "failed accounting",
    "malformed findings",
    "malformed native issues with findings alias",
    "impossible accounting",
    "missing component accounting",
    "inconsistent component totals",
    "excess scanned components",
    "negative coverage",
    "negative findings count",
    "increasing filtered findings",
    "negative analyzer counter",
    "report error",
    "imported report",
    "missing AIG",
    "failed judge",
  ])("rejects completed findings evidence with %s", async (scenario) => {
    const artifact = await completedSkillFixture();
    const scanner = artifact.scanners.skillspector;
    if (scenario === "crash exit") scanner.exitCode = 2;
    if (scenario === "unrecognized process error") scanner.error = "scanner crashed";
    if (scenario === "unsuccessful report") scanner.raw.execution_successful = false;
    if (scenario === "unsuccessful accounting")
      scanner.raw.analysis_completeness.execution_successful = false;
    if (scenario === "missing accounting") delete scanner.raw.analysis_completeness;
    if (scenario === "incomplete accounting") scanner.raw.analysis_completeness.is_complete = false;
    if (scenario === "failed accounting") scanner.raw.analysis_completeness.status = "failed";
    if (scenario === "malformed findings") scanner.raw.issues = [null];
    if (scenario === "malformed native issues with findings alias") {
      scanner.raw.issues = [null];
      scanner.raw.filtered_findings = [];
    }
    if (scenario === "impossible accounting") {
      scanner.raw.analysis_completeness.total_components = -1;
      scanner.raw.analysis_completeness.coverage_percent = 1000;
    }
    if (scenario === "missing component accounting")
      delete scanner.raw.analysis_completeness.total_components;
    if (scenario === "inconsistent component totals")
      scanner.raw.analysis_completeness.fully_inspected_files = 2;
    if (scenario === "excess scanned components")
      scanner.raw.analysis_completeness.scanned_components = 2;
    if (scenario === "negative coverage") scanner.raw.analysis_completeness.coverage_percent = -1;
    if (scenario === "negative findings count")
      scanner.raw.analysis_completeness.findings_before_filtering = -1;
    if (scenario === "increasing filtered findings") {
      scanner.raw.analysis_completeness.findings_before_filtering = 1;
      scanner.raw.analysis_completeness.findings_after_filtering = 2;
    }
    if (scenario === "negative analyzer counter")
      scanner.raw.analysis_completeness.analyzer_statuses = [{ completed: -1 }];
    if (scenario === "report error") scanner.raw.error = "failed inspection";
    if (scenario === "imported report") scanner.command = ["scanner-result"];
    if (scenario === "missing AIG") delete artifact.scanners.aig;
    if (scenario === "failed judge") artifact.judge.status = "failed";
    const result = await runFixture(artifact, "skillVersion");
    expect(result.check.status).toBe("failed");
    expect(() => validateClawScanArtifactForClawHubProfile(artifact)).toThrow();
  });

  it.each(
    [false, true].flatMap((rescan) =>
      [0, 1].flatMap((exitCode) =>
        ["benign", "suspicious"].map((verdict) => ({ rescan, exitCode, verdict })),
      ),
    ),
  )(
    "preserves native $verdict over usable partial evidence (exit=$exitCode, rescan=$rescan)",
    async ({ verdict, exitCode, rescan }) => {
      const artifact = await partialSkillFixture(verdict, exitCode);
      const raw = artifact.scanners.skillspector.raw;
      const result = await runFixture(artifact, "skillVersion", false, rescan, "claw");
      expect(result.analysis, JSON.stringify(result.check)).toMatchObject({
        status: verdict === "benign" ? "clean" : "suspicious",
        verdict,
      });
      expect(result.analysis).not.toHaveProperty("decision");
      expect(result.check.status).not.toBe("failed");
      const mapped = validateClawScanArtifactForClawHubProfile(artifact);
      expect(mapped.mapping).toMatchObject({ skillSpectorReportPolicy: "judge-gaps" });
      expect(JSON.parse(mapped.scannerReportsJson).skillspector).toEqual(raw);
    },
  );

  it.each([
    "missing policy",
    "malformed raw",
    "unsuccessful execution",
    "crash",
    "scanner error",
    "imported report",
    "missing exit",
    "missing AIG",
    "failed judge",
  ])("rejects partial typed evidence with %s in both worker consumers", async (scenario) => {
    const artifact = await partialSkillFixture("benign", 1);
    const scanner = artifact.scanners.skillspector;
    if (scenario === "missing policy") delete scanner.reportPolicy;
    if (scenario === "malformed raw") scanner.raw = { issues: [] };
    if (scenario === "unsuccessful execution") scanner.raw.execution_successful = false;
    if (scenario === "crash") scanner.exitCode = 2;
    if (scenario === "scanner error") scanner.error = "scanner crashed";
    if (scenario === "imported report") scanner.command = ["scanner-result"];
    if (scenario === "missing exit") delete scanner.exitCode;
    if (scenario === "missing AIG") delete artifact.scanners.aig;
    if (scenario === "failed judge") artifact.judge.status = "failed";
    const result = await runFixture(artifact, "skillVersion", false, false, "claw");
    expect(result.check.status).toBe("failed");
    expect(result.analysis).toBeUndefined();
    await expect(runFixture(artifact, "skillVersion", false, true, "claw")).rejects.toThrow();
  });

  it("runs Template rescan scanners natively instead of importing bundled evidence", async () => {
    const artifact = fixture() as Record<string, any>;
    delete artifact.judge.result.decision;
    delete artifact.judge.command;
    artifact.judge.outputSchemaPath = "evidence-judge.schema.json";
    artifact.judge.promptPath = "evidence-judge.md";
    artifact.scanners = {
      skillspector: {
        ...artifact.scanners["aig-mcp"],
        command: ["skillspector", "scan"],
        raw: { issues: [] },
      },
    };
    expect(
      (await runFixture(artifact, "packageRelease", true, true, "claw")).analysis?.verdict,
    ).toBe("benign");
  });

  it("rejects Template evidence with missing ordinary scanner coverage", async () => {
    const artifact = fixture() as Record<string, any>;
    delete artifact.judge.result.decision;
    delete artifact.judge.command;
    artifact.judge.outputSchemaPath = "evidence-judge.schema.json";
    artifact.judge.promptPath = "evidence-judge.md";
    artifact.scanners = { aig: { ...artifact.scanners["aig-mcp"], command: ["aig-skill-scan"] } };
    const result = await runFixture(artifact, "packageRelease", false, false, "claw");
    expect(result.check.status).toBe("failed");
    expect(result.check.summary).toContain("skillspector");
  });

  it.each([false, true])(
    "preserves scoped Docker settings through worker execution and cleanup (rescan=%s)",
    async (rescan) => {
      vi.stubEnv("DOCKER_CONTEXT", "scoped-test");
      vi.stubEnv("DOCKER_CONFIG", "/private/docker-fixture");
      const artifact = fixture() as Record<string, any>;
      artifact.sandbox = { mode: "docker", image: QUALIFIED_PLUGIN_IMAGE };
      expect(
        (await runFixture(artifact, "packageRelease", true, rescan, "code-plugin", true)).analysis
          ?.verdict,
      ).toBe("benign");
    },
  );

  it("accepts native EvidenceOnly provenance when Command is deliberately omitted", () => {
    const artifact = fixture() as Record<string, any>;
    delete artifact.judge.result.decision;
    delete artifact.judge.command;
    artifact.judge.configuredModel = "gpt-6.1-sol";
    artifact.judge.outputSchemaPath = "evidence-judge.schema.json";
    artifact.judge.promptPath = "evidence-judge.md";
    expect(
      validateClawScanArtifactForClawHubProfile(artifact, ["aig-mcp"]).llmAnalysis,
    ).toMatchObject({ verdict: "benign", model: "gpt-6.1-sol" });
  });

  it.each([
    "incomplete",
    "failed",
    "invalid verdict",
    "missing dimension",
    "inconsistent attempt",
    "unrecognized schema",
    "missing scanner",
    "invented decision",
  ])("fails closed for scanner-only Codex %s", (scenario) => {
    const artifact = fixture() as Record<string, any>;
    delete artifact.judge.result.decision;
    delete artifact.judge.command;
    artifact.judge.outputSchemaPath = "evidence-judge.schema.json";
    artifact.judge.promptPath = "evidence-judge.md";
    if (scenario === "incomplete") artifact.complete = false;
    if (scenario === "failed") artifact.judge.status = "failed";
    if (scenario === "invalid verdict") artifact.judge.result.verdict = "unknown";
    if (scenario === "missing dimension") delete artifact.judge.result.dimensions.instruction_scope;
    if (scenario === "inconsistent attempt") artifact.judge.attempts[0].result = {};
    if (scenario === "unrecognized schema")
      artifact.judge.outputSchemaPath = "artifact-schema.json";
    if (scenario === "missing scanner") delete artifact.scanners["aig-mcp"];
    if (scenario === "invented decision") artifact.judge.result.decision = { api: "decisions" };
    expect(() => validateClawScanArtifactForClawHubProfile(artifact, ["aig-mcp"])).toThrow();
  });
});

describe("Decisions publication consumer", () => {
  it("validates native Docker output recovery without inventing unknown-start invocation counts", () => {
    const artifact = fixture() as Record<string, any>;
    delete artifact.judge.commandStarted;
    delete artifact.judge.attempts[0].commandStarted;
    artifact.judge.attempts.unshift({
      status: "failed",
      error: "Judge did not return a JSON object",
      result: null,
      durationMs: 10,
    });
    expect(() => validateClawScanArtifactForClawHubProfile(artifact, ["aig-mcp"])).not.toThrow();
    expect(clawScanExposure(artifact)).toMatchObject({
      judgeInvocations: null,
      judgeOperationalFailures: null,
      recoveredReceiptRetries: 0,
    });
  });

  it("accepts the actual native Docker omitted-start shape and keeps its optional overview", async () => {
    const artifact = fixture() as Record<string, any>;
    artifact.sandbox = { mode: "docker", image: QUALIFIED_PLUGIN_IMAGE };
    delete artifact.judge.commandStarted;
    delete artifact.judge.attempts[0].commandStarted;
    artifact.overview = {
      status: "completed",
      error: "",
      result: {
        summary: "Native Docker overview.",
        user_guidance: "Native guidance.",
        scan_findings_in_context: [],
        dimensions: Object.fromEntries(
          Object.keys(artifact.judge.result.dimensions).map((key) => [key, "Native detail."]),
        ),
      },
    };
    const result = await runFixture(artifact, "packageRelease", true);
    expect(result.check.status).toBe("clean");
    expect(result.analysis).toMatchObject({
      verdict: "benign",
      summary: "Native Docker overview.",
      guidance: "Native guidance.",
    });
    expect(clawScanExposure(artifact)).toMatchObject({
      judgeInvocations: 1,
      judgeOperationalFailures: 0,
    });
  });

  it("keeps the verdict publishable when optional overview failed before any child command started", async () => {
    const artifact = fixture() as Record<string, any>;
    artifact.sandbox = { mode: "docker", image: QUALIFIED_PLUGIN_IMAGE };
    artifact.overview = {
      status: "failed",
      commandStarted: false,
      error: "Overview could not start",
    };
    const result = await runFixture(artifact, "packageRelease", true);
    expect(result.check.status).toBe("clean");
    expect(result.analysis).toMatchObject({ verdict: "benign" });
    expect(result.analysis?.summary).toBeUndefined();
  });

  it.each(["benign", "suspicious", "malicious"])(
    "uses the qualified verdict mapper for manual %s rescan",
    async (verdict) => {
      const artifact = fixture(verdict) as Record<string, any>;
      artifact.sandbox = { mode: "docker", image: QUALIFIED_PLUGIN_IMAGE };
      delete artifact.scanners["aig-mcp"].raw.runs[0].invocations;
      const result = await runFixture(artifact, "packageRelease", true, true);
      expect(result.analysis).toMatchObject({ verdict, model: "provider-returned-model" });
    },
  );
  it.each([
    ["benign", "clean"],
    ["suspicious", "clean"],
    ["malicious", "blocked"],
  ])("accepts %s only through qualified image-backed execution", async (verdict, expected) => {
    const artifact = fixture(verdict) as Record<string, any>;
    artifact.sandbox = { mode: "docker", image: QUALIFIED_PLUGIN_IMAGE };
    // Actual upstream AIG MCP 0.2.0 SARIF omits invocations.
    delete artifact.scanners["aig-mcp"].raw.runs[0].invocations;
    const result = await runFixture(artifact, "packageRelease", true);
    expect(result.check.status).toBe(expected);
    expect(result.analysis).toMatchObject({ verdict, model: "provider-returned-model" });
    expect(result.analysis?.summary).toBeUndefined();
  });
  it.each([
    "provider/exhaustion failure",
    "coverage failure",
    "missing scanner",
    "host execution",
    "mutable image",
  ])("rejects qualified-source %s", async (reason) => {
    const artifact = fixture() as Record<string, any>;
    artifact.sandbox = { mode: "docker", image: QUALIFIED_PLUGIN_IMAGE };
    if (reason === "provider/exhaustion failure")
      Object.assign(artifact.scanners["aig-mcp"], {
        status: "failed",
        error: "aig-mcp-scan exhausted its iteration budget",
      });
    if (reason === "missing scanner") delete artifact.scanners["aig-mcp"];
    if (reason === "coverage failure")
      artifact.scanners["aig-mcp"].raw.runs[0].properties.scanNote = "incomplete";
    if (reason === "host execution") artifact.sandbox.mode = "off";
    if (reason === "mutable image")
      artifact.sandbox.image = "ghcr.io/openclaw/clawscan-runtime:latest";
    expect((await runFixture(artifact, "packageRelease", true)).check.status).toBe("failed");
  });

  it("rejects standalone skill evidence for a plugin claim", async () => {
    const artifact = fixture() as Record<string, any>;
    artifact.scanners.aig = artifact.scanners["aig-mcp"];
    artifact.scanners.aig.raw.runs[0].tool.driver.name = "aig-skill-scan";
    artifact.scanners.skillspector = { ...artifact.scanners.aig, raw: { issues: [] } };
    delete artifact.scanners["aig-mcp"];
    expect((await runFixture(artifact)).check.status).toBe("failed");
    expect(() => validateClawScanArtifactForClawHubProfile(artifact, ["aig-mcp"])).toThrow();
  });

  it.each([
    ["benign", "clean"],
    ["suspicious", "clean"],
    ["malicious", "blocked"],
  ])("maps %s without inventing prose", async (verdict, check) => {
    const result = await runFixture(fixture(verdict));
    expect(result.check.status).toBe("failed");
    expect(result.check.summary).toContain("qualified source");
    const projected = validateClawScanArtifactForClawHubProfile(fixture(verdict), ["aig-mcp"]);
    expect(projected.llmAnalysis).toMatchObject({
      verdict,
      model: "provider-returned-model",
      status: verdict === "benign" ? "clean" : verdict,
    });
    expect(projected.llmAnalysis.summary).toBeUndefined();
    expect(check).toBe(verdict === "malicious" ? "blocked" : "clean");
  });
  it("rejects plugin evidence for a standalone skill", async () => {
    expect((await runFixture(fixture(), "skillVersion")).check.status).toBe("failed");
    expect(() => validateClawScanArtifactForClawHubProfile(fixture())).toThrow();
  });
  it.each([
    "custom profile",
    "missing judge",
    "failed judge",
    "imported scanner",
    "unsuccessful invocation",
    "mixed-case invocation",
    "coverage gap",
    "empty output",
    "no command",
    "synthetic time",
    "inconsistent attempt",
    "missing verdict",
  ])("fails closed: %s", async (scenario) => {
    const artifact = fixture() as Record<string, any>;
    const scanner = artifact.scanners["aig-mcp"];
    if (scenario === "custom profile") artifact.configSource = "artifact/clawscan.yml";
    if (scenario === "missing judge") delete artifact.judge;
    if (scenario === "failed judge") artifact.judge.status = "failed";
    if (scenario === "imported scanner") scanner.command = ["scanner-result", "aig-mcp=file.json"];
    if (scenario === "unsuccessful invocation")
      scanner.raw.runs[0].invocations[0].executionSuccessful = false;
    if (scenario === "mixed-case invocation")
      scanner.raw.runs[0].invocations[0].ExecutionSuccessful = false;
    if (scenario === "coverage gap") scanner.raw.runs[0].properties.scanNote = "incomplete";
    if (scenario === "empty output") scanner.raw = {};
    if (scenario === "no command") scanner.command = [];
    if (scenario === "synthetic time") {
      delete scanner.exitCode;
      delete scanner.durationMs;
    }
    if (scenario === "inconsistent attempt") artifact.judge.attempts[0].result = {};
    if (scenario === "missing verdict") delete artifact.judge.result.verdict;
    expect(() => validateClawScanArtifactForClawHubProfile(artifact, ["aig-mcp"])).toThrow();
    expect((await runFixture(artifact)).check.status).toBe("failed");
  });
  it("takes prose only from a successful optional overview", async () => {
    const artifact = fixture() as Record<string, any>;
    artifact.overview = {
      status: "completed",
      commandStarted: true,
      error: "",
      result: {
        summary: "Optional overview.",
        user_guidance: "Optional guidance.",
        scan_findings_in_context: [],
        dimensions: Object.fromEntries(
          Object.keys(artifact.judge.result.dimensions).map((key) => [key, "Overview detail."]),
        ),
      },
    };
    expect(
      validateClawScanArtifactForClawHubProfile(artifact, ["aig-mcp"]).llmAnalysis,
    ).toMatchObject({ summary: "Optional overview.", guidance: "Optional guidance." });
    artifact.overview.status = "failed";
    artifact.overview.error = "timeout";
    const result = validateClawScanArtifactForClawHubProfile(artifact, ["aig-mcp"]);
    expect(result.llmAnalysis.status).toBe("clean");
    expect(result.llmAnalysis.summary).toBeUndefined();
  });
  it("accounts actual execution without removed receipts or static scanner", () => {
    const artifact = fixture();
    expect(clawScanExposure(artifact)).toMatchObject({
      eligibleScanAttempt: true,
      judgeInvocations: 1,
      judgeOperationalFailures: 0,
      recoveredReceiptRetries: 0,
    });
    artifact.scanners["aig-mcp"].command = ["scanner-result", "aig-mcp=saved.json"];
    expect(clawScanExposure(artifact).eligibleScanAttempt).toBe(false);
    artifact.scanners["aig-mcp"].command = [];
    expect(clawScanExposure(artifact).eligibleScanAttempt).toBe(false);
    artifact.complete = false;
    expect(clawScanExposure(artifact).eligibleScanAttempt).toBe(false);
  });
});

// Synthetic consumer receipts exercise trust boundaries; actual runtime
// qualification is a separate native execution check, never a fixture claim.
const templateExposure: ClawScanExposure = {
  scanExecution: "started",
  eligibleScanAttempt: true,
  judgeInvocations: 1,
  judgeOperationalFailures: 0,
  recoveredReceiptRetries: 0,
};
function templateFixture(verdict = "benign") {
  const artifact = fixture(verdict) as Record<string, any>;
  artifact.profile = "clawhub-template";
  artifact.target = { kind: "template" };
  artifact.sandbox = { mode: "docker", image: TEMPLATE_TEST_IMAGE };
  delete artifact.judge.result.decision;
  delete artifact.judge.command;
  artifact.judge.outputSchemaPath = "evidence-judge.schema.json";
  artifact.judge.promptPath = "evidence-judge.md";
  return artifact;
}

describe("Template-only native MCP consumer", () => {
  it.each([
    { label: "missing", target: undefined },
    { label: "null", target: null },
    { label: "missing kind", target: {} },
    { label: "skill", target: { kind: "skill" } },
    { label: "plugin", target: { kind: "plugin" } },
    { label: "unknown", target: { kind: "unknown" } },
    { label: "malformed kind", target: { kind: 42 } },
    { label: "array", target: [{ kind: "template" }] },
  ])("rejects $label native target in both Template APIs and workers", async ({ target }) => {
    const artifact = templateFixture();
    if (target === undefined) delete artifact.target;
    else artifact.target = target;
    expect(() => validateDecisionsRun(artifact, ["aig-mcp"], "clawhub-template")).toThrow(
      "native target.kind=template",
    );
    expect(() =>
      validateClawScanArtifactForClawHubProfile(artifact, ["aig-mcp"], "clawhub-template"),
    ).toThrow("native target.kind=template");
    for (const family of ["claw", "template"] as const) {
      const options = { templateQualified: true };
      const result = await runFixture(
        artifact,
        "packageRelease",
        false,
        false,
        family,
        false,
        undefined,
        options,
      );
      expect(result.check.status).toBe("failed");
      expect(result.check.summary).toContain("native target.kind=template");
      expect(result.analysis).toBeUndefined();
      await expect(
        runFixture(artifact, "packageRelease", false, true, family, false, undefined, options),
      ).rejects.toThrow("native target.kind=template");
    }
    // The existing ordinary profile does not acquire a new target restriction.
    artifact.profile = "clawhub";
    expect(validateDecisionsRun(artifact, ["aig-mcp"]).verdict).toBe("benign");
    expect(
      validateClawScanArtifactForClawHubProfile(artifact, ["aig-mcp"]).llmAnalysis.verdict,
    ).toBe("benign");
  });

  it("accepts the native Template target in both explicitly selected consumer APIs", () => {
    const artifact = templateFixture();
    expect(validateDecisionsRun(artifact, ["aig-mcp"], "clawhub-template").verdict).toBe("benign");
    expect(
      validateClawScanArtifactForClawHubProfile(artifact, ["aig-mcp"], "clawhub-template")
        .llmAnalysis.verdict,
    ).toBe("benign");
  });

  it("accounts for Template exposure only with the caller-owned expected profile", () => {
    const artifact = templateFixture();
    expect(clawScanExposure(artifact).eligibleScanAttempt).toBeNull();
    expect(clawScanExposure(artifact, "clawhub-template")).toEqual(templateExposure);
    artifact.profile = "clawhub";
    expect(clawScanExposure(artifact, "clawhub-template").judgeInvocations).toBeNull();
    expect(clawScanExposure(artifact)).toEqual(templateExposure);
  });

  it.each(["claw", "template"] as const)(
    "does not fetch dependency audits or prepare companion scanners for %s rescans",
    async (family) => {
      await runFixture(templateFixture(), "packageRelease", false, true, family, false, undefined, {
        templateQualified: true,
        fullProcess: true,
      });
    },
  );

  it.each(["claw", "template"] as const)(
    "selects %s only from a qualified backend claim in both workers",
    async (family) => {
      for (const rescan of [false, true]) {
        for (const layout of [undefined, "package"] as const) {
          const result = await runFixture(
            templateFixture(),
            "packageRelease",
            false,
            rescan,
            family,
            false,
            undefined,
            {
              templateQualified: true,
              layout,
            },
          );
          expect(result.analysis?.verdict).toBe("benign");
          if (!rescan) expect(result.check.status).toBe("clean");
        }
      }
    },
  );

  it.each(["benign", "suspicious", "malicious"])(
    "preserves %s rather than deriving a verdict from SARIF severity",
    async (verdict) => {
      const artifact = templateFixture(verdict);
      artifact.scanners["aig-mcp"].raw.runs[0].results = [
        {
          ruleId: "fixture",
          level: "error",
          message: { text: "Controlled high-severity finding" },
        },
      ];
      for (const rescan of [false, true]) {
        const result = await runFixture(
          artifact,
          "packageRelease",
          false,
          rescan,
          "template",
          false,
          undefined,
          { templateQualified: true },
        );
        expect(result.analysis?.verdict).toBe(verdict);
        if (!rescan)
          expect(result.check.status).toBe(verdict === "malicious" ? "blocked" : "clean");
      }
    },
  );

  it("never accepts a returned Template profile as caller authority", async () => {
    expect(() =>
      validateClawScanArtifactForClawHubProfile(templateFixture(), ["aig-mcp"]),
    ).toThrow();
    for (const family of ["claw", "template"] as const) {
      expect(
        (await runFixture(templateFixture(), "packageRelease", false, false, family)).check.status,
      ).toBe("failed");
      await expect(
        runFixture(templateFixture(), "packageRelease", false, true, family),
      ).rejects.toThrow();
    }
  });

  it.each([
    "wrong profile",
    "extra scanner",
    "imported report",
    "wrong driver",
    "incomplete SARIF",
    "multiple SARIF runs",
    "failed scanner",
    "failed judge",
    "Decisions judge",
    "wrong image",
    "host artifact",
  ])("rejects %s in both qualified Template consumers", async (scenario) => {
    const artifact = templateFixture();
    const scanner = artifact.scanners["aig-mcp"];
    if (scenario === "wrong profile") artifact.profile = "clawhub";
    if (scenario === "extra scanner") artifact.scanners.skillspector = scanner;
    if (scenario === "imported report") scanner.command = ["scanner-result", "aig-mcp=report.json"];
    if (scenario === "wrong driver") scanner.raw.runs[0].tool.driver.name = "aig-skill-scan";
    if (scenario === "incomplete SARIF") scanner.raw.runs[0].properties.scanNote = "partial";
    if (scenario === "multiple SARIF runs") scanner.raw.runs.push(scanner.raw.runs[0]);
    if (scenario === "failed scanner") scanner.exitCode = 1;
    if (scenario === "failed judge") artifact.judge.status = "failed";
    if (scenario === "Decisions judge") artifact.judge = fixture().judge;
    if (scenario === "wrong image") artifact.sandbox.image = QUALIFIED_PLUGIN_IMAGE;
    if (scenario === "host artifact") artifact.sandbox.mode = "off";
    const options = { templateQualified: true };
    const result = await runFixture(
      artifact,
      "packageRelease",
      false,
      false,
      "claw",
      false,
      undefined,
      options,
    );
    expect(result.check.status).toBe("failed");
    expect(result.analysis).toBeUndefined();
    await expect(
      runFixture(artifact, "packageRelease", false, true, "claw", false, undefined, options),
    ).rejects.toThrow();
  });

  it("requires exactly AIG MCP in the trusted expected scanner set", () => {
    for (const scanners of [
      ["skillspector"],
      ["aig-mcp", "clawscan-static"],
      ["aig-mcp", "aig-mcp"],
    ]) {
      expect(() =>
        validateClawScanArtifactForClawHubProfile(templateFixture(), scanners, "clawhub-template"),
      ).toThrow();
    }
  });

  it("retains fail-closed Docker cleanup on native process failure, not a malicious verdict", async () => {
    const actual = dockerCleanup.withClawScanDockerCleanup;
    vi.spyOn(dockerCleanup, "withClawScanDockerCleanup").mockImplementation((input) =>
      actual({ ...input, cleanupTimeoutMs: 50, pollIntervalMs: 5 }),
    );
    const options = { templateQualified: true, exitCode: 1 };
    for (const rescan of [false, true]) {
      await expect(
        runFixture(
          templateFixture("malicious"),
          "packageRelease",
          false,
          rescan,
          "claw",
          false,
          undefined,
          options,
        ),
      ).rejects.toBeInstanceOf(dockerCleanup.ClawScanContainerCleanupError);
    }
  });
});

describe("ClawScan judge delivery", () => {
  function stagedReview(chunks: number[][], status = "completed") {
    const manifest = chunks.flatMap((refs, chunk) =>
      refs.map((index) => ({
        ref: `skillspector:issues#${index}`,
        sha256: createHash("sha256").update(String(index)).digest("hex"),
        chunk: chunk + 1,
      })),
    );
    return {
      manifestSha256: createHash("sha256").update(JSON.stringify(manifest)).digest("hex"),
      items: manifest.length,
      manifest,
      chunks: chunks.map((refs, index) => ({
        index: index + 1,
        items: refs.length,
        status,
        attempts: 1,
        attemptResults: [{ commandStarted: true, status, error: "", result: {}, durationMs: 5 }],
      })),
    };
  }
  async function stagedSkillFixture(review = stagedReview([[0], [1]])) {
    const artifact = await completedSkillFixture("suspicious");
    artifact.judge.input = { delivery: "staged", chars: 400_000, estimatedTokens: 150_000 };
    artifact.judge.review = review;
    return artifact;
  }

  it("keeps accepting single-prompt runs with or without an input record", async () => {
    const artifact = await completedSkillFixture("suspicious");
    expect((await runFixture(artifact, "skillVersion")).analysis?.verdict).toBe("suspicious");
    artifact.judge.input = { delivery: "single", chars: 1000, estimatedTokens: 400 };
    expect((await runFixture(artifact, "skillVersion")).analysis?.verdict).toBe("suspicious");
    artifact.judge.input = { delivery: "chunked" };
    expect(() => validateDecisionsRun(artifact, ["skillspector", "aig"])).toThrow(
      "delivery record was invalid",
    );
  });

  it("rejects a staged verdict unless ClawHub enables staged delivery, without retrying it", async () => {
    const artifact = await stagedSkillFixture();
    const result = await runFixture(artifact, "skillVersion");
    expect(result.check.status).toBe("failed");
    expect(result.analysis).toBeUndefined();
    expect("nonRetryable" in result ? result.nonRetryable : undefined).toBe(
      "staged_delivery_not_allowed",
    );
    expect(() => validateDecisionsRun(artifact, ["skillspector", "aig"])).toThrow(
      "staged judge delivery is not enabled",
    );
  });

  it("accepts a consistent staged verdict when enabled and counts its review calls", async () => {
    vi.stubEnv("CLAWHUB_CLAWSCAN_ALLOW_STAGED_JUDGE", "true");
    const artifact = await stagedSkillFixture();
    expect((await runFixture(artifact, "skillVersion")).analysis?.verdict).toBe("suspicious");
    // Two review calls plus the verdict call.
    expect(clawScanExposure(artifact).judgeInvocations).toBe(3);
  });

  it.each([
    [
      "an item outside every chunk",
      () => {
        const review = stagedReview([[0], [1]]);
        review.manifest[1]!.chunk = 3;
        review.manifestSha256 = createHash("sha256")
          .update(JSON.stringify(review.manifest))
          .digest("hex");
        return review;
      },
    ],
    [
      "a chunk count that disagrees",
      () => {
        const review = stagedReview([[0], [1]]);
        review.chunks[0]!.items = 2;
        return review;
      },
    ],
    ["an incomplete chunk", () => stagedReview([[0], [1]], "failed")],
    [
      "a manifest digest that does not match",
      () => ({ ...stagedReview([[0], [1]]), manifestSha256: "0".repeat(64) }),
    ],
    ["more than eight chunks", () => stagedReview([[0], [1], [2], [3], [4], [5], [6], [7], [8]])],
  ])("rejects a staged verdict with %s", async (_label, review) => {
    vi.stubEnv("CLAWHUB_CLAWSCAN_ALLOW_STAGED_JUDGE", "true");
    const artifact = await stagedSkillFixture(review());
    expect(() => validateDecisionsRun(artifact, ["skillspector", "aig"])).toThrow(
      /staged judge (review|manifest)/,
    );
    expect((await runFixture(artifact, "skillVersion")).check.status).toBe("failed");
  });

  async function typedFailureFixture(errorCode: string, commandStarted: boolean, size = 1_500_000) {
    const artifact = await completedSkillFixture("benign");
    artifact.status = "failed";
    artifact.complete = false;
    const single = errorCode === "input_too_large";
    artifact.judge = {
      status: "failed",
      commandStarted,
      error: "judge prompt is over the declared input limit",
      errorCode,
      result: null,
      input: single
        ? { delivery: "single", maxChars: 1_048_576, maxEstimatedTokens: 0, singleChars: size }
        : {
            delivery: "staged",
            chars: size,
            estimatedTokens: Math.ceil(size / 3),
            maxChars: 1_000_000,
            maxEstimatedTokens: 200_000,
          },
      ...(single ? {} : { review: stagedReview([[0], [1]]) }),
    };
    return artifact;
  }

  it.each([
    // 1,500,000 is 43% over 1,048,576; 1,200,000 is 14% over.
    ["input_too_large", false, 1_500_000, "input_too_large"],
    ["input_too_large", false, 1_363_149, "input_too_large"],
    ["input_too_large", false, 1_363_148, undefined],
    ["input_too_large", false, 1_200_000, undefined],
    ["staged_synthesis_too_large", false, 1_500_000, "staged_synthesis_too_large"],
    ["staged_synthesis_too_large", false, 650_000, undefined],
    // After review commands ran, the outcome depended on model output.
    ["staged_synthesis_too_large", true, 1_500_000, undefined],
    ["staged_evidence_too_large", false, 1_500_000, undefined],
    ["staged_setup_failed", false, 1_500_000, undefined],
    ["staged_review_incomplete", true, 1_500_000, undefined],
    ["staged_verdict_failed", true, 1_500_000, undefined],
  ] as const)(
    "classifies %s (commands started: %s, size %d) for retries",
    async (errorCode, commandStarted, size, expected) => {
      const artifact = await typedFailureFixture(errorCode, commandStarted, size);
      const result = await runFixture(
        artifact,
        "skillVersion",
        false,
        false,
        "code-plugin",
        false,
        undefined,
        {
          exitCode: 1,
        },
      );
      expect(result.check.status).toBe("failed");
      expect("nonRetryable" in result ? result.nonRetryable : undefined).toBe(expected);
      if (expected)
        expect(result.check.summary).toContain("retrying the same upload cannot succeed");
    },
  );

  it("accounts for model calls of typed judge failures", async () => {
    const refused = await typedFailureFixture("input_too_large", false);
    expect(clawScanExposure(refused)).toMatchObject({
      judgeInvocations: 0,
      judgeOperationalFailures: 0,
    });
    const reviewed = await typedFailureFixture("staged_review_incomplete", true);
    expect(clawScanExposure(reviewed)).toMatchObject({
      judgeInvocations: 2,
      judgeOperationalFailures: 0,
    });
  });
});
