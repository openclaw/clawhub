// Structural ClawScan replay corpus: redaction, encoding and leak checks.
//
// A corpus case keeps only the control structure the ClawHub validator reads
// (statuses, exit codes, completeness/accounting counters, reason codes, fatal
// flags, key presence and array lengths). Every other string becomes a fixed
// placeholder and every other number becomes a fixed class value, so a case
// cannot carry publisher content, paths, snippets, judge prose or upload hashes.
// See specs/security-moderation.md ("Scanner and validator replay gate").

export const CORPUS_SCHEMA_VERSION = "clawhub-clawscan-replay-corpus-v1";

/** Keys whose names are preserved. Any other key is renamed to `k<index>`. */
const KEY_ALLOWLIST = new Set(
  `$schema LLM_API_KEY actual_behavior_summary adapter_support additional_files_inspected aig aig-mcp
analysis_completeness analysisCompleteness analyzer_id analyzer_revision analyzer_statuses analyzers api
api_version api_version_source applicable artifactLocation artifact_inspection artifacts attempts bundled_reports
bytes cached_tokens category cause challenge check choice classification clawscan-static code_end_line code_path
code_snippet code_start_line column command commandStarted complete completed completedAt completion_tokens
components concealment concealment_reasons confidence configSource configuredModel configured_adapter
container_ancestry container_depth container_type context control_status coverage_percent decision
dependency_inspection deployment_override deployment_source description destination destination_status detail
determinism dimensions disposition driver durationMs ecosystem effective_adapter effective_adapters enabled
endLine endTime end_column end_line endpointHost entirely_uninspected_files env environment_proportionality error
error_class evidence exclude_patterns excluded_file_count excluded_from_analysis excluded_inspection_incomplete
executable executionSuccessful execution_successful exitCode expected_for_purpose explanation failed fatal file
files files_inspected filteredFindings filtered_findings filtering_mode finding finding_id findings findings_after_filtering
findings_before_filtering forwarded_to_client full_input_checked fully_inspected_files gate gateRules
has_executable_scripts httpAttempts id image inference_usage informationUri inherited_exclusion_reason input
inspected_artifacts inspection_limitation_reason install_mechanism instruction_scope intent invocations
isComplete is_complete issue_count issues judge judgment kind latencyMs ledger_exceptions level limit_bytes
limit_characters limit_records limit_seconds limitations limits line lines llm llm_available llm_calls_attempted
llm_calls_succeeded llm_degraded llm_error llm_provenance llm_requested llm_review_confidence llm_review_outcome
local_only location location_precision locations locked_entries match_fingerprint max_issue_severity message
meta_analysis_applied metadata mode model model_source name nested_path network node note observed_bytes
observed_characters observed_is_lower_bound observed_records observed_seconds occurrences omitted operation
origin outcome outer_path outputPath outputSchemaPath outputSchemaSha256 overview parser_diagnostic partial
partialFingerprints partially_analyzed_executable partially_inspected_files path pattern persistence_privilege
phase physicalLocation planned_work prediction primaryLanguage primaryLocationLineHash probabilities probability
processCleanup profile promptPath promptSha256 prompt_tokens properties provider provider_guarantee
provider_support purpose_capability raw reason reason_code reasoning_effort reasoning_tokens reasons
recommendation reference_kind referenced references region remediation report reportPolicy request_kind
requested requestedModel requiredFile requiredFileSha256 required_file required_file_sha256 resolvedPath
resolved_adapter result results risk_assessment rootPath routing ruleId rules runs sampling sandbox scanNote
scan_findings_in_context scanned scanned_at scanned_components scanner scanners schemaVersion schema_version scope
scope_exclusions score securityScore seed selection_surface service severity sha256 shortDescription signals
size_bytes skill skillspector skillspector_version skipped source source_digest source_end_offset source_identity
source_path source_revision source_start_offset source_url startLine startTime start_column start_line startedAt
status structured_summaries suggestion summary suppressed suppressedOmitted suppressedScanned suppressed_count
surface tags target target_disposition target_path temperature text thread_id title tool totalOmittedBytes
totalScannedBytes total_components total_tokens trustedOpenClawPlugin type unaccounted unchecked_scope uri usage
usage_source user_guidance value verdict version vulnerabilities`.split(/\s+/),
);

