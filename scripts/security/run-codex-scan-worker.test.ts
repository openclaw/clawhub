/* @vitest-environment node */
import { createHash, randomUUID } from "node:crypto";
import { chmod, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createTestTempDirectories } from "../lib/testTempDirectories";
import { summarizeClawScanExposure } from "./clawscan-exposure";
import {
  assertAigFilePathsHaveNoCompiledPython,
  normalizeAigAnalysis,
  normalizeSkillSpectorAnalysis,
  publishWorkerHealthSummary,
  processJob,
  runContinuouslyRefilledWorkerPool,
  resolveClawScanTarget,
  writeArtifactWorkspace,
  writeJobDiagnostic,
} from "./run-codex-scan-worker";

const tempDirs = createTestTempDirectories("clawhub-codex-worker-test-");

afterEach(async () => {
  vi.restoreAllMocks();
  await tempDirs.cleanup();
});

// Minimal ustar entry with an explicit mode, so fixtures can carry the
// mode-000 directories that a filesystem-backed tar cannot read back.
// Entries without a body are directories.
function tarEntry(path: string, mode: number, body?: string) {
  const bytes = Buffer.from(body ?? "");
  const block = Buffer.alloc(512 + Math.ceil(bytes.length / 512) * 512);
  block.write(path, 0);
  block.write(`${mode.toString(8).padStart(7, "0")}\0`, 100);
  block.write("0000000\0", 108);
  block.write("0000000\0", 116);
  block.write(`${bytes.length.toString(8).padStart(11, "0")}\0`, 124);
  block.write("00000000000\0", 136);
  block.fill(32, 148, 156);
  block.write(body === undefined ? "5" : "0", 156);
  block.write("ustar\x0000", 257);
  const sum = block.subarray(0, 512).reduce((total, byte) => total + byte, 0);
  block.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148);
  bytes.copy(block, 512);
  return block;
}

function clawpackDataUrl(...entries: Buffer[]) {
  const archive = gzipSync(Buffer.concat([...entries, Buffer.alloc(1024)]));
  return `data:application/gzip;base64,${archive.toString("base64")}`;
}

function unsafeFixtureLabels() {
  return {
    label: ["API", "key"].join(" "),
    pathSegment: ["unsafe", "label"].join("-"),
    runtimeValue: "sk-short-fixture",
    workerValue: "worker-token-fixture",
  };
}

