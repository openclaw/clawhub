import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import {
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

export function planReviewedRescan(
  existing: Digest,
  next: Digest,
  now: number,
): ReviewedRescan | undefined {
  const commit = next.githubCommit;
  if (!commit || (isCurrentSkillsShMirrorScan(next) && next.scan?.jobId)) return undefined;
  const prior = existing.reviewedRescan;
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
  const scan = existing.scan;
  if (
    !isPublicSkillsShMirrorDigest(existing) ||
    existing.securityHold ||
    scan?.kind !== "clawscan" ||
    !scan.jobId ||
    !existing.githubTreeSha ||
    !/^[a-f0-9]{40}$/.test(existing.githubTreeSha) ||
    scan.commit === commit
  )
    return undefined;
  const review = {
    repo: scan.repo,
    path: scan.path,
    treeSha: existing.githubTreeSha,
    commit,
    sourceContentHash: scan.sourceContentHash,
    previousCommit: scan.commit,
    previousRequestId: scan.requestId,
    previousJobId: scan.jobId,
    githubContentHash: scan.githubContentHash,
    markdownSha256: scan.markdownSha256,
    attempts: 0,
    readyAt: now,
  };
  return reviewedFolderMatches(next, review) ? review : undefined;
}

export async function assertScheduledReviewedRescan(
  ctx: Pick<QueryCtx, "db">,
  digest: Digest,
  actorUserId: Id<"users">,
  runId: Id<"skillsShMirrorRuns">,
  commit: string,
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
