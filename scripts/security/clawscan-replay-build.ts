// Operator tool: builds the committed structural replay corpus from retained
// private prepublication reports that were downloaded OUTSIDE the repository.
// It never writes report content: only redacted shapes and aggregate counts.
//
//   bun scripts/security/clawscan-replay-build.ts \
//     --reports /private/tmp/replay-corpus-src/reports \
//     --manifest /private/tmp/replay-corpus-src/manifest.json \
//     --validator-root pre-fix@e5023599997=/path/to/checkout   # optional, repeatable
//
// The manifest lists { receiptId, sha } per downloaded report; each file's
// SHA-256 must match its receipt. Build fails if any report's validator
// decision differs between the original and its redacted shape.

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { syntheticControls } from "./clawscan-replay-controls";
import {
  CORPUS_SCHEMA_VERSION,
  decide,
  decodeShape,
  encodeShape,
  findCorpusLeaks,
  redactArtifact,
  sameDecision,
  scannerSetFor,
  type ClawScanValidatorModule,
  type ReplayCase,
  type ReplayCorpus,
  type ReplayDecision,
} from "./clawscan-replay-corpus";

const REPRESENTATIVE_THRESHOLD = 10;
export const DEFAULT_CORPUS_PATH = "scripts/security/fixtures/clawscan-replay-corpus.json";

function arg(name: string) {
  const values: string[] = [];
  process.argv.forEach((value, index) => {
    if (value === name && process.argv[index + 1]) values.push(process.argv[index + 1]!);
  });
  return values;
}

export async function loadValidator(root: string): Promise<ClawScanValidatorModule> {
  return (await import(
    pathToFileURL(join(resolve(root), "scripts/security/run-codex-scan-worker.ts")).href
  )) as ClawScanValidatorModule;
}

type Record_ = Record<string, unknown>;
const rec = (value: unknown) =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record_)
    : undefined;

/** Real shapes in fail-closed classes are asserted rejected by every validator. */
export function failClosedClass(artifact: unknown): string | undefined {
  const run = rec(artifact);
  const scanners = rec(run?.scanners);
  const skillspector = rec(scanners?.skillspector);
  const judge = rec(run?.judge);
  const completeness = rec(rec(skillspector?.raw)?.analysis_completeness);
  if (judge && judge.status !== "completed") return "judge did not complete";
  for (const [id, value] of Object.entries(scanners ?? {})) {
    const scanner = rec(value);
    if (scanner?.status === "failed") return `scanner ${id} failed`;
    if (typeof scanner?.exitCode === "number" && scanner.exitCode >= 2)
      return `scanner ${id} exit code ${scanner.exitCode}`;
  }
  if (skillspector?.status === "partial" && skillspector.reportPolicy !== "judge-gaps")
    return "partial SkillSpector without judge-gaps policy";
  const exceptions = completeness?.ledger_exceptions;
  if (Array.isArray(exceptions) && exceptions.some((row) => rec(row)?.fatal === true))
    return "fatal ledger exception";
  return undefined;
}

const errorClass = (value: unknown) =>
  typeof value === "string"
    ? value.replace(/e\d+/g, "e")
    : value === undefined
      ? null
      : typeof value;

/**
 * Decision-relevant control signature of a redacted shape. Shapes with the same
 * signature differ only in exact counts (files, findings, analyzer work) and are
 * grouped; the corpus keeps representatives per group plus the group size.
 */