// Validators compare some control keys case-insensitively (or without
// underscores) to catch aliasing; such keys keep their exact spelling.
const ALIAS_SENSITIVE = new Set(
  [
    "execution_successful",
    "is_complete",
    "analysis_completeness",
    "status",
    "error",
    "fatal",
    "bundled_reports",
  ].map((key) => key.replaceAll("_", "").toLowerCase()),
);

/** String values kept verbatim, per key. These are scanner/validator vocabulary. */
const CONTROL_VALUES: Record<string, ReadonlySet<string>> = {
  status: new Set([
    "ambiguous",
    "canceled",
    "clean",
    "complete",
    "complete_with_caveats",
    "completed",
    "concern",
    "degraded",
    "error",
    "failed",
    "incomplete",
    "malicious",
    "missing",
    "not_applicable",
    "not_requested",
    "not_started",
    "note",
    "ok",
    "partial",
    "pending",
    "rejected",
    "resolved",
    "running",
    "skipped",
    "suspicious",
  ]),
  verdict: new Set(["benign", "suspicious", "malicious"]),
  choice: new Set(["benign", "suspicious", "malicious"]),
  prediction: new Set(["clean", "suspicious", "malicious", "benign", "error"]),
  judgment: new Set(["clean", "suspicious", "malicious", "benign", "error"]),
  confidence: new Set(["high", "medium", "low"]),
  schemaVersion: new Set(["clawscan-run-v1", "clawscan-static-v1"]),
  profile: new Set(["clawhub", "clawhub-template"]),
  configSource: new Set(["built-in"]),
  kind: new Set(["plugin", "skill", "template"]),
  reportPolicy: new Set(["judge-gaps"]),
  api: new Set(["decisions"]),
  scanNote: new Set(["complete"]),
  name: new Set(["aig-mcp-scan", "aig-skill-scan"]),
  outcome: new Set(["out_of_scope", "partial", "failed", "skipped"]),
  reason_code: new Set([
    "binary_content",
    "manifest_absent",
    "manifest_parse_error",
    "no_applicable_files",
    "obfuscated_instruction_text",
    "opaque_content",
    "output_limit",
    "reference_missing",
    "reference_unresolved",
    "runtime_limit",
    "semantic_runtime_incomplete",
    "size_limit",
    "static_parse_limit",
    "total_bytes_limit",
  ]),
  phase: new Set([
    "behavioral",
    "manifest",
    "meta",
    "reference_resolution",
    "semantic",
    "semantic_runtime",
    "static",
  ]),
};

const SEMVER = /^\d{1,3}\.\d{1,3}\.\d{1,3}$/;
const VERSION_KEYS = new Set(["version", "skillspector_version"]);
const TIME_KEYS = new Set(["startedAt", "completedAt"]);
const HASH_KEYS = new Set([
  "outputSchemaSha256",
  "promptSha256",
  "requiredFileSha256",
  "required_file_sha256",
  "sha256",
  "challenge",
]);
// Component paths keep only their validity class; bundled report roots must
// also stay distinct, so they are interned.
const COMPONENT_PATH_KEYS = new Set(["path"]);
const INTERNED_PATH_KEYS = new Set(["rootPath"]);
// Arrays/objects whose items validators treat as opaque evidence (they only
// check "nonempty object" and the array length). Each nonempty object item is
// projected to {k0: "x"} so findings text and LLM usage cannot leak or bloat.
const OPAQUE_ITEM_ARRAYS = new Set([
  "issues",
  "findings",
  "filtered_findings",
  "filteredFindings",
  "vulnerabilities",
  "inference_usage",
  "structured_summaries",
  "suppressed",
]);
const OPAQUE_OBJECTS = new Set(["llm_provenance"]);
// Legacy Decisions judge receipts name inspected files under artifact/ and
// compare them (and the challenge) with the attempt record.
const INSPECTED_FILE_KEYS = new Set([
  "required_file",
  "requiredFile",
  "additional_files_inspected",
  "files_inspected",
]);
const JUDGE_FILE_KEYS = new Set(["outputSchemaPath", "promptPath"]);
const JUDGE_FILES = ["evidence-judge.schema.json", "evidence-judge.md"];
const COMMANDS = new Set([
  "aig-mcp-scan",
  "aig-skill-scan",
  "clawscan-static",
  "scanner-result",
  "skillspector",
]);
const DECISIONS_JUDGE = "clawscan-decisions-judge";

