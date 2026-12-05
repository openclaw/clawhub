// Terminal publication outcome telemetry. See specs/publication-outcome-alerts.md.
//
// The queue snapshot only samples pending_checks rows, so an attempt that fails
// for good disappears from it. This module records each attempt's first
// terminal outcome in a small hourly rollup, keyed by a normalized class from a
// fixed allowlist, and evaluates alert rules over that rollup. Raw error text,
// file names, slugs and report contents never leave the attempt document.
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { Events, logErrorEvent } from "./observabilityEvents";
import type {
  PublicationOutcome,
  PublicationOutcomeAlertRule,
  PublicationOutcomeClass,
} from "./publicationOutcomeContract";

const HOUR_MS = 60 * 60 * 1000;

// Thresholds are deliberately simple constants: tune them here. The backtest in
// the PR that introduced them fired on Nov 7 and Dec 1 and stayed quiet on
// ordinary days in the preceding 30 days.
export const PUBLICATION_OUTCOME_ALERT_THRESHOLDS = {
  // One class, one clock hour: enough distinct uploads from enough publishers
  // that it is not a single publisher retrying one broken package.
  burst: { minAttempts: 3, minPublishers: 2, refireCooldownMs: 6 * HOUR_MS },
  // A class that was silent for the previous week and is now recurring.
  newClass: {
    minAttempts: 5,
    windowHours: 24,
    quietLookbackHours: 7 * 24,
    refireCooldownMs: 24 * HOUR_MS,
  },
} as const;

// Expected, publisher-caused outcomes: counted and logged, never paged. The
// compiled-Python guard is a deliberate rejection the publisher must fix by
// repackaging; an unavailable target means the publisher discarded or deleted
// the staged release before checks finished.
const NON_PAGING_FAILURE_CLASSES: ReadonlySet<PublicationOutcomeClass> = new Set([
  "compiled_python",
  "target_unavailable",
]);

// Bounded so a hot class cannot grow one rollup row; the alert needs only "≥ 2".
const MAX_PUBLISHER_KEYS_PER_ROLLUP = 16;
export const PUBLICATION_OUTCOME_ROLLUP_RETENTION_MS = 35 * 24 * HOUR_MS;

type FailureMatcher = readonly [PublicationOutcomeClass, RegExp];

// Ordered: the first match wins. Matchers see only server-stored worker
// summaries and fixed backend messages, and only their class leaves this file.
const FAILURE_CLASS_MATCHERS: readonly FailureMatcher[] = [
  ["cleanup_unconfirmed", /container cleanup (?:was unconfirmed|could not be confirmed)/i],
  ["compiled_python", /cannot safely inspect packaged Python bytecode/i],
  ["skillspector_provenance", /scanner skillspector did not complete with execution provenance/i],
  ["aig_evidence_missing", /A\.I\.G evidence is required before a skill can be published/i],
  ["clawscan_timeout", /\bclawscan timed out\b/i],
  ["aig_failed", /judge not started: scanner aig failed/i],
  ["skillspector_failed", /judge not started: scanner skillspector failed/i],
  [
    "scan_incomplete",
    /input_too_large|judge prompt too large|before returning a verdict: scan incomplete/i,
  ],
  [
    "judge_result_invalid",
    /ClawScan Decisions|ClawScan judge (?:result|dimension)|ClawScan artifact inspection|ClawScan finding \d/i,
  ],
  ["trufflehog_failed", /TruffleHog failed before returning a verdict/i],
  ["target_unavailable", /Pending (?:skill version|package release) (?:not found|discarded)/i],
  [
    "artifact_rejected",
    /tarball containing links|Unsafe tarball entry|links and special entries|tar (?:extraction )?(?:failed|exited)|extraction (?:failed|refused)/i,
  ],
  [
    "artifact_unavailable",
    /ClawPack artifact unavailable|Artifact file unavailable|name too long|ENAMETOOLONG/i,
  ],
];

function classifyFailureText(text: string | undefined): PublicationOutcomeClass | undefined {
  if (!text) return undefined;
  for (const [outcomeClass, pattern] of FAILURE_CLASS_MATCHERS) {
    if (pattern.test(text)) return outcomeClass;
  }
  return undefined;
}

type ClassifiableAttempt = Pick<
  Doc<"publishAttempts">,
  "status" | "checks" | "checkClaimLastError" | "finalizationLastError"
