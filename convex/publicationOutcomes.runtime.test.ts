/// <reference types="vite/client" />
/* @vitest-environment edge-runtime */
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

// 2026-12-01T00:10:00Z: just after the December onset hour began.
const DEC_1_0010 = Date.UTC(2026, 11, 1, 0, 10);
const PROVENANCE_ERROR =
  "ClawScan failed before returning a verdict: ClawScan scanner skillspector did not complete with execution provenance";
// Raw worker text that must never reach the rollup or the logs.
const RAW_MARKERS = ["octopus-private-slug", "/tmp/worker-7/evil_payload.pyc", "sk-live-zzz"];
const UNRECOGNIZED_ERROR = `Brand-new scanner explosion for octopus-private-slug at /tmp/worker-7/evil_payload.pyc (token sk-live-zzz)`;

type T = ReturnType<typeof convexTest>;

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function seedPendingPackageAttempt(t: T, label: string, userId?: Id<"users">) {
  return await t.run(async (ctx) => {
    const ownerId = userId ?? (await ctx.db.insert("users", { handle: `${label}-owner` }));
    const attemptId = await ctx.db.insert("publishAttempts", {
      kind: "package",
      status: "pending_checks",
      userId: ownerId,
      ownerUserId: ownerId,
      slug: label,
      displayName: label,
      version: "1.0.0",
      idempotencyKey: label,
      artifactFingerprint: `${label}-fingerprint`,
      files: [],
      checks: { trufflehog: { status: "pending" }, clawscan: { status: "pending" } },
      createdAt: Date.now(),
      updatedAt: Date.now(),
      expiresAt: Date.now() + 86_400_000,
    });
    return { attemptId, userId: ownerId, fingerprint: `${label}-fingerprint` };
  });
}

async function armClaim(t: T, attemptId: Id<"publishAttempts">) {
  // Stand-in for the worker claim; claims are not terminal and are not counted.
  await t.run((ctx) =>
    ctx.db.patch(attemptId, { checkClaimId: "claim", checkClaimExpiresAt: Date.now() + 60_000 }),
  );
}

async function completeChecks(
  t: T,
  attempt: { attemptId: Id<"publishAttempts">; fingerprint: string },
  clawscan: { status: "clean" | "blocked" | "failed"; summary?: string },
) {
  await armClaim(t, attempt.attemptId);
  return await t.mutation(internal.publishAttempts.completePendingPublishAttemptChecksInternal, {
    attemptId: attempt.attemptId,
    claimId: "claim",
    artifactFingerprint: attempt.fingerprint,
    trufflehog: { status: "clean" },
    clawscan,
  });
}

async function failToTerminal(
  t: T,
  attempt: { attemptId: Id<"publishAttempts">; fingerprint: string },
  summary: string,
) {
  for (let i = 0; i < 3; i++) await completeChecks(t, attempt, { status: "failed", summary });
}

function rollups(t: T) {
  return t.run((ctx) => ctx.db.query("publicationOutcomeRollups").collect());
}

