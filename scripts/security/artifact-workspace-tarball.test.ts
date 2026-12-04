/* @vitest-environment node */
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import * as workerCommands from "../lib/runWorkerCommand";
import { createTestTempDirectories } from "../lib/testTempDirectories";
import { writeArtifactWorkspace } from "./run-codex-scan-worker";

const tempDirs = createTestTempDirectories("clawhub-package-workspace-");
afterEach(async () => {
  vi.restoreAllMocks();
  await tempDirs.cleanup();
});

function writePackageWorkspace(workspace: string, bytes: Buffer) {
  return writeArtifactWorkspace(
    {
      job: {
        _id: "test-job",
        hasMaliciousSignal: false,
        leaseToken: "test-token",
        source: "pre-publication",
        targetKind: "packageRelease",
      },
      target: { clawpackUrl: `data:application/octet-stream;base64,${bytes.toString("base64")}` },
    },
    workspace,
  );
}

it.each([
  ["cannot list", "d-wx------"],
  ["cannot traverse", "drw-r-xr-x"],
  ["cannot traverse with setuid alone", "drwS------"],
])("rejects a directory the extracting owner %s before extraction", async (_reason, mode) => {
  // Model only tar's inventory; no unreadable tree or scanner process is created.
  const command = vi
    .spyOn(workerCommands, "runWorkerCommand")
    .mockResolvedValueOnce({ stdout: "package/\n", stderr: "" })
    .mockResolvedValueOnce({ stdout: `${mode} 0/0 0 2026-01-01 00:00 package/\n`, stderr: "" })
    .mockResolvedValue({ stdout: "", stderr: "" });

  await expect(writePackageWorkspace(await tempDirs.create(), Buffer.alloc(0))).rejects.toThrow(
    /^Cannot inspect tarball: directory permissions prevent worker access$/,
  );
  expect(command.mock.calls.map(([, args]) => args[0])).toEqual(["-tzf", "-tvzf"]);
});

it("materializes an ordinary package with an owner-readable, traversable directory", async () => {
  const source = await tempDirs.create();
  await mkdir(join(source, "package"), { mode: 0o700 });
  await writeFile(join(source, "package", "README"), "fixture\n");
  const tarball = execFileSync("tar", ["-czf", "-", "-C", source, "package"]);
  const workspace = await tempDirs.create();

  await writePackageWorkspace(workspace, tarball);

  expect(await readFile(join(workspace, "artifact", "package", "README"), "utf8")).toBe(
    "fixture\n",
  );
});
