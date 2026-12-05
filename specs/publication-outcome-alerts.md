# Publication outcome alerts

## Why this exists

Every skill or package upload is a publish attempt (`convex/publishAttempts.ts`).
After three failed checks it becomes terminally `failed`. The 5-minute
`prepublication_queue.snapshot` samples only `pending_checks`, so a terminal
failure leaves the sample: the queue looks healthier as uploads are abandoned.

In the December 2026 incident a scanner upgrade made the validator reject valid
SkillSpector reports. 205 uploads from 61 publishers ended `failed` over four
days (58, 44, 78 and 25 per day). Publishers noticed first. Publishers also
detected nine of the ten earlier scanner incidents. This signal must catch the
next such failure, whatever its shape, within about an hour.

## Intended behavior

- Each attempt's **first** terminal outcome is counted once, in the transaction
  that makes it terminal. Terminal outcomes are `finalized`, `blocked` (a real
  TruffleHog or ClawScan verdict) and `failed` (operational failure after the
  retry budget, missing A.I.G evidence, the unconfirmed-cleanup stop,
  unavailable staged target, or a finalization failure).
- Automatic retries stay in `pending_checks` and are never counted.
- An attempt that was already terminal once (it has `failedAt`, `blockedAt` or
  `finalizedAt`) and reaches a terminal state again after an operator retry is
  a **repeat**. Repeats are counted separately (`repeatOutcomes`). They never
  count as new uploads, never feed alert thresholds and never inflate the
  finalized count.
- A `publishAttempts` trigger in `convex/functions.ts` does the counting. Any
  mutation that writes a terminal status through the ClawHub mutation wrappers
  is therefore covered, including paths added later. Raw `_generated/server`
  mutations, such as historical migrations, bypass triggers by design.

## Failure classes

The class is derived server-side by `classifyPublishAttemptOutcome` in
`convex/lib/publicationOutcomes.ts`. It matches stored check and finalization
error text against a fixed, ordered allowlist. The schema validator in
`convex/lib/publicationOutcomeContract.ts` enforces that allowlist. Text that
matches nothing becomes `unknown`, and `unknown` is alertable like any other
class. A new failure shape must therefore page before anyone has named it.

Only the summaries of **failed** checks are consulted. A passing ClawScan
summary is prose written by the judge, so it can never choose a class.

Adding a class means adding the literal to the contract, a matcher and a test
with the real stored shape. Removing a class is a schema narrowing and needs a
migration.

## What is stored and logged

`publicationOutcomeRollups` has one row per UTC hour, kind, outcome and class:

- `attempts`: first terminal outcomes
- `repeatOutcomes`: repeats after an operator retry
- `publisherKeys`: up to 16 distinct internal owner publisher or user IDs,
  used only to count distinct publishers
- `updatedAt`

Rows expire 35 days after their hour starts. That covers the 24-hour window and
the 7-day quiet lookback with margin. The 5-minute evaluation deletes up to 50
expired rows per run.

`publicationOutcomeAlerts` holds the refire state: one row per rule and class.

Never store or log raw error text, file names, slugs, versions, report
contents, attempt IDs or publisher IDs in these tables or events. Logs carry
counts, class names, window bounds and rates only.

## Evaluation and delivery

The existing `prepublication-queue-health` cron runs every five minutes. It now
also calls `evaluatePublicationOutcomeAlertsInternal`, which reads the trailing
24 hourly buckets. It adds a `terminalOutcomes` summary to the existing
`prepublication_queue.snapshot` event:

- `lastHour` and `last24Hours`, each with:
  - `finalized`, `blocked` and `failed` counts
  - `repeatOutcomes`
  - `failedByClass` and `blockedByClass`
- `isEstimate`

If evaluation fails, the snapshot is still logged without that field, plus a
`publication_outcome.evaluation_failed` event that carries the error name only.

Alert rules:

| Rule        | Condition (defaults in `PUBLICATION_OUTCOME_ALERT_THRESHOLDS`)                                                                       | Refire cooldown |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------ | --------------- |
| `burst`     | At least 3 distinct attempts from at least 2 distinct publishers in one class within one UTC clock hour (current or previous bucket) | 6 hours         |
| `new_class` | At least 5 attempts in one class over the trailing 24 hours, with no failed attempts in that class in the 7 days before that window  | 24 hours        |

Both rules count first terminal outcomes only. Two classes are non-paging:
they appear in the summary but never alert.

- `compiled_python` is a deliberate rejection the publisher fixes by
  repackaging.
- `target_unavailable` means the publisher discarded or deleted the staged
  release before checks finished.

In the 30-day backtest, letting them page would have fired four times on
ordinary days (Nov 9, 11, 24 and 25).

### Backtest (production, Nov 4 – Dec 5, 2026)

The original thresholds were replayed every five minutes over production
terminal outcomes. Operator-retried attempts were restored to their original
failure time and class from the retry audit log.

- `burst` first fired Dec 1 at 01:25 UTC, 65 minutes after the first caveat
  failure went terminal (00:20). With the 6-hour cooldown it then re-fired 2–4
  times a day through Dec 4. It also fired Nov 9 for the November exit-code
  incident (E9).
- `new_class` fired Nov 7 at 07:45 UTC for E9 and Dec 1 at 01:25 UTC.
- Neither rule fired on any other day from Nov 4 to Nov 30.
- The finalization-failure cohorts of Nov 21–22 and Nov 28 came from a single
  publisher, and that class had appeared within the previous week. Neither rule
  fired on them; they are visible in the summary.

When a rule fires, the action logs one `publication_outcome.alert` event:

- `rule`, `outcomeClass`, `windowStart`, `windowEnd`
- `attempts`, `distinctPublishers`
- `finalizedInWindow`, `outcomesInWindow`, `failureRate`
- `alertedAt`

The refire state commits in the same mutation that decided to fire. A retried
or concurrent evaluation therefore cannot emit the same alert twice within the
cooldown.

Delivery follows the existing path for `prepublication_queue.snapshot`. Convex
console logs stream to Axiom, and Axiom monitors notify. This repository
defines no monitors. An Axiom monitor that matches any
`publication_outcome.alert` event must exist for the alert to reach a human.
The PR that added this note lists the exact query.

## Non-goals

- This does not change any verdict, retry, or recovery behavior.
- It does not count scanner sub-runs, worker runs or Actions runs, which are not
  uploads.
- It does not measure the runner-safety signal: repeated Docker custody stops
  on the same attempt. That needs its own alert.