export function controlSignature(
  entry: Pick<
    ReplayCase,
    "kind" | "profile" | "scannerSet" | "processExitCode" | "expected" | "skillSpectorVersion"
  >,
  artifact: unknown,
) {
  const run = rec(artifact) ?? {};
  const scanners = rec(run.scanners) ?? {};
  const skillspector = rec(scanners.skillspector);
  const raw = rec(skillspector?.raw);
  const accounting = rec(raw?.analysis_completeness);
  const rows = (value: unknown) => (Array.isArray(value) ? value.map((row) => rec(row) ?? {}) : []);
  const count = (value: unknown) => (typeof value === "number" ? value : -1);
  const judge = rec(run.judge);
  const aig = rec(scanners.aig) ?? rec(scanners["aig-mcp"]);
  return JSON.stringify({
    target: [entry.kind, entry.profile, entry.scannerSet, entry.processExitCode],
    decision: entry.expected,
    run: [run.status, run.complete, Object.keys(scanners).sort()],
    skillspector: skillspector && [
      skillspector.status,
      skillspector.exitCode,
      skillspector.reportPolicy ?? null,
      errorClass(skillspector.error),
      entry.skillSpectorVersion,
    ],
    accounting: accounting && [
      accounting.status,
      accounting.is_complete,
      accounting.execution_successful,
      raw?.execution_successful,
      accounting.coverage_percent === 100,
      count(accounting.partially_inspected_files) > 0,
      count(accounting.entirely_uninspected_files) > 0,
      accounting.fully_inspected_files === accounting.total_components,
      rows(accounting.limitations).length > 0,
      rows(accounting.scope_exclusions).length > 0,
      [
        ...new Set(
          rows(accounting.ledger_exceptions).map((row) => `${row.reason_code}:${row.fatal}`),
        ),
      ].sort(),
      [
        ...new Set(
          rows(accounting.analyzer_statuses).map(
            (row) =>
              `${row.status}:${row.completed === row.planned_work}:${
                count(row.partial) +
                  count(row.skipped) +
                  count(row.failed) +
                  count(row.unaccounted) >
                0
              }`,
          ),
        ),
      ].sort(),
      rows(raw?.issues).length > 0,
    ],
    aig: aig && [aig.status, aig.exitCode, errorClass(aig.error)],
    judge: judge && [
      judge.status,
      errorClass(judge.error),
      rows(judge.attempts).length,
      rec(judge.result)?.verdict ?? null,
      Boolean(rec(rec(judge.result)?.artifact_inspection)),
    ],
  });
}

