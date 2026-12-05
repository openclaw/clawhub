import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import {
  isAdjudicableSkillSpectorResult,
  isUsableSkillSpectorReport,
} from "./skillSpectorReportPolicy";

const unit = z.number().finite().min(0).max(1);
const verdict = z.enum(["benign", "suspicious", "malicious"]);
const dimension = z.strictObject({ status: z.enum(["ok", "note", "concern"]), confidence: unit });
export const decisionDimensionLabels = {
  purpose_capability: "Purpose & Capability",
  instruction_scope: "Instruction Scope",
  install_mechanism: "Install Mechanism",
  environment_proportionality: "Credentials",
  persistence_privilege: "Persistence & Privilege",
};
const decisionSchema = z.strictObject({
  verdict,
  confidence: z.enum(["high", "medium", "low"]),
  dimensions: z.strictObject({
    purpose_capability: dimension,
    instruction_scope: dimension,
    install_mechanism: dimension,
    environment_proportionality: dimension,
    persistence_privilege: dimension,
  }),
  scan_findings_in_context: z.array(
    z.strictObject({
      ruleId: z.string(),
      scanner: z.string(),
      expected_for_purpose: z.boolean(),
      probability: unit,
    }),
  ),
  decision: z.strictObject({
    api: z.literal("decisions"),
    endpointHost: z.string().trim().min(1),
    requestedModel: z.string().trim().min(1),
    model: z.string().trim().min(1),
    latencyMs: z.number().int().nonnegative(),
    httpAttempts: z.number().int().positive(),
    usage: z.record(z.string(), z.unknown()),
    input: z.record(z.string(), z.unknown()),
    verdict: z.strictObject({
      choice: verdict,
      confidence: unit,
      probabilities: z.record(z.string(), unit),
    }),
    signals: z.record(z.string(), unit),
  }),
});
// The scanner-only Codex profile uses the same typed dimensions but never
// supplies Decisions probabilities/provenance or an artifact-inspection receipt.
const evidenceJudgeSchema = decisionSchema.omit({ decision: true });
export function isEvidenceOnlyCodexRun(run: Record<string, unknown>) {
  const judge = object(run.judge);
  // Native output deliberately omits the rendered shell command, which may
  // contain secrets. Identify its built-in evidence schema/prompt provenance.
  return (
    typeof judge?.outputSchemaPath === "string" &&
    /(?:^|\/)evidence-judge\.schema\.json$/.test(judge.outputSchemaPath) &&
    typeof judge.promptPath === "string" &&
    /(?:^|\/)evidence-judge\.md$/.test(judge.promptPath)
  );
}
export function isTypedScannerJudgeRun(run: Record<string, unknown>) {
  return isDecisionsRun(run) || isEvidenceOnlyCodexRun(run);
}
const overviewSchema = z.strictObject({
  summary: z.string(),
  dimensions: z.strictObject({
    purpose_capability: z.string(),
    instruction_scope: z.string(),
    install_mechanism: z.string(),
    environment_proportionality: z.string(),
    persistence_privilege: z.string(),
  }),
  scan_findings_in_context: z.array(z.strictObject({ ruleId: z.string(), note: z.string() })),
  user_guidance: z.string(),
});
export function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
export function isDecisionsRun(run: Record<string, unknown>) {
  return Object.hasOwn(object(object(run.judge)?.result) ?? {}, "decision");
}
function validTime(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}
// Timestamps alone are not execution evidence. Injected --scanner-result entries
// and synthetic startedAt fields must not count as scanner invocations.
export function hasScannerExecution(value: unknown) {
  const scanner = object(value);
  return Boolean(
    scanner &&
    ["completed", "failed", "partial"].includes(String(scanner.status)) &&
    validTime(scanner.startedAt) &&
    validTime(scanner.completedAt) &&
    Date.parse(scanner.completedAt) >= Date.parse(scanner.startedAt) &&
    Number.isSafeInteger(scanner.durationMs) &&
    (scanner.durationMs as number) >= 0 &&
    Array.isArray(scanner.command) &&
    scanner.command.length > 0 &&
    scanner.command[0] !== "scanner-result" &&
    scanner.command.every((arg) => typeof arg === "string" && arg.length > 0) &&
    Number.isSafeInteger(scanner.exitCode) &&
    (scanner.exitCode as number) >= 0 &&
    (scanner.exitCode as number) <= 255,
  );
}
// A ClawScan judge refusal by size is worth retrying unless the evidence is far
// over the limit: SkillSpector's own model calls make the same upload's prompt
// vary between runs (median 3%, 90th percentile 14%, maximum 29% across 297
// retried large attempts). At 30% or more over the limit on a measured
// dimension, a retry of the same bytes cannot plausibly fit.
const NON_RETRYABLE_SIZE_MARGIN = 1.3;
export type NonRetryableClawScanFailure =
  | "input_too_large"
  | "staged_synthesis_too_large"
  | "staged_delivery_not_allowed";