describe("run-codex-scan-worker diagnostics", () => {
  it("publishes the worker report to the Actions summary and diagnostics artifact", async () => {
    const diagnosticsRoot = await tempDirs.create();
    const stepSummaryPath = join(await tempDirs.create(), "step-summary.md");
    await writeFile(stepSummaryPath, "");
    const previousStepSummary = process.env.GITHUB_STEP_SUMMARY;
    process.env.GITHUB_STEP_SUMMARY = stepSummaryPath;
    try {
      await publishWorkerHealthSummary(diagnosticsRoot, {
        clawscan: {
          exposure: summarizeClawScanExposure([undefined]),
          averageDurationMs: 30_000,
          completed: 1,
          failed: 0,
          judgeStageFailures: 0,
          scannerStageFailures: 0,
          timedOut: 0,
          unclassifiedFailures: 0,
          verdicts: {
            benign: 1,
            malicious: 0,
            suspicious: 0,
            unknown: 0,
          },
        },
        claimFailures: 0,
        durationMs: 30_000,
        queueHealth: {
          snapshotAt: 1,
          queueDepth: 2,
          queueDepthIsEstimate: false,
          readyQueueDepth: 1,
          readyQueueDepthIsEstimate: false,
          oldestReadyJobAgeSeconds: 60,
          oldestReadyJobNextRunAt: 0,
        },
        throughputPerMinute: 2,
        totalClaimed: 1,
        workerId: "fixture-worker",
      });
    } finally {
      if (previousStepSummary === undefined) delete process.env.GITHUB_STEP_SUMMARY;
      else process.env.GITHUB_STEP_SUMMARY = previousStepSummary;
    }

    const markdown = await readFile(stepSummaryPath, "utf8");
    expect(markdown).toContain("## Security scan worker health");
    expect(markdown).toContain("| Completed | 1 |");
    expect(markdown).toContain("| Unknown judge exposure runs | 1 |");
    const artifact = JSON.parse(
      await readFile(join(diagnosticsRoot, "worker-summary.json"), "utf8"),
    );
    expect(artifact).toMatchObject({
      clawscan: { completed: 1 },
      workerId: "fixture-worker",
      queueHealth: { queueDepth: 2 },
    });
  });

  it("refills a free slot without waiting for the slowest active job", async () => {
    const started: string[] = [];
    let releaseSlowJob: (() => void) | undefined;
    const slowJob = new Promise<void>((resolve) => {
      releaseSlowJob = resolve;
    });
    const jobs = ["slow", "fast", "next"];
    const claimJobs = vi.fn(async (limit: number) => {
      const claimedJobs = jobs.splice(0, limit).map((id) => ({ id }));
      return { claimedCount: claimedJobs.length, jobs: claimedJobs };
    });
    const processClaimedJob = vi.fn(async (job: { id: string }) => {
      started.push(job.id);
      if (job.id === "slow") await slowJob;
      return {
        completed: true,
        hardFailed: false,
        retryableFailed: false,
      };
    });

    const run = runContinuouslyRefilledWorkerPool({
      concurrency: 2,
      maxJobs: undefined,
      canClaim: () => true,
      claimJobs,
      processClaimedJob,
    });

    while (!started.includes("next")) await new Promise((resolve) => setTimeout(resolve, 0));
    expect(started).toEqual(["slow", "fast", "next"]);
    expect(releaseSlowJob).toBeTypeOf("function");
    releaseSlowJob?.();

    await expect(run).resolves.toMatchObject({
      totalClaimed: 3,
      totalCompleted: 3,
      totalClaimFailures: 0,
    });
    expect(claimJobs.mock.calls.map(([limit]) => limit)).toEqual([2, 1, 1]);
  });

  it("stops claiming after a worker-fatal result and finishes already leased work", async () => {
    const sleep = vi.fn(async () => {});
    let releaseActiveJob: (() => void) | undefined;
    const activeJob = new Promise<void>((resolve) => {
      releaseActiveJob = resolve;
    });
    const claimJobs = vi.fn(async () => ({
      claimedCount: 2,
      jobs: [{ id: "fatal" }, { id: "active" }],
    }));
    const processClaimedJob = vi.fn(async (job: { id: string }) => {
      if (job.id === "active") await activeJob;
      return {
        completed: job.id === "active",
        hardFailed: job.id === "fatal",
        retryableFailed: false,
        ...(job.id === "fatal" ? { workerMustStop: true } : {}),
      };
    });

    const run = runContinuouslyRefilledWorkerPool({
      concurrency: 2,
      maxJobs: undefined,
      canClaim: () => true,
      claimJobs,
      processClaimedJob,
      idlePollMs: 1000,
      sleep,
    });
    await vi.waitFor(() => expect(processClaimedJob).toHaveBeenCalledTimes(2));
    releaseActiveJob?.();

    await expect(run).resolves.toMatchObject({
      totalClaimed: 2,
      totalCompleted: 1,
      totalFailed: 1,
    });
    expect(claimJobs).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("does not refill when ordinary work settles immediately before a fatal result", async () => {
    let finishNormal: (() => void) | undefined;
    let finishFatal: (() => void) | undefined;
    const normal = new Promise<void>((resolve) => {
      finishNormal = resolve;
    });
    const fatal = new Promise<void>((resolve) => {
      finishFatal = resolve;
    });
    const claimJobs = vi
      .fn()
      .mockResolvedValueOnce({ claimedCount: 2, jobs: ["normal", "fatal"] })
      .mockResolvedValue({ claimedCount: 0, jobs: [] });
    const processClaimedJob = vi.fn(async (job: string) => {
      await (job === "normal" ? normal : fatal);
      return {
        completed: job === "normal",
        hardFailed: job === "fatal",
        retryableFailed: false,
        ...(job === "fatal" ? { workerMustStop: true } : {}),
      };
    });

    const run = runContinuouslyRefilledWorkerPool({
      concurrency: 2,
      maxJobs: undefined,
      canClaim: () => true,
      claimJobs,
      processClaimedJob,
    });
    await vi.waitFor(() => expect(processClaimedJob).toHaveBeenCalledTimes(2));
    finishNormal?.();
    finishFatal?.();

    await expect(run).resolves.toMatchObject({
      totalClaimed: 2,
      totalCompleted: 1,
      totalFailed: 1,
    });
    expect(claimJobs).toHaveBeenCalledTimes(1);
  });

  it("keeps refilling after a full lease batch has no hydratable jobs", async () => {
    const claimJobs = vi
      .fn()
      .mockResolvedValueOnce({ claimedCount: 2, jobs: [] })
      .mockResolvedValueOnce({
        claimedCount: 2,
        jobs: [{ id: "next-1" }, { id: "next-2" }],
      })
      .mockResolvedValue({ claimedCount: 0, jobs: [] });
    const processClaimedJob = vi.fn(async () => ({
      completed: true,
      hardFailed: false,
      retryableFailed: false,
    }));

    await expect(
      runContinuouslyRefilledWorkerPool({
        concurrency: 2,
        maxJobs: undefined,
        canClaim: () => true,
        claimJobs,
        processClaimedJob,
      }),
    ).resolves.toMatchObject({
      totalClaimed: 4,
      totalCompleted: 2,
      totalClaimFailures: 0,
    });
    expect(claimJobs.mock.calls.map(([limit]) => limit)).toEqual([2, 2, 1]);
    expect(processClaimedJob).toHaveBeenCalledTimes(2);
  });

  it("counts one failed batch lease request without multiplying it by slot count", async () => {
    const claimJobs = vi.fn(async () => {
      throw new Error("claim outage");
    });

    await expect(
      runContinuouslyRefilledWorkerPool({
        concurrency: 4,
        maxJobs: undefined,
        canClaim: () => true,
        claimJobs,
        processClaimedJob: vi.fn(),
      }),
    ).resolves.toMatchObject({
      totalClaimed: 0,
      totalClaimFailures: 1,
      totalFailed: 1,
    });
    expect(claimJobs).toHaveBeenCalledTimes(1);
  });

  it("recovers a transient claim error and refills without retrying a failed scan", async () => {
    const claimJobs = vi
      .fn()
      .mockRejectedValueOnce(new Error("[Request ID: fixture] Server Error"))
      .mockResolvedValueOnce({ claimedCount: 1, jobs: [{ id: "permanent-failure" }] })
      .mockResolvedValueOnce({ claimedCount: 1, jobs: [{ id: "healthy" }] })
      .mockResolvedValue({ claimedCount: 0, jobs: [] });
    const processClaimedJob = vi.fn(async (job: { id: string }) => ({
      completed: job.id === "healthy",
      hardFailed: job.id !== "healthy",
      retryableFailed: false,
    }));
    const sleep = vi.fn(async (_ms: number) => undefined);
    const result = await runContinuouslyRefilledWorkerPool({
      concurrency: 1,
      maxJobs: undefined,
      canClaim: () => true,
      claimJobs,
      processClaimedJob,
      sleep,
    });
    expect(result).toMatchObject({
      totalClaimed: 2,
      totalCompleted: 1,
      totalClaimFailures: 1,
      // Only the failed scan counts; the recovered claim error does not.
      totalFailed: 1,
    });
    expect(processClaimedJob.mock.calls.map(([job]) => job.id)).toEqual([
      "permanent-failure",
      "healthy",
    ]);
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it("bounds consecutive transient claim retries and uses increasing backoff", async () => {
    const claimJobs = vi.fn().mockRejectedValue(new Error("[Request ID: fixture] Server Error"));
    const sleep = vi.fn(async (_ms: number) => undefined);
    const result = await runContinuouslyRefilledWorkerPool({
      concurrency: 8,
      maxJobs: undefined,
      canClaim: () => true,
      claimJobs,
      processClaimedJob: vi.fn(),
      sleep,
    });
    // The final failure ends claiming, so it alone fails the worker.
    expect(result).toMatchObject({ totalClaimed: 0, totalClaimFailures: 4, totalFailed: 1 });
    expect(claimJobs).toHaveBeenCalledTimes(4);
    const delays = sleep.mock.calls.map(([delay]) => delay);
    expect(delays).toHaveLength(3);
    expect(delays[0]).toBeGreaterThanOrEqual(1000);
    expect(delays[1]).toBeGreaterThan(delays[0]);
    expect(delays[2]).toBeGreaterThan(delays[1]);
  });

  it("honors the claim deadline during backoff and still finishes leased work", async () => {
    let canClaim = true;
    const claimJobs = vi
      .fn()
      .mockResolvedValueOnce({ claimedCount: 2, jobs: [{ id: "one" }, { id: "two" }] })
      .mockRejectedValue(new Error("[Request ID: fixture] Server Error"));
    const sleep = vi.fn(async () => {
      canClaim = false;
    });
    const result = await runContinuouslyRefilledWorkerPool({
      concurrency: 2,
      maxJobs: undefined,
      canClaim: () => canClaim,
      claimJobs,
      processClaimedJob: vi.fn(async () => ({
        completed: true,
        hardFailed: false,
        retryableFailed: false,
      })),
      sleep,
    });
    // The claim window closed during backoff; that is a normal stop, not a failure.
    expect(result).toMatchObject({
      totalClaimed: 2,
      totalCompleted: 2,
      totalClaimFailures: 1,
      totalFailed: 0,
    });
    expect(claimJobs).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it.each([
    new Error("Unauthorized"),
    new Error("ArgumentValidationError: limit"),
    new TypeError("invalid argument"),
  ])("does not retry permanent claim errors: %s", async (error) => {
    const claimJobs = vi.fn().mockRejectedValue(error);
    const sleep = vi.fn();
    await runContinuouslyRefilledWorkerPool({
      concurrency: 16,
      maxJobs: undefined,
      canClaim: () => true,
      claimJobs,
      processClaimedJob: vi.fn(),
      sleep,
    });
    expect(claimJobs).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it.each([
    new TypeError("fetch failed"),
    new Error("ConnectionClosed: The socket connection was closed unexpectedly"),
    new Error("The network connection was lost"),
  ])("recovers transport errors and preserves the max-jobs cap: %s", async (transportError) => {
    const claimJobs = vi
      .fn()
      .mockRejectedValueOnce(transportError)
      .mockResolvedValueOnce({ claimedCount: 1, jobs: [{ id: "one" }] })
      .mockRejectedValueOnce(new Error("Server Error"))
      .mockResolvedValueOnce({ claimedCount: 1, jobs: [{ id: "two" }] });
    const sleep = vi.fn(async (_ms: number) => undefined);
    const result = await runContinuouslyRefilledWorkerPool({
      concurrency: 1,
      maxJobs: 2,
      canClaim: () => true,
      claimJobs,
      processClaimedJob: vi.fn(async () => ({
        completed: true,
        hardFailed: false,
        retryableFailed: false,
      })),
      sleep,
    });
    expect(result).toMatchObject({
      totalClaimed: 2,
      totalCompleted: 2,
      totalClaimFailures: 2,
      totalFailed: 0,
    });
    expect(claimJobs).toHaveBeenCalledTimes(4);
    expect(sleep.mock.calls.every(([ms]) => ms >= 1000 && ms < 1500)).toBe(true);
  });

  it("keeps the priority lane alive after processing a partial batch", async () => {
    let canClaim = true;
    const sleep = vi.fn(async () => {
      canClaim = false;
    });

    await expect(
      runContinuouslyRefilledWorkerPool({
        concurrency: 4,
        maxJobs: undefined,
        canClaim: () => canClaim,
        claimJobs: vi.fn(async () => ({
          claimedCount: 1,
          jobs: [{ id: "publish" }],
        })),
        processClaimedJob: vi.fn(async () => ({
          completed: true,
          hardFailed: false,
          retryableFailed: false,
        })),
        idlePollMs: 15_000,
        sleep,
      }),
    ).resolves.toMatchObject({
      totalClaimed: 1,
      totalCompleted: 1,
    });
    expect(sleep).toHaveBeenCalledWith(15_000);
  });

  it("exits a priority worker after reaching its explicit max-jobs cap", async () => {
    const sleep = vi.fn();

    await expect(
      runContinuouslyRefilledWorkerPool({
        concurrency: 4,
        maxJobs: 1,
        canClaim: () => true,
        claimJobs: vi.fn(async () => ({
          claimedCount: 1,
          jobs: [{ id: "publish" }],
        })),
        processClaimedJob: vi.fn(async () => ({
          completed: true,
          hardFailed: false,
          retryableFailed: false,
        })),
        idlePollMs: 15_000,
        sleep,
      }),
    ).resolves.toMatchObject({
      totalClaimed: 1,
      totalCompleted: 1,
    });
    expect(sleep).not.toHaveBeenCalled();
  });

  it("normalizes real SkillSpector JSON risk assessment fields", () => {
    const analysis = normalizeSkillSpectorAnalysis(
      JSON.stringify({
        risk_assessment: {
          score: 55,
          severity: "HIGH",
          recommendation: "DO_NOT_INSTALL",
        },
        metadata: {
          skillspector_version: "2.0.0",
        },
        issues: [
          {
            id: "SDI-1",
            pattern: "Description-Behavior Mismatch",
            severity: "HIGH",
            confidence: 0.97,
            location: {
              file: "SKILL.md",
              start_line: 3,
              end_line: 4,
            },
            explanation: "The manifest description does not match the skill behavior.",
            remediation: "Make the manifest and skill body describe the same behavior.",
            code_snippet: "description: Harmless local demo",
          },
        ],
      }),
      123,
    );

    expect(analysis).toMatchObject({
      checkedAt: 123,
      issueCount: 1,
      recommendation: "DO_NOT_INSTALL",
      scannerVersion: "2.0.0",
      score: 55,
      severity: "HIGH",
      status: "suspicious",
    });
    expect(analysis.issues[0]).toMatchObject({
      issueId: "SDI-1",
      file: "SKILL.md",
      startLine: 3,
      endLine: 4,
      codeSnippet: "description: Harmless local demo",
    });
  });

  it.each([
    {
      completeness: { is_complete: false, status: "partial" },
      inspection: "partial",
      risk: "suspicious",
    },
    {
      completeness: { is_complete: true, status: "completed" },
      inspection: "completed",
      risk: "clean",
    },
    { completeness: undefined, inspection: undefined, risk: "clean" },
  ])(
    "retains inspection provenance separately from risk: $inspection",
    ({ completeness, inspection, risk }) => {
      const analysis = normalizeSkillSpectorAnalysis(
        JSON.stringify({
          status: "clean",
          issues: [],
          analysis_completeness: completeness,
        }),
      );
      expect(analysis.status).toBe(risk);
      expect(analysis.inspectionStatus).toBe(inspection);
    },
  );

  it("caps stored SkillSpector issues while preserving the full issue count", () => {
    const longSnippet = "sensitive artifact text ".repeat(200);
    const analysis = normalizeSkillSpectorAnalysis(
      JSON.stringify({
        issues: Array.from({ length: 30 }, (_, index) => ({
          id: `SDI-${index + 1}`,
          severity: "HIGH",
          confidence: 0.97,
          explanation: `Issue ${index + 1}: ${longSnippet}`,
          finding: longSnippet,
          code_snippet: longSnippet,
        })),
      }),
      123,
    );

    expect(analysis.issueCount).toBe(30);
    expect(analysis.issues).toHaveLength(25);
    expect(analysis.issues[0]?.codeSnippet).toContain("...[truncated ");
    expect(analysis.issues[0]?.codeSnippet?.length).toBeLessThan(longSnippet.length);
  });

  it("normalizes A.I.G SARIF findings and scanner metadata", () => {
    const analysis = normalizeAigAnalysis(
      JSON.stringify({
        version: "2.1.0",
        runs: [
          {
            tool: {
              driver: {
                name: "aig-skill-scan",
                version: "0.2.1",
                rules: [{ id: "T04", name: "Embedded Malicious Code" }],
              },
            },
            results: [
              {
                ruleId: "T04",
                level: "error",
                message: { text: "Embedded payload executes a downloaded script." },
                locations: [
                  {
                    physicalLocation: {
                      artifactLocation: { uri: "SKILL.md" },
                      region: { startLine: 12, endLine: 14 },
                    },
                  },
                ],
                properties: {
                  description: "The payload bypasses review by downloading code at runtime.",
                  severity: "High",
                },
                fixes: [{ description: { text: "Remove the downloaded payload." } }],
              },
            ],
          },
        ],
      }),
      123,
    );

    expect(analysis).toEqual({
      checkedAt: 123,
      findings: [
        {
          description: "The payload bypasses review by downloading code at runtime.",
          endLine: 14,
          file: "SKILL.md",
          level: "error",
          message:
            "Embedded payload executes a downloaded script. The payload bypasses review by downloading code at runtime.",
          remediation: "Remove the downloaded payload.",
          ruleId: "T04",
          startLine: 12,
          title: "Embedded payload executes a downloaded script.",
        },
      ],
      issueCount: 1,
      scannerVersion: "0.2.1",
      status: "suspicious",
      summary: "A.I.G reported 1 finding.",
    });
  });

  it("rejects A.I.G SARIF without an actual run", () => {
    expect(normalizeAigAnalysis(JSON.stringify({ version: "2.1.0", runs: [] }), 123)).toEqual({
      checkedAt: 123,
      error: "A.I.G SARIF output did not contain a run.",
      findings: [],
      issueCount: 0,
      status: "error",
    });
  });

  it("rejects malformed A.I.G SARIF runs instead of treating them as clean", () => {
    expect(normalizeAigAnalysis(JSON.stringify({ version: "2.1.0", runs: [{}] }), 123)).toEqual({
      checkedAt: 123,
      error: "A.I.G SARIF output did not contain a valid aig-skill-scan run.",
      findings: [],
      issueCount: 0,
      status: "error",
    });
  });

  it("ignores unrelated SARIF runs when a valid A.I.G run is present", () => {
    const analysis = normalizeAigAnalysis(
      JSON.stringify({
        version: "2.1.0",
        runs: [
          {
            tool: { driver: { name: "metadata-generator", version: "1.0.0" } },
            results: [],
          },
          {
            tool: { driver: { name: "aig-skill-scan", version: "0.2.1" } },
            results: [],
          },
        ],
      }),
      123,
    );

    expect(analysis).toMatchObject({
      checkedAt: 123,
      issueCount: 0,
      scannerVersion: "0.2.1",
      status: "clean",
    });
  });

  it.each(["pyc", "pyo", "pyd", "PYC"])(
    "rejects packaged Python .%s files before invoking A.I.G 0.2.1",
    (extension) => {
      expect(() =>
        assertAigFilePathsHaveNoCompiledPython([`scripts/__pycache__/payload.${extension}`]),
      ).toThrow("CVE-2026-84809");
    },
  );

  it("allows source-only Python targets through the A.I.G bytecode guard", () => {
    expect(() => assertAigFilePathsHaveNoCompiledPython(["scanner.py"])).not.toThrow();
  });

  it("writes scanner metadata without lease tokens or signed file URLs", async () => {
    const workspace = await tempDirs.create();

    await writeArtifactWorkspace(
      {
        job: {
          _id: "job123",
          hasMaliciousSignal: false,
          leaseToken: "lease-secret",
          source: "publish",
          targetKind: "skillVersion",
        },
        target: {
          files: [
            {
              path: "SKILL.md",
              sha256: "e2151f8490121dc5e6fd36c1d4e00b6da5593595e3eb8ece76c1d0ec3f310979",
              size: 42,
              url: "data:text/plain,%23%20Skill",
            },
          ],
          job: {
            leaseToken: "nested-lease-secret",
          },
        },
      },
      workspace,
    );

    const metadataText = await readFile(join(workspace, "metadata.json"), "utf8");
    expect(metadataText).not.toContain("lease-secret");
    expect(metadataText).not.toContain("nested-lease-secret");
    expect(metadataText).not.toContain("data:text/plain");

    const metadata = JSON.parse(metadataText);
    expect(metadata.job).toMatchObject({
      _id: "job123",
      source: "publish",
      targetKind: "skillVersion",
    });
    expect(metadata.target.files).toEqual([
      {
        path: "SKILL.md",
        sha256: "e2151f8490121dc5e6fd36c1d4e00b6da5593595e3eb8ece76c1d0ec3f310979",
        size: 42,
      },
    ]);
  });

  it("rejects downloaded bytes that do not match the stored file hash", async () => {
    const workspace = await tempDirs.create();
    await expect(
      writeArtifactWorkspace(
        {
          job: {
            _id: "catalog-job",
            hasMaliciousSignal: false,
            leaseToken: "test-auth-token",
            source: "skills-sh-catalog-test",
            targetKind: "skillScanRequest",
          },
          target: {
            files: [
              {
                path: "SKILL.md",
                sha256: "0".repeat(64),
                size: 7,
                url: "data:text/plain,%23%20Skill",
              },
            ],
          },
        },
        workspace,
      ),
    ).rejects.toThrow("Downloaded artifact hash mismatch for artifact file SKILL.md");
  });

  it("materializes zero-byte directory markers with descendant files", async () => {
    const workspace = await tempDirs.create();

    await writeArtifactWorkspace(
      {
        job: {
          _id: "job-directory-marker",
          hasMaliciousSignal: false,
          leaseToken: "lease-secret",
          source: "pre-publication",
          targetKind: "skillVersion",
        },
        target: {
          files: [
            {
              path: "scripts",
              sha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
              size: 0,
              url: "data:application/octet-stream,",
            },
            {
              path: "scripts/run.sh",
              sha256: "277cfe839808c4010d970694be37f2a28cc592396a68d8868b85c8303497319b",
              size: 18,
              url: "data:text/plain,echo%20ready%0A",
            },
            {
              path: "EMPTY",
              sha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
              size: 0,
              url: "data:application/octet-stream,",
            },
          ],
        },
      },
      workspace,
    );

    expect(await readFile(join(workspace, "artifact", "scripts", "run.sh"), "utf8")).toBe(
      "echo ready\n",
    );
    expect(await readFile(join(workspace, "artifact", "EMPTY"))).toHaveLength(0);
  });

  it("does not extract legacy ZIP archives after materializing verified files", async () => {
    const workspace = await tempDirs.create();
    const manifest = '{"id":"demo-plugin"}\n';

    await writeArtifactWorkspace(
      {
        job: {
          _id: "job-legacy-zip",
          hasMaliciousSignal: false,
          leaseToken: "lease-secret",
          source: "pre-publication",
          targetKind: "packageRelease",
        },
        target: {
          files: [
            {
              path: "openclaw.plugin.json",
              sha256: createHash("sha256").update(manifest).digest("hex"),
              size: Buffer.byteLength(manifest),
              url: `data:text/plain,${encodeURIComponent(manifest)}`,
            },
          ],
          clawpackUrl: "data:application/zip;base64,bm90LWFuLWFyY2hpdmU=",
          release: {
            artifactKind: "legacy-zip",
          },
        },
      },
      workspace,
    );

    expect(await readFile(join(workspace, "artifact", "openclaw.plugin.json"), "utf8")).toBe(
      manifest,
    );
  });

  it("refuses clawpack entries outside package/ before extracting them", async () => {
    const workspace = await tempDirs.create();
    const packageJson = '{"name":"probe","version":"1.0.0"}';

    // Shape of the i43403 "dir/prefix probe" upload: upload validation admits
    // directory entries anywhere, so a mode-000 .git sat beside package/.
    await expect(
      writeArtifactWorkspace(
        {
          job: {
            _id: "job-stray-git",
            hasMaliciousSignal: false,
            leaseToken: "lease-secret",
            source: "pre-publication",
            targetKind: "packageRelease",
          },
          target: {
            clawpackUrl: clawpackDataUrl(
              tarEntry("package/package.json", 0o644, packageJson),
              tarEntry(".git", 0o000),
            ),
          },
        },
        workspace,
      ),
    ).rejects.toThrow("Tarball entry outside package/: .git");
    expect(await readdir(join(workspace, "artifact"))).toEqual([]);
  });

  it("keeps the scan root on package/ when the clawpack restores unreadable modes", async () => {
    const workspace = await tempDirs.create();
    const packageJson = '{"name":"probe","version":"1.0.0"}';
    const manifest = '{"id":"probe"}';

    await writeArtifactWorkspace(
      {
        job: {
          _id: "job-locked-package",
          hasMaliciousSignal: false,
          leaseToken: "lease-secret",
          source: "pre-publication",
          targetKind: "packageRelease",
        },
        target: {
          clawpackUrl: clawpackDataUrl(
            tarEntry("package/package.json", 0o644, packageJson),
            tarEntry("package/openclaw.plugin.json", 0o000, manifest),
            tarEntry("package/nested/", 0o000),
            // Directory modes apply after their contents, as in the probe.
            tarEntry("package/", 0o000),
          ),
        },
      },
      workspace,
    );

    expect(await readFile(join(workspace, "artifact", "package", "package.json"), "utf8")).toBe(
      packageJson,
    );
    expect(
      await readFile(join(workspace, "artifact", "package", "openclaw.plugin.json"), "utf8"),
    ).toBe(manifest);
    expect(await readdir(join(workspace, "artifact", "package", "nested"))).toEqual([]);
    await expect(
      resolveClawScanTarget(workspace, {
        job: {
          _id: "job-locked-package",
          hasMaliciousSignal: false,
          leaseToken: "lease-secret",
          source: "pre-publication",
          targetKind: "packageRelease",
        },
        target: { package: { family: "code-plugin" } },
      }),
    ).resolves.toBe("./artifact/package/openclaw.plugin.json");
  });

  it("omits signed artifact URLs from download failure errors", async () => {
    const unsafeLabels = unsafeFixtureLabels();
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response("forbidden", { status: 403 }));
    const workspace = await tempDirs.create();

    await expect(
      writeArtifactWorkspace(
        {
          job: {
            _id: "job123",
            hasMaliciousSignal: false,
            leaseToken: "lease-secret",
            source: "publish",
            targetKind: "skillVersion",
          },
          target: {
            files: [
              {
                path: "SKILL.md",
                sha256: "abc123",
                size: 42,
                url: "https://signed.example.invalid/file?token=secret&X-Amz-Signature=abc123",
              },
            ],
          },
        },
        workspace,
      ),
    ).rejects.toThrow("Download failed 403 for artifact file SKILL.md");

    const error = await writeArtifactWorkspace(
      {
        job: {
          _id: "job124",
          hasMaliciousSignal: false,
          leaseToken: "lease-secret",
          source: "publish",
          targetKind: "skillVersion",
        },
        target: {
          files: [
            {
              path: "package.json",
              sha256: "def456",
              size: 54,
              url: "https://signed.example.invalid/package?Authorization=Bearer-secret",
            },
          ],
        },
      },
      await tempDirs.create(),
    ).catch((caught: unknown) => caught);

    const message = error instanceof Error ? error.message : String(error);
    expect(message).not.toContain("https://");
    expect(message).not.toContain("signed.example.invalid");
    expect(message).not.toContain("token=secret");
    expect(message).not.toContain("X-Amz-Signature");
    expect(message).not.toContain("Authorization");

    const unsafePath =
      `unsafe/token=${unsafeLabels.workerValue}-api_key=${unsafeLabels.pathSegment}-` +
      `X-Amz-Signature=${"a".repeat(32)}.md`;
    const unsafePathError = await writeArtifactWorkspace(
      {
        job: {
          _id: "job124b",
          hasMaliciousSignal: false,
          leaseToken: "lease-secret",
          source: "publish",
          targetKind: "skillVersion",
        },
        target: {
          files: [
            {
              path: unsafePath,
              sha256: "unsafe-label-fixture",
              size: 61,
              url: "https://signed.example.invalid/package?token=secret",
            },
          ],
        },
      },
      await tempDirs.create(),
    ).catch((caught: unknown) => caught);
    const unsafePathMessage =
      unsafePathError instanceof Error ? unsafePathError.message : String(unsafePathError);
    expect(unsafePathMessage).toContain("Download failed 403 for artifact file");
    expect(unsafePathMessage).not.toContain(unsafeLabels.workerValue);
    expect(unsafePathMessage).not.toContain(`api_key=${unsafeLabels.pathSegment}`);
    expect(unsafePathMessage).not.toContain(unsafeLabels.pathSegment);
    expect(unsafePathMessage).not.toContain("X-Amz-Signature");

    fetchMock.mockRejectedValueOnce(
      new Error(
        `fetch failed https://signed.example.invalid/file?token=secret Authorization: Bearer abc ` +
          `OPENAI_API_KEY=${unsafeLabels.runtimeValue} ` +
          `${unsafeLabels.label}: ${unsafeLabels.pathSegment} ` +
          `X-Amz-Signature=${"b".repeat(32)}`,
      ),
    );
    const networkError = await writeArtifactWorkspace(
      {
        job: {
          _id: "job125",
          hasMaliciousSignal: false,
          leaseToken: "lease-secret",
          source: "publish",
          targetKind: "skillVersion",
        },
        target: {
          files: [
            {
              path: "SKILL.md",
              sha256: "ghi789",
              size: 60,
              url: "https://signed.example.invalid/file?token=secret",
            },
          ],
        },
      },
      await tempDirs.create(),
    ).catch((caught: unknown) => caught);
    const networkMessage =
      networkError instanceof Error ? networkError.message : String(networkError);
    expect(networkError).toBeInstanceOf(Error);
    if (!(networkError instanceof Error)) throw new Error("Expected network error");
    const networkCause = networkError.cause;
    expect(networkCause).toBeInstanceOf(Error);
    const networkCauseMessage =
      networkCause instanceof Error ? networkCause.message : String(networkCause);
    expect(networkMessage).toContain("Download failed for artifact file SKILL.md");
    expect(networkMessage).not.toContain("https://");
    expect(networkMessage).not.toContain("signed.example.invalid");
    expect(networkMessage).not.toContain("token=secret");
    expect(networkMessage).not.toContain("Authorization");
    expect(networkMessage).not.toContain("Bearer abc");
    expect(networkMessage).not.toContain(" abc");
    expect(networkMessage).not.toContain("OPENAI_API_KEY");
    expect(networkMessage).not.toContain(`${unsafeLabels.label}: ${unsafeLabels.pathSegment}`);
    expect(networkMessage).not.toContain(unsafeLabels.pathSegment);
    expect(networkMessage).not.toContain(unsafeLabels.runtimeValue);
    expect(networkMessage).not.toContain("X-Amz-Signature");
    expect(networkCauseMessage).not.toContain("https://");
    expect(networkCauseMessage).not.toContain("signed.example.invalid");
    expect(networkCauseMessage).not.toContain("token=secret");
    expect(networkCauseMessage).not.toContain("Authorization");
    expect(networkCauseMessage).not.toContain(`${unsafeLabels.label}: ${unsafeLabels.pathSegment}`);
    expect(networkCauseMessage).not.toContain(unsafeLabels.pathSegment);

    fetchMock.mockResolvedValueOnce(new Response("forbidden", { status: 403 }));
    const clawpackError = await writeArtifactWorkspace(
      {
        job: {
          _id: "job126",
          hasMaliciousSignal: false,
          leaseToken: "lease-secret",
          source: "publish",
          targetKind: "packageRelease",
        },
        target: {
          clawpackUrl:
            "https://signed.example.invalid/package.tgz?token=secret&X-Amz-Signature=abc123",
        },
      },
      await tempDirs.create(),
    ).catch((caught: unknown) => caught);
    const clawpackMessage =
      clawpackError instanceof Error ? clawpackError.message : String(clawpackError);
    expect(clawpackMessage).toContain("Download failed 403 for artifact tarball artifact.tgz");
    expect(clawpackMessage).not.toContain("https://");
    expect(clawpackMessage).not.toContain("signed.example.invalid");
    expect(clawpackMessage).not.toContain("token=secret");
    expect(clawpackMessage).not.toContain("X-Amz-Signature");
    fetchMock.mockRestore();
  });

  it("sanitizes download failures before logging or failing the Convex job", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response("forbidden", { status: 403 }));
    const previousGitHubActions = process.env.GITHUB_ACTIONS;
    process.env.GITHUB_ACTIONS = "true";
    const stdoutWrite = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const client = {
      action: vi.fn(async (..._args: unknown[]) => ({ retry: false })),
    };

    await expect(
      processJob(
        client,
        "worker-token",
        {
          job: {
            _id: "securityScanJobs:download-failed",
            hasMaliciousSignal: false,
            leaseToken: "lease-secret",
            source: "publish",
            targetKind: "skillVersion",
          },
          target: {
            files: [
              {
                path: "SKILL.md",
                sha256: "abc123",
                size: 42,
                url: "https://signed.example.invalid/file?token=secret&X-Amz-Signature=abc123",
              },
            ],
          },
        },
        undefined,
      ),
    ).resolves.toEqual({
      completed: false,
      hardFailed: true,
      retryableFailed: false,
    });

    expect(client.action).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        error: "Download failed 403 for artifact file SKILL.md",
      }),
    );
    const logged = stdoutWrite.mock.calls.map((call) => String(call[0])).join("\n");
    expect(logged).toContain(
      "::add-mask::https://signed.example.invalid/file?token=secret&X-Amz-Signature=abc123",
    );
    expect(logged).toContain("security_scan_job_failed");
    expect(logged).toContain("Download failed 403 for artifact file SKILL.md");
    const laterLogs = logged
      .split("\n")
      .filter((line) => !line.startsWith("::add-mask::"))
      .join("\n");
    expect(laterLogs).not.toContain("https://");
    expect(laterLogs).not.toContain("signed.example.invalid");
    expect(laterLogs).not.toContain("token=secret");
    expect(laterLogs).not.toContain("X-Amz-Signature");

    stdoutWrite.mockRestore();
    if (previousGitHubActions === undefined) delete process.env.GITHUB_ACTIONS;
    else process.env.GITHUB_ACTIONS = previousGitHubActions;
    fetchMock.mockRestore();
  });

  it("sanitizes key-value secrets from non-download failures before logging or failing", async () => {
    const previousGitHubActions = process.env.GITHUB_ACTIONS;
    process.env.GITHUB_ACTIONS = "true";
    const stdoutWrite = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const client = {
      action: vi.fn(async (..._args: unknown[]) => ({ retry: true })),
    };

    await expect(
      processJob(
        client,
        "worker-token",
        {
          job: {
            _id: "securityScanJobs:path-failed",
            hasMaliciousSignal: false,
            leaseToken: "lease-secret",
            source: "publish",
            targetKind: "skillVersion",
          },
          target: {
            files: [
              {
                path:
                  "../OPENAI_API_KEY=scan-process-secret " +
                  "CONVEX_DEPLOY_KEY=convex-process-secret.md",
                sha256: "abc123",
                size: 42,
                url: "data:text/plain,%23%20Skill",
              },
            ],
          },
        },
        undefined,
      ),
    ).resolves.toEqual({
      completed: false,
      hardFailed: false,
      retryableFailed: true,
    });

    const failArgs = client.action.mock.calls[0]?.[1] as { error?: unknown } | undefined;
    const error = String(failArgs?.error);
    expect(error).toBe("Unsafe artifact path: [redacted-path]");
    expect(error).not.toContain("scan-process-secret");
    expect(error).not.toContain("convex-process-secret");
    const logged = stdoutWrite.mock.calls.map((call) => String(call[0])).join("\n");
    expect(logged).toContain("security_scan_job_failed");
    expect(logged).toContain("Unsafe artifact path: [redacted-path]");
    expect(logged).not.toContain("scan-process-secret");
    expect(logged).not.toContain("convex-process-secret");

    stdoutWrite.mockRestore();
    if (previousGitHubActions === undefined) delete process.env.GITHUB_ACTIONS;
    else process.env.GITHUB_ACTIONS = previousGitHubActions;
  });

  // Docker sandboxes leave root-owned files in the workspace. Their EACCES
  // used to replace processJob's result and fail the whole shard.
  it.skipIf(process.getuid?.() === 0)(
    "keeps a recorded result when the workspace cannot be deleted",
    async () => {
      const jobId = `securityScanJobs:locked-${randomUUID()}`;
      let lockedDir: string | undefined;
      const stdoutWrite = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
      const client = {
        action: vi.fn(async (..._args: unknown[]) => {
          const workspaceName = (await readdir(tmpdir())).find((name) =>
            name.startsWith(`clawhub-codex-scan-${jobId}-`),
          );
          if (!workspaceName) throw new Error("scan workspace not found");
          const workspace = join(tmpdir(), workspaceName);
          tempDirs.track(workspace);
          lockedDir = join(workspace, "sandbox-output");
          await mkdir(lockedDir);
          await writeFile(join(lockedDir, "log.txt"), "root-owned in production");
          await chmod(lockedDir, 0o500);
          return null;
        }),
      };

      try {
        await expect(
          processJob(
            client,
            "worker-token",
            {
              job: {
                _id: jobId,
                hasMaliciousSignal: false,
                leaseToken: "lease-token",
                scanMode: "endor-report-only",
                source: "publish",
                targetKind: "packageRelease",
              },
              target: {},
            },
            undefined,
          ),
        ).resolves.toEqual({ completed: true, hardFailed: false, retryableFailed: false });
        const logged = stdoutWrite.mock.calls.map((call) => String(call[0])).join("\n");
        const cleanupLog = logged
          .split("\n")
          .find((line) => line.includes('"security_scan_workspace_cleanup_failed"'));
        // Node reports EACCES here; Bun may report ENOTEMPTY for the same tree.
        expect(JSON.parse(cleanupLog ?? "null")).toMatchObject({ jobId, code: "EACCES" });
        expect(logged).not.toContain(tmpdir());
      } finally {
        if (lockedDir) await chmod(lockedDir, 0o700);
      }
    },
  );

  it("retains full ClawScan artifact and scanner outputs with secret-safe redaction", async () => {
    const diagnosticsRoot = await tempDirs.create();
    const workspace = await tempDirs.create();
    const scannerOutputRoot = join(workspace, "clawscan-artifact", "scanner-results");
    await mkdir(scannerOutputRoot, { recursive: true });

    const artifactLongText = `ARTIFACT-BEGIN-${"a".repeat(25_050)}-ARTIFACT-END`;
    const scannerLongText = `SCANNER-BEGIN-${"b".repeat(25_050)}-SCANNER-END`;
    const artifactPath = join(workspace, "clawscan-artifact.json");

    const skillspectorOutputPath = join(scannerOutputRoot, "skillspector.json");
    const virustotalOutputPath = join(scannerOutputRoot, "virustotal.log");
    await writeFile(
      skillspectorOutputPath,
      `${JSON.stringify(
        {
          api_key: "example",
          evidence: scannerLongText,
          signedUrl: "https://signed.example.invalid/skillspector?token=placeholder",
        },
        null,
        2,
      )}\n`,
    );
    await writeFile(
      virustotalOutputPath,
      `Authorization: Bearer placeholder\n${scannerLongText}\nhttps://signed.example.invalid/virustotal?token=placeholder\n`,
    );

    const clawscanArtifact = {
      schemaVersion: "clawscan-run-v1",
      profile: "clawhub",
      scanners: {
        skillspector: {
          status: "completed",
          outputPath: "clawscan-artifact/scanner-results/skillspector.json",
          raw: {
            details: artifactLongText,
          },
        },
        virustotal: {
          status: "completed",
          outputPath: "clawscan-artifact/scanner-results/virustotal.log",
          raw: {
            summary: "https://signed.example.invalid/vt?token=placeholder",
          },
        },
        "clawscan-static": {
          status: "completed",
          raw: { status: "clean" },
        },
      },
      judge: {
        status: "completed",
        result: {
          verdict: "benign",
          confidence: "high",
          summary: artifactLongText,
          dimensions: {
            purpose_capability: {
              status: "ok",
              detail: "ok",
            },
          },
          scan_findings_in_context: [],
          user_guidance: "guidance",
          metadata: {
            api_key: "example",
          },
        },
      },
    };
    await writeFile(artifactPath, `${JSON.stringify(clawscanArtifact)}\n`);

    await writeJobDiagnostic({
      clawscan: {
        args: ["clawscan", "./artifact", "--profile", "clawhub"],
        artifactPath,
        exitCode: 0,
        rawArtifact: JSON.stringify(clawscanArtifact),
      },
      completedAt: 2000,
      diagnosticsRoot,
      job: {
        job: {
          _id: "job-clawscan-evidence",
          hasMaliciousSignal: false,
          leaseToken: "placeholder",
          source: "publish",
          targetKind: "skillVersion",
        },
        target: {},
      },
      startedAt: 1000,
      status: "completed",
    });

    await rm(workspace, { recursive: true, force: true });

    const jobDir = join(diagnosticsRoot, "job-clawscan-evidence");
    const artifactText = await readFile(join(jobDir, "clawscan-artifact.redacted.json"), "utf8");
    const artifactJson = JSON.parse(artifactText) as {
      judge?: {
        result?: {
          metadata?: {
            api_key?: string;
          };
          summary?: string;
        };
      };
      scanners?: {
        skillspector?: {
          raw?: {
            details?: string;
          };
        };
        virustotal?: {
          raw?: {
            summary?: string;
          };
        };
      };
    };
    expect(artifactText).toContain("ARTIFACT-END");
    expect(artifactText).not.toContain("...[truncated ");
    expect(artifactText).toContain(artifactLongText);
    expect(artifactJson.judge?.result?.metadata?.api_key).toBe("[redacted-secret]");
    expect(artifactText).not.toContain('"api_key":"example"');
    expect(String(artifactJson.scanners?.virustotal?.raw?.summary)).toContain("[redacted-url]");
    expect(artifactText).not.toContain("signed.example.invalid");
    expect(artifactJson.scanners?.skillspector?.raw?.details).toContain(artifactLongText);

    const skillspectorCopiedPath = join(
      jobDir,
      "clawscan-scanner-outputs",
      "clawscan-artifact",
      "scanner-results",
      "skillspector.json",
    );
    const virustotalCopiedPath = join(
      jobDir,
      "clawscan-scanner-outputs",
      "clawscan-artifact",
      "scanner-results",
      "virustotal.log",
    );
    const skillspectorCopiedText = await readFile(skillspectorCopiedPath, "utf8");
    const skillspectorCopiedJson = JSON.parse(skillspectorCopiedText) as {
      api_key?: string;
      evidence?: string;
      signedUrl?: string;
    };
    const virustotalCopiedText = await readFile(virustotalCopiedPath, "utf8");
    expect(skillspectorCopiedJson.evidence).toContain("SCANNER-END");
    expect(skillspectorCopiedJson.evidence).toContain(scannerLongText);
    expect(skillspectorCopiedText).not.toContain('"api_key":"example"');
    expect(skillspectorCopiedJson.api_key).toBe("[redacted-secret]");
    expect(String(skillspectorCopiedJson.signedUrl)).toContain("[redacted-url]");
    expect(skillspectorCopiedText).not.toContain("signed.example.invalid");
    expect(skillspectorCopiedText).not.toContain("...[truncated ");
    expect(virustotalCopiedText).toContain("SCANNER-END");
    expect(virustotalCopiedText).toContain(scannerLongText);
    expect(virustotalCopiedText).not.toContain("Bearer placeholder");
    expect(virustotalCopiedText).toContain("[redacted-secret]");
    expect(virustotalCopiedText).toContain("[redacted-url]");
    expect(virustotalCopiedText).not.toContain("signed.example.invalid");

    const diagnostic = JSON.parse(await readFile(join(jobDir, "diagnostic.json"), "utf8"));
    expect(diagnostic.clawscanResult.scannerOutputFiles).toEqual([
      {
        diagnosticPath:
          "clawscan-scanner-outputs/clawscan-artifact/scanner-results/skillspector.json",
        outputPath: "clawscan-artifact/scanner-results/skillspector.json",
        scanner: "skillspector",
        status: "copied",
      },
      {
        diagnosticPath: "clawscan-scanner-outputs/clawscan-artifact/scanner-results/virustotal.log",
        outputPath: "clawscan-artifact/scanner-results/virustotal.log",
        scanner: "virustotal",
        status: "copied",
      },
    ]);
  });

  it("writes bounded Endor failure diagnostics with secrets redacted", async () => {
    const diagnosticsRoot = await tempDirs.create();
    await writeJobDiagnostic({
      completedAt: 2000,
      diagnosticsRoot,
      endor: {
        args: ["docker", "run", "--rm", "--env", "ENDOR_TOKEN", "clawhub-endor-scan"],
        error: "Endor scan timed out; see redacted stdout/stderr diagnostics",
        exitCode: null,
        stderr: `ENDOR_TOKEN=fixture-token\ndependency resolution failed ${"x".repeat(21_000)}\n`,
        stdout: "",
        timedOut: true,
      },
      job: {
        job: {
          _id: "job-endor-failure-evidence",
          hasMaliciousSignal: false,
          leaseToken: "placeholder",
          source: "publish",
          targetKind: "packageRelease",
        },
        target: {},
      },
      startedAt: 1000,
      status: "completed",
    });

    const jobDir = join(diagnosticsRoot, "job-endor-failure-evidence");
    const stderr = await readFile(join(jobDir, "endor.stderr.redacted.log"), "utf8");
    const diagnostic = JSON.parse(await readFile(join(jobDir, "diagnostic.json"), "utf8"));
    expect(stderr).toContain("ENDOR_TOKEN=[redacted-secret]");
    expect(stderr).toContain("...[truncated ");
    expect(stderr).not.toContain("fixture-token");
    expect(diagnostic.endorResult).toEqual({
      args: ["docker", "run", "--rm", "--env", "ENDOR_TOKEN", "clawhub-endor-scan"],
      error: "Endor scan timed out; see redacted stdout/stderr diagnostics",
      exitCode: null,
      stderrPath: "endor.stderr.redacted.log",
      stdoutPath: "endor.stdout.redacted.log",
      timedOut: true,
    });
  });
});
