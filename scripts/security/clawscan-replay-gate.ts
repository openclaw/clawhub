// Tier 1 replay gate: replays the committed structural corpus of real ClawScan
// outputs through the base branch's validator and this tree's validator.
//
//   bun scripts/security/clawscan-replay-gate.ts --base-root <base checkout>
//
// Fails when a shape accepted by the base validator is rejected by this tree,
// or when any fail-closed control is accepted. Newly accepted shapes never
// fail the gate but are always listed: loosening the validator is
// security-sensitive and needs a reviewer's eyes. Without --base-root the
// recorded decisions in the corpus are used as the base.

import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { DEFAULT_CORPUS_PATH, loadValidator } from "./clawscan-replay-build";
import {
  CORPUS_SCHEMA_VERSION,
  decide,
  decodeShape,
  sameDecision,
  type ReplayCase,
  type ReplayCorpus,
  type ReplayDecision,
} from "./clawscan-replay-corpus";

export type ReplayDiff = {
  entry: ReplayCase;
  base: ReplayDecision;
  pr: ReplayDecision;
};

export type ReplayReport = {
  cases: number;
  newlyRejected: ReplayDiff[];
  newlyAccepted: ReplayDiff[];
  changedMapping: ReplayDiff[];
  failClosedAccepted: ReplayDiff[];
};

export function loadCorpus(path = DEFAULT_CORPUS_PATH): ReplayCorpus {
  const corpus = JSON.parse(readFileSync(path, "utf8")) as ReplayCorpus;
  if (corpus.schemaVersion !== CORPUS_SCHEMA_VERSION)
    throw new Error(`unsupported replay corpus schema ${String(corpus.schemaVersion)}`);
  return corpus;
}

/**
 * Union of the base branch's corpus and this branch's corpus, so a branch
 * cannot pass the gate by deleting shapes or dropping fail-closed flags.
 */
export function mergeCorpora(branch: ReplayCorpus, base: ReplayCorpus | undefined): ReplayCase[] {
  if (!base) return branch.cases;
  const key = (entry: ReplayCase) =>
    JSON.stringify([entry.kind, entry.profile, entry.scannerSet, entry.artifact]);
  const merged = new Map(branch.cases.map((entry) => [key(entry), entry]));
  const ids = new Set(branch.cases.map((entry) => entry.id));
  for (const entry of base.cases) {
    const existing = merged.get(key(entry));
    if (existing) {
      if (entry.mustReject && !existing.mustReject)
        merged.set(key(entry), { ...existing, mustReject: true, failClosed: entry.failClosed });
    } else
      merged.set(key(entry), { ...entry, id: ids.has(entry.id) ? `base:${entry.id}` : entry.id });
  }
  return [...merged.values()];
}

export function compareReplay(
  cases: ReplayCase[],
  baseDecision: (entry: ReplayCase, artifact: unknown) => ReplayDecision,
  prDecision: (entry: ReplayCase, artifact: unknown) => ReplayDecision,
): ReplayReport {
  const report: ReplayReport = {
    cases: cases.length,
    newlyRejected: [],
    newlyAccepted: [],
    changedMapping: [],
    failClosedAccepted: [],
  };
  for (const entry of cases) {
    // Each validator gets its own decoded copy so neither can affect the other.
    const base = baseDecision(entry, decodeShape(entry.artifact));
    const pr = prDecision(entry, decodeShape(entry.artifact));
    const diff = { entry, base, pr };
    if (entry.mustReject && pr.accepted) report.failClosedAccepted.push(diff);
    if (base.accepted && !pr.accepted) report.newlyRejected.push(diff);
    else if (!base.accepted && pr.accepted) report.newlyAccepted.push(diff);
    else if (base.accepted && pr.accepted && !sameDecision(base, pr))
      report.changedMapping.push(diff);
  }
  return report;
}

export function replayPassed(report: ReplayReport) {
  return report.newlyRejected.length === 0 && report.failClosedAccepted.length === 0;
}

function reasonOf(decision: ReplayDecision) {
  return decision.accepted
    ? `accepted (${decision.verdict}${decision.policy ? `, ${decision.policy}` : ""})`
    : decision.reason;
}

