import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { getRuntimeRolloutCapabilities } from "./rolloutCapabilities";
import {
  compareSkillsShMirrorWorkflowRuns,
  type SkillsShMirrorWorkflowRun,
} from "./skillsShMirrorContract";
import { getSkillsShMirrorGithubVersion } from "./skillsShMirrorCooldown";
import {
  buildSkillsShCanonicalGitHubRepo,
  getSkillsShMirrorScanTarget,
  isCurrentSkillsShMirrorScan,
  isPublicSkillsShMirrorDigest,
} from "./skillsShMirrorPublic";

type Digest = Doc<"skillsShMirrorDigests">;
type ReviewedRescan = NonNullable<Digest["reviewedRescan"]>;

export const MAX_REVIEWED_RESCAN_ATTEMPTS = 3;
export const REVIEWED_RESCAN_ARTIFACT_CHANGED = "skills.sh reviewed folder bytes changed";
export const REVIEWED_RESCAN_ALREADY_STARTED =
  "skills.sh reviewed rescan admission already started";
const REVIEWED_RESCAN_LEASE_MS = 60 * 60_000;

export function isCurrentReviewedRescanWorkflow(
  workflowRun: SkillsShMirrorWorkflowRun | undefined,
  current: SkillsShMirrorWorkflowRun | undefined,
) {
  if (!workflowRun) return getRuntimeRolloutCapabilities().environment !== "production";
  return Boolean(
    current &&
    current.id === workflowRun.id &&
    compareSkillsShMirrorWorkflowRuns(workflowRun, current) === 0,
  );
}

export function reviewedFolderMatches(digest: Digest, review: ReviewedRescan) {
  const target = getSkillsShMirrorScanTarget(digest);
  return Boolean(
    target &&
    digest.active &&
    !digest.securityHold &&
    !digest.pendingContentHash &&
    (digest.claimStatus === undefined ||
      (digest.claimStatus === "pending" && digest.claimAttempt === 1)) &&
    target.repo === review.repo &&
    target.path === review.path &&
    target.sourceContentHash === review.sourceContentHash &&
    digest.githubTreeSha === review.treeSha,
  );
}

function hasTerminalNonCleanScan(digest: Digest) {
  return Boolean(
    digest.scan?.jobId &&
    isCurrentSkillsShMirrorScan(digest) &&
    digest.scan.status !== "pending" &&
    digest.scan.status !== "clean",
  );
}

export function hasUnresolvedReviewedLocator(digest: Digest) {
  if (!digest.pendingContentHash || digest.pendingContentHash !== digest.sourceContentHash)
    return false;
  if (digest.pendingGithubIdentity === undefined) return true;
  const commit = /,"commit:([a-f0-9]{40})"\]$/.exec(digest.pendingGithubIdentity)?.[1];
  return Boolean(
    commit &&
    digest.pendingGithubIdentity ===
      getSkillsShMirrorGithubVersion({
        ...digest,
        githubCommit: commit,
        githubTreeSha: undefined,
      }),
  );
}

function capturePublishedReview(digest: Digest): ReviewedRescan | undefined {
  const scan = digest.scan;
  if (
    !digest.githubCommit ||
    !isPublicSkillsShMirrorDigest(digest) ||
    digest.securityHold ||
    scan?.kind !== "clawscan" ||
    !scan.jobId ||
    !digest.githubTreeSha ||
    !/^[a-f0-9]{40}$/.test(digest.githubTreeSha)
  )
    return undefined;
  const review = {
    repo: scan.repo,
    path: scan.path,
    treeSha: digest.githubTreeSha,
    commit: digest.githubCommit,
    sourceContentHash: scan.sourceContentHash,
    previousCommit: scan.commit,
    previousRequestId: scan.requestId,
    previousJobId: scan.jobId,
    githubContentHash: scan.githubContentHash,
    markdownSha256: scan.markdownSha256,
    attempts: 0,
  };
  return reviewedFolderMatches(digest, review) ? review : undefined;
}

// Missing locator fields can retain evidence, but only a complete fresh pin can authorize a job.
function dormantReviewedFolderMatches(digest: Digest, review: ReviewedRescan) {
  if (
    digest.sourceFreshnessStatus === "stale" &&
    digest.staleQuarantineReason !== "identity-page-fetch-failed"
  )
    return false;
  const pendingSameFolder =
    digest.pendingContentHash === review.sourceContentHash &&
    digest.pendingGithubIdentity ===
      getSkillsShMirrorGithubVersion({
        ...digest,
        githubPath: review.path,
        githubCommit: review.commit,
        githubTreeSha: review.treeSha,
      });
  return reviewedFolderMatches(
    {
      ...digest,
      sourceFreshnessStatus: "observed-only",
      githubCommit: digest.githubCommit ?? review.commit,
      githubTreeSha: digest.githubTreeSha ?? review.treeSha,
      pendingContentHash:
        hasUnresolvedReviewedLocator(digest) || pendingSameFolder
          ? undefined
          : digest.pendingContentHash,
    },
    review,
  );
}

export function quarantineReviewedRescan(digest: Digest): ReviewedRescan | undefined {
  if (hasTerminalNonCleanScan(digest)) return undefined;
  const review =
    capturePublishedReview(
      hasUnresolvedReviewedLocator(digest) ? { ...digest, pendingContentHash: undefined } : digest,
    ) ?? digest.reviewedRescan;
  if (
    !review ||
    (digest.githubCommit && digest.githubTreeSha && review.commit !== digest.githubCommit) ||
    !dormantReviewedFolderMatches(digest, review) ||
    (digest.scan &&
      isCurrentSkillsShMirrorScan(digest) &&
      (digest.scan.githubContentHash !== review.githubContentHash ||
        digest.scan.markdownSha256 !== review.markdownSha256))
  )
    return undefined;
  return { ...review, readyAt: undefined };
}

