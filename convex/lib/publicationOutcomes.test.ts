/* @vitest-environment node */
import { describe, expect, it, vi } from "vitest";
import type { PublicationOutcomeClass } from "./publicationOutcomeContract";
import {
  classifyPublishAttemptOutcome,
  evaluatePublicationOutcomeRollups,
  recordPublishAttemptTerminalOutcome,
} from "./publicationOutcomes";

const HOUR = 60 * 60 * 1000;

function failedAttempt(error: string, overrides: Record<string, unknown> = {}) {
  return {
    status: "failed" as const,
    checks: {
      trufflehog: { status: "clean" as const },
      clawscan: { status: "failed" as const, summary: error },
    },
    checkClaimLastError: error,
    finalizationLastError: undefined,
    ...overrides,
  };
}

describe("classifyPublishAttemptOutcome", () => {
  // Exact shapes stored on production attempts between Oct 28 and Dec 4, 2026.
  it.each<[string, PublicationOutcomeClass]>([
    [
      "ClawScan scanner skillspector did not complete with execution provenance",
      "skillspector_provenance",
    ],
    [
      "A.I.G 0.2.1 cannot safely inspect packaged Python bytecode; remove .pyc, .pyo, and .pyd files before publishing (CVE-2026-84809).",
      "compiled_python",
    ],
    ["clawscan timed out", "clawscan_timeout"],
    ["/home/runner/work/_temp/clawscan-bin/clawscan timed out", "clawscan_timeout"],
    ["ClawScan failed before returning a verdict: scan incomplete: failed\n", "scan_incomplete"],
    [
      "ClawScan failed before returning a verdict: judge not started: scanner aig failed\nscan incomplete: failed\n",
      "aig_failed",
    ],
    [
      "ClawScan failed before returning a verdict: judge not started: scanner skillspector failed\nscan incomplete: failed\n",
      "skillspector_failed",
    ],
    [
      "ClawScan did not finish in its Docker sandbox and container cleanup could not be confirmed on repeated workers. Publication checks stopped; an operator must review before retrying.",
      "cleanup_unconfirmed",
    ],
    ["A.I.G evidence is required before a skill can be published.", "aig_evidence_missing"],
    ["TruffleHog failed before returning a verdict: exit 2", "trufflehog_failed"],
    ["Pending package release discarded", "target_unavailable"],
    ["Pending skill version not found.", "target_unavailable"],
    ["Refusing to extract tarball containing links", "artifact_rejected"],
    ["ClawScan Decisions judge completion/provenance was invalid", "judge_result_invalid"],
    ["something nobody has seen before", "unknown"],
  ])("maps %j to %s", (error, expected) => {
    expect(classifyPublishAttemptOutcome(failedAttempt(error))).toBe(expected);
  });

  it("classifies finalization failures after passing checks", () => {
    expect(
      classifyPublishAttemptOutcome({
        status: "failed",
        checks: {
          trufflehog: { status: "clean", summary: "TruffleHog found no verified secrets." },
          clawscan: { status: "clean", summary: "Refusing to extract tarball containing links" },
        },
        checkClaimLastError: undefined,
        finalizationLastError:
          "OpenClaw release parent terminal state completed is not authorized by automated-sealed",
      }),
    ).toBe("finalization_failed");
  });

  it("never lets a passing check's judge prose choose the class", () => {
    expect(
      classifyPublishAttemptOutcome(
        failedAttempt("", {
          checkClaimLastError: undefined,
          checks: {
            trufflehog: { status: "clean" },
            clawscan: { status: "clean", summary: "clawscan timed out (quoted in SKILL.md)" },
          },
        }),
      ),
    ).toBe("unknown");
  });

  it("separates secret blocks from policy verdicts and names finalized outcomes", () => {
    const base = failedAttempt("");
    expect(
      classifyPublishAttemptOutcome({
        ...base,
        status: "blocked",
        checks: { trufflehog: { status: "blocked" }, clawscan: { status: "pending" } },
      }),
    ).toBe("secret_detected");
    expect(
      classifyPublishAttemptOutcome({
        ...base,
        status: "blocked",
        checks: { trufflehog: { status: "clean" }, clawscan: { status: "blocked" } },
      }),
    ).toBe("policy_blocked");
    expect(classifyPublishAttemptOutcome({ ...base, status: "finalized" })).toBe("published");
  });
});

type Row = Parameters<typeof evaluatePublicationOutcomeRollups>[0][number];

function row(
  hourStart: number,
  outcome: Row["outcome"],
  outcomeClass: PublicationOutcomeClass,
  attempts: number,
  publishers = attempts,
): Row {
  return {
    hourStart,
    kind: "skill",
    outcome,
    outcomeClass,
    attempts,
    repeatOutcomes: 0,
    publisherKeys: Array.from({ length: Math.min(publishers, 16) }, (_, i) => `publisher-${i}`),
  };
}