describe("terminal publication outcome rollup", () => {
  it("counts a terminal scanner failure once, not once per automatic retry", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(DEC_1_0010);
    const t = convexTest(schema, modules);
    const attempt = await seedPendingPackageAttempt(t, "retry-once");

    await completeChecks(t, attempt, { status: "failed", summary: PROVENANCE_ERROR });
    await completeChecks(t, attempt, { status: "failed", summary: PROVENANCE_ERROR });
    expect(await rollups(t)).toEqual([]);

    await completeChecks(t, attempt, { status: "failed", summary: PROVENANCE_ERROR });
    expect(await rollups(t)).toEqual([
      expect.objectContaining({
        hourStart: Date.UTC(2026, 11, 1, 0),
        kind: "package",
        outcome: "failed",
        outcomeClass: "skillspector_provenance",
        attempts: 1,
        repeatOutcomes: 0,
      }),
    ]);
  });

  it("counts blocked, failed and finalized outcomes separately", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(DEC_1_0010);
    const t = convexTest(schema, modules);
    const blocked = await seedPendingPackageAttempt(t, "blocked");
    await completeChecks(t, blocked, { status: "blocked", summary: "ClawScan blocked it." });
    const failed = await seedPendingPackageAttempt(t, "failed");
    await failToTerminal(t, failed, "clawscan timed out");
    const finalizing = await seedFinalizingSkill(t, "finalized");
    await t.mutation(internal.publishAttempts.recordSkillPublishAttemptFinalizedInternal, {
      attemptId: finalizing.attemptId,
      claimId: "finalizer",
      result: finalizing.result,
    });

    const rows = await rollups(t);
    expect(
      rows
        .map(({ kind, outcome, outcomeClass, attempts, repeatOutcomes }) => ({
          kind,
          outcome,
          outcomeClass,
          attempts,
          repeatOutcomes,
        }))
        .sort((a, b) => a.outcome.localeCompare(b.outcome)),
    ).toEqual([
      {
        kind: "package",
        outcome: "blocked",
        outcomeClass: "policy_blocked",
        attempts: 1,
        repeatOutcomes: 0,
      },
      {
        kind: "package",
        outcome: "failed",
        outcomeClass: "clawscan_timeout",
        attempts: 1,
        repeatOutcomes: 0,
      },
      {
        kind: "skill",
        outcome: "finalized",
        outcomeClass: "published",
        attempts: 1,
        repeatOutcomes: 0,
      },
    ]);
  });

  it("records an operator retry that fails again or finalizes as a repeat, not a new upload", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(DEC_1_0010);
    const t = convexTest(schema, modules);
    const attempt = await seedPendingSkillWithStagedVersion(t);
    await failToTerminal(t, attempt, PROVENANCE_ERROR);

    // The real operator retry keeps failedAt and the cumulative count.
    await retry(t, attempt.attemptId, attempt.fingerprint);
    await completeChecks(t, attempt, { status: "failed", summary: PROVENANCE_ERROR });
    expect(
      (await rollups(t)).map(({ outcome, outcomeClass, attempts, repeatOutcomes }) => ({
        outcome,
        outcomeClass,
        attempts,
        repeatOutcomes,
      })),
    ).toEqual([
      {
        outcome: "failed",
        outcomeClass: "skillspector_provenance",
        attempts: 1,
        repeatOutcomes: 1,
      },
    ]);

    // A second retry whose checks pass and whose finalization lands.
    await retry(t, attempt.attemptId, attempt.fingerprint);
    const result = await publishStagedVersionForFinalization(t, attempt);
    await t.mutation(internal.publishAttempts.recordSkillPublishAttemptFinalizedInternal, {
      attemptId: attempt.attemptId,
      claimId: "finalizer",
      result,
    });
    const finalized = (await rollups(t)).find((row) => row.outcome === "finalized");
    expect(finalized).toMatchObject({ attempts: 0, repeatOutcomes: 1, publisherKeys: [] });
  });

  it("maps unrecognized failures to unknown, alerts once and never stores or logs raw text", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(DEC_1_0010);
    const t = convexTest(schema, modules);
    const first = await seedPendingPackageAttempt(t, "unknown-a");
    const second = await seedPendingPackageAttempt(t, "unknown-b", first.userId);
    const third = await seedPendingPackageAttempt(t, "unknown-c");
    for (const attempt of [first, second, third]) {
      await failToTerminal(t, attempt, UNRECOGNIZED_ERROR);
    }

    const rows = await rollups(t);
    expect(rows).toEqual([
      expect.objectContaining({ outcome: "failed", outcomeClass: "unknown", attempts: 3 }),
    ]);
    expect(rows[0]?.publisherKeys).toHaveLength(2);

    const logged: string[] = [];
    vi.spyOn(console, "log").mockImplementation((line: string) => void logged.push(line));
    vi.spyOn(console, "error").mockImplementation((line: string) => void logged.push(line));
    await t.action(internal.prepublicationObservability.logPrePublicationQueueHealthInternal, {});
    vi.setSystemTime(DEC_1_0010 + 5 * 60_000);
    await t.action(internal.prepublicationObservability.logPrePublicationQueueHealthInternal, {});

    const events = logged.map((line) => JSON.parse(line) as Record<string, unknown>);
    const alerts = events.filter((event) => event.event === "publication_outcome.alert");
    expect(alerts).toEqual([
      expect.objectContaining({
        rule: "burst",
        outcomeClass: "unknown",
        attempts: 3,
        distinctPublishers: 2,
        windowStart: Date.UTC(2026, 11, 1, 0),
      }),
    ]);
    const snapshots = events.filter((event) => event.event === "prepublication_queue.snapshot");
    expect(snapshots).toHaveLength(2);
    expect(snapshots[0]).toMatchObject({
      terminalOutcomes: { lastHour: { failed: 3, failedByClass: { unknown: 3 } } },
    });

    const stored = JSON.stringify(
      await t.run(async (ctx) => [
        await ctx.db.query("publicationOutcomeRollups").collect(),
        await ctx.db.query("publicationOutcomeAlerts").collect(),
      ]),
    );
    for (const marker of RAW_MARKERS) {
      expect(stored).not.toContain(marker);
      expect(logged.join("\n")).not.toContain(marker);
    }
    // Publisher keys stay in the database; the logs carry only a count.
    for (const key of rows[0]?.publisherKeys ?? []) expect(logged.join("\n")).not.toContain(key);
  });
});

