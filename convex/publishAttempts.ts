import { streamQuery } from "convex-helpers/server/pagination";
import { ConvexError, type Infer, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { action, internalAction, internalMutation, internalQuery } from "./functions";
import { reusableAigAnalysis } from "./lib/aigAnalysis";
import { storedFilesValidator } from "./lib/fileValidators";
import { sha256Hex } from "./lib/hash";
import { isPendingSkillFinalizationBlocked } from "./lib/moderation";
import { getPackageByNormalizedName } from "./lib/packageCatalogRead";
import { manualPackageRecovery } from "./lib/packagePublishRecovery";
import { resolvePackageReleaseFamily } from "./lib/packageReleaseFamily";
import { sdkUsageReportStorageId } from "./lib/packageSdkUsageStorage";
import { assertPluginScanEvidence } from "./lib/pluginScanRouting";
import { bindExpiredFinalizationRecovery } from "./lib/publishAttemptOperationalRecovery";
import { failedPublishAttemptPatch, PUBLISH_ATTEMPT_STATUSES } from "./lib/publishAttemptState";
import { assertScannerSource } from "./lib/scannerSource";
import {
  aigAnalysisValidator,
  skillSpectorAnalysisValidator,
} from "./lib/securityAnalysisValidators";
import { publicationCheckLeaseMs } from "./lib/securityWorkerBudgets";
import { isPublishedSkillVersion } from "./lib/skillFileAccess";
import { finalizeSkillPublishAttempt } from "./lib/skillPublish";
import { requestPublishAttemptDispatch } from "./publishAttemptDispatch";
import schema, { llmAnalysisValidator } from "./schema";

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const CHECK_RETRY_BACKOFF_MS = 5 * 60 * 1000;
const CLAIM_STORAGE_URL_CONCURRENCY = 8;
const MAX_CONSECUTIVE_SCANNER_FAILURES = 3;
const SECURITY_SCAN_ENQUEUE_BACKUP_DELAY_MS = 15_000;
const FINALIZATION_CLAIM_LEASE_MS = 10 * 60 * 1000;
const MISSING_AIG_EVIDENCE_ERROR = "A.I.G evidence is required before a skill can be published.";
const ACTIVE_CLAIM_OUTCOME = { outcome: "active_claim" as const };

const publishResultValidator = v.object({
  skillId: v.id("skills"),
  versionId: v.id("skillVersions"),
  embeddingId: v.optional(v.id("skillEmbeddings")),
  status: v.optional(v.union(v.literal("pending"), v.literal("published"))),
  slug: v.optional(v.string()),
  version: v.optional(v.string()),
  publicationStatus: v.optional(v.union(v.literal("pending"), v.literal("published"))),
  attemptId: v.optional(v.id("publishAttempts")),
});

const packagePublishResultValidator = v.object({
  ok: v.boolean(),
  packageId: v.id("packages"),
  releaseId: v.id("packageReleases"),
});

const workerCheckResultValidator = v.object({
  status: v.union(v.literal("clean"), v.literal("blocked"), v.literal("failed")),
  summary: v.optional(v.string()),
  redactedFindings: v.optional(v.array(v.string())),
});

const workerLlmAnalysisValidator = llmAnalysisValidator;

// A ClawScan failure that is a property of the upload and the pinned limits
// (for example evidence over the judge's input limit). Retrying the same bytes
// cannot succeed, so the attempt fails once instead of spending retries.
const nonRetryableClawScanFailureValidator = v.object({
  nonRetryable: v.literal(true),
  code: v.union(
    v.literal("input_too_large"),
    v.literal("staged_evidence_too_large"),
    v.literal("staged_setup_failed"),
    v.literal("staged_synthesis_too_large"),
    v.literal("staged_delivery_not_allowed"),
  ),
});

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function withoutUndefined<T extends Record<string, unknown>>(value: T) {
  return Object.fromEntries(
    Object.entries(value).filter(([, entryValue]) => entryValue !== undefined),
  ) as Partial<T>;
}

function withClawscanAnalysis(
  insertArgs: unknown,
  clawscanAnalysis: unknown,
  skillSpectorAnalysis: unknown,
) {
  if (!clawscanAnalysis && !skillSpectorAnalysis) return insertArgs;
  return {
    ...asRecord(insertArgs),
    ...(clawscanAnalysis ? { llmAnalysis: clawscanAnalysis } : {}),
    ...(skillSpectorAnalysis ? { skillSpectorAnalysis } : {}),
  };
}

function withAigAnalysis(insertArgs: unknown, aigAnalysis: unknown) {
  if (!aigAnalysis) return insertArgs;
  return {
    ...asRecord(insertArgs),
    aigAnalysis,
  };
}

function reusableClawscanAnalysis(value: unknown) {
  const analysis = asRecord(value);
  const status = typeof analysis.status === "string" ? analysis.status.trim().toLowerCase() : "";
  const verdict = typeof analysis.verdict === "string" ? analysis.verdict.trim().toLowerCase() : "";
  const completed = new Set(["benign", "clean", "suspicious", "malicious"]);
  if (typeof analysis.checkedAt !== "number") return undefined;
  if (!completed.has(status) && !completed.has(verdict)) return undefined;
  return value;
}

async function resolveSkillAigAnalysis(
  ctx: Pick<MutationCtx, "db">,
  attempt: Doc<"publishAttempts">,
) {
  if (!attempt.skillVersionId) return undefined;

  // Retained evidence is reusable only when the staged version is still the exact scanned artifact.
  const version = await ctx.db.get(attempt.skillVersionId);
  if (version?.fingerprint !== attempt.artifactFingerprint) return undefined;
  return reusableAigAnalysis(version.aigAnalysis);
}

function scannerFailureSummary(args: {
  trufflehog: { status: string; summary?: string };
  clawscan: { status: string; summary?: string };
}) {
  if (args.trufflehog.status === "failed" && args.trufflehog.summary) {
    return args.trufflehog.summary;
  }
  if (args.clawscan.status === "failed" && args.clawscan.summary) {
    return args.clawscan.summary;
  }
  return "Pre-publication scanner failed before returning a verdict.";
}

function previousScannerFailureCount(attempt: Doc<"publishAttempts">) {
  if (attempt.checkFailureCount !== undefined) return attempt.checkFailureCount;
  return attempt.checks.trufflehog.status === "failed" ||
    attempt.checks.clawscan.status === "failed"
    ? 1
    : 0;
}

function isTerminalFinalizationConflict(error: string | undefined) {
  return (
    typeof error === "string" &&
    (/Version .+ already exists\. Increment the version number and try again\./.test(error) ||
      error.includes("Slug is used by multiple publishers. Use an owner-qualified skill URL.") ||
      error.includes("Slug redirects to an existing skill. Choose a different slug.") ||
      error.includes("Upstream skill not found") ||
      error.includes("Pending skill version not found.") ||
      error.includes("Pending package release not found") ||
      error.includes("Staged OpenClaw publish authorization token is missing") ||
      error.includes("Staged OpenClaw publish authorization no longer matches the release") ||
      error.includes(
        "Trusted publish authorization no longer matches the current trusted publisher",
      ) ||
      error.includes("OpenClaw release parent terminal state") ||
      error.includes("Recovered package publication authorization"))
  );
}

function releaseFinalizationClaimPatch(error: string | undefined, now: number) {
  if (!isTerminalFinalizationConflict(error)) {
    return {
      status: "ready_to_finalize" as const,
      // A finalization-only worker also holds a check lease. The callers verify
      // the current finalization claim before releasing either reservation.
      checkClaimId: undefined,
      checkClaimedAt: undefined,
      checkClaimExpiresAt: undefined,
      finalizationClaimId: undefined,
      finalizationClaimedAt: undefined,
      finalizationClaimExpiresAt: undefined,
      finalizationLastError: error,
      updatedAt: now,
    };
  }
  return failedPublishAttemptPatch("finalizing", error, now);
}

async function unavailableStagedTargetError(
  ctx: Pick<MutationCtx, "db">,
  attempt: Doc<"publishAttempts">,
) {
  if (attempt.kind === "skill" && attempt.skillVersionId) {
    const version = await ctx.db.get(attempt.skillVersionId);
    if (!version || version.softDeletedAt) return "Pending skill version not found.";
  }
  if (attempt.kind === "package" && attempt.packageReleaseId) {
    const release = await ctx.db.get(attempt.packageReleaseId);
    if (!release || release.softDeletedAt) return "Pending package release not found";
  }
  return null;
}

async function terminalizeUnavailableStagedTarget(
  ctx: Pick<MutationCtx, "db">,
  attempt: Doc<"publishAttempts">,
  now: number,
) {
  const error = await unavailableStagedTargetError(ctx, attempt);
  if (!error) return false;
  await ctx.db.patch(attempt._id, failedPublishAttemptPatch(attempt.status, error, now));
  return true;
}

// Moderation can block promotion of a target whose checks already passed. These
// are the same hold conditions publication enforces, mirrored here so discovery
// can skip a blocked attempt instead of selecting it. A hold is not terminal: it
// can be lifted, so the attempt must keep its ready_to_finalize status.
async function stagedTargetPromotionHeld(
  ctx: Pick<MutationCtx, "db">,
  attempt: Doc<"publishAttempts">,
) {
  if (attempt.kind === "skill" && attempt.skillId) {
    const skill = await ctx.db.get(attempt.skillId);
    return skill ? isPendingSkillFinalizationBlocked(skill) : false;
  }
  if (attempt.kind === "package" && attempt.packageReleaseId) {
    const release = await ctx.db.get(attempt.packageReleaseId);
    if (!release) return false;
    return (
      release.manualModeration?.state === "quarantined" ||
      release.manualModeration?.state === "revoked"
    );
  }
  return false;
}

export const createSkillPublishAttemptInternal = internalMutation({
  args: {
    userId: v.id("users"),
    ownerPublisherId: v.optional(v.id("publishers")),
    sourceOwnerPublisherId: v.optional(v.id("publishers")),
    skillId: v.id("skills"),
    skillVersionId: v.id("skillVersions"),
    createdNewParent: v.optional(v.boolean()),
    slug: v.string(),
    displayName: v.string(),
    version: v.string(),
    idempotencyKey: v.string(),
    artifactFingerprint: v.string(),
    files: storedFilesValidator,
    scanContext: v.optional(v.any()),
    followup: v.object({
      skipWebhook: v.optional(v.boolean()),
      ownerHandle: v.optional(v.string()),
    }),
  },
  handler: async (ctx, args) => {
    const existing = await findReusablePublishAttemptByIdempotencyKey(ctx, args.idempotencyKey);
    if (existing) {
      if (existing.status === "pending_checks") {
        await requestPublishAttemptDispatch(ctx, existing._id);
      }
      return {
        attemptId: existing._id,
        status: existing.status,
        result: existing.result,
      };
    }

    const now = Date.now();
    const attemptId = await ctx.db.insert("publishAttempts", {
      kind: "skill",
      status: "pending_checks",
      userId: args.userId,
      ownerPublisherId: args.ownerPublisherId,
      sourceOwnerPublisherId: args.sourceOwnerPublisherId,
      skillId: args.skillId,
      skillVersionId: args.skillVersionId,
      createdNewParent: args.createdNewParent,
      slug: args.slug,
      displayName: args.displayName,
      version: args.version,
      idempotencyKey: args.idempotencyKey,
      artifactFingerprint: args.artifactFingerprint,
      files: args.files,
      checks: {
        trufflehog: { status: "pending" },
        clawscan: { status: "pending" },
      },
      scanContext: args.scanContext,
      followup: args.followup,
      createdAt: now,
      updatedAt: now,
      expiresAt: now + THIRTY_DAYS_MS,
    });
    await requestPublishAttemptDispatch(ctx, attemptId);

    return { attemptId, status: "pending_checks" as const, result: undefined };
  },
});

async function findReusablePublishAttemptByIdempotencyKey(
  ctx: MutationCtx,
  idempotencyKey: string,
) {
  const attempts = await ctx.db
    .query("publishAttempts")
    .withIndex("by_idempotency_key", (q) => q.eq("idempotencyKey", idempotencyKey))
    .order("desc")
    .take(10);
  return attempts.find((attempt) => !isTerminalRetriableAttemptStatus(attempt.status)) ?? null;
}

function isTerminalRetriableAttemptStatus(status: string) {
  return status === "blocked" || status === "failed" || status === "expired";
}

async function isOrphanedPackagePublishAttempt(
  ctx: Pick<QueryCtx, "db">,
  attempt: Doc<"publishAttempts">,
) {
  if (attempt.kind !== "package" || !attempt.packageId || !attempt.packageReleaseId) {
    return false;
  }
  const [pkg, release] = await Promise.all([
    ctx.db.get(attempt.packageId),
    ctx.db.get(attempt.packageReleaseId),
  ]);
  return !pkg || !release;
}

export const findExistingPublishAttemptForArtifactInternal = internalQuery({
  args: {
    kind: v.union(v.literal("skill"), v.literal("package")),
    slug: v.string(),
    version: v.string(),
    userId: v.optional(v.id("users")),
    ownerUserId: v.optional(v.id("users")),
    ownerPublisherId: v.optional(v.id("publishers")),
    artifactFingerprint: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    for (const status of PUBLISH_ATTEMPT_STATUSES) {
      const attempts = await ctx.db
        .query("publishAttempts")
        .withIndex("by_kind_status_slug_version_created", (q) =>
          q
            .eq("kind", args.kind)
            .eq("status", status)
            .eq("slug", args.slug)
            .eq("version", args.version),
        )
        .order("desc")
        .take(25);
      for (const match of attempts) {
        let matchesLookup: boolean;
        if (args.kind === "package") {
          if (args.artifactFingerprint === undefined) {
            matchesLookup = true;
          } else if (match.artifactFingerprint !== args.artifactFingerprint) {
            matchesLookup = false;
          } else if (args.ownerPublisherId !== undefined) {
            matchesLookup =
              match.ownerPublisherId === args.ownerPublisherId &&
              match.userId === args.userId &&
              match.ownerUserId === args.ownerUserId;
          } else {
            matchesLookup =
              match.ownerPublisherId === undefined &&
              match.userId === args.userId &&
              match.ownerUserId === args.ownerUserId;
          }
        } else if (args.ownerPublisherId !== undefined) {
          matchesLookup = match.ownerPublisherId === args.ownerPublisherId;
        } else {
          matchesLookup = match.ownerPublisherId === undefined && match.userId === args.userId;
        }

        if (!matchesLookup) continue;
        // Hard deletion removes the package and release but intentionally retains audit attempts.
        // Those audit rows must not reserve the deleted package version forever.
        if (await isOrphanedPackagePublishAttempt(ctx, match)) continue;
        return {
          attemptId: match._id,
          status: match.status,
          kind: match.kind,
          slug: match.slug,
          version: match.version,
          reusable: !isTerminalRetriableAttemptStatus(match.status),
          packageId: match.packageId,
          releaseId: match.packageReleaseId,
          artifactFingerprint: match.artifactFingerprint,
          result: match.result,
          error: match.status === "failed" ? publishAttemptStatusError(match) : undefined,
          githubActionsRun: packageAttemptGitHubActionsRun(match),
        };
      }
    }
    return null;
  },
});

export const createPackagePublishAttemptInternal = internalMutation({
  args: {
    userId: v.id("users"),
    ownerUserId: v.id("users"),
    ownerPublisherId: v.optional(v.id("publishers")),
    packageId: v.id("packages"),
    packageReleaseId: v.id("packageReleases"),
    createdNewParent: v.optional(v.boolean()),
    name: v.string(),
    displayName: v.string(),
    version: v.string(),
    idempotencyKey: v.string(),
    artifactFingerprint: v.string(),
    files: storedFilesValidator,
    clawpackStorageId: v.optional(v.id("_storage")),
    scanContext: v.optional(v.any()),
    packageInsertArgs: v.optional(v.any()),
    packageFollowup: v.any(),
  },
  handler: async (ctx, args) => {
    const existing = await findReusablePublishAttemptByIdempotencyKey(ctx, args.idempotencyKey);
    if (existing) {
      const unusedInventoryId = sdkUsageReportStorageId(args.packageFollowup);
      if (
        unusedInventoryId &&
        unusedInventoryId !== sdkUsageReportStorageId(existing.packageFollowup)
      ) {
        await ctx.storage.delete(unusedInventoryId);
      }

      if (existing.status === "pending_checks") {
        await requestPublishAttemptDispatch(ctx, existing._id);
      }
      return {
        attemptId: existing._id,
        status: existing.status,
        result: existing.result,
      };
    }

    const release = await ctx.db.get(args.packageReleaseId);
    if (
      !release ||
      release.packageId !== args.packageId ||
      release.version !== args.version ||
      release.publicationStatus !== "pending" ||
      release.publishAttemptId !== undefined
    )
      throw new Error(
        "Pending package release is unavailable or already bound to a publish attempt",
      );
    const now = Date.now();
    const attemptId = await ctx.db.insert("publishAttempts", {
      kind: "package",
      status: "pending_checks",
      userId: args.userId,
      ownerUserId: args.ownerUserId,
      ownerPublisherId: args.ownerPublisherId,
      packageId: args.packageId,
      packageReleaseId: args.packageReleaseId,
      createdNewParent: args.createdNewParent,
      slug: args.name,
      displayName: args.displayName,
      version: args.version,
      idempotencyKey: args.idempotencyKey,
      artifactFingerprint: args.artifactFingerprint,
      files: args.files,
      checks: {
        trufflehog: { status: "pending" },
        clawscan: { status: "pending" },
      },
      clawpackStorageId: args.clawpackStorageId,
      scanContext: args.scanContext,
      packageInsertArgs: args.packageInsertArgs,
      packageFollowup: args.packageFollowup,
      createdAt: now,
      updatedAt: now,
      expiresAt: now + THIRTY_DAYS_MS,
    });
    // Bind the owning attempt before a scanner can fail or claim the release.
    await ctx.db.patch(release._id, { publishAttemptId: attemptId });
    await requestPublishAttemptDispatch(ctx, attemptId);

    return { attemptId, status: "pending_checks" as const, result: undefined };
  },
});

export const getPendingPublishAttemptDispatchTargetInternal = internalQuery({
  args: {
    attemptId: v.id("publishAttempts"),
  },
  handler: async (ctx, args) => {
    const attempt = await ctx.db.get(args.attemptId);
    if (!attempt || attempt.status !== "pending_checks") return null;
    return {
      attemptId: attempt._id,
      kind: attempt.kind,
      slug: attempt.slug,
      version: attempt.version,
    };
  },
});

export const getPackagePublishAttemptStatusInternal = internalQuery({
  args: {
    attemptId: v.string(),
  },
  handler: async (ctx, args) => {
    const attemptId = ctx.db.normalizeId("publishAttempts", args.attemptId);
    if (!attemptId) return null;
    const attempt = await ctx.db.get(attemptId);
    if (!attempt || attempt.kind !== "package" || !attempt.packageId || !attempt.packageReleaseId) {
      return null;
    }
    const release = await ctx.db.get(attempt.packageReleaseId);
    return {
      attemptId: attempt._id,
      userId: attempt.userId,
      packageId: attempt.packageId,
      releaseId: attempt.packageReleaseId,
      ...(release?.clawpackSha256 ? { artifactSha256: release.clawpackSha256 } : {}),
      name: attempt.slug,
      version: attempt.version,
      status: attempt.status,
      checks: {
        trufflehog: compactPublishAttemptCheck(attempt.checks.trufflehog),
        clawscan: compactPublishAttemptCheck(attempt.checks.clawscan),
      },
      error: publishAttemptStatusError(attempt),
    };
  },
});

function compactPublishAttemptCheck(check: {
  status: "pending" | "clean" | "blocked" | "failed";
  summary?: string;
}) {
  return {
    status: check.status,
    ...(check.summary ? { summary: check.summary } : {}),
  };
}

function packageAttemptGitHubActionsRun(attempt: Doc<"publishAttempts">) {
  const audit = (attempt.packageFollowup as { githubActionsAudit?: unknown } | undefined)
    ?.githubActionsAudit as
    | { repository?: unknown; runId?: unknown; runAttempt?: unknown }
    | undefined;
  return typeof audit?.runId === "string" && typeof audit.runAttempt === "string"
    ? {
        repository: typeof audit.repository === "string" ? audit.repository : undefined,
        runId: audit.runId,
        runAttempt: audit.runAttempt,
      }
    : undefined;
}

function publishAttemptStatusError(attempt: Doc<"publishAttempts">) {
  if (attempt.finalizationLastError) return attempt.finalizationLastError;
  if (attempt.checkClaimLastError) return attempt.checkClaimLastError;
  if (
    attempt.checks.trufflehog.status === "blocked" ||
    attempt.checks.trufflehog.status === "failed"
  )
    return attempt.checks.trufflehog.summary;
  if (attempt.checks.clawscan.status === "blocked" || attempt.checks.clawscan.status === "failed")
    return attempt.checks.clawscan.summary;
  return undefined;
}

function getSecretBlockedStorageIds(attempt: {
  files: Array<{ storageId: Id<"_storage"> }>;
  clawpackStorageId?: Id<"_storage">;
  packageInsertArgs?: unknown;
  packageFollowup?: unknown;
}) {
  const storageIds = new Set<Id<"_storage">>(attempt.files.map((file) => file.storageId));
  if (attempt.clawpackStorageId) storageIds.add(attempt.clawpackStorageId);
  const inventoryId = sdkUsageReportStorageId(attempt.packageFollowup);
  if (inventoryId) storageIds.add(inventoryId);
  const packageInsertArgs = attempt.packageInsertArgs;
  if (packageInsertArgs && typeof packageInsertArgs === "object") {
    const clawpackStorageId = (packageInsertArgs as { clawpackStorageId?: unknown })
      .clawpackStorageId;
    if (typeof clawpackStorageId === "string") {
      storageIds.add(clawpackStorageId as Id<"_storage">);
    }
  }
  return [...storageIds];
}

function buildSkillAttemptScanContext(attempt: {
  scanContext?: unknown;
  skillInsertArgs?: unknown;
}) {
  if (attempt.scanContext) return attempt.scanContext;
  const skillInsertArgs = asRecord(attempt.skillInsertArgs);
  const parsed = asRecord(skillInsertArgs.parsed);
  return withoutUndefined({
    version: withoutUndefined({
      parsed: withoutUndefined({
        metadata: parsed.metadata,
        clawdis: parsed.clawdis,
        license: parsed.license,
      }),
      qualityAssessment: skillInsertArgs.qualityAssessment,
      sourceProvenance: skillInsertArgs.sourceProvenance,
    }),
  });
}

function buildPackageAttemptScanContext(
  attempt: {
    scanContext?: unknown;
    packageInsertArgs?: unknown;
  },
  packageFamily: unknown,
) {
  const scanContext = asRecord(attempt.scanContext);
  const packageContext = asRecord(scanContext.package);
  const packageInsertArgs = asRecord(attempt.packageInsertArgs);
  const family = packageFamily ?? packageInsertArgs.family ?? packageContext.family;
  if (packageContext.family !== undefined && packageContext.family !== family) {
    throw new ConvexError("Package scan family does not match its registry family");
  }
  if (packageInsertArgs.family !== undefined && packageInsertArgs.family !== family) {
    throw new ConvexError("Package publish family does not match its registry family");
  }
  if (attempt.scanContext)
    return withoutUndefined({
      ...scanContext,
      package: withoutUndefined({ ...packageContext, family }),
    });
  const verification = asRecord(packageInsertArgs.verification);
  return withoutUndefined({
    trustedOpenClawPlugin: verification.trustedOpenClawPlugin === true ? true : undefined,
    package: withoutUndefined({ family }),
    release: withoutUndefined({
      pluginManifestSummary: packageInsertArgs.pluginManifestSummary,
      bundleManifestFormat: packageInsertArgs.bundleManifestFormat,
      verification: packageInsertArgs.verification,
      artifactKind: packageInsertArgs.artifactKind,
      npmIntegrity: packageInsertArgs.npmIntegrity,
      npmShasum: packageInsertArgs.npmShasum,
      npmTarballName: packageInsertArgs.npmTarballName,
      source: packageInsertArgs.source,
    }),
  });
}

function publishAttemptClawpackStorageId(attempt: {
  clawpackStorageId?: Id<"_storage">;
  packageInsertArgs?: unknown;
}) {
  if (attempt.clawpackStorageId) return attempt.clawpackStorageId;
  const clawpackStorageId = asRecord(attempt.packageInsertArgs).clawpackStorageId;
  return typeof clawpackStorageId === "string" ? (clawpackStorageId as Id<"_storage">) : undefined;
}

async function deleteSecretBlockedPendingSkillArtifact(
  ctx: MutationCtx,
  attempt: {
    skillId?: Id<"skills">;
    skillVersionId?: Id<"skillVersions">;
    createdNewParent?: boolean;
  },
) {
  if (!attempt.skillVersionId) return;

  const fingerprints = await ctx.db
    .query("skillVersionFingerprints")
    .withIndex("by_version", (q) => q.eq("versionId", attempt.skillVersionId!))
    .take(100);
  for (const fingerprint of fingerprints) {
    await ctx.db.delete(fingerprint._id);
  }
  await ctx.db.delete(attempt.skillVersionId);

  if (!attempt.createdNewParent || !attempt.skillId) return;
  const skill = await ctx.db.get(attempt.skillId);
  if (!skill || skill.latestVersionId) return;
  const remainingVersions = await ctx.db
    .query("skillVersions")
    .withIndex("by_skill", (q) => q.eq("skillId", attempt.skillId!))
    .take(1);
  if (remainingVersions.length === 0) {
    await ctx.db.delete(attempt.skillId);
  }
}

async function deleteSecretBlockedPendingPackageArtifact(
  ctx: MutationCtx,
  attempt: {
    packageId?: Id<"packages">;
    packageReleaseId?: Id<"packageReleases">;
    createdNewParent?: boolean;
  },
) {
  if (!attempt.packageReleaseId) return;

  await ctx.db.delete(attempt.packageReleaseId);

  if (!attempt.createdNewParent || !attempt.packageId) return;
  const pkg = await ctx.db.get(attempt.packageId);
  if (!pkg || pkg.latestReleaseId) return;
  const remainingReleases = await ctx.db
    .query("packageReleases")
    .withIndex("by_package", (q) => q.eq("packageId", attempt.packageId!))
    .take(1);
  if (remainingReleases.length === 0) {
    await ctx.db.delete(attempt.packageId);
  }
}

export const completePendingPublishAttemptChecksInternal = internalMutation({
  args: {
    attemptId: v.id("publishAttempts"),
    claimId: v.string(),
    artifactFingerprint: v.string(),
    trufflehog: workerCheckResultValidator,
    clawscan: workerCheckResultValidator,
    clawscanAnalysis: v.optional(workerLlmAnalysisValidator),
    aigAnalysis: v.optional(aigAnalysisValidator),
    skillSpectorAnalysis: v.optional(skillSpectorAnalysisValidator),
    clawscanFailure: v.optional(nonRetryableClawScanFailureValidator),
  },
  handler: async (ctx, args) => {
    const attempt = await ctx.db.get(args.attemptId);
    if (!attempt) throw new ConvexError("Publish attempt not found.");
    if (attempt.artifactFingerprint !== args.artifactFingerprint) {
      throw new ConvexError("Publish attempt artifact fingerprint does not match scanned input.");
    }
    if (
      attempt.status === "finalizing" &&
      (attempt.finalizationClaimExpiresAt ?? 0) <= Date.now()
    ) {
      return { attemptId: attempt._id, kind: attempt.kind, status: "ready_to_finalize" as const };
    }
    if (attempt.status !== "pending_checks") {
      return { attemptId: attempt._id, kind: attempt.kind, status: attempt.status };
    }
    if (attempt.checkClaimId !== args.claimId || (attempt.checkClaimExpiresAt ?? 0) <= Date.now()) {
      throw new ConvexError("Publish attempt check claim is not active.");
    }

    const now = Date.now();
    const checks = {
      trufflehog: {
        status: args.trufflehog.status,
        checkedAt: now,
        summary: args.trufflehog.summary,
        redactedFindings: args.trufflehog.redactedFindings,
      },
      clawscan: {
        status: args.clawscan.status,
        checkedAt: now,
        summary: args.clawscan.summary,
        redactedFindings: args.clawscan.redactedFindings,
      },
    };

    if (args.trufflehog.status === "blocked") {
      // A first-release secret block deletes the staged rows. Resolve its family first;
      // the existing secret notice is the only email for this transition.
      const template = await templateCheckNoticeTarget(ctx, attempt);
      await Promise.all(
        getSecretBlockedStorageIds(attempt).map((storageId) => ctx.storage.delete(storageId)),
      );
      if (attempt.kind === "skill") {
        await deleteSecretBlockedPendingSkillArtifact(ctx, attempt);
      } else if (attempt.kind === "package") {
        await deleteSecretBlockedPendingPackageArtifact(ctx, attempt);
      }
      await ctx.db.patch(attempt._id, {
        status: "blocked",
        checks,
        files: [],
        skillInsertArgs: undefined,
        packageInsertArgs: undefined,
        followup: undefined,
        packageFollowup: undefined,
        checkClaimId: undefined,
        checkClaimedAt: undefined,
        checkClaimExpiresAt: undefined,
        checkClaimLastError: undefined,
        checkFailureCount: undefined,
        blockedAt: now,
        updatedAt: now,
      });
      if (!template || template.notify) {
        const artifactKind = template ? "template" : attempt.kind === "skill" ? "skill" : "plugin";
        await scheduleSecretPublishBlockedEmail(ctx, attempt, artifactKind);
      }
      return { attemptId: attempt._id, kind: attempt.kind, status: "blocked" as const };
    }

    if (attempt.kind === "package" && args.clawscan.status !== "failed") {
      const pkg = attempt.packageId ? await ctx.db.get(attempt.packageId) : null;
      const family = pkg?.family ?? asRecord(attempt.packageInsertArgs).family;
      if (family === "code-plugin" || family === "bundle-plugin") {
        assertPluginScanEvidence(args.clawscanAnalysis, args.aigAnalysis, args.clawscan.status);
      }
    }

    if (args.clawscan.status === "blocked") {
      await scheduleTemplateCheckFailureEmail(ctx, attempt, "blocked");
      if (attempt.kind === "skill" && attempt.skillVersionId) {
        await ctx.db.patch(attempt.skillVersionId, {
          publicationStatus: "blocked",
          llmAnalysis: args.clawscanAnalysis,
          ...(args.skillSpectorAnalysis ? { skillSpectorAnalysis: args.skillSpectorAnalysis } : {}),
          ...(args.aigAnalysis ? { aigAnalysis: args.aigAnalysis } : {}),
          publishAttemptId: attempt._id,
        });
      }
      if (attempt.kind === "package" && attempt.packageReleaseId) {
        const release = await ctx.db.get(attempt.packageReleaseId);
        const verification = release?.verification
          ? { ...release.verification, scanStatus: "malicious" as const }
          : release?.verification;
        await ctx.db.patch(attempt.packageReleaseId, {
          publicationStatus: "blocked",
          verification,
          llmAnalysis: args.clawscanAnalysis,
          ...(args.skillSpectorAnalysis ? { skillSpectorAnalysis: args.skillSpectorAnalysis } : {}),
          ...(args.aigAnalysis ? { aigAnalysis: args.aigAnalysis } : {}),
          publishAttemptId: attempt._id,
        });
      }
      await ctx.db.patch(attempt._id, {
        status: "blocked",
        checks,
        skillInsertArgs:
          attempt.kind === "skill"
            ? withAigAnalysis(
                withClawscanAnalysis(
                  attempt.skillInsertArgs,
                  args.clawscanAnalysis,
                  args.skillSpectorAnalysis,
                ),
                args.aigAnalysis,
              )
            : attempt.skillInsertArgs,
        packageInsertArgs:
          attempt.kind === "package"
            ? withAigAnalysis(
                withClawscanAnalysis(
                  attempt.packageInsertArgs,
                  args.clawscanAnalysis,
                  args.skillSpectorAnalysis,
                ),
                args.aigAnalysis,
              )
            : attempt.packageInsertArgs,
        checkClaimId: undefined,
        checkClaimedAt: undefined,
        checkClaimExpiresAt: undefined,
        checkClaimLastError: undefined,
        checkFailureCount: undefined,
        blockedAt: now,
        updatedAt: now,
      });
      return { attemptId: attempt._id, kind: attempt.kind, status: "blocked" as const };
    }

    if (await terminalizeUnavailableStagedTarget(ctx, attempt, now)) {
      return { attemptId: attempt._id, kind: attempt.kind, status: "failed" as const };
    }

    if (args.trufflehog.status === "failed" || args.clawscan.status === "failed") {
      const checkFailureCount = previousScannerFailureCount(attempt) + 1;
      // Only a ClawScan failure with a clean TruffleHog can be non-retryable;
      // other scanner failures keep the bounded automatic retries.
      const nonRetryable =
        args.clawscan.status === "failed" &&
        args.trufflehog.status !== "failed" &&
        args.clawscanFailure?.nonRetryable === true;
      const terminal = nonRetryable || checkFailureCount >= MAX_CONSECUTIVE_SCANNER_FAILURES;
      // Operator recovery retains the count: a fourth failure is not another
      // notice, and a non-retryable failure notifies once on first terminal.
      if (
        checkFailureCount === MAX_CONSECUTIVE_SCANNER_FAILURES ||
        (nonRetryable && checkFailureCount < MAX_CONSECUTIVE_SCANNER_FAILURES && !attempt.failedAt)
      ) {
        await scheduleTemplateCheckFailureEmail(ctx, attempt, "scan_failed");
      }
      await ctx.db.patch(attempt._id, {
        status: terminal ? "failed" : "pending_checks",
        checks,
        checkClaimId: undefined,
        checkClaimedAt: undefined,
        checkClaimExpiresAt: terminal ? undefined : now + CHECK_RETRY_BACKOFF_MS,
        checkClaimLastError: scannerFailureSummary(args),
        checkFailureCount,
        failedAt: terminal ? now : undefined,
        updatedAt: now,
      });
      // Retries must not wait for the shared scheduled sweep, which a single
      // stuck worker can starve for hours.
      if (!terminal) {
        await requestPublishAttemptDispatch(ctx, attempt._id, CHECK_RETRY_BACKOFF_MS);
      }
      return {
        attemptId: attempt._id,
        kind: attempt.kind,
        status: terminal ? ("failed" as const) : ("pending_checks" as const),
      };
    }

    const submittedAigAnalysis = reusableAigAnalysis(args.aigAnalysis);
    const effectiveAigAnalysis =
      attempt.kind === "skill"
        ? (submittedAigAnalysis ?? (await resolveSkillAigAnalysis(ctx, attempt)))
        : args.aigAnalysis;
    // A.I.G is required supporting evidence, but ClawScan remains the sole publication authority.
    // Preserve suspicious or malicious A.I.G findings for audit display instead of blocking here.
    if (attempt.kind === "skill" && !effectiveAigAnalysis) {
      const checkFailureCount = previousScannerFailureCount(attempt) + 1;
      const terminal = checkFailureCount >= MAX_CONSECUTIVE_SCANNER_FAILURES;
      await ctx.db.patch(attempt._id, {
        status: terminal ? "failed" : "pending_checks",
        checks,
        checkClaimId: undefined,
        checkClaimedAt: undefined,
        checkClaimExpiresAt: terminal ? undefined : now + CHECK_RETRY_BACKOFF_MS,
        checkClaimLastError: MISSING_AIG_EVIDENCE_ERROR,
        checkFailureCount,
        failedAt: terminal ? now : undefined,
        updatedAt: now,
      });
      return {
        attemptId: attempt._id,
        kind: attempt.kind,
        status: terminal ? ("failed" as const) : ("pending_checks" as const),
      };
    }

    if (
      attempt.kind === "skill" &&
      attempt.skillVersionId &&
      (args.clawscanAnalysis || submittedAigAnalysis || args.skillSpectorAnalysis)
    ) {
      await ctx.db.patch(attempt.skillVersionId, {
        ...(args.clawscanAnalysis ? { llmAnalysis: args.clawscanAnalysis } : {}),
        ...(submittedAigAnalysis ? { aigAnalysis: submittedAigAnalysis } : {}),
        ...(args.skillSpectorAnalysis ? { skillSpectorAnalysis: args.skillSpectorAnalysis } : {}),
        publishAttemptId: attempt._id,
      });
    }
    if (attempt.kind === "package" && attempt.packageReleaseId && args.clawscanAnalysis) {
      await ctx.db.patch(attempt.packageReleaseId, {
        llmAnalysis: args.clawscanAnalysis,
        ...(args.skillSpectorAnalysis ? { skillSpectorAnalysis: args.skillSpectorAnalysis } : {}),
        ...(args.aigAnalysis ? { aigAnalysis: args.aigAnalysis } : {}),
        publishAttemptId: attempt._id,
      });
    }

    await ctx.db.patch(attempt._id, {
      status: "ready_to_finalize",
      checks,
      skillInsertArgs:
        attempt.kind === "skill"
          ? withAigAnalysis(
              withClawscanAnalysis(
                attempt.skillInsertArgs,
                args.clawscanAnalysis,
                args.skillSpectorAnalysis,
              ),
              effectiveAigAnalysis,
            )
          : attempt.skillInsertArgs,
      packageInsertArgs:
        attempt.kind === "package"
          ? withAigAnalysis(
              withClawscanAnalysis(
                attempt.packageInsertArgs,
                args.clawscanAnalysis,
                args.skillSpectorAnalysis,
              ),
              args.aigAnalysis,
            )
          : attempt.packageInsertArgs,
      checkClaimId: undefined,
      checkClaimedAt: undefined,
      checkClaimExpiresAt: undefined,
      checkClaimLastError: undefined,
      checkFailureCount: undefined,
      updatedAt: now,
    });
    return { attemptId: attempt._id, kind: attempt.kind, status: "ready_to_finalize" as const };
  },
});

export const claimPendingPublishAttemptChecksInternal = internalMutation({
  args: {
    claimId: v.string(),
    scannerSource: v.optional(v.string()),
    attemptId: v.optional(v.id("publishAttempts")),
    kind: v.optional(v.union(v.literal("skill"), v.literal("package"))),
    retryOnly: v.optional(v.boolean()),
    slug: v.optional(v.string()),
    version: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    assertScannerSource(args.scannerSource);
    const now = Date.now();
    const targetedAttempt = args.attemptId ? await ctx.db.get(args.attemptId) : null;
    let candidates: Doc<"publishAttempts">[];
    if (args.attemptId) {
      candidates = targetedAttempt ? [targetedAttempt] : [];
    } else if (args.retryOnly) {
      candidates = await ctx.db
        .query("publishAttempts")
        .withIndex("by_status_check_claim_expires_at_created", (q) =>
          q
            .eq("status", "pending_checks")
            .gte("checkClaimExpiresAt", 0)
            .lte("checkClaimExpiresAt", now),
        )
        .order("asc")
        .take(25);
    } else {
      candidates = await ctx.db
        .query("publishAttempts")
        .withIndex("by_status_check_claim_expires_at_created", (q) =>
          q.eq("status", "pending_checks"),
        )
        .order("asc")
        .take(25);
    }

    for (const attempt of candidates) {
      if (attempt.status !== "pending_checks") {
        // Dispatches can arrive after another worker has finalized or terminalized
        // this attempt. Draining the duplicate must not fail or reclaim its work.
        continue;
      }
      if (args.kind && attempt.kind !== args.kind) {
        if (args.attemptId) {
          throw new ConvexError("Publish attempt kind does not match worker claim.");
        }
        continue;
      }
      if (args.slug && attempt.slug !== args.slug) {
        if (args.attemptId) {
          throw new ConvexError("Publish attempt slug does not match worker claim.");
        }
        continue;
      }
      if (args.version && attempt.version !== args.version) {
        if (args.attemptId) {
          throw new ConvexError("Publish attempt version does not match worker claim.");
        }
        continue;
      }
      if ((attempt.checkClaimExpiresAt ?? 0) > now && attempt.checkClaimId !== args.claimId) {
        if (args.attemptId) return ACTIVE_CLAIM_OUTCOME;
        continue;
      }
      // A reviewed retry must not be consumed by an older queued worker.
      // Source is worker-reported identity, not a cryptographic attestation.
      if (
        attempt.requiredScannerSource !== undefined &&
        attempt.requiredScannerSource !== args.scannerSource
      ) {
        continue;
      }
      if (await terminalizeUnavailableStagedTarget(ctx, attempt, now)) continue;

      let packageFamily: Doc<"packages">["family"] | undefined;
      if (attempt.kind === "package" && attempt.packageId) {
        const pkg = await ctx.db.get(attempt.packageId);
        const release = attempt.packageReleaseId
          ? await ctx.db.get(attempt.packageReleaseId)
          : null;
        if (
          release?.pluginFamily !== undefined &&
          (release.packageId !== attempt.packageId ||
            release.integritySha256 !== attempt.artifactFingerprint)
        ) {
          throw new ConvexError(
            "Package release family does not match the original publish artifact",
          );
        }
        packageFamily = pkg ? resolvePackageReleaseFamily(pkg.family, release) : undefined;
      }
      const checkClaimExpiresAt = now + publicationCheckLeaseMs(attempt.kind, packageFamily);
      await ctx.db.patch(attempt._id, {
        checkClaimId: args.claimId,
        checkClaimedAt: now,
        checkClaimExpiresAt,
        lastScannerSourceClaim: args.scannerSource
          ? { claimId: args.claimId, source: args.scannerSource, claimedAt: now }
          : undefined,
        checkClaimLastError: undefined,
        updatedAt: now,
      });

      let existingClawscanAnalysis: unknown;
      let existingAigAnalysis: unknown;
      if (attempt.kind === "skill" && attempt.skillVersionId) {
        const version = await ctx.db.get(attempt.skillVersionId);
        if (version?.fingerprint === attempt.artifactFingerprint) {
          existingClawscanAnalysis = reusableClawscanAnalysis(version.llmAnalysis);
          existingAigAnalysis = reusableAigAnalysis(version.aigAnalysis);
        }
      } else if (
        attempt.kind === "package" &&
        attempt.packageReleaseId &&
        !manualPackageRecovery(attempt.packageFollowup)
      ) {
        // Recovery runs current checks anew; prior attempt results remain audit evidence.
        const release = await ctx.db.get(attempt.packageReleaseId);
        const releaseFingerprint = release?.clawManifestSummary
          ? release.clawpackSha256
          : release?.integritySha256;
        if (release && releaseFingerprint === attempt.artifactFingerprint) {
          existingClawscanAnalysis = reusableClawscanAnalysis(release.llmAnalysis);
          existingAigAnalysis = reusableAigAnalysis(release.aigAnalysis);
        }
      }

      return {
        attemptId: attempt._id,
        status: attempt.status,
        claimId: args.claimId,
        kind: attempt.kind,
        userId: attempt.userId,
        ownerUserId: attempt.ownerUserId,
        ownerPublisherId: attempt.ownerPublisherId,
        sourceOwnerPublisherId: attempt.sourceOwnerPublisherId,
        skillId: attempt.skillId,
        versionId: attempt.skillVersionId,
        packageId: attempt.packageId,
        releaseId: attempt.packageReleaseId,
        slug: attempt.slug,
        displayName: attempt.displayName,
        version: attempt.version,
        artifactFingerprint: attempt.artifactFingerprint,
        files: attempt.files,
        ...(attempt.kind === "skill"
          ? {
              scanContext: buildSkillAttemptScanContext(attempt),
            }
          : {
              clawpackStorageId: publishAttemptClawpackStorageId(attempt),
              scanContext: buildPackageAttemptScanContext(attempt, packageFamily),
            }),
        ...(existingClawscanAnalysis ? { existingClawscanAnalysis } : {}),
        ...(existingAigAnalysis ? { existingAigAnalysis } : {}),
        checkClaimExpiresAt,
        previousCheckClaimLastError: attempt.checkClaimLastError,
        createdAt: attempt.createdAt,
      };
    }
    return null;
  },
});

type ReadyClaimArgs = {
  claimId: string;
  attemptId?: Id<"publishAttempts">;
  kind?: "skill" | "package";
  slug?: string;
  version?: string;
};

async function claimReadyCandidate(
  ctx: MutationCtx,
  args: ReadyClaimArgs,
  attempt: Doc<"publishAttempts">,
  now: number,
) {
  const recoveringFinalization = Boolean(args.attemptId) && attempt.status === "finalizing";
  if (attempt.status !== "ready_to_finalize" && !recoveringFinalization) {
    return null;
  }
  if (args.kind && attempt.kind !== args.kind) {
    if (args.attemptId) {
      throw new ConvexError("Publish attempt kind does not match worker claim.");
    }
    return null;
  }
  if (args.slug && attempt.slug !== args.slug) {
    if (args.attemptId) {
      throw new ConvexError("Publish attempt slug does not match worker claim.");
    }
    return null;
  }
  if (args.version && attempt.version !== args.version) {
    if (args.attemptId) {
      throw new ConvexError("Publish attempt version does not match worker claim.");
    }
    return null;
  }
  if ((attempt.checkClaimExpiresAt ?? 0) > now && attempt.checkClaimId !== args.claimId) {
    if (args.attemptId) return ACTIVE_CLAIM_OUTCOME;
    return null;
  }
  if (recoveringFinalization) {
    if ((attempt.finalizationClaimExpiresAt ?? 0) > now) return ACTIVE_CLAIM_OUTCOME;
    await bindExpiredFinalizationRecovery(ctx, attempt);
  } else if (await terminalizeUnavailableStagedTarget(ctx, attempt, now)) return null;

  // Untargeted discovery must not keep reselecting a target moderation
  // blocks. Finalization throws for it, the retryable release clears both
  // reservations by contract so the attempt is instantly claimable again,
  // and oldest-first selection then returns that same attempt forever while
  // every newer attempt starves. Skipping it here leaves retry timing for
  // genuine transient failures untouched. Explicit targeted recovery still
  // selects the attempt so an operator can act once a hold is lifted.
  if (!args.attemptId && (await stagedTargetPromotionHeld(ctx, attempt))) return null;

  await ctx.db.patch(attempt._id, {
    status: "ready_to_finalize",
    checkClaimId: args.claimId,
    checkClaimedAt: now,
    checkClaimExpiresAt: now + publicationCheckLeaseMs(attempt.kind, undefined),
    ...(!recoveringFinalization ? { checkClaimLastError: undefined } : {}),
    updatedAt: now,
  });

  return {
    attemptId: attempt._id,
    status: "ready_to_finalize" as const,
    claimId: args.claimId,
    kind: attempt.kind,
    userId: attempt.userId,
    ownerUserId: attempt.ownerUserId,
    ownerPublisherId: attempt.ownerPublisherId,
    sourceOwnerPublisherId: attempt.sourceOwnerPublisherId,
    skillId: attempt.skillId,
    versionId: attempt.skillVersionId,
    packageId: attempt.packageId,
    releaseId: attempt.packageReleaseId,
    slug: attempt.slug,
    displayName: attempt.displayName,
    version: attempt.version,
    artifactFingerprint: attempt.artifactFingerprint,
    files: [],
    checkClaimExpiresAt: now + publicationCheckLeaseMs(attempt.kind, undefined),
    previousCheckClaimLastError: attempt.checkClaimLastError,
    createdAt: attempt.createdAt,
  };
}

const READY_DISCOVERY_ROWS = 25;
// Leave room for the next full attempt, its staged version and parent, the claim
// or terminal patch, and the small checkpoint. Convex documents are <= 1 MiB.
const READY_DISCOVERY_RESERVE = 5 * 1024 * 1024;
const positionOf = (attempt: Doc<"publishAttempts">) => ({
  createdAt: attempt.createdAt,
  creationTime: attempt._creationTime,
  id: attempt._id,
});
const positionKey = (p: Doc<"publishFinalizationCursors">["after"]) => [
  "ready_to_finalize",
  p.createdAt,
  p.creationTime,
  p.id,
];

export const claimReadyPublishAttemptFinalizationRetryInternal = internalMutation({
  args: {
    claimId: v.string(),
    attemptId: v.optional(v.id("publishAttempts")),
    kind: v.optional(v.union(v.literal("skill"), v.literal("package"))),
    slug: v.optional(v.string()),
    version: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    if (args.attemptId) {
      const attempt = await ctx.db.get(args.attemptId);
      return attempt ? claimReadyCandidate(ctx, args, attempt, now) : null;
    }
    // Never let a one-off filtered worker move the background worker's bookmark.
    // Store only a fixed-width digest so free-form worker filters cannot enlarge
    // indexed cleanup batches. The claim itself still checks the original filters.
    const scope = await sha256Hex(
      new TextEncoder().encode(
        JSON.stringify([args.kind ?? null, args.slug ?? null, args.version ?? null]),
      ),
    );
    const cursor = await ctx.db
      .query("publishFinalizationCursors")
      .withIndex("by_scope", (q) => q.eq("scope", scope))
      .unique();
    let through = cursor?.through;
    if (!through) {
      const last = await ctx.db
        .query("publishAttempts")
        .withIndex("by_status_and_created", (q) => q.eq("status", "ready_to_finalize"))
        .order("desc")
        .first();
      if (!last) return null;
      // Freeze the sweep end so incoming attempts cannot postpone a lifted hold forever.
      through = positionOf(last);
    }
    let rows = 0;
    for await (const [attempt] of streamQuery(ctx, {
      table: "publishAttempts",
      schema,
      index: "by_status_and_created",
      startIndexKey: cursor ? positionKey(cursor.after) : ["ready_to_finalize"],
      startInclusive: !cursor,
      endIndexKey: positionKey(through),
    })) {
      const claim = await claimReadyCandidate(ctx, args, attempt, now);
      if (attempt._id === through.id) {
        if (cursor) await ctx.db.delete(cursor._id);
        return claim;
      }
      rows++;
      if (
        claim ||
        rows >= READY_DISCOVERY_ROWS ||
        (await ctx.meta.getTransactionMetrics()).bytesRead.remaining < READY_DISCOVERY_RESERVE
      ) {
        const checkpoint = {
          scope,
          after: positionOf(attempt),
          through,
          expirationTime: now + 24 * 60 * 60 * 1000,
        };
        if (cursor) await ctx.db.replace(cursor._id, checkpoint);
        else await ctx.db.insert("publishFinalizationCursors", checkpoint);
        return claim;
      }
    }
    // The final index entry can leave ready_to_finalize while the sweep is in flight.
    if (cursor) await ctx.db.delete(cursor._id);
    return null;
  },
});

export const claimSkillPublishAttemptForFinalizationInternal = internalMutation({
  args: {
    attemptId: v.id("publishAttempts"),
    claimId: v.string(),
  },
  handler: async (ctx, args) => {
    const attempt = await requireSkillPublishAttempt(ctx, args.attemptId);
    const now = Date.now();
    if (attempt.status === "finalized" && attempt.result) {
      return {
        status: "finalized" as const,
        attemptId: attempt._id,
        result: attempt.result,
        followup: buildSkillPublishFollowup(attempt),
      };
    }
    if (attempt.status === "finalizing" && (attempt.finalizationClaimExpiresAt ?? 0) > now) {
      throw new ConvexError("Publish attempt is already finalizing.");
    }
    if (attempt.status !== "ready_to_finalize" && attempt.status !== "finalizing") {
      throw new ConvexError(`Publish attempt is ${attempt.status}, not ready to finalize.`);
    }

    await ctx.db.patch(attempt._id, {
      status: "finalizing",
      finalizationClaimId: args.claimId,
      finalizationClaimedAt: now,
      finalizationClaimExpiresAt: now + FINALIZATION_CLAIM_LEASE_MS,
      finalizationLastError: undefined,
      updatedAt: now,
    });

    return {
      status: "claimed" as const,
      attemptId: attempt._id,
      createdAt: attempt.createdAt,
      skillId: attempt.skillId,
      versionId: attempt.skillVersionId,
      skillInsertArgs: attempt.skillInsertArgs,
      followup: buildSkillPublishFollowup(attempt),
    };
  },
});

export const claimPackagePublishAttemptForFinalizationInternal = internalMutation({
  args: {
    attemptId: v.id("publishAttempts"),
    claimId: v.string(),
  },
  handler: async (ctx, args) => {
    const attempt = await requirePackagePublishAttempt(ctx, args.attemptId);
    const now = Date.now();
    if (attempt.status === "finalized" && attempt.result) {
      return {
        status: "finalized" as const,
        attemptId: attempt._id,
        result: attempt.result,
        packageFollowup: attempt.packageFollowup,
      };
    }
    if (attempt.status === "finalizing" && (attempt.finalizationClaimExpiresAt ?? 0) > now) {
      throw new ConvexError("Publish attempt is already finalizing.");
    }
    if (attempt.status !== "ready_to_finalize" && attempt.status !== "finalizing") {
      throw new ConvexError(`Publish attempt is ${attempt.status}, not ready to finalize.`);
    }

    await ctx.db.patch(attempt._id, {
      status: "finalizing",
      finalizationClaimId: args.claimId,
      finalizationClaimedAt: now,
      finalizationClaimExpiresAt: now + FINALIZATION_CLAIM_LEASE_MS,
      finalizationLastError: undefined,
      updatedAt: now,
    });

    return {
      status: "claimed" as const,
      attemptId: attempt._id,
      packageId: attempt.packageId,
      releaseId: attempt.packageReleaseId,
      packageInsertArgs: attempt.packageInsertArgs,
      packageFollowup: attempt.packageFollowup,
    };
  },
});

export const releaseSkillPublishAttemptFinalizationClaimInternal = internalMutation({
  args: {
    attemptId: v.id("publishAttempts"),
    claimId: v.string(),
    error: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const attempt = await requireSkillPublishAttempt(ctx, args.attemptId);
    if (attempt.status !== "finalizing" || attempt.finalizationClaimId !== args.claimId) {
      return { attemptId: attempt._id, status: attempt.status };
    }

    const patch = releaseFinalizationClaimPatch(args.error, Date.now());
    await ctx.db.patch(attempt._id, patch);
    return { attemptId: attempt._id, status: patch.status };
  },
});

export const releasePackagePublishAttemptFinalizationClaimInternal = internalMutation({
  args: {
    attemptId: v.id("publishAttempts"),
    claimId: v.string(),
    error: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const attempt = await requirePackagePublishAttempt(ctx, args.attemptId);
    if (attempt.status !== "finalizing" || attempt.finalizationClaimId !== args.claimId) {
      return { attemptId: attempt._id, status: attempt.status };
    }

    const patch = releaseFinalizationClaimPatch(args.error, Date.now());
    await ctx.db.patch(attempt._id, patch);
    return { attemptId: attempt._id, status: patch.status };
  },
});

export const recordSkillPublishAttemptFinalizedInternal = internalMutation({
  args: {
    attemptId: v.id("publishAttempts"),
    claimId: v.string(),
    result: publishResultValidator,
  },
  handler: async (ctx, args) => {
    const attempt = await requireSkillPublishAttempt(ctx, args.attemptId);
    if (attempt.status === "finalized" && attempt.result) {
      return { attemptId: attempt._id, status: attempt.status, result: attempt.result };
    }
    const now = Date.now();
    if (
      attempt.status !== "finalizing" ||
      attempt.finalizationClaimId !== args.claimId ||
      (attempt.finalizationClaimExpiresAt ?? 0) <= now
    ) {
      throw new ConvexError("Publish attempt finalization claim is not active.");
    }

    const expected = await findSkillPublishAttemptPublicResult(ctx, attempt);
    if (
      !expected ||
      expected.skillId !== args.result.skillId ||
      expected.versionId !== args.result.versionId ||
      expected.embeddingId !== args.result.embeddingId ||
      (attempt.skillId && attempt.skillId !== expected.skillId) ||
      (attempt.skillVersionId && attempt.skillVersionId !== expected.versionId) ||
      args.result.status === "pending" ||
      args.result.publicationStatus === "pending"
    ) {
      throw new ConvexError("Publish attempt public result does not match.");
    }

    // Scheduler writes in a mutation commit with its receipt. Action-side enqueues
    // could survive a later enqueue/receipt failure and accumulate on every retry.
    await ctx.scheduler.runAfter(
      0,
      internal.skillVersionArtifactHash.computeSkillVersionArtifactHashInternal,
      { versionId: expected.versionId },
    );
    await ctx.scheduler.runAfter(0, internal.securityScan.enqueueSkillVersionScanInternal, {
      versionId: expected.versionId,
      source: "publish",
    });
    for (const delayMs of [2_000, SECURITY_SCAN_ENQUEUE_BACKUP_DELAY_MS]) {
      await ctx.scheduler.runAfter(delayMs, internal.securityScan.enqueueSkillVersionScanInternal, {
        versionId: expected.versionId,
        source: "publish",
        preserveActiveJob: true,
        preserveExistingJob: true,
      });
    }

    await ctx.db.patch(attempt._id, {
      status: "finalized",
      // A finalization-only worker may have reserved the check lease after checks passed.
      checkClaimId: undefined,
      checkClaimedAt: undefined,
      checkClaimExpiresAt: undefined,
      finalizationClaimId: undefined,
      finalizationClaimedAt: undefined,
      finalizationClaimExpiresAt: undefined,
      finalizationLastError: undefined,
      result: args.result,
      finalizedAt: now,
      updatedAt: now,
    });
    if (attempt.skillVersionId && attempt.skillVersionId === args.result.versionId) {
      await ctx.db.patch(attempt.skillVersionId, {
        pendingPublication: undefined,
      });
    }

    return { attemptId: attempt._id, status: "finalized" as const, result: args.result };
  },
});

export const recordPackagePublishAttemptFinalizedInternal = internalMutation({
  args: {
    attemptId: v.id("publishAttempts"),
    claimId: v.string(),
    result: packagePublishResultValidator,
  },
  handler: async (ctx, args) => {
    const attempt = await requirePackagePublishAttempt(ctx, args.attemptId);
    if (attempt.status === "finalized" && attempt.result) {
      return { attemptId: attempt._id, status: attempt.status, result: attempt.result };
    }
    const now = Date.now();
    if (
      attempt.status !== "finalizing" ||
      attempt.finalizationClaimId !== args.claimId ||
      (attempt.finalizationClaimExpiresAt ?? 0) <= now
    ) {
      throw new ConvexError("Publish attempt finalization claim is not active.");
    }

    const legacyInsertArgs = asRecord(attempt.packageInsertArgs);
    const expectedOwnerUserId =
      attempt.ownerUserId ?? legacyInsertArgs.ownerUserId ?? attempt.userId;
    const expectedOwnerPublisherId = attempt.ownerPublisherId ?? legacyInsertArgs.ownerPublisherId;
    const release = await ctx.db.get(args.result.releaseId);
    const pkg = await ctx.db.get(args.result.packageId);
    if (
      !args.result.ok ||
      !release ||
      !pkg ||
      pkg.name !== attempt.slug ||
      // Org members share publisher ownership, not the package's legacy user field.
      (expectedOwnerPublisherId !== undefined
        ? pkg.ownerPublisherId !== expectedOwnerPublisherId
        : pkg.ownerPublisherId !== undefined || pkg.ownerUserId !== expectedOwnerUserId) ||
      release.version !== attempt.version ||
      (release.clawManifestSummary ? release.clawpackSha256 : release.integritySha256) !==
        attempt.artifactFingerprint ||
      release.packageId !== args.result.packageId ||
      (release.publicationStatus !== undefined && release.publicationStatus !== "published") ||
      release.softDeletedAt ||
      (attempt.packageId && attempt.packageId !== args.result.packageId) ||
      (attempt.packageReleaseId && attempt.packageReleaseId !== release._id)
    ) {
      throw new ConvexError("Publish attempt public result does not match.");
    }

    // Automatic plugin followup is Endor-only. The exact prepublication ClawScan
    // evidence remains the release audit/detail result; explicit rescans are separate.
    await ctx.runMutation(internal.securityScan.enqueuePackageReleaseScanInternal, {
      releaseId: release._id,
      source: "publish",
    });

    const inventoryId = sdkUsageReportStorageId(attempt.packageFollowup);
    if (inventoryId && (await ctx.db.system.get(inventoryId)))
      await ctx.storage.delete(inventoryId);

    await ctx.db.patch(attempt._id, {
      status: "finalized",
      // A finalization-only worker may have reserved the check lease after checks passed.
      checkClaimId: undefined,
      checkClaimedAt: undefined,
      checkClaimExpiresAt: undefined,
      finalizationClaimId: undefined,
      finalizationClaimedAt: undefined,
      finalizationClaimExpiresAt: undefined,
      finalizationLastError: undefined,
      result: args.result,
      finalizedAt: now,
      updatedAt: now,
    });

    return { attemptId: attempt._id, status: "finalized" as const, result: args.result };
  },
});

async function findSkillPublishAttemptPublicResult(
  ctx: QueryCtx,
  attempt: Awaited<ReturnType<typeof requireSkillPublishAttempt>>,
) {
  let ownerPublisherId = attempt.ownerPublisherId;
  if (!ownerPublisherId) {
    const personalPublishers = await ctx.db
      .query("publishers")
      .withIndex("by_linked_user", (q) => q.eq("linkedUserId", attempt.userId))
      .take(5);
    ownerPublisherId = personalPublishers.find(
      (publisher) => publisher.kind === "user" && !publisher.deletedAt && !publisher.deactivatedAt,
    )?._id;
  }

  const skill = ownerPublisherId
    ? await ctx.db
        .query("skills")
        .withIndex("by_owner_publisher_slug", (q) =>
          q.eq("ownerPublisherId", ownerPublisherId).eq("slug", attempt.slug),
        )
        .unique()
    : await ctx.db
        .query("skills")
        .withIndex("by_owner_slug", (q) =>
          q.eq("ownerUserId", attempt.userId).eq("slug", attempt.slug),
        )
        .unique();
  if (!skill) return null;

  const version = await ctx.db
    .query("skillVersions")
    .withIndex("by_skill_version", (q) => q.eq("skillId", skill._id).eq("version", attempt.version))
    .unique();
  if (
    !version ||
    !isPublishedSkillVersion(version) ||
    version.softDeletedAt ||
    version.fingerprint !== attempt.artifactFingerprint
  ) {
    return null;
  }

  const embedding = await ctx.db
    .query("skillEmbeddings")
    .withIndex("by_version", (q) => q.eq("versionId", version._id))
    .unique();
  if (!embedding) return null;

  return {
    skillId: skill._id,
    versionId: version._id,
    embeddingId: embedding._id,
    publicationStatus: "published" as const,
  };
}

export const findSkillPublishAttemptPublicResultInternal = internalQuery({
  args: {
    attemptId: v.id("publishAttempts"),
  },
  handler: async (ctx, args) => {
    const attempt = await requireSkillPublishAttempt(ctx, args.attemptId);
    return await findSkillPublishAttemptPublicResult(ctx, attempt);
  },
});

export const finalizeSkillPublishAttemptInternal = internalAction({
  args: {
    attemptId: v.id("publishAttempts"),
  },
  handler: async (ctx, args) => {
    return await finalizeSkillPublishAttempt(ctx, args.attemptId);
  },
});

export const backoffFailedPrePublicationHandoffInternal = internalMutation({
  args: {
    attemptId: v.id("publishAttempts"),
    claimId: v.string(),
    artifactFingerprint: v.string(),
    kind: v.union(v.literal("skill"), v.literal("package")),
    status: v.union(v.literal("pending_checks"), v.literal("ready_to_finalize")),
    checkClaimExpiresAt: v.number(),
    previousCheckClaimLastError: v.optional(v.string()),
    phase: v.union(v.literal("files"), v.literal("clawpack"), v.literal("response")),
  },
  handler: async (ctx, args) => {
    const attempt = await ctx.db.get(args.attemptId);
    const now = Date.now();
    if (
      !attempt ||
      attempt.checkClaimId !== args.claimId ||
      attempt.artifactFingerprint !== args.artifactFingerprint ||
      attempt.kind !== args.kind ||
      attempt.status !== args.status ||
      attempt.checkClaimExpiresAt !== args.checkClaimExpiresAt ||
      attempt.checkClaimExpiresAt <= now
    ) {
      return { backedOff: false };
    }

    // Only failed response preparation is known to be undelivered. Back off the
    // exact lease so persistent storage faults cannot monopolize retry selection.
    await ctx.db.patch(attempt._id, {
      checkClaimExpiresAt: Math.min(args.checkClaimExpiresAt, now + CHECK_RETRY_BACKOFF_MS),
      checkClaimLastError:
        attempt.checkClaimLastError ??
        args.previousCheckClaimLastError ??
        `Pre-publication claim handoff failed during ${args.phase}.`,
      updatedAt: now,
    });
    return { backedOff: true };
  },
});

const CLEANUP_UNCONFIRMED_RETRY_ERROR =
  "ClawScan container cleanup was unconfirmed; retrying on another worker.";
const CLEANUP_UNCONFIRMED_TERMINAL_ERROR =
  "ClawScan did not finish in its Docker sandbox and container cleanup could not be confirmed on repeated workers. Publication checks stopped; an operator must review before retrying.";

// A worker that cannot confirm ClawScan container cleanup keeps custody of its
// workspace and stops claiming, but must not hold the attempt for the whole
// lease: release the exact claim into the retry backoff and dispatch a fresh
// worker. The worker's custody stop is unchanged; this only bounds the attempt.
// Every non-normal native exit (scanner failure, native timeout) ends in this
// release, so it shares the consecutive scanner-failure budget. Without that, a
// deterministic failure was redispatched forever and stopped a runner each time.
export const releasePrePublicationChecksClaimInternal = internalMutation({
  args: {
    attemptId: v.id("publishAttempts"),
    claimId: v.string(),
  },
  handler: async (ctx, args) => {
    const attempt = await ctx.db.get(args.attemptId);
    const now = Date.now();
    if (
      !attempt ||
      attempt.status !== "pending_checks" ||
      attempt.checkClaimId !== args.claimId ||
      (attempt.checkClaimExpiresAt ?? 0) <= now
    ) {
      return { released: false };
    }
    const checkFailureCount = previousScannerFailureCount(attempt) + 1;
    if (checkFailureCount >= MAX_CONSECUTIVE_SCANNER_FAILURES) {
      // Operator recovery retains the count: a fourth failure is not another notice.
      if (checkFailureCount === MAX_CONSECUTIVE_SCANNER_FAILURES) {
        await scheduleTemplateCheckFailureEmail(ctx, attempt, "scan_failed");
      }
      // Operational failure, never a policy verdict: no blocked state or findings.
      await ctx.db.patch(attempt._id, {
        status: "failed",
        checks: {
          ...attempt.checks,
          clawscan: {
            status: "failed",
            summary: CLEANUP_UNCONFIRMED_TERMINAL_ERROR,
            checkedAt: now,
          },
        },
        checkClaimId: undefined,
        checkClaimedAt: undefined,
        checkClaimExpiresAt: undefined,
        checkClaimLastError: CLEANUP_UNCONFIRMED_TERMINAL_ERROR,
        checkFailureCount,
        failedAt: now,
        updatedAt: now,
      });
      return { released: true, terminal: true };
    }
    await ctx.db.patch(attempt._id, {
      checkClaimExpiresAt: Math.min(
        attempt.checkClaimExpiresAt ?? now,
        now + CHECK_RETRY_BACKOFF_MS,
      ),
      checkClaimLastError: CLEANUP_UNCONFIRMED_RETRY_ERROR,
      checkFailureCount,
      updatedAt: now,
    });
    await requestPublishAttemptDispatch(ctx, attempt._id, CHECK_RETRY_BACKOFF_MS);
    return { released: true, terminal: false };
  },
});

export const releasePrePublicationChecksClaim: ReturnType<typeof action> = action({
  args: {
    token: v.string(),
    attemptId: v.id("publishAttempts"),
    claimId: v.string(),
  },
  handler: async (ctx, args): Promise<unknown> => {
    assertWorkerToken(args.token);
    return await ctx.runMutation(
      internal.publishAttempts.releasePrePublicationChecksClaimInternal,
      {
        attemptId: args.attemptId,
        claimId: args.claimId,
      },
    );
  },
});

export const claimPrePublicationChecks: ReturnType<typeof action> = action({
  args: {
    token: v.string(),
    scannerSource: v.optional(v.string()),
    attemptId: v.optional(v.id("publishAttempts")),
    kind: v.optional(v.union(v.literal("skill"), v.literal("package"))),
    preferRetry: v.optional(v.boolean()),
    slug: v.optional(v.string()),
    version: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<unknown> => {
    assertWorkerToken(args.token);
    assertScannerSource(args.scannerSource);
    const claimId = buildCheckClaimId();
    const claimArgs = {
      claimId,
      attemptId: args.attemptId,
      kind: args.kind,
      slug: args.slug,
      version: args.version,
    };
    const reservedRetry =
      args.preferRetry && !args.attemptId
        ? await ctx.runMutation(internal.publishAttempts.claimPendingPublishAttemptChecksInternal, {
            ...claimArgs,
            scannerSource: args.scannerSource,
            retryOnly: true,
          })
        : null;
    const claimed = (reservedRetry ??
      (await ctx.runMutation(
        internal.publishAttempts.claimReadyPublishAttemptFinalizationRetryInternal,
        claimArgs,
      )) ??
      (await ctx.runMutation(internal.publishAttempts.claimPendingPublishAttemptChecksInternal, {
        ...claimArgs,
        scannerSource: args.scannerSource,
      }))) as
      | null
      | typeof ACTIVE_CLAIM_OUTCOME
      | {
          attemptId: Id<"publishAttempts">;
          status: "pending_checks" | "ready_to_finalize";
          claimId: string;
          kind: "skill" | "package";
          userId: Id<"users">;
          ownerUserId?: Id<"users">;
          ownerPublisherId?: Id<"publishers">;
          sourceOwnerPublisherId?: Id<"publishers">;
          skillId?: Id<"skills">;
          versionId?: Id<"skillVersions">;
          packageId?: Id<"packages">;
          releaseId?: Id<"packageReleases">;
          slug: string;
          displayName: string;
          version: string;
          artifactFingerprint: string;
          files: Array<{
            path: string;
            size: number;
            storageId: Id<"_storage">;
            sha256: string;
            contentType?: string;
          }>;
          clawpackStorageId?: Id<"_storage">;
          scanContext?: Record<string, unknown>;
          checkClaimExpiresAt: number;
          previousCheckClaimLastError?: string;
          createdAt: number;
        };
    if (!claimed || "outcome" in claimed) return null;

    let phase: "files" | "clawpack" | "response" = "files";
    try {
      const files: Array<(typeof claimed.files)[number] & { url: string | null }> = [];
      for (let index = 0; index < claimed.files.length; index += CLAIM_STORAGE_URL_CONCURRENCY) {
        const pending = claimed.files
          .slice(index, index + CLAIM_STORAGE_URL_CONCURRENCY)
          .map(async (file) => ({ ...file, url: await ctx.storage.getUrl(file.storageId) }));
        try {
          files.push(...(await Promise.all(pending)));
        } catch (error) {
          // Finish already-started storage calls before compensation and return;
          // preserve the first rejection and never start the remaining batches.
          await Promise.allSettled(pending);
          throw error;
        }
      }
      phase = "clawpack";
      const clawpackUrl = claimed.clawpackStorageId
        ? await ctx.storage.getUrl(claimed.clawpackStorageId)
        : undefined;
      phase = "response";
      let prepublicationReportUploadUrl: string | null = null;
      try {
        if (claimed.status === "pending_checks" && process.env.CONVEX_SITE_URL) {
          prepublicationReportUploadUrl = new URL(
            "/api/internal/prepublication-reports",
            process.env.CONVEX_SITE_URL,
          ).toString();
        }
      } catch {
        /* Evidence retention never changes the claim handoff outcome. */
      }
      return withoutUndefined({
        ...claimed,
        files,
        clawpackStorageId: undefined,
        previousCheckClaimLastError: undefined,
        clawpackUrl,
        prepublicationReportUploadUrl,
      });
    } catch (error) {
      // This cannot detect a successful response lost after return. Never release
      // claims for worker silence or an unknown delivery outcome.
      try {
        const result: { backedOff: boolean } = await ctx.runMutation(
          internal.publishAttempts.backoffFailedPrePublicationHandoffInternal,
          {
            attemptId: claimed.attemptId,
            claimId: claimed.claimId,
            artifactFingerprint: claimed.artifactFingerprint,
            kind: claimed.kind,
            status: claimed.status,
            checkClaimExpiresAt: claimed.checkClaimExpiresAt,
            previousCheckClaimLastError: claimed.previousCheckClaimLastError,
            phase,
          },
        );
        console.error("[publish-attempt-claim-handoff]", {
          attemptId: claimed.attemptId,
          phase,
          backedOff: result.backedOff,
        });
      } catch {
        console.error("[publish-attempt-claim-handoff]", {
          attemptId: claimed.attemptId,
          phase,
          backedOff: false,
          compensationFailed: true,
        });
      }
      throw error;
    }
  },
});

export const completePrePublicationChecks: ReturnType<typeof action> = action({
  args: {
    token: v.string(),
    attemptId: v.id("publishAttempts"),
    claimId: v.string(),
    artifactFingerprint: v.string(),
    trufflehog: workerCheckResultValidator,
    clawscan: workerCheckResultValidator,
    clawscanAnalysis: v.optional(workerLlmAnalysisValidator),
    aigAnalysis: v.optional(aigAnalysisValidator),
    skillSpectorAnalysis: v.optional(skillSpectorAnalysisValidator),
    clawscanFailure: v.optional(nonRetryableClawScanFailureValidator),
  },
  handler: async (ctx, args): Promise<unknown> => {
    assertWorkerToken(args.token);
    const completed = (await ctx.runMutation(
      internal.publishAttempts.completePendingPublishAttemptChecksInternal,
      {
        attemptId: args.attemptId,
        claimId: args.claimId,
        artifactFingerprint: args.artifactFingerprint,
        trufflehog: args.trufflehog,
        clawscan: args.clawscan,
        clawscanAnalysis: args.clawscanAnalysis,
        aigAnalysis: args.aigAnalysis,
        skillSpectorAnalysis: args.skillSpectorAnalysis,
        ...(args.clawscanFailure ? { clawscanFailure: args.clawscanFailure } : {}),
      },
    )) as {
      attemptId: Id<"publishAttempts">;
      kind: "skill" | "package";
      status: "blocked" | "failed" | "pending_checks" | "ready_to_finalize";
    };

    if (completed.status !== "ready_to_finalize") return completed;
    if (completed.kind === "skill") {
      const result = await finalizeSkillPublishAttempt(ctx, completed.attemptId);
      return { ...completed, status: "finalized" as const, result };
    }

    const result: unknown = await ctx.runAction(
      internal.packages.finalizePackagePublishAttemptInternal,
      {
        attemptId: completed.attemptId,
      },
    );
    return { ...completed, status: "finalized" as const, result };
  },
});

function assertWorkerToken(token: string) {
  const expected = process.env.SECURITY_SCAN_WORKER_TOKEN;
  if (!expected || token !== expected) throw new ConvexError("Unauthorized");
}

function buildCheckClaimId() {
  return typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now()}:${Math.random().toString(16).slice(2)}`;
}

async function templateCheckNoticeTarget(ctx: MutationCtx, attempt: Doc<"publishAttempts">) {
  if (attempt.kind !== "package") return null;
  const legacy = asRecord(attempt.packageInsertArgs);
  const stagedFamily = asRecord(asRecord(attempt.scanContext).package).family ?? legacy.family;
  if (stagedFamily && stagedFamily !== "claw") return null;
  const [release, pkg] = await Promise.all([
    attempt.packageReleaseId ? ctx.db.get(attempt.packageReleaseId) : null,
    attempt.packageId
      ? ctx.db.get(attempt.packageId)
      : stagedFamily === "claw"
        ? getPackageByNormalizedName(ctx, attempt.slug)
        : null,
  ]);
  const pending = asRecord(release?.pendingPublication);
  // The staged channel/family can differ from an existing parent or reservation.
  if ((pending.family ?? stagedFamily ?? pkg?.family) !== "claw") return null;
  const channel = pending.channel ?? legacy.channel ?? pkg?.channel ?? "community";
  return {
    notify:
      (channel === "community" || channel === "official") &&
      pkg?.softDeletedAt === undefined &&
      release?.softDeletedAt === undefined &&
      release?.ownerDeletedAt === undefined &&
      (!attempt.packageReleaseId ||
        (release?.publicationStatus === "pending" &&
          release.packageId === pkg?._id &&
          (!release.publishAttemptId || release.publishAttemptId === attempt._id))),
    displayName: release?.clawManifestSummary?.agent.name || attempt.displayName,
  };
}

async function scheduleTemplateCheckFailureEmail(
  ctx: MutationCtx,
  attempt: Doc<"publishAttempts">,
  outcome: "blocked" | "scan_failed",
) {
  const target = await templateCheckNoticeTarget(ctx, attempt);
  if (!target?.notify) return;
  const user = await ctx.db.get(attempt.userId);
  const to = user?.email?.trim();
  if (!to || user?.deletedAt || user?.deactivatedAt) return;
  await ctx.scheduler.runAfter(0, internal.emailsNode.sendTemplatePublicationOutcomeInternal, {
    to,
    attemptId: attempt._id,
    outcome,
    packageName: attempt.slug,
    displayName: target.displayName,
    version: attempt.version,
  });
}

async function scheduleSecretPublishBlockedEmail(
  ctx: MutationCtx,
  attempt: {
    _id: Id<"publishAttempts">;
    userId: Id<"users">;
    kind: "skill" | "package";
    slug: string;
    version: string;
  },
  artifactKind: "template" | "plugin" | "skill",
) {
  const user = await ctx.db.get(attempt.userId);
  if (!user?.email?.trim()) return;
  await ctx.scheduler.runAfter(
    0,
    internal.emailsNode.sendSecretPublishBlockedNotificationInternal,
    {
      attemptId: attempt._id,
      userId: attempt.userId,
      to: user.email,
      handle: user.handle,
      artifact: {
        kind: artifactKind,
        name: attempt.slug,
      },
      version: attempt.version,
    },
  );
}

async function requireSkillPublishAttempt(
  ctx: { db: { get: (id: Id<"publishAttempts">) => Promise<unknown> } },
  attemptId: Id<"publishAttempts">,
) {
  const attempt = await ctx.db.get(attemptId);
  if (!attempt || typeof attempt !== "object") {
    throw new ConvexError("Publish attempt not found.");
  }
  const typed = attempt as Pick<
    Doc<"publishAttempts">,
    | "_id"
    | "kind"
    | "status"
    | "userId"
    | "ownerPublisherId"
    | "slug"
    | "version"
    | "displayName"
    | "artifactFingerprint"
    | "createdAt"
    | "finalizationClaimId"
    | "finalizationClaimExpiresAt"
    | "skillId"
    | "skillVersionId"
  > & {
    skillInsertArgs: unknown;
    followup: NonNullable<Doc<"publishAttempts">["followup"]>;
    result?: Infer<typeof publishResultValidator>;
  };
  if (
    typed.kind !== "skill" ||
    !typed.followup ||
    (!typed.skillVersionId && !typed.skillInsertArgs)
  ) {
    throw new ConvexError("Skill publish attempt not found.");
  }
  return typed as typeof typed & { kind: "skill" };
}

async function requirePackagePublishAttempt(
  ctx: { db: { get: (id: Id<"publishAttempts">) => Promise<unknown> } },
  attemptId: Id<"publishAttempts">,
) {
  const attempt = await ctx.db.get(attemptId);
  if (!attempt || typeof attempt !== "object") {
    throw new ConvexError("Publish attempt not found.");
  }
  const typed = attempt as Pick<
    Doc<"publishAttempts">,
    | "_id"
    | "kind"
    | "status"
    | "userId"
    | "ownerUserId"
    | "ownerPublisherId"
    | "slug"
    | "version"
    | "artifactFingerprint"
    | "packageId"
    | "packageReleaseId"
    | "finalizationClaimId"
    | "finalizationClaimExpiresAt"
  > & {
    packageInsertArgs?: unknown;
    packageFollowup?: unknown;
    result?: {
      ok: true;
      packageId: Id<"packages">;
      releaseId: Id<"packageReleases">;
    };
  };
  if (typed.kind !== "package" || (!typed.packageReleaseId && !typed.packageInsertArgs)) {
    throw new ConvexError("Package publish attempt not found.");
  }
  return typed;
}

function buildSkillPublishFollowup(attempt: {
  followup: { skipWebhook?: boolean; ownerHandle?: string };
  slug: string;
  version: string;
  displayName: string;
}) {
  return {
    ...attempt.followup,
    slug: attempt.slug,
    version: attempt.version,
    displayName: attempt.displayName,
  };
}