async function main() {
  const reportsDir = arg("--reports")[0];
  const manifestPath = arg("--manifest")[0];
  if (!reportsDir || !manifestPath) throw new Error("--reports and --manifest are required");
  const out = arg("--out")[0] ?? DEFAULT_CORPUS_PATH;
  const window = arg("--window")[0] ?? "unspecified";
  const builtAgainst = arg("--built-against")[0] ?? "working tree";
  const current = await loadValidator(".");
  // --validator-root <label>=<checkout>: labels (e.g. a short commit) are
  // recorded in the corpus header; local paths never are.
  const others = await Promise.all(
    arg("--validator-root").map(async (value) => {
      const [label, path] = value.includes("=") ? value.split(/=(.*)/s) : [undefined, value];
      if (!label || !/^[\w.@-]+$/.test(label))
        throw new Error("--validator-root needs <label>=<checkout>, label [A-Za-z0-9_.@-]");
      return { root: label, module: await loadValidator(path!) };
    }),
  );
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Array<{
    receiptId: string;
    sha: string;
  }>;
  const seen = new Set<string>();
  const shapes = new Map<string, ReplayCase>();
  const fidelity: Record<string, { same: number; different: number }> = {
    current: { same: 0, different: 0 },
  };
  for (const { root } of others) fidelity[root] = { same: 0, different: 0 };
  let reports = 0;
  let unreadable = 0;
  for (const { receiptId, sha } of manifest) {
    if (seen.has(receiptId)) continue;
    seen.add(receiptId);
    const bytes = readFileSync(join(reportsDir, `${receiptId}.json`));
    if (createHash("sha256").update(bytes).digest("hex") !== sha)
      throw new Error(`report ${receiptId} does not match its receipt digest`);
    const envelope = JSON.parse(bytes.toString("utf8")) as Record_;
    const execution = rec(envelope.execution);
    const content = rec(execution?.artifact)?.content;
    let artifact: unknown;
    try {
      artifact =
        typeof content === "string"
          ? JSON.parse(Buffer.from(content, "base64").toString("utf8"))
          : undefined;
    } catch {
      artifact = undefined;
    }
    if (!rec(artifact)) {
      unreadable++;
      continue;
    }
    reports++;
    const kind = rec(envelope.attempt)?.kind === "package" ? "package" : "skill";
    const profile = rec(artifact)?.profile === "clawhub-template" ? "clawhub-template" : "clawhub";
    const scannerSet = scannerSetFor(kind, artifact);
    const encoded = encodeShape(redactArtifact(artifact));
    const redacted = decodeShape(encoded);
    const check = (validator: ClawScanValidatorModule, label: string) => {
      const original = decide(validator, artifact, scannerSet, profile);
      const shaped = decide(validator, redacted, scannerSet, profile);
      if (sameDecision(original, shaped)) fidelity[label]!.same++;
      else {
        fidelity[label]!.different++;
        console.error(
          `fidelity mismatch (${label}) receipt=${receiptId}: original=${JSON.stringify(original)} redacted=${JSON.stringify(shaped)}`,
        );
      }
      return shaped;
    };
    const expected: ReplayDecision = check(current, "current");
    for (const { root, module } of others) check(module, root);
    const exitCode = typeof execution?.exitCode === "number" ? execution.exitCode : null;
    const key = JSON.stringify([kind, profile, scannerSet, exitCode, encoded]);
    const existing = shapes.get(key);
    if (existing) {
      existing.represents++;
      continue;
    }
    const version = rec(
      rec(rec(rec(rec(artifact)?.scanners)?.skillspector)?.raw)?.metadata,
    )?.skillspector_version;
    const failClosed = failClosedClass(redacted);
    shapes.set(key, {
      id: "",
      represents: 1,
      kind,
      profile,
      scannerSet,
      skillSpectorVersion:
        typeof version === "string" && /^\d+\.\d+\.\d+$/.test(version) ? version : null,
      processExitCode: exitCode,
      expected,
      ...(failClosed ? { mustReject: true as const, failClosed } : {}),
      artifact: encoded,
    } as ReplayCase);
  }
  // Group exact shapes by control signature; keep the smallest shape of every
  // group and, for groups covering at least REPRESENTATIVE_THRESHOLD reports,
  // the median-sized shape too.
  const groups = new Map<string, ReplayCase[]>();
  for (const entry of shapes.values()) {
    const key = controlSignature(entry, decodeShape(entry.artifact));
    groups.set(key, [...(groups.get(key) ?? []), entry]);
  }
  const size = (entry: ReplayCase) => JSON.stringify(entry.artifact).length;
  const ordered = [...groups.values()]
    .map((members) => ({
      members: members.sort((a, b) => size(a) - size(b)),
      reports: members.reduce((sum, entry) => sum + entry.represents, 0),
    }))
    .sort(
      (a, b) =>
        b.reports - a.reports ||
        Number(a.members[0]!.expected.accepted) - Number(b.members[0]!.expected.accepted) ||
        size(a.members[0]!) - size(b.members[0]!),
    );
  const real: ReplayCase[] = [];
  ordered.forEach(({ members, reports }, index) => {
    const group = `g${String(index + 1).padStart(3, "0")}`;
    const picks = [members[0]!];
    const median = members[Math.floor(members.length / 2)]!;
    if (reports >= REPRESENTATIVE_THRESHOLD && median !== members[0]) picks.push(median);
    picks.forEach((entry, pick) =>
      real.push({
        ...entry,
        id: `${group}-${"ab"[pick]}`,
        group,
        groupReports: reports,
        groupShapes: members.length,
      }),
    );
  });
  const controls = syntheticControls(real).map((control) => ({
    ...control,
    expected: decide(current, decodeShape(control.artifact), control.scannerSet, control.profile),
  }));
  for (const control of controls)
    if (control.expected.accepted)
      throw new Error(`synthetic control ${control.id} was accepted by the current validator`);
  for (const entry of real)
    if (entry.mustReject && entry.expected.accepted)
      throw new Error(`fail-closed shape ${entry.id} was accepted by the current validator`);
  const corpus: ReplayCorpus & { fidelity: unknown } = {
    schemaVersion: CORPUS_SCHEMA_VERSION,
    builtAgainst,
    window,
    realReports: reports,
    distinctShapes: shapes.size,
    fidelity: Object.fromEntries(
      Object.entries(fidelity).map(([label, counts]) => [
        label === "current" ? builtAgainst : label,
        counts,
      ]),
    ),
    cases: [...real, ...controls],
  };
  const leaks = corpus.cases.flatMap((entry) => findCorpusLeaks(entry.artifact, entry.id));
  if (leaks.length) throw new Error(`corpus leak check failed:\n${leaks.slice(0, 20).join("\n")}`);
  const differing = Object.values(fidelity).reduce((sum, counts) => sum + counts.different, 0);
  console.log(
    JSON.stringify(
      {
        reports,
        unreadable,
        distinctShapes: shapes.size,
        groups: groups.size,
        committedShapes: real.length,
        controls: controls.length,
        accepted: real.filter((entry) => entry.expected.accepted).length,
        rejected: real.filter((entry) => !entry.expected.accepted).length,
        mustReject: real.filter((entry) => entry.mustReject).length,
        fidelity,
      },
      null,
      2,
    ),
  );
  if (differing)
    throw new Error("redaction changed at least one validator decision; corpus not written");
  // One case per line keeps reviews and future refresh diffs readable.
  const { cases, ...header } = corpus;
  writeFileSync(
    out,
    `${JSON.stringify(header).slice(0, -1)},"cases":[\n${cases.map((entry) => JSON.stringify(entry)).join(",\n")}\n]}\n`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