/** Numbers kept exactly: completeness/accounting counters and exit codes. */
const KEPT_NUMBER_KEYS = new Set([
  "completed",
  "coverage_percent",
  "entirely_uninspected_files",
  "excluded_file_count",
  "exitCode",
  "failed",
  "findings_after_filtering",
  "findings_before_filtering",
  "fully_inspected_files",
  "httpAttempts",
  "issue_count",
  "partial",
  "partially_inspected_files",
  "planned_work",
  "scanned_components",
  "skipped",
  "total_components",
  "unaccounted",
]);

/** Fixed class values for every other number. */
export const NUMBER_CLASSES = [-1, 0, 1, 2, -0.5, 0.3, 0.6, 0.9, 1.5, 1e20] as const;

const TIME_BASE = Date.UTC(2000, 0, 1);

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validComponentPath(value: string) {
  return (
    value.length > 0 &&
    !value.startsWith("/") &&
    !value.includes("\\") &&
    !value.includes("\0") &&
    !value.split("/").some((part) => !part || part === "." || part === "..")
  );
}

function redactNumber(key: string, value: number) {
  if (KEPT_NUMBER_KEYS.has(key)) return value;
  if (!Number.isFinite(value)) return value;
  if (Number.isInteger(value)) {
    if (!Number.isSafeInteger(value)) return 1e20;
    return value < 0 ? -1 : value > 1 ? 2 : value;
  }
  // Preserve unit-interval membership and the judge's 0.5/0.8 confidence bands.
  if (value < 0) return -0.5;
  if (value > 1) return 1.5;
  return value >= 0.8 ? 0.9 : value >= 0.5 ? 0.6 : 0.3;
}

type Interner = {
  errors: Map<string, number>;
  paths: Map<string, number>;
  hashes: Map<string, number>;
};

function intern(table: Map<string, number>, value: string) {
  let id = table.get(value);
  if (id === undefined) {
    id = table.size + 1;
    table.set(value, id);
  }
  return id;
}

// Fixed ClawScan judge receipt-failure messages (clawscan-exposure.ts) are
// scanner vocabulary, not report content; validators match them exactly.
const EXACT_ERRORS = new Set([
  "Judge artifact inspection required_file did not match the required artifact file.",
  "Judge artifact inspection receipt version was unsupported.",
  "Judge artifact inspection v2 fields require receipt version 2.",
  "Judge artifact inspection v2 receipt fields were invalid.",
  "Judge artifact inspection v2 additional_files_inspected was not an array.",
  "Judge artifact inspection v2 additional_files_inspected contained an invalid artifact path.",
  "Judge did not provide the required artifact inspection receipt.",
  "Judge artifact inspection challenge did not match the workspace challenge.",
  "Judge artifact inspection file hash did not match the required artifact file.",
  "Judge artifact inspection did not report any inspected artifact files.",
]);
const ERROR_FAMILIES: Array<[RegExp, string]> = [
  [
    /^Judge artifact inspection status was .*; expected completed\.$/s,
    "Judge artifact inspection status was x; expected completed.",
  ],
  [
    /^Judge artifact inspection did not include required file .+\.$/s,
    "Judge artifact inspection did not include required file x.",
  ],
];
const ERROR_MARKERS = [
  "judge prompt too large:",
  "Judge retry could not start:",
  "Judge timeout budget exhausted before command start.",
];
const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const MARKER = `(?:${ERROR_MARKERS.map(escapeRegExp).join("|")})`;
const ERROR_PLACEHOLDER = new RegExp(
  `^(?:exit status \\d{1,3}(?:(?:: | )e\\d+)?|(?:${MARKER} )?e\\d+(?: ${MARKER})?)(?: JSON)?$`,
);

