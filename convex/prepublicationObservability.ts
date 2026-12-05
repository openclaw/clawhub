import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery } from "./functions";
import { runMutationRef, runQueryRef } from "./lib/functionRefs";
import { Events, logErrorEvent, logEvent } from "./lib/observabilityEvents";
import {
  evaluatePublicationOutcomeRollups,
  PUBLICATION_OUTCOME_ROLLUP_RETENTION_MS,
  type PublicationOutcomeAlertCandidate,
  type PublicationOutcomeSummary,
  publicationOutcomeClassSeenBefore,
  publicationOutcomeRefireCooldownMs,
  readPublicationOutcomeWindow,
} from "./lib/publicationOutcomes";

const MAX_PREPUBLICATION_QUEUE_HEALTH_READS = 512;
// Expired rollup rows are removed a few at a time on each 5-minute evaluation.
const MAX_EXPIRED_ROLLUP_DELETES = 50;

type PrePublicationQueueHealth = {
  snapshotAt: number;
  pendingChecks: number;
  pendingChecksIsEstimate: boolean;
  readyChecks: number;
  activeClaims: number;
  retryBackoffChecks: number;
  timeoutPending: number;
  scannerFailurePending: number;
  oldestPendingAgeSeconds: number;
  oldestReadyAgeSeconds: number;
  oldestReadyWaitAgeSeconds: number;
};

type PublicationOutcomeEvaluation = {
  terminalOutcomes: PublicationOutcomeSummary & { isEstimate: boolean };
  alerts: PublicationOutcomeAlertCandidate[];
};

const internalRefs = internal as unknown as {
  prepublicationObservability: {
    getPrePublicationQueueHealthInternal: unknown;
    evaluatePublicationOutcomeAlertsInternal: unknown;
  };
};

function isReady(attempt: Doc<"publishAttempts">, snapshotAt: number) {
  return (attempt.checkClaimExpiresAt ?? 0) <= snapshotAt;
}

function isClawScanTimeout(attempt: Doc<"publishAttempts">) {
  return attempt.checks.clawscan.summary?.toLowerCase().includes("timed out") ?? false;
}

export const getPrePublicationQueueHealthInternal = internalQuery({
  args: {},
  handler: async (ctx): Promise<PrePublicationQueueHealth> => {
    const snapshotAt = Date.now();
    const pendingAttempts = await ctx.db
      .query("publishAttempts")
      .withIndex("by_status_and_created", (q) => q.eq("status", "pending_checks"))
      .order("asc")
      .take(MAX_PREPUBLICATION_QUEUE_HEALTH_READS + 1);
    const sampledAttempts = pendingAttempts.slice(0, MAX_PREPUBLICATION_QUEUE_HEALTH_READS);
    const readyAttempts = sampledAttempts.filter((attempt) => isReady(attempt, snapshotAt));
    // Scanner failures reuse the lease deadline for retry backoff, but clear
    // the claim ID. A future deadline alone does not establish worker ownership.
    const activeClaims = sampledAttempts.filter(
      (attempt) => !isReady(attempt, snapshotAt) && Boolean(attempt.checkClaimId),
    ).length;
    const oldestPendingAttempt = sampledAttempts[0];
    const oldestReadyAttempt = readyAttempts[0];

    return {
      snapshotAt,
      pendingChecks: sampledAttempts.length,
      pendingChecksIsEstimate: pendingAttempts.length > MAX_PREPUBLICATION_QUEUE_HEALTH_READS,
      readyChecks: readyAttempts.length,
      activeClaims,
      retryBackoffChecks: sampledAttempts.length - readyAttempts.length - activeClaims,
      timeoutPending: sampledAttempts.filter(isClawScanTimeout).length,
      scannerFailurePending: sampledAttempts.filter(
        (attempt) => attempt.checks.clawscan.status === "failed",
      ).length,
      oldestPendingAgeSeconds: oldestPendingAttempt
        ? Math.max(0, Math.floor((snapshotAt - oldestPendingAttempt.createdAt) / 1000))
        : 0,
      oldestReadyAgeSeconds: oldestReadyAttempt
        ? Math.max(0, Math.floor((snapshotAt - oldestReadyAttempt.createdAt) / 1000))
        : 0,
      // Preserve the existing upload-age alert above. This separate metric
      // measures the current ready interval, excluding scan leases and backoff.
      oldestReadyWaitAgeSeconds: readyAttempts.reduce(
        (oldest, attempt) =>
          Math.max(
            oldest,
            Math.floor(
              (snapshotAt - Math.max(attempt.createdAt, attempt.checkClaimExpiresAt ?? 0)) / 1000,
            ),
          ),
        0,
      ),
    };
  },
});