>;

export function classifyPublishAttemptOutcome(
  attempt: ClassifiableAttempt,
): PublicationOutcomeClass {
  if (attempt.status === "finalized") return "published";
  if (attempt.status === "blocked") {
    return attempt.checks.trufflehog.status === "blocked" ? "secret_detected" : "policy_blocked";
  }
  // A passing check's summary is judge-written prose; only failed checks are
  // consulted, so it can never steer the class.
  const checkText = [
    attempt.checkClaimLastError,
    attempt.checks.clawscan.status === "failed" ? attempt.checks.clawscan.summary : undefined,
    attempt.checks.trufflehog.status === "failed" ? attempt.checks.trufflehog.summary : undefined,
  ];
  for (const text of checkText) {
    const outcomeClass = classifyFailureText(text);
    if (outcomeClass) return outcomeClass;
  }
  if (attempt.finalizationLastError) {
    // Finalization runs only after both checks passed. Unrecognized finalization
    // errors still get a class, so a release-path regression is visible.
    return classifyFailureText(attempt.finalizationLastError) ?? "finalization_failed";
  }
  return "unknown";
}

function terminalOutcomeFor(status: Doc<"publishAttempts">["status"]): PublicationOutcome | null {
  return status === "finalized" || status === "blocked" || status === "failed" ? status : null;
}

function hourStartOf(at: number) {
  return Math.floor(at / HOUR_MS) * HOUR_MS;
}

type PublishAttemptChange =
  | { operation: "insert"; newDoc: Doc<"publishAttempts"> }
  | {
      operation: "update";
      oldDoc: Doc<"publishAttempts">;
      newDoc: Doc<"publishAttempts">;
    }
  | { operation: "delete"; oldDoc: Doc<"publishAttempts"> };

// Called from the publishAttempts trigger, inside the transaction that made
// the attempt terminal. Automatic retries stay in pending_checks, so only the
// final transition is counted. An attempt that was already terminal once (an
// operator retry keeps failedAt) is counted as a repeat, never a new upload.
export async function recordPublishAttemptTerminalOutcome(
  ctx: Pick<MutationCtx, "db">,
  change: PublishAttemptChange,
) {
  // Telemetry must never be the reason a publish transition fails: a broken
  // recorder is reported by a fixed event and the transition still commits.
  try {
    await recordTerminalOutcome(ctx, change);
  } catch (error) {
    logErrorEvent(Events.PublicationOutcomeRecordFailed, {
      errorName: error instanceof Error ? error.name : "unknown",
    });
  }
}

async function recordTerminalOutcome(ctx: Pick<MutationCtx, "db">, change: PublishAttemptChange) {
  if (change.operation === "delete") return;
  const attempt: Doc<"publishAttempts"> | null = change.newDoc ?? null;
  if (!attempt) return;
  const outcome = terminalOutcomeFor(attempt.status);
  if (!outcome) return;
  const previous = change.operation === "update" ? change.oldDoc : null;
  if (previous && previous.status === attempt.status) return;
  const repeat = Boolean(
    previous &&
    (previous.failedAt !== undefined ||
      previous.blockedAt !== undefined ||
      previous.finalizedAt !== undefined),
  );
  const outcomeClass = classifyPublishAttemptOutcome(attempt);
  const at =
    (outcome === "finalized"
      ? attempt.finalizedAt
      : outcome === "blocked"
        ? attempt.blockedAt
        : attempt.failedAt) ?? attempt.updatedAt;
  const hourStart = hourStartOf(at);
  const publisherKey = String(attempt.ownerPublisherId ?? attempt.ownerUserId ?? attempt.userId);

  const existing = await ctx.db
    .query("publicationOutcomeRollups")
    .withIndex("by_hour_kind_outcome_class", (q) =>
      q
        .eq("hourStart", hourStart)
        .eq("kind", attempt.kind)
        .eq("outcome", outcome)
        .eq("outcomeClass", outcomeClass),
    )
    .unique();
  if (!existing) {
    await ctx.db.insert("publicationOutcomeRollups", {
      hourStart,
      kind: attempt.kind,
      outcome,
      outcomeClass,
      attempts: repeat ? 0 : 1,
      repeatOutcomes: repeat ? 1 : 0,
      publisherKeys: repeat ? [] : [publisherKey],
      updatedAt: at,
    });
    return;
  }
  if (repeat) {
    await ctx.db.patch(existing._id, { repeatOutcomes: existing.repeatOutcomes + 1 });
    return;
  }
  const publisherKeys =
    existing.publisherKeys.includes(publisherKey) ||
    existing.publisherKeys.length >= MAX_PUBLISHER_KEYS_PER_ROLLUP
      ? existing.publisherKeys
      : [...existing.publisherKeys, publisherKey];
  await ctx.db.patch(existing._id, {
    attempts: existing.attempts + 1,
    publisherKeys,
    updatedAt: Math.max(existing.updatedAt, at),
  });
}