function redactError(value: string, interner: Interner) {
  if (EXACT_ERRORS.has(value)) return value;
  for (const [pattern, canonical] of ERROR_FAMILIES) if (pattern.test(value)) return canonical;
  const id = intern(interner.errors, value);
  const json = value.includes("JSON") ? " JSON" : "";
  const exit = /^exit status (\d{1,3})(?!\d)/.exec(value);
  if (exit) {
    const rest = value.slice(exit[0].length);
    if (!rest) return `exit status ${exit[1]}`;
    return `exit status ${exit[1]}${rest.startsWith(": ") ? ": " : " "}e${id}${json}`;
  }
  const marker = ERROR_MARKERS.find((entry) => value.includes(entry));
  if (marker)
    return value.startsWith(marker) ? `${marker} e${id}${json}` : `e${id} ${marker}${json}`;
  return `e${id}${json}`;
}

export const PLACEHOLDER = "x";
const PLACEHOLDER_PATTERNS = [
  /^p\d*$/, // valid component path class / interned bundle root
  /^\/p\d*$/, // invalid component path class / interned bundle root
  ERROR_PLACEHOLDER, // interned error text, keeping exit-status and judge markers
  /^2000-01-01T\d\d:\d\d:\d\d\.000Z$/, // rank-preserving timestamp
  /^0{56}[0-9a-f]{8}$/, // interned hash-shaped value
  /^artifact\/p\d+$/, // interned valid inspected-file path
  /^h\d+$/, // interned non-hex value under a hash key
];
const FIXED_STRINGS = new Set([
  "",
  " ",
  PLACEHOLDER,
  "cmd",
  "arg",
  DECISIONS_JUDGE,
  ...JUDGE_FILES,
]);

function redactString(key: string, value: string, interner: Interner, times: Map<string, string>) {
  if (value === "") return "";
  if (!value.trim()) return " ";
  if (key === "error") return redactError(value, interner);
  if (TIME_KEYS.has(key)) return times.get(value) ?? PLACEHOLDER;
  if (HASH_KEYS.has(key))
    return /^[a-f0-9]{64}$/.test(value)
      ? "0".repeat(56) + intern(interner.hashes, value).toString(16).padStart(8, "0")
      : `h${intern(interner.hashes, value)}`;
  if (COMPONENT_PATH_KEYS.has(key)) return validComponentPath(value) ? "p" : "/p";
  if (INTERNED_PATH_KEYS.has(key)) {
    const id = intern(interner.paths, value);
    return validComponentPath(value) ? `p${id}` : `/p${id}`;
  }
  if (INSPECTED_FILE_KEYS.has(key)) {
    const id = intern(interner.paths, value);
    return value.startsWith("artifact/") && validComponentPath(value)
      ? `artifact/p${id}`
      : `p${id}`;
  }
  if (JUDGE_FILE_KEYS.has(key))
    return (
      JUDGE_FILES.find((name) =>
        new RegExp(`(?:^|/)${name.replaceAll(".", "\\.")}$`).test(value),
      ) ?? PLACEHOLDER
    );
  if (key === "command") return value.includes(DECISIONS_JUDGE) ? DECISIONS_JUDGE : "cmd";
  if (VERSION_KEYS.has(key) && SEMVER.test(value)) return value;
  if (CONTROL_VALUES[key]?.has(value)) return value;
  return PLACEHOLDER;
}

function collectTimes(value: unknown, key: string, out: Set<string>) {
  if (Array.isArray(value)) for (const item of value) collectTimes(item, key, out);
  else if (isObject(value)) for (const [k, v] of Object.entries(value)) collectTimes(v, k, out);
  else if (typeof value === "string" && TIME_KEYS.has(key) && Number.isFinite(Date.parse(value)))
    out.add(value);
}

/**
 * Redacts one native ClawScan artifact into its structural shape. Deterministic:
 * equal inputs give equal outputs, and per-report interning preserves equality
 * between error texts, component paths and hashes within the report.
 */
