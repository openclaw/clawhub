/* @vitest-environment node */
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strToU8, zipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createAuthTokenModuleMocks,
  createHttpModuleMocks,
  createRegistryModuleMocks,
  createUiModuleMocks,
  makeGlobalOpts,
} from "../../../test/cliCommandTestKit.js";
import { mockSystemLanguage } from "../../../test/systemLanguage.js";
import { ApiRoutes } from "../../schema/index.js";
import { readSkillOrigin, writeSkillOrigin } from "../../skills.js";

const http = createHttpModuleMocks();
const auth = createAuthTokenModuleMocks();
const registry = createRegistryModuleMocks();
const ui = createUiModuleMocks();
vi.mock("../../http.js", () => http.moduleFactory());
vi.mock("../authToken.js", () => auth.moduleFactory());
vi.mock("../registry.js", () => registry.moduleFactory());
vi.mock("../ui.js", () => ui.moduleFactory());
const { cmdInstall, cmdUpdate } = await import("./skills.js");

const installedCommit = "a".repeat(40);
const files: Record<string, string> = {
  "SKILL.md": "---\nname: demo\ndescription: Inert test fixture.\n---\n",
  "checklists/release.md": "release",
  "examples/basic.md": "basic",
};
const czechOrder = ["examples/basic.md", "checklists/release.md", "SKILL.md"];
const englishOrder = ["checklists/release.md", "examples/basic.md", "SKILL.md"];

function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function fingerprintInOrder(paths: string[]) {
  return sha256(paths.map((path) => `${path}:${sha256(files[path]!)}`).join("\n"));
}

const github = (commit: string) => ({
  ok: true,
  slug: "demo",
  installKind: "github",
  github: {
    repo: "fixture/repo",
    path: "skills/demo",
    commit,
    contentHash: sha256(
      englishOrder
        .map((path) => `${path}\0${files[path]!.length}\0${sha256(files[path]!)}`)
        .join("\n"),
    ),
    sourceUrl: `https://github.com/fixture/repo/tree/${commit}/skills/demo`,
  },
});

const archiveSkill = {
  skill: null,
  latestVersion: { version: "1.0.0" },
  owner: null,
  moderation: null,
};

const scenarios = [
  {
    name: "a skills.sh archive",
    ref: "skills-sh:fixture/repo/demo",
    respond: () => ({
      ok: true,
      slug: "skills-sh:fixture/repo/demo",
      installKind: "archive",
      archive: { version: "1.0.0", downloadUrl: "https://clawhub.ai/api/v1/download" },
      provenance: { source: "skills.sh", reference: "skills-sh:fixture/repo/demo" },
      trust: { clawhubScan: "scanned", label: "Scanned by ClawHub" },
      canonicalRef: "@fixture/demo",
    }),
  },
  {
    name: "a native archive the registry cannot match",
    ref: "demo",
    respond: (path: string) =>
      path === ApiRoutes.resolve
        ? { match: null, latestVersion: { version: "1.0.0" } }
        : archiveSkill,
  },
  {
    name: "a GitHub install without a recorded tree hash",
    ref: "demo",
    respond: (path: string) =>
      path.endsWith("/install")
        ? github(installedCommit)
        : { ...archiveSkill, latestVersion: null },
    nextRespond: (path: string) =>
      path.endsWith("/install") ? github("b".repeat(40)) : { ...archiveSkill, latestVersion: null },
  },
];

let workdir: string;

function serve(respond: (path: string) => unknown) {
  http.apiRequest.mockImplementation(async (_registry, args) =>
    respond(args.path ?? new URL(args.url).pathname),
  );
}

beforeEach(async () => {
  workdir = await mkdtemp(join(tmpdir(), "clawhub-origin-fingerprint-"));
  const zip = (prefix: string) =>
    zipSync(
      Object.fromEntries(
        Object.entries(files).map(([path, value]) => [`${prefix}${path}`, strToU8(value)]),
      ),
    );
  http.downloadZip.mockResolvedValue(zip(""));
  http.fetchBinary.mockResolvedValue(zip("repo-main/skills/demo/"));
  vi.spyOn(console, "log").mockImplementation(() => {});
  mockSystemLanguage("cs");
});

afterEach(async () => {
  await rm(workdir, { recursive: true, force: true });
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("local origin fingerprint", () => {
  it.each(scenarios)(
    "recognizes $name installed by an older CLI and protects local edits",
    async ({ ref, respond, nextRespond }) => {
      const opts = makeGlobalOpts(workdir);
      const target = join(opts.dir, "demo");
      serve(respond);
      await cmdInstall(opts, ref);
      const origin = (await readSkillOrigin(target))!;
      await writeSkillOrigin(target, {
        ...origin,
        ...(nextRespond ? { artifactIdentity: undefined } : {}),
        fingerprint: fingerprintInOrder(czechOrder),
      });
      if (nextRespond) serve(nextRespond);

      await cmdUpdate(opts, ref, {}, false);
      await cmdUpdate(opts, ref, {}, false);
      expect(console.log).not.toHaveBeenCalledWith(expect.stringContaining("local changes"));
      expect((await readSkillOrigin(target))?.fingerprint).toBe(fingerprintInOrder(czechOrder));

      await writeFile(join(target, "examples/basic.md"), "edited");
      await cmdUpdate(opts, ref, {}, false);
      expect(console.log).toHaveBeenCalledWith(expect.stringContaining("local changes"));
      expect(await readFile(join(target, "examples/basic.md"), "utf8")).toBe("edited");
    },
  );

  it.each(scenarios)("stores a fingerprint older CLIs recognize for $name", async (scenario) => {
    const opts = makeGlobalOpts(workdir);
    serve(scenario.respond);
    await cmdInstall(opts, scenario.ref);
    expect((await readSkillOrigin(join(opts.dir, "demo")))?.fingerprint).toBe(
      fingerprintInOrder(czechOrder),
    );
  });

  it("looks up the installed version by the English-order fingerprint", async () => {
    const opts = makeGlobalOpts(workdir);
    serve(scenarios[1]!.respond);
    await cmdInstall(opts, "demo");
    await cmdUpdate(opts, "demo", {}, false);

    const lookups = http.apiRequest.mock.calls
      .filter(([, args]) => args.url)
      .map(([, args]) => new URL(args.url))
      .filter((url) => url.pathname === ApiRoutes.resolve);
    expect(lookups.map((url) => url.searchParams.get("hash"))).toEqual([
      fingerprintInOrder(englishOrder),
    ]);
  });
});