type RollupRow = Pick<
  Doc<"publicationOutcomeRollups">,
  | "hourStart"
  | "kind"
  | "outcome"
  | "outcomeClass"
  | "attempts"
  | "repeatOutcomes"
  | "publisherKeys"
>;

type OutcomeTotals = {
  finalized: number;
  blocked: number;
  failed: number;
  repeatOutcomes: number;
  failedByClass: Partial<Record<PublicationOutcomeClass, number>>;
  blockedByClass: Partial<Record<PublicationOutcomeClass, number>>;
};

function emptyTotals(): OutcomeTotals {
  return {
    finalized: 0,
    blocked: 0,
    failed: 0,
    repeatOutcomes: 0,
    failedByClass: {},
    blockedByClass: {},
  };
}

function addRow(totals: OutcomeTotals, row: RollupRow) {
  totals.repeatOutcomes += row.repeatOutcomes;
  if (row.attempts === 0) return;
  totals[row.outcome] += row.attempts;
  const byClass =
    row.outcome === "failed"
      ? totals.failedByClass
      : row.outcome === "blocked"
        ? totals.blockedByClass
        : null;
  if (byClass) byClass[row.outcomeClass] = (byClass[row.outcomeClass] ?? 0) + row.attempts;
}

function failureRate(classAttempts: number, totals: OutcomeTotals) {
  const outcomes = totals.finalized + totals.blocked + totals.failed;
  return outcomes === 0 ? 0 : Math.round((classAttempts / outcomes) * 10_000) / 10_000;
}

export type PublicationOutcomeAlertCandidate = {
  rule: PublicationOutcomeAlertRule;
  outcomeClass: PublicationOutcomeClass;
  windowStart: number;
  windowEnd: number;
  attempts: number;
  distinctPublishers: number;
  finalizedInWindow: number;
  outcomesInWindow: number;
  failureRate: number;
};

export type PublicationOutcomeSummary = {
  windowHours: number;
  lastHour: OutcomeTotals;
  last24Hours: OutcomeTotals;
};