function farOverLimit(size: unknown, limit: unknown) {
  return (
    Number.isSafeInteger(size) &&
    Number.isSafeInteger(limit) &&
    (limit as number) > 0 &&
    (size as number) >= NON_RETRYABLE_SIZE_MARGIN * (limit as number)
  );
}
export function deterministicJudgeFailure(
  run: Record<string, unknown> | undefined,
): NonRetryableClawScanFailure | undefined {
  const judge = object(run?.judge);
  const code = judge?.errorCode;
  const input = object(judge?.input);
  if (judge?.status !== "failed" || judge.commandStarted !== false || !input) return;
  // The single prompt that was never sent.
  if (
    code === "input_too_large" &&
    (farOverLimit(input.singleChars, input.maxChars) ||
      farOverLimit(input.singleEstimatedTokens, input.maxEstimatedTokens))
  )
    return "input_too_large";
  // The severity floor alone did not fit the staged verdict prompt, before any
  // review command started.
  if (
    code === "staged_synthesis_too_large" &&
    (farOverLimit(input.chars, input.maxChars) ||
      farOverLimit(input.estimatedTokens, input.maxEstimatedTokens))
  )
    return "staged_synthesis_too_large";
  // Other staged codes (evidence over chunk caps, setup failures that may be
  // a cancelled or timed-out run) keep the normal retry budget.
}

// Staged delivery (ClawScan judge.stagedReview) adds model review calls whose
// output reaches the verdict. ClawHub admits it only when explicitly enabled,
// after a real-model qualification; ClawScan's built-in profiles keep it off.
export function stagedJudgeDeliveryAllowed(env: NodeJS.ProcessEnv = process.env) {
  return env.CLAWHUB_CLAWSCAN_ALLOW_STAGED_JUDGE === "true";
}
export function judgeDelivery(judge: Record<string, unknown> | undefined) {
  if (!judge || (judge.input === undefined && judge.review === undefined)) return "single";
  const input = object(judge.input);
  if (input?.delivery === "single" && judge.review === undefined) return "single";
  if (input?.delivery === "staged" && object(judge.review)) return "staged";
  return "invalid";
}
const sha256Hex = /^[a-f0-9]{64}$/;
// Every manifest item must be assigned to a completed review chunk, the chunk
// counts must agree, and the manifest digest must match its content.
export function validateStagedReview(value: unknown) {
  const review = object(value);
  const manifest = review?.manifest;
  const chunks = review?.chunks;
  if (
    !review ||
    !Array.isArray(manifest) ||
    !Array.isArray(chunks) ||
    !Number.isSafeInteger(review.items) ||
    (review.items as number) < 1 ||
    manifest.length !== review.items ||
    chunks.length < 1 ||
    chunks.length > 8 ||
    typeof review.manifestSha256 !== "string" ||
    createHash("sha256").update(JSON.stringify(manifest)).digest("hex") !== review.manifestSha256
  )
    throw new Error("ClawScan staged judge review record was incomplete");
  const perChunk = new Array<number>(chunks.length).fill(0);
  const refs = new Set<string>();
  for (const entry of manifest) {
    const item = object(entry);
    const chunk = item?.chunk;
    if (
      !item ||
      typeof item.ref !== "string" ||
      !item.ref ||
      refs.has(item.ref) ||
      typeof item.sha256 !== "string" ||
      !sha256Hex.test(item.sha256) ||
      !Number.isSafeInteger(chunk) ||
      (chunk as number) < 1 ||
      (chunk as number) > chunks.length
    )
      throw new Error("ClawScan staged judge manifest item was not assigned to a review chunk");
    refs.add(item.ref);
    perChunk[(chunk as number) - 1]! += 1;
  }
  chunks.forEach((entry, index) => {
    const chunk = object(entry);
    if (
      !chunk ||
      chunk.index !== index + 1 ||
      chunk.status !== "completed" ||
      chunk.items !== perChunk[index] ||
      !Number.isSafeInteger(chunk.attempts) ||
      (chunk.attempts as number) < 1 ||
      (chunk.attempts as number) > 2
    )
      throw new Error("ClawScan staged judge review chunk was incomplete");
  });
}