export function redactArtifact(artifact: unknown): unknown {
  const interner: Interner = {
    errors: new Map(),
    paths: new Map(),
    hashes: new Map(),
  };
  const found = new Set<string>();
  collectTimes(artifact, "", found);
  // Rank-preserving timestamps: order and equality between scanner/run times
  // are what the validator checks, never the wall-clock value.
  const ranked = [...found].sort(
    (a, b) => Date.parse(a) - Date.parse(b) || (a < b ? -1 : a > b ? 1 : 0),
  );
  const times = new Map<string, string>();
  let rank = -1;
  let previous: number | undefined;
  for (const value of ranked) {
    const at = Date.parse(value);
    if (at !== previous) rank++;
    previous = at;
    times.set(value, new Date(TIME_BASE + rank * 1000).toISOString());
  }
  const walk = (value: unknown, key: string): unknown => {
    if (Array.isArray(value)) {
      if (key === "command")
        return value.map((entry, index) =>
          typeof entry !== "string"
            ? walk(entry, "")
            : entry === ""
              ? ""
              : index === 0
                ? COMMANDS.has(entry)
                  ? entry
                  : "cmd"
                : "arg",
        );
      if (OPAQUE_ITEM_ARRAYS.has(key))
        return value.map((entry) =>
          isObject(entry)
            ? Object.keys(entry).length
              ? { k0: PLACEHOLDER }
              : {}
            : walk(entry, ""),
        );
      return value.map((entry) => walk(entry, key));
    }
    if (isObject(value) && OPAQUE_OBJECTS.has(key))
      return Object.keys(value).length ? { k0: PLACEHOLDER } : {};
    if (isObject(value)) {
      const out: Record<string, unknown> = {};
      Object.entries(value).forEach(([k, v], index) => {
        const keep =
          KEY_ALLOWLIST.has(k) || ALIAS_SENSITIVE.has(k.replaceAll("_", "").toLowerCase());
        out[keep ? k : `k${index}`] = walk(v, k);
      });
      return out;
    }
    if (typeof value === "string") return redactString(key, value, interner, times);
    if (typeof value === "number") return redactNumber(key, value);
    return value;
  };
  return walk(artifact, "");
}

// Run-length encoding keeps the committed corpus small: redacted arrays are
// mostly identical items (e.g. 1,000 findings with placeholder text).
const RLE = "$rle";
export function encodeShape(value: unknown): unknown {
  if (Array.isArray(value)) {
    const items = value.map(encodeShape);
    const runs: Array<[number, unknown]> = [];
    for (const item of items) {
      const last = runs.at(-1);
      if (last && JSON.stringify(last[1]) === JSON.stringify(item)) last[0]++;
      else runs.push([1, item]);
    }
    return runs.length < items.length ? { [RLE]: runs } : items;
  }
  if (isObject(value))
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, encodeShape(v)]));
  return value;
}

export function decodeShape(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(decodeShape);
  if (isObject(value)) {
    const keys = Object.keys(value);
    if (keys.length === 1 && keys[0] === RLE && Array.isArray(value[RLE])) {
      const out: unknown[] = [];
      for (const run of value[RLE] as Array<[number, unknown]>) {
        const item = decodeShape(run[1]);
        // Fresh copies: validators must never observe aliased objects.
        for (let i = 0; i < run[0]; i++) out.push(i === 0 ? item : structuredClone(item));
      }
      return out;
    }
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, decodeShape(v)]));
  }
  return value;
}

/** Returns every value in a (redacted or encoded) shape that is not a placeholder or allowlisted control value. */
export function findCorpusLeaks(value: unknown, path = "$", key = ""): string[] {
  const leaks: string[] = [];
  if (Array.isArray(value)) {
    value.forEach((entry, index) =>
      leaks.push(...findCorpusLeaks(entry, `${path}[${index}]`, key)),
    );
  } else if (isObject(value)) {
    const keys = Object.keys(value);
    if (keys.length === 1 && keys[0] === RLE && Array.isArray(value[RLE])) {
      (value[RLE] as unknown[]).forEach((run, index) => {
        if (
          !Array.isArray(run) ||
          run.length !== 2 ||
          !Number.isSafeInteger(run[0]) ||
          (run[0] as number) < 1
        )
          leaks.push(`${path}[${index}]: malformed run`);
        else leaks.push(...findCorpusLeaks(run[1], `${path}[${index}]`, key));
      });
      return leaks;
    }
    for (const [k, v] of Object.entries(value)) {
      const keyOk =
        KEY_ALLOWLIST.has(k) ||
        /^k\d+$/.test(k) ||
        ALIAS_SENSITIVE.has(k.replaceAll("_", "").toLowerCase());
      if (!keyOk) leaks.push(`${path}: key not allowlisted`);
      leaks.push(...findCorpusLeaks(v, `${path}.${keyOk ? k : "?"}`, k));
    }
  } else if (typeof value === "string") {
    const ok =
      FIXED_STRINGS.has(value) ||
      COMMANDS.has(value) ||
      PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(value)) ||
      (VERSION_KEYS.has(key) && SEMVER.test(value)) ||
      (key === "error" &&
        (EXACT_ERRORS.has(value) || ERROR_FAMILIES.some(([, canonical]) => canonical === value))) ||
      Boolean(CONTROL_VALUES[key]?.has(value));
    if (!ok) leaks.push(`${path}: string is not a placeholder or allowlisted control value`);
  } else if (typeof value === "number") {
    // Kept counters are exact; everything else must be a fixed class value.
    const ok = KEPT_NUMBER_KEYS.has(key) || (NUMBER_CLASSES as readonly number[]).includes(value);
    if (!ok) leaks.push(`${path}: number is not a counter or class value`);
  }
  return leaks;
}