function table(title: string, diffs: ReplayDiff[], reasonFrom: "base" | "pr") {
  if (!diffs.length) return `**${title}:** none\n`;
  const rows = new Map<
    string,
    { shapes: number; groups: Set<string>; reports: number; controls: string[] }
  >();
  for (const diff of diffs) {
    const reason = reasonOf(diff[reasonFrom]);
    const row = rows.get(reason) ?? { shapes: 0, groups: new Set(), reports: 0, controls: [] };
    row.shapes++;
    if (diff.entry.synthetic) row.controls.push(diff.entry.id);
    else if (diff.entry.group && !row.groups.has(diff.entry.group)) {
      row.groups.add(diff.entry.group);
      row.reports += diff.entry.groupReports ?? diff.entry.represents;
    }
    rows.set(reason, row);
  }
  const lines = [
    `**${title}:** ${diffs.length} shape(s)`,
    "",
    `| ${reasonFrom === "pr" ? "Decision on this branch" : "Decision on base"} | Shapes | Groups | Real reports represented | Synthetic controls |`,
    "| --- | ---: | ---: | ---: | --- |",
    ...[...rows.entries()]
      .sort((a, b) => b[1].reports - a[1].reports || b[1].shapes - a[1].shapes)
      .map(
        ([reason, row]) =>
          `| ${reason.replaceAll("|", "\\|")} | ${row.shapes} | ${row.groups.size} | ${row.reports} | ${row.controls.join(", ") || "-"} |`,
      ),
    "",
    `Shapes: ${diffs.map((diff) => diff.entry.id).join(", ")}`,
    "",
  ];
  return lines.join("\n");
}

export function formatReplayReport(report: ReplayReport, realReports?: number) {
  const status = replayPassed(report) ? "PASS" : "FAIL";
  const sections = [
    `### ClawScan validator replay gate: ${status}`,
    "",
    `Replayed ${report.cases} corpus shapes${realReports ? ` (standing for ${realReports} real retained reports)` : ""}.`,
    "",
    table("Newly rejected (fails the gate)", report.newlyRejected, "pr"),
    table("Fail-closed controls accepted (fails the gate)", report.failClosedAccepted, "pr"),
    table(
      "Newly accepted (security-sensitive: a reviewer must confirm each loosening)",
      report.newlyAccepted,
      "base",
    ),
    report.changedMapping.length
      ? `**Accepted on both, mapping changed:** ${report.changedMapping
          .map((diff) => `${diff.entry.id} ${reasonOf(diff.base)} -> ${reasonOf(diff.pr)}`)
          .join("; ")}\n`
      : "**Accepted on both, mapping changed:** none\n",
  ];
  return sections.join("\n");
}

function arg(name: string) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

async function main() {
  const corpus = loadCorpus(arg("--corpus") ?? DEFAULT_CORPUS_PATH);
  const prRoot = arg("--pr-root") ?? ".";
  const baseRoot = arg("--base-root");
  const pr = await loadValidator(prRoot).catch((error: unknown) => {
    throw new Error(
      `could not load this tree's validator entry (scripts/security/run-codex-scan-worker.ts validateClawScanArtifactForClawHubProfile); update the replay adapter if it moved: ${String(error)}`,
    );
  });
  const base = baseRoot ? await loadValidator(baseRoot) : undefined;
  const baseCorpusPath = baseRoot ? join(baseRoot, DEFAULT_CORPUS_PATH) : undefined;
  // The base corpus is absent only before this gate first lands.
  const baseCorpus =
    baseCorpusPath && existsSync(baseCorpusPath) ? loadCorpus(baseCorpusPath) : undefined;
  const cases = mergeCorpora(corpus, baseCorpus);
  const report = compareReplay(
    cases,
    base
      ? (entry, artifact) => decide(base, artifact, entry.scannerSet, entry.profile)
      : (entry) => entry.expected,
    (entry, artifact) => decide(pr, artifact, entry.scannerSet, entry.profile),
  );
  const text = `${formatReplayReport(report, corpus.realReports)}\nBase: ${
    baseRoot ? resolve(baseRoot) : `recorded decisions (${corpus.builtAgainst})`
  }${baseCorpus ? ` (corpus: union of base and branch, ${cases.length} shapes)` : ""}\n`;
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
  if (!replayPassed(report)) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(2);
  });
}