// Review model calls of a staged judge, counted like judge attempts: unknown
// when a failed attempt has no start record.
function stagedReviewAccounting(judge: Record<string, unknown>) {
  const chunks = object(judge.review)?.chunks;
  if (!Array.isArray(chunks)) return { invocations: 0, failures: 0 };
  let invocations = 0;
  let failures = 0;
  for (const entry of chunks) {
    const attempts = object(entry)?.attemptResults;
    if (attempts === undefined) continue;
    if (!Array.isArray(attempts)) return;
    for (const value of attempts) {
      const attempt = object(value);
      if (!attempt) return;
      if (attempt.status === "failed" && attempt.commandStarted === undefined) return;
      if (attempt.commandStarted === false) continue;
      invocations += 1;
      if (attempt.status !== "completed") failures += 1;
    }
  }
  return { invocations, failures };
}

export function decisionsJudgeAccounting(run: Record<string, unknown>) {
  const judge = object(run.judge);
  if (!judge) return;
  const reviews = stagedReviewAccounting(judge);
  // A typed ClawScan failure before the verdict command (input too large or a
  // staged review that could not complete) has no verdict attempts.
  if (
    judge.status === "failed" &&
    typeof judge.errorCode === "string" &&
    (judge.attempts === undefined || (Array.isArray(judge.attempts) && !judge.attempts.length))
  ) {
    return reviews
      ? {
          judgeInvocations: reviews.invocations,
          judgeOperationalFailures: reviews.failures,
          recoveredReceiptRetries: 0,
        }
      : { judgeInvocations: null, judgeOperationalFailures: null, recoveredReceiptRetries: 0 };
  }
  if (!Array.isArray(judge.attempts) || !judge.attempts.length || judge.attempts.length > 2) return;
  const attempts = judge.attempts.map(object);
  if (
    attempts.some(
      (attempt) =>
        !attempt ||
        (attempt.commandStarted !== undefined && typeof attempt.commandStarted !== "boolean") ||
        !["completed", "failed"].includes(String(attempt.status)) ||
        typeof attempt.error !== "string" ||
        !Object.hasOwn(attempt, "result") ||
        !Number.isSafeInteger(attempt.durationMs) ||
        (attempt.durationMs as number) < 0 ||
        (attempt.status === "completed" &&
          (attempt.commandStarted === false || attempt.error !== "" || !object(attempt.result))) ||
        (attempt.status === "failed" && !attempt.error.trim()),
    )
  )
    return;
  const last = attempts.at(-1)!;
  if (
    last.status !== judge.status ||
    last.error !== judge.error ||
    last.commandStarted !== judge.commandStarted ||
    !isDeepStrictEqual(last.result, judge.result)
  )
    return;
  if (
    attempts.length === 2 &&
    (attempts[0]!.status !== "failed" ||
      attempts[0]!.commandStarted === false ||
      !String(attempts[0]!.error).includes("JSON"))
  )
    return;
  // Native Docker deliberately omits positive shell-start flags. Completed
  // validated output proves an invocation; a failed unknown-start attempt does
  // not justify inventing execution/failure counts. Preserve that uncertainty.
  const unknownFailedStart =
    !reviews ||
    attempts.some(
      (attempt) => attempt!.status === "failed" && attempt!.commandStarted === undefined,
    );
  // Staged review calls are model invocations too.
  return {
    judgeInvocations: unknownFailedStart
      ? null
      : reviews.invocations +
        attempts.filter(
          (attempt) => attempt!.commandStarted === true || attempt!.status === "completed",
        ).length,
    judgeOperationalFailures: unknownFailedStart
      ? null
      : reviews.failures +
        attempts.filter(
          (attempt) => attempt!.commandStarted === true && attempt!.status === "failed",
        ).length,
    recoveredReceiptRetries: 0,
  };
}
export function validateAigMcpReport(value: unknown) {
  const document = object(value);
  if (
    document?.version !== "2.1.0" ||
    !Array.isArray(document.runs) ||
    document.runs.length !== 1
  ) {
    throw new Error("ClawScan AIG MCP report must contain one SARIF run");
  }
  const run = object(document.runs[0]);
  const driver = object(object(run?.tool)?.driver);
  const properties = object(run?.properties);
  if (
    !run ||
    driver?.name !== "aig-mcp-scan" ||
    !Array.isArray(run.results) ||
    properties?.scanNote !== "complete" ||
    (run.invocations !== undefined &&
      (!Array.isArray(run.invocations) ||
        !run.invocations.length ||
        run.invocations.some((entry) => {
          const invocation = object(entry);
          return (
            !invocation ||
            invocation.executionSuccessful !== true ||
            Object.entries(invocation).some(
              ([key, value]) => key.toLowerCase() === "executionsuccessful" && value !== true,
            )
          );
        })))
  ) {
    throw new Error("ClawScan AIG MCP report lacked successful complete execution evidence");
  }
  // AIG MCP 0.2.0 does not emit invocations. If supplied, validate them strictly.
  // Native adapter success and the qualified image own provider/exhaustion and
  // confined ranged-read checks; no property-name guess substitutes for them.
  return document;
}
const scannerCount = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const completedSkillSpectorAccounting = z
  .object({
    total_components: scannerCount,
    scanned_components: scannerCount,
    fully_inspected_files: scannerCount,
    partially_inspected_files: scannerCount,
    entirely_uninspected_files: scannerCount,
    findings_before_filtering: scannerCount.nullish(),
    findings_after_filtering: scannerCount.nullish(),
    analyzer_statuses: z
      .array(
        z
          .object({
            planned_work: scannerCount.nullish(),
            completed: scannerCount.nullish(),
            partial: scannerCount.nullish(),
            skipped: scannerCount.nullish(),
            failed: scannerCount.nullish(),
            unaccounted: scannerCount.nullish(),
          })
          .passthrough(),
      )
      .nullish(),
    coverage_percent: z.number().finite().min(0).max(100),
  })
  .passthrough()
  .refine(
    (accounting) =>
      accounting.fully_inspected_files +
        accounting.partially_inspected_files +
        accounting.entirely_uninspected_files ===
        accounting.total_components &&
      accounting.scanned_components <= accounting.total_components &&
      (accounting.findings_before_filtering == null ||
        accounting.findings_after_filtering == null ||
        accounting.findings_after_filtering <= accounting.findings_before_filtering),
  );