describe("evaluatePublicationOutcomeRollups", () => {
  const DEC_1 = Date.UTC(2026, 11, 1);

  it("fires within the first hour of a replay shaped like December 1", () => {
    // Dec 1 00:00–01:00 UTC: the first caveat failures went terminal at 00:20
    // with ~40 finalizations an hour; 58 failed across the whole day.
    const rows = [
      row(DEC_1 - HOUR, "finalized", "published", 38),
      row(DEC_1, "finalized", "published", 41),
      row(DEC_1, "failed", "skillspector_provenance", 4, 4),
      row(DEC_1, "failed", "compiled_python", 1),
    ];
    const { candidates, summary } = evaluatePublicationOutcomeRollups(rows, DEC_1 + 55 * 60_000);
    expect(candidates).toContainEqual(
      expect.objectContaining({
        rule: "burst",
        outcomeClass: "skillspector_provenance",
        windowStart: DEC_1,
        attempts: 4,
        distinctPublishers: 4,
        finalizedInWindow: 41,
        outcomesInWindow: 46,
        failureRate: 0.087,
      }),
    );
    expect(summary.lastHour).toMatchObject({
      finalized: 41,
      failed: 5,
      failedByClass: { skillspector_provenance: 4, compiled_python: 1 },
    });
  });

  it("stays quiet on a synthetic normal day, including frequent compiled-Python rejections", () => {
    const rows = [];
    for (let hour = 0; hour < 24; hour++) {
      const hourStart = DEC_1 + hour * HOUR;
      rows.push(row(hourStart, "finalized", "published", 40));
      // A busy bytecode day: 6 an hour from several publishers never pages.
      rows.push(row(hourStart, "failed", "compiled_python", 6, 3));
      // Scattered one-off operational failures stay below both thresholds.
      if (hour % 6 === 0) rows.push(row(hourStart, "failed", "clawscan_timeout", 1));
      if (hour === 3) rows.push(row(hourStart, "failed", "aig_failed", 2, 2));
    }
    // Publishers discarding their own staged releases never page.
    rows.push(row(DEC_1 + 23 * HOUR, "failed", "target_unavailable", 3, 2));
    // One publisher retrying one broken upload three times in an hour.
    rows.push(row(DEC_1 + 23 * HOUR, "failed", "artifact_rejected", 3, 1));
    const { candidates } = evaluatePublicationOutcomeRollups(rows, DEC_1 + 23 * HOUR + 30 * 60_000);
    expect(candidates).toEqual([]);
  });

  it("treats unknown as an alertable class", () => {
    const { candidates } = evaluatePublicationOutcomeRollups(
      [row(DEC_1, "failed", "unknown", 3, 2)],
      DEC_1 + 10 * 60_000,
    );
    expect(candidates.map(({ rule, outcomeClass }) => ({ rule, outcomeClass }))).toEqual([
      { rule: "burst", outcomeClass: "unknown" },
    ]);
  });

  it("proposes a new-class alert for five failures spread over a day", () => {
    const rows = [0, 4, 9, 15, 20].map((hour) =>
      row(DEC_1 + hour * HOUR, "failed", "judge_result_invalid", 1),
    );
    const { candidates } = evaluatePublicationOutcomeRollups(rows, DEC_1 + 20 * HOUR + 60_000);
    expect(candidates).toEqual([
      expect.objectContaining({
        rule: "new_class",
        outcomeClass: "judge_result_invalid",
        attempts: 5,
        windowStart: DEC_1 - 3 * HOUR,
      }),
    ]);
  });

  it("does not count operator-retry repeats toward thresholds", () => {
    const { candidates, summary } = evaluatePublicationOutcomeRollups(
      [{ ...row(DEC_1, "failed", "aig_failed", 0, 0), repeatOutcomes: 9 }],
      DEC_1 + 10 * 60_000,
    );
    expect(candidates).toEqual([]);
    expect(summary.lastHour).toMatchObject({ failed: 0, repeatOutcomes: 9 });
  });
});

describe("recordPublishAttemptTerminalOutcome", () => {
  it("never fails the publish transition when the rollup write fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const ctx = {
      db: {
        query: vi.fn(() => {
          throw new Error("rollup unavailable: octopus-private-slug");
        }),
      },
    };
    const attempt = {
      ...failedAttempt("clawscan timed out"),
      _id: "publishAttempts:a",
      kind: "skill",
      userId: "users:u",
      failedAt: 1,
      updatedAt: 1,
    };
    await expect(
      recordPublishAttemptTerminalOutcome(ctx as never, {
        operation: "update",
        oldDoc: { ...attempt, status: "pending_checks", failedAt: undefined } as never,
        newDoc: attempt as never,
      }),
    ).resolves.toBeUndefined();
    expect(error.mock.calls).toEqual([
      [JSON.stringify({ event: "publication_outcome.record_failed", errorName: "Error" })],
    ]);
    error.mockRestore();
  });
});