// Pure evaluation over hourly rollups. `rows` must cover the trailing
// newClass.windowHours buckets ending at `now`. The caller confirms the quiet
// lookback for `new_class` candidates and applies refire cooldowns.
export function evaluatePublicationOutcomeRollups(rows: readonly RollupRow[], now: number) {
  const thresholds = PUBLICATION_OUTCOME_ALERT_THRESHOLDS;
  const currentHour = hourStartOf(now);
  const windowStart = currentHour - (thresholds.newClass.windowHours - 1) * HOUR_MS;
  const inWindow = rows.filter((row) => row.hourStart >= windowStart && row.hourStart <= now);

  const byHour = new Map<number, OutcomeTotals>();
  const last24Hours = emptyTotals();
  for (const row of inWindow) {
    addRow(last24Hours, row);
    const totals = byHour.get(row.hourStart) ?? emptyTotals();
    addRow(totals, row);
    byHour.set(row.hourStart, totals);
  }

  const candidates: PublicationOutcomeAlertCandidate[] = [];
  const pagingFailures = inWindow.filter(
    (row) =>
      row.outcome === "failed" &&
      row.attempts > 0 &&
      !NON_PAGING_FAILURE_CLASSES.has(row.outcomeClass),
  );

  // burst: the current clock hour and the one before it (late arrivals right
  // after rollover). Each bucket is evaluated on its own.
  for (const hourStart of [currentHour - HOUR_MS, currentHour]) {
    const hourTotals = byHour.get(hourStart) ?? emptyTotals();
    const byClass = new Map<PublicationOutcomeClass, { attempts: number; keys: Set<string> }>();
    for (const row of pagingFailures) {
      if (row.hourStart !== hourStart) continue;
      const entry = byClass.get(row.outcomeClass) ?? { attempts: 0, keys: new Set<string>() };
      entry.attempts += row.attempts;
      for (const key of row.publisherKeys) entry.keys.add(key);
      byClass.set(row.outcomeClass, entry);
    }
    for (const [outcomeClass, entry] of byClass) {
      if (
        entry.attempts < thresholds.burst.minAttempts ||
        entry.keys.size < thresholds.burst.minPublishers
      ) {
        continue;
      }
      candidates.push({
        rule: "burst",
        outcomeClass,
        windowStart: hourStart,
        windowEnd: hourStart + HOUR_MS,
        attempts: entry.attempts,
        distinctPublishers: entry.keys.size,
        finalizedInWindow: hourTotals.finalized,
        outcomesInWindow: hourTotals.finalized + hourTotals.blocked + hourTotals.failed,
        failureRate: failureRate(entry.attempts, hourTotals),
      });
    }
  }

  // new_class: the trailing window. Quiet-lookback confirmation is the caller's.
  const dailyByClass = new Map<PublicationOutcomeClass, { attempts: number; keys: Set<string> }>();
  for (const row of pagingFailures) {
    const entry = dailyByClass.get(row.outcomeClass) ?? { attempts: 0, keys: new Set<string>() };
    entry.attempts += row.attempts;
    for (const key of row.publisherKeys) entry.keys.add(key);
    dailyByClass.set(row.outcomeClass, entry);
  }
  for (const [outcomeClass, entry] of dailyByClass) {
    if (entry.attempts < thresholds.newClass.minAttempts) continue;
    candidates.push({
      rule: "new_class",
      outcomeClass,
      windowStart,
      windowEnd: currentHour + HOUR_MS,
      attempts: entry.attempts,
      distinctPublishers: entry.keys.size,
      finalizedInWindow: last24Hours.finalized,
      outcomesInWindow: last24Hours.finalized + last24Hours.blocked + last24Hours.failed,
      failureRate: failureRate(entry.attempts, last24Hours),
    });
  }

  const summary: PublicationOutcomeSummary = {
    windowHours: thresholds.newClass.windowHours,
    lastHour: byHour.get(currentHour) ?? emptyTotals(),
    last24Hours,
  };
  return { summary, candidates };
}

// Bounded read of the trailing evaluation window: rows per hour are bounded by
// kinds × outcomes × classes, so this is a few hundred small documents.
const MAX_ROLLUP_WINDOW_READS = 4_000;

export async function readPublicationOutcomeWindow(ctx: Pick<QueryCtx, "db">, now: number) {
  const windowStart =
    hourStartOf(now) - (PUBLICATION_OUTCOME_ALERT_THRESHOLDS.newClass.windowHours - 1) * HOUR_MS;
  const rows = await ctx.db
    .query("publicationOutcomeRollups")
    .withIndex("by_hour_kind_outcome_class", (q) => q.gte("hourStart", windowStart))
    .take(MAX_ROLLUP_WINDOW_READS + 1);
  return {
    rows: rows.slice(0, MAX_ROLLUP_WINDOW_READS),
    truncated: rows.length > MAX_ROLLUP_WINDOW_READS,
  };
}

export async function publicationOutcomeClassSeenBefore(
  ctx: Pick<QueryCtx, "db">,
  outcomeClass: PublicationOutcomeClass,
  windowStart: number,
) {
  const lookbackStart =
    windowStart - PUBLICATION_OUTCOME_ALERT_THRESHOLDS.newClass.quietLookbackHours * HOUR_MS;
  // Each class has at most kinds × outcomes rows per hour, so a short bounded
  // scan is enough to find one failed row with attempts.
  const rows = await ctx.db
    .query("publicationOutcomeRollups")
    .withIndex("by_class_and_hour", (q) =>
      q
        .eq("outcomeClass", outcomeClass)
        .gte("hourStart", lookbackStart)
        .lt("hourStart", windowStart),
    )
    .take(500);
  return rows.some((row) => row.outcome === "failed" && row.attempts > 0);
}

export function publicationOutcomeRefireCooldownMs(rule: PublicationOutcomeAlertRule) {
  return rule === "burst"
    ? PUBLICATION_OUTCOME_ALERT_THRESHOLDS.burst.refireCooldownMs
    : PUBLICATION_OUTCOME_ALERT_THRESHOLDS.newClass.refireCooldownMs;
}
