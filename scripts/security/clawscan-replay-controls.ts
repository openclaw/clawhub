// Synthetic fail-closed controls for the ClawScan replay corpus. Each control
// takes a real accepted shape and changes exactly one control field into a
// failure class from the November/December incident reviews. Every validator
// must keep rejecting these, whatever the base branch does.

import { decodeShape, encodeShape, type ReplayCase } from "./clawscan-replay-corpus";

type Obj = Record<string, any>;

function completeness(artifact: Obj): Obj | undefined {
  return artifact.scanners?.skillspector?.raw?.analysis_completeness;
}

function pick(cases: ReplayCase[], test: (artifact: Obj, entry: ReplayCase) => boolean) {
  for (const entry of cases) {
    if (!entry.expected.accepted || entry.kind !== "skill") continue;
    const artifact = decodeShape(entry.artifact) as Obj;
    if (test(artifact, entry)) return { entry, artifact };
  }
  return undefined;
}

const caveats = (artifact: Obj) =>
  completeness(artifact)?.status === "complete_with_caveats" &&
  artifact.scanners?.skillspector?.exitCode === 1;
const plainComplete = (artifact: Obj) =>
  completeness(artifact)?.status === "complete" && artifact.scanners?.skillspector?.exitCode === 1;
const judgeGaps = (artifact: Obj) => artifact.scanners?.skillspector?.reportPolicy === "judge-gaps";

const mutations: Array<{
  id: string;
  from: (artifact: Obj) => boolean;
  apply: (artifact: Obj) => void;
}> = [
  {
    id: "control-skillspector-crash",
    from: plainComplete,
    apply: (a) => {
      Object.assign(a.scanners.skillspector, {
        status: "failed",
        exitCode: 2,
        error: "exit status 2",
      });
    },
  },
  {
    id: "control-skillspector-exit-2-completed",
    from: caveats,
    apply: (a) => {
      Object.assign(a.scanners.skillspector, { exitCode: 2, error: "exit status 2" });
    },
  },
  {
    id: "control-caveats-fatal-exception",
    from: caveats,
    apply: (a) => {
      completeness(a)!.ledger_exceptions[0].fatal = true;
    },
  },
  {
    id: "control-caveats-non-reference-exception",
    from: caveats,
    apply: (a) => {
      completeness(a)!.ledger_exceptions[0].reason_code = "runtime_limit";
    },
  },
  {
    id: "control-caveats-uninspected-component",
    from: caveats,
    apply: (a) => {
      const c = completeness(a)!;
      c.fully_inspected_files -= 1;
      c.entirely_uninspected_files += 1;
    },
  },
  {
    id: "control-caveats-analyzer-failed",
    from: caveats,
    apply: (a) => {
      const row = completeness(a)!.analyzer_statuses.find((entry: Obj) => entry.planned_work > 0);
      row.completed -= 1;
      row.failed += 1;
    },
  },
  {
    id: "control-caveats-zero-components",
    from: caveats,
    apply: (a) => {
      const c = completeness(a)!;
      Object.assign(c, {
        total_components: 0,
        scanned_components: 0,
        fully_inspected_files: 0,
        partially_inspected_files: 0,
        entirely_uninspected_files: 0,
      });
      a.scanners.skillspector.raw.components = [];
    },
  },
  {
    id: "control-unknown-completeness-status",
    from: caveats,
    apply: (a) => {
      completeness(a)!.status = "x";
    },
  },
  {
    id: "control-partial-without-judge-gaps",
    from: judgeGaps,
    apply: (a) => {
      delete a.scanners.skillspector.reportPolicy;
    },
  },
  {
    id: "control-judge-failed",
    from: caveats,
    apply: (a) => {
      Object.assign(a.judge, { status: "failed", error: "e1", result: null });
      const last = a.judge.attempts?.at(-1);
      if (last) Object.assign(last, { status: "failed", error: "e1", result: null });
    },
  },
  {
    id: "control-aig-missing",
    from: plainComplete,
    apply: (a) => {
      delete a.scanners.aig;
    },
  },
  {
    id: "control-run-incomplete",
    from: plainComplete,
    apply: (a) => {
      a.complete = false;
    },
  },
];

export function syntheticControls(real: ReplayCase[]): ReplayCase[] {
  const controls: ReplayCase[] = [];
  for (const mutation of mutations) {
    const source = pick(real, mutation.from);
    if (!source) throw new Error(`no accepted real shape available for ${mutation.id}`);
    mutation.apply(source.artifact);
    controls.push({
      ...source.entry,
      id: mutation.id,
      represents: 0,
      synthetic: `one control field changed from ${source.entry.id}`,
      mustReject: true,
      failClosed: mutation.id.replace(/^control-/, ""),
      artifact: encodeShape(source.artifact),
    });
  }
  return controls;
}