export function pendingReviewedRescan(
  digest: Digest,
  scan: Pick<
    NonNullable<Digest["scan"]>,
    "commit" | "githubContentHash" | "markdownSha256" | "jobId"
  >,
): ReviewedRescan | undefined {
  const review = digest.reviewedRescan;
  if (
    !review ||
    hasTerminalNonCleanScan(digest) ||
    (digest.githubTreeSha !== undefined && review.commit !== scan.commit) ||
    review.githubContentHash !== scan.githubContentHash ||
    review.markdownSha256 !== scan.markdownSha256 ||
    !dormantReviewedFolderMatches(digest, review)
  )
    return undefined;
  // Keep the reservation during file preparation and only the prior receipt once the job exists.
  return scan.jobId
    ? {
        ...review,
        readyAt: undefined,
        scheduledAt: undefined,
        scheduledRunId: undefined,
        admissionStartedAt: undefined,
      }
    : review;
}

export function planReviewedRescan(
  existing: Digest,
  next: Digest,
  now: number,
  observation: Pick<
    Digest,
    | "sourceType"
    | "owner"
    | "repo"
    | "canonicalRepoUrl"
    | "githubPath"
    | "githubCommit"
    | "githubTreeSha"
    | "sourceContentHash"
  > = next,
): ReviewedRescan | undefined {
  if (!observation.githubCommit || !observation.githubTreeSha || next.pendingContentHash) {
    const review = quarantineReviewedRescan(existing);
    return review &&
      observation.sourceType === "github" &&
      buildSkillsShCanonicalGitHubRepo(observation) === review.repo &&
      observation.sourceContentHash === review.sourceContentHash &&
      (!observation.githubPath || observation.githubPath === review.path) &&
      (!observation.githubTreeSha || observation.githubTreeSha === review.treeSha) &&
      dormantReviewedFolderMatches(next, review)
      ? review
      : undefined;
  }
  const commit = next.githubCommit;
  if (!commit) return undefined;
  if (isCurrentSkillsShMirrorScan(next) && next.scan?.jobId) {
    return next.scan.status === "pending" ? pendingReviewedRescan(next, next.scan) : undefined;
  }
  // A rollback backend can leave the optional receipt behind when it writes a terminal verdict.
  const prior =
    !existing.active ||
    (existing.sourceFreshnessStatus === "stale" &&
      existing.staleQuarantineReason !== "identity-page-fetch-failed") ||
    hasTerminalNonCleanScan(existing)
      ? undefined
      : isPublicSkillsShMirrorDigest(existing)
        ? quarantineReviewedRescan(existing)
        : existing.reviewedRescan;
  if (prior && reviewedFolderMatches(next, prior) && commit !== prior.previousCommit) {
    if (prior.failure === "artifact-changed") return { ...prior, commit };
    if (prior.commit !== commit) {
      return {
        ...prior,
        commit,
        attempts: 0,
        readyAt: now,
        scheduledAt: undefined,
        scheduledRunId: undefined,
        admissionStartedAt: undefined,
        failure: undefined,
      };
    }
    if (
      prior.scheduledAt !== undefined &&
      (prior.scheduledAt + REVIEWED_RESCAN_LEASE_MS <= now ||
        existing.lastObservedRunId !== next.lastObservedRunId)
    ) {
      return {
        ...prior,
        readyAt: prior.attempts < MAX_REVIEWED_RESCAN_ATTEMPTS ? now : undefined,
        scheduledAt: undefined,
        scheduledRunId: undefined,
        admissionStartedAt: undefined,
        failure: prior.admissionStartedAt === undefined ? undefined : "admission-failed",
      };
    }
    if (
      prior.readyAt === undefined &&
      prior.scheduledAt === undefined &&
      prior.attempts < MAX_REVIEWED_RESCAN_ATTEMPTS
    )
      return { ...prior, readyAt: now };
    return prior;
  }
  return undefined;
}

export async function assertScheduledReviewedRescan(
  ctx: Pick<QueryCtx, "db">,
  digest: Digest,
  actorUserId: Id<"users">,
  runId: Id<"skillsShMirrorRuns">,
  commit: string,
  workflowRun: SkillsShMirrorWorkflowRun | undefined,
) {
  const [mirror, catalog] = await Promise.all([
    ctx.db
      .query("skillsShMirrorControls")
      .withIndex("by_key", (q) => q.eq("key", "global"))
      .unique(),
    ctx.db
      .query("skillsShCatalogControls")
      .withIndex("by_key", (q) => q.eq("key", "global"))
      .unique(),
  ]);
  const review = digest.reviewedRescan;
  if (
    !review ||
    review.scheduledRunId !== runId ||
    review.commit !== commit ||
    digest.githubCommit !== commit ||
    !reviewedFolderMatches(digest, review) ||
    !isCurrentReviewedRescanWorkflow(workflowRun, mirror?.workflowRun) ||
    mirror?.reviewedRescanActorUserId !== actorUserId ||
    mirror.enabled ||
    !mirror.paused ||
    mirror.activationLockToken ||
    mirror.latestCompletedLeaderboardRunId !== runId ||
    !catalog?.mirrorPublicVisibilityEnabled ||
    catalog.writesEnabled ||
    catalog.scanPlanningEnabled ||
    catalog.scanAdmissionEnabled
  )
    throw new ConvexError("skills.sh reviewed rescan is no longer authorized");
  return review;
}