// Reads the trailing day of terminal-outcome rollups, decides which alerts are
// newly due and records that they fired. A mutation, so the refire cooldown
// commits atomically with the decision; the action logs only after commit.
export const evaluatePublicationOutcomeAlertsInternal = internalMutation({
  args: {},
  handler: async (ctx): Promise<PublicationOutcomeEvaluation> => {
    const now = Date.now();
    const { rows, truncated } = await readPublicationOutcomeWindow(ctx, now);
    const { summary, candidates } = evaluatePublicationOutcomeRollups(rows, now);

    const alerts: PublicationOutcomeAlertCandidate[] = [];
    const firedThisRun = new Set<string>();
    for (const candidate of candidates) {
      const key = `${candidate.rule}:${candidate.outcomeClass}`;
      // Both burst buckets can qualify in one run; one event covers the class.
      if (firedThisRun.has(key)) continue;
      if (
        candidate.rule === "new_class" &&
        (await publicationOutcomeClassSeenBefore(
          ctx,
          candidate.outcomeClass,
          candidate.windowStart,
        ))
      ) {
        continue;
      }
      const state = await ctx.db
        .query("publicationOutcomeAlerts")
        .withIndex("by_rule_and_class", (q) =>
          q.eq("rule", candidate.rule).eq("outcomeClass", candidate.outcomeClass),
        )
        .unique();
      if (state && now - state.lastFiredAt < publicationOutcomeRefireCooldownMs(candidate.rule)) {
        continue;
      }
      if (state) await ctx.db.patch(state._id, { lastFiredAt: now });
      else {
        await ctx.db.insert("publicationOutcomeAlerts", {
          rule: candidate.rule,
          outcomeClass: candidate.outcomeClass,
          lastFiredAt: now,
        });
      }
      firedThisRun.add(key);
      alerts.push(candidate);
    }

    const expired = await ctx.db
      .query("publicationOutcomeRollups")
      .withIndex("by_hour_kind_outcome_class", (q) =>
        q.lt("hourStart", now - PUBLICATION_OUTCOME_ROLLUP_RETENTION_MS),
      )
      .take(MAX_EXPIRED_ROLLUP_DELETES);
    for (const row of expired) await ctx.db.delete(row._id);

    return { terminalOutcomes: { ...summary, isEstimate: truncated }, alerts };
  },
});

export const logPrePublicationQueueHealthInternal = internalAction({
  args: {},
  handler: async (ctx): Promise<PrePublicationQueueHealth> => {
    const snapshot = await runQueryRef<PrePublicationQueueHealth>(
      ctx,
      internalRefs.prepublicationObservability.getPrePublicationQueueHealthInternal,
      {},
    );
    // Terminal outcomes are logged beside the pending queue: a shrinking queue
    // can mean uploads are being abandoned, not drained.
    let evaluation: PublicationOutcomeEvaluation | null = null;
    try {
      evaluation = await runMutationRef<PublicationOutcomeEvaluation>(
        ctx,
        internalRefs.prepublicationObservability.evaluatePublicationOutcomeAlertsInternal,
        {},
      );
    } catch (error) {
      // Never lose the queue snapshot (and its existing monitor) to this
      // newer evaluation; a missing terminalOutcomes field is the signal.
      logErrorEvent(Events.PublicationOutcomeEvaluationFailed, {
        errorName: error instanceof Error ? error.name : "unknown",
      });
    }
    logEvent(Events.PrePublicationQueueSnapshot, {
      ...snapshot,
      ...(evaluation ? { terminalOutcomes: evaluation.terminalOutcomes } : {}),
    });
    for (const alert of evaluation?.alerts ?? []) {
      logEvent(Events.PublicationOutcomeAlert, { ...alert, alertedAt: snapshot.snapshotAt });
    }
    return snapshot;
  },
});