async function retry(t: T, attemptId: Id<"publishAttempts">, fingerprint: string) {
  const attempt = await t.run((ctx) => ctx.db.get(attemptId));
  const result = await t.mutation(internal.maintenance.retryFailedPublishAttemptChecksInternal, {
    attemptId,
    expectedArtifactFingerprint: fingerprint,
    expectedUpdatedAt: attempt!.updatedAt,
    reason: "Retry after verified validator repair",
    dryRun: false,
  });
  expect(result).toMatchObject({ requeued: true });
}

async function seedPendingSkillWithStagedVersion(t: T) {
  return await t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", { handle: "retry-owner" });
    const skillId = await ctx.db.insert("skills", {
      slug: "retry-fixture",
      displayName: "Retry fixture",
      ownerUserId: userId,
      moderationStatus: "hidden",
      moderationReason: "pending.publication",
      tags: {},
      stats: { downloads: 0, stars: 0, comments: 0, versions: 0 },
      createdAt: 1,
      updatedAt: 1,
    });
    const versionId = await ctx.db.insert("skillVersions", {
      skillId,
      version: "1.0.0",
      publicationStatus: "pending",
      fingerprint: "retry-fingerprint",
      changelog: "",
      files: [],
      parsed: { frontmatter: {} },
      createdBy: userId,
      createdAt: 1,
    });
    const attemptId = await ctx.db.insert("publishAttempts", {
      kind: "skill",
      status: "pending_checks",
      userId,
      ownerUserId: userId,
      skillId,
      skillVersionId: versionId,
      slug: "retry-fixture",
      displayName: "Retry fixture",
      version: "1.0.0",
      idempotencyKey: "retry-fixture",
      artifactFingerprint: "retry-fingerprint",
      files: [],
      followup: {},
      checks: { trufflehog: { status: "pending" }, clawscan: { status: "pending" } },
      createdAt: Date.now(),
      updatedAt: Date.now(),
      expiresAt: Date.now() + 86_400_000,
    });
    return { attemptId, userId, skillId, versionId, fingerprint: "retry-fingerprint" };
  });
}

// Moves a retried attempt through passing checks to an active finalization
// claim, as the worker would, and makes its staged version public.
async function publishStagedVersionForFinalization(
  t: T,
  attempt: Awaited<ReturnType<typeof seedPendingSkillWithStagedVersion>>,
) {
  return await t.run(async (ctx) => {
    await ctx.db.patch(attempt.versionId, { publicationStatus: "published" });
    await ctx.db.patch(attempt.skillId, {
      latestVersionId: attempt.versionId,
      tags: { latest: attempt.versionId },
    });
    const embeddingId = await ctx.db.insert("skillEmbeddings", {
      skillId: attempt.skillId,
      versionId: attempt.versionId,
      embedding: [0.1],
      ownerId: attempt.userId,
      isLatest: true,
      isApproved: true,
      visibility: "public",
      updatedAt: 1,
    });
    await ctx.db.patch(attempt.attemptId, {
      status: "finalizing",
      checks: { trufflehog: { status: "clean" }, clawscan: { status: "clean" } },
      finalizationClaimId: "finalizer",
      finalizationClaimExpiresAt: Date.now() + 60_000,
    });
    return { skillId: attempt.skillId, versionId: attempt.versionId, embeddingId };
  });
}

async function seedFinalizingSkill(t: T, label: string) {
  return await t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", {});
    const skillId = await ctx.db.insert("skills", {
      slug: label,
      displayName: label,
      ownerUserId: userId,
      tags: {},
      stats: { comments: 0, downloads: 0, stars: 0, versions: 1 },
      createdAt: 1,
      updatedAt: 1,
    });
    const versionId = await ctx.db.insert("skillVersions", {
      skillId,
      version: "1.0.0",
      publicationStatus: "published",
      fingerprint: `${label}-fingerprint`,
      changelog: "",
      files: [],
      parsed: { frontmatter: {} },
      createdBy: userId,
      createdAt: 1,
    });
    const embeddingId = await ctx.db.insert("skillEmbeddings", {
      skillId,
      versionId,
      embedding: [0.1],
      ownerId: userId,
      isLatest: true,
      isApproved: true,
      visibility: "public",
      updatedAt: 1,
    });
    await ctx.db.patch(skillId, { latestVersionId: versionId, tags: { latest: versionId } });
    const attemptId = await ctx.db.insert("publishAttempts", {
      kind: "skill",
      status: "finalizing",
      userId,
      skillId,
      skillVersionId: versionId,
      slug: label,
      displayName: label,
      version: "1.0.0",
      idempotencyKey: label,
      artifactFingerprint: `${label}-fingerprint`,
      files: [],
      followup: {},
      checks: { trufflehog: { status: "clean" }, clawscan: { status: "clean" } },
      finalizationClaimId: "finalizer",
      finalizationClaimExpiresAt: Date.now() + 60_000,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      expiresAt: Date.now() + 86_400_000,
    });
    return { attemptId, result: { skillId, versionId, embeddingId } };
  });
}