function workCount(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

// Upstream treats only completed and not-applicable analyzers as free of
// limitations. Require every counter explicitly so a missing field cannot pass,
// and require at least one analyzer that actually completed planned work.
function fullyAccountedSkillSpectorAnalyzers(value: unknown) {
  if (!Array.isArray(value) || value.length === 0) return false;
  let completedWork = false;
  for (const entry of value) {
    const row = object(entry);
    const counts = ["planned_work", "completed", "partial", "skipped", "failed", "unaccounted"];
    if (!row || !counts.every((key) => workCount(row[key]))) return false;
    const planned = row.planned_work as number;
    if (
      row.completed !== planned ||
      row.partial !== 0 ||
      row.skipped !== 0 ||
      row.failed !== 0 ||
      row.unaccounted !== 0
    )
      return false;
    if (row.status === "not_applicable") {
      if (planned !== 0) return false;
    } else if (row.status === "completed") {
      if (planned > 0) completedWork = true;
    } else return false;
  }
  return completedWork;
}

// SkillSpector's ledger counts missing referenced files as caveats, not gaps in
// inspection of the submitted components. Check that distinction, not just the label.
// Mirrors SkillSpector's own rule (inspection_ledger.py): complete_with_caveats is
// a nonempty ledger of only reference_missing exceptions, no limitations, and no
// partially or entirely uninspected components. Additionally demand positive
// evidence of inspection: an empty upload also reports 0 === 0 and 100%.
function completeSkillSpectorAccounting(
  raw: Record<string, unknown>,
  accounting: Record<string, unknown>,
) {
  if (accounting.status === "complete") return true;
  return (
    accounting.status === "complete_with_caveats" &&
    workCount(accounting.total_components) &&
    accounting.total_components > 0 &&
    // Classified scope exclusions are listed as components but are not counted
    // in the coverage total, so the inventory may exceed it but never fall short.
    Array.isArray(raw.components) &&
    raw.components.length >= accounting.total_components &&
    (accounting.scope_exclusions == null ||
      (Array.isArray(accounting.scope_exclusions) &&
        accounting.scope_exclusions.every((value) => {
          const row = object(value);
          return row?.outcome === "out_of_scope" && row.fatal === false;
        }))) &&
    fullyAccountedSkillSpectorAnalyzers(accounting.analyzer_statuses) &&
    accounting.scanned_components === accounting.total_components &&
    accounting.fully_inspected_files === accounting.total_components &&
    accounting.partially_inspected_files === 0 &&
    accounting.entirely_uninspected_files === 0 &&
    accounting.coverage_percent === 100 &&
    Array.isArray(accounting.limitations) &&
    accounting.limitations.length === 0 &&
    Array.isArray(accounting.ledger_exceptions) &&
    accounting.ledger_exceptions.length > 0 &&
    accounting.ledger_exceptions.every((value) => {
      const row = object(value);
      return row?.reason_code === "reference_missing" && row.fatal === false;
    })
  );
}

// SkillSpector's findings exit (1) is not a process crash. Native ClawScan
// retains "exit status 1" plus stderr even after validating a complete report.
// Admit only explicit successful, complete findings evidence; never rewrite it.
function completedSkillSpectorFindings(scanner: Record<string, unknown>) {
  const raw = object(scanner.raw);
  const completeness = object(raw?.analysis_completeness);
  return (
    scanner.status === "completed" &&
    scanner.exitCode === 1 &&
    typeof scanner.error === "string" &&
    (scanner.error === "" || /^exit status 1(?:: |$)/.test(scanner.error)) &&
    raw?.execution_successful === true &&
    completeness?.execution_successful === true &&
    completeness.is_complete === true &&
    completeSkillSpectorAccounting(raw, completeness) &&
    completedSkillSpectorAccounting.safeParse(completeness).success &&
    Array.isArray(raw.issues) &&
    raw.issues.length > 0 &&
    // Validate native issues themselves: a findings alias must not mask them.
    raw.issues.every((issue) => {
      const finding = object(issue);
      return finding && Object.keys(finding).length > 0;
    }) &&
    isUsableSkillSpectorReport(raw)
  );
}

export type ClawHubProfile = "clawhub" | "clawhub-template";

export function validateDecisionsRun(
  run: Record<string, unknown>,
  scannerSet: readonly string[],
  expectedProfile: ClawHubProfile = "clawhub",
) {
  // The profile alone does not prove that native target detection selected the
  // Template-aware AIG prompt (an invalid marker can resolve to another kind).
  if (expectedProfile === "clawhub-template" && object(run.target)?.kind !== "template") {
    throw new Error("ClawScan Template scan requires native target.kind=template");
  }
  if (
    expectedProfile === "clawhub-template" &&
    (scannerSet.length !== 1 || scannerSet[0] !== "aig-mcp" || !isEvidenceOnlyCodexRun(run))
  ) {
    throw new Error(
      "ClawScan Template scan requires only aig-mcp and the evidence-only Codex judge",
    );
  }
  if (
    run.schemaVersion !== "clawscan-run-v1" ||
    run.profile !== expectedProfile ||
    run.status !== "completed" ||
    run.complete !== true ||
    run.configSource !== "built-in" ||
    !validTime(run.startedAt) ||
    !validTime(run.completedAt) ||
    Date.parse(run.completedAt) < Date.parse(run.startedAt)
  ) {
    throw new Error("ClawScan Decisions requires a valid completed native run");
  }
  const scanners = object(run.scanners);
  if (!scanners || !Object.values(scanners).some(hasScannerExecution)) {
    throw new Error("ClawScan Decisions has no actual scanner execution");
  }
  if (scannerSet.includes("aig-mcp") && Object.keys(scanners).some((id) => id !== "aig-mcp")) {
    throw new Error("ClawScan native MCP scan must contain only aig-mcp");
  }
  for (const id of scannerSet) {
    const scanner = object(scanners[id]);
    if (
      !scanner ||
      // Coverage gaps and findings exits are evidence for the completed judge,
      // not execution failure. Only SkillSpector has these bounded exceptions.
      (!(
        id === "skillspector" &&
        (isAdjudicableSkillSpectorResult(scanner) || completedSkillSpectorFindings(scanner))
      ) &&
        (scanner.status !== "completed" || scanner.error !== "" || scanner.exitCode !== 0)) ||
      !hasScannerExecution(scanner) ||
      (id === "aig-mcp" &&
        (!Array.isArray(scanner.command) || scanner.command[0] !== "aig-mcp-scan")) ||
      !object(scanner.raw)
    ) {
      throw new Error("ClawScan scanner " + id + " did not complete with execution provenance");
    }
  }
  const judge = object(run.judge);
  const evidenceOnly = isEvidenceOnlyCodexRun(run);
  if (
    !judge ||
    judge.status !== "completed" ||
    judge.error !== "" ||
    judge.commandStarted === false ||
    (!evidenceOnly &&
      (typeof judge.command !== "string" || !judge.command.includes("clawscan-decisions-judge"))) ||
    !/^[a-f0-9]{64}$/.test(String(judge.outputSchemaSha256)) ||
    !/^[a-f0-9]{64}$/.test(String(judge.promptSha256)) ||
    !decisionsJudgeAccounting(run)
  ) {
    throw new Error("ClawScan Decisions judge completion/provenance was invalid");
  }
  const delivery = judgeDelivery(judge);
  if (delivery === "invalid") throw new Error("ClawScan judge delivery record was invalid");
  if (delivery === "staged") {
    if (!evidenceOnly || !stagedJudgeDeliveryAllowed())
      throw new Error("ClawScan staged judge delivery is not enabled in ClawHub");
    validateStagedReview(judge.review);
  }
  const parsed = evidenceOnly
    ? evidenceJudgeSchema.safeParse(judge.result)
    : decisionSchema.safeParse(judge.result);
  if (!parsed.success) throw new Error("ClawScan Decisions judge result did not match its schema");
  const result = parsed.data;
  const decision = evidenceOnly ? undefined : decisionSchema.parse(judge.result).decision;
  if (decision) {
    const confidence = decision.verdict.confidence;
    if (
      result.verdict !== decision.verdict.choice ||
      result.confidence !== (confidence >= 0.8 ? "high" : confidence >= 0.5 ? "medium" : "low")
    ) {
      throw new Error("ClawScan Decisions verdict/confidence disagreed with decision evidence");
    }
  }
  const overview = object(run.overview);
  const prose =
    overview?.status === "completed" &&
    overview.error === "" &&
    (overview.commandStarted === undefined || overview.commandStarted === true)
      ? overviewSchema.safeParse(overview.result)
      : undefined;
  const details = prose?.success ? prose.data : undefined;
  return {
    status: result.verdict === "benign" ? "clean" : result.verdict,
    verdict: result.verdict,
    confidence: result.confidence,
    ...(decision
      ? { model: decision.model }
      : typeof judge.configuredModel === "string" && judge.configuredModel.trim()
        ? { model: judge.configuredModel }
        : {}),
    checkedAt: Date.parse(run.completedAt),
    ...(details ? { summary: details.summary, guidance: details.user_guidance } : {}),
    dimensions: Object.entries(decisionDimensionLabels).map(([name, label]) => ({
      name,
      label,
      rating: result.dimensions[name as keyof typeof result.dimensions].status,
      detail: details?.dimensions[name as keyof typeof details.dimensions] ?? "",
    })),
  };
}