export type ReplayDecision =
  | { accepted: true; verdict: string; aig: string | null; policy: string | null }
  | { accepted: false; reason: string };

export type ReplayCase = {
  id: string;
  /** Number of real retained reports with this exact shape (0 for synthetic controls). */
  represents: number;
  /** Control-signature group this shape represents (real shapes only). */
  group?: string;
  /** Real reports in the group, i.e. how many production reports this shape stands for. */
  groupReports?: number;
  /** Distinct exact shapes seen in the group. */
  groupShapes?: number;
  kind: "skill" | "package";
  profile: "clawhub" | "clawhub-template";
  scannerSet: string[];
  skillSpectorVersion: string | null;
  /** Native ClawScan process exit; nonzero is rejected by the worker before validation. */
  processExitCode: number | null;
  /** Decision of the validator the corpus was built against. */
  expected: ReplayDecision;
  /** Fail-closed controls: must stay rejected by every validator. */
  mustReject?: true;
  /** Why the shape is fail-closed (a failure class, never report text). */
  failClosed?: string;
  /** Present only on synthetic negative controls derived from a real shape. */
  synthetic?: string;
  artifact: unknown;
};

export type ReplayCorpus = {
  schemaVersion: typeof CORPUS_SCHEMA_VERSION;
  builtAgainst: string;
  window: string;
  realReports: number;
  distinctShapes: number;
  cases: ReplayCase[];
};

export type ClawScanValidatorModule = {
  validateClawScanArtifactForClawHubProfile: (
    artifact: Record<string, unknown>,
    scannerSet?: string[],
    expectedProfile?: "clawhub" | "clawhub-template",
  ) => {
    llmAnalysis: { verdict?: string; status?: string };
    aigAnalysis?: { status?: string };
    mapping?: { skillSpectorReportPolicy?: string };
  };
};

/** Same scanner requirements the prepublication worker derives from the claim. */
export function scannerSetFor(kind: "skill" | "package", artifact: unknown) {
  const scanners = isObject(artifact) && isObject(artifact.scanners) ? artifact.scanners : {};
  if (isObject(artifact) && artifact.profile === "clawhub-template") return ["aig-mcp"];
  if (kind === "skill") return ["skillspector", "aig"];
  return Object.hasOwn(scanners, "aig-mcp") ? ["aig-mcp"] : ["clawscan-static", "skillspector"];
}

export function decide(
  validator: ClawScanValidatorModule,
  artifact: unknown,
  scannerSet: string[],
  profile: "clawhub" | "clawhub-template",
): ReplayDecision {
  try {
    if (!isObject(artifact)) throw new Error("ClawScan artifact was missing");
    const mapped = validator.validateClawScanArtifactForClawHubProfile(
      artifact,
      scannerSet,
      profile,
    );
    return {
      accepted: true,
      verdict: String(mapped.llmAnalysis.verdict ?? mapped.llmAnalysis.status ?? ""),
      aig: mapped.aigAnalysis?.status ?? null,
      policy: mapped.mapping?.skillSpectorReportPolicy ?? null,
    };
  } catch (error) {
    return {
      accepted: false,
      reason: error instanceof Error ? error.message : "validator threw a non-error",
    };
  }
}

export function sameDecision(a: ReplayDecision, b: ReplayDecision) {
  return JSON.stringify(a) === JSON.stringify(b);
}
