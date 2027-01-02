/// <reference types="vite/client" />
/* @vitest-environment edge-runtime */
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import type { ServerPackagePublishRequest } from "clawhub-schema";
import { convexTest } from "convex-test";
import { afterEach, expect, it, vi } from "vitest";
import { npmPackFixture } from "../packages/clawhub/test/npmPack";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { parseClawPack } from "./lib/clawpack";
import { sha256Hex } from "./lib/hash";
import schema from "./schema";

vi.mock("./lib/verifiedClientIp", () => ({ getVerifiedClientIp: async () => "203.0.113.1" }));
const modules = import.meta.glob("./**/*.ts");
const name = "@maker/source-test";
const version = "1.0.0";
const manifest = (label: string) =>
  `---\nschemaVersion: 1\nagent: { id: source-test, name: ${label} }\ncategories: [productivity]\n---\nInternal guide text.\n`;

async function fixture(archiveName = name, largeBundle = false) {
  vi.useFakeTimers();
  const t = convexTest(schema, modules);
  const envelope = (packageName: string) =>
    JSON.stringify({ name: packageName, version, openclaw: { template: "CLAW.md" } });
  const bundle = largeBundle ? "x".repeat(8 * 1024 * 1024) : undefined;
  const archive = npmPackFixture({
    "package/package.json": envelope(archiveName),
    "package/CLAW.md": manifest("Exact archive"),
    ...(bundle ? { "package/workspace/bundle.txt": bundle } : {}),
  });
  const parsed = await parseClawPack(archive);
  const archiveBlob = new Blob([Uint8Array.from(archive)]);
  const staged = await t.run(async (ctx) => {
    const actorUserId = await ctx.db.insert("users", { handle: "maker", role: "admin" });
    const storageId = await ctx.storage.store(archiveBlob);
    // Both markers are valid. Only the .tgz, not these individually staged files, binds display.
    const files = [];
    for (const [path, body] of Object.entries({
      "package.json": envelope(name),
      "CLAW.md": manifest(largeBundle ? "Exact archive" : "Staged marker"),
      ...(bundle ? { "workspace/bundle.txt": bundle } : {}),
    })) {
      const bytes = new TextEncoder().encode(body);
      files.push({
        path,
        size: bytes.length,
        sha256: await sha256Hex(bytes),
        storageId: await ctx.storage.store(new Blob([body])),
      });
    }
    return { actorUserId, storageId, files };
  });
  const artifact = {
    kind: "npm-pack",
    storageId: staged.storageId,
    sha256: parsed.artifactSha256,
    size: archive.length,
    format: "tgz",
    npmIntegrity: parsed.npmIntegrity,
    npmShasum: parsed.npmShasum,
    npmTarballName: parsed.npmTarballName,
    npmUnpackedSize: parsed.unpackedSize,
    npmFileCount: parsed.fileCount,
  };
  const publish = (
    overrides: Partial<typeof artifact> = {},
    source?: ServerPackagePublishRequest["source"],
  ) =>
    t.action(internal.packages.publishPackageForUserInternal, {
      actorUserId: staged.actorUserId,
      payload: {
        name,
        family: "template",
        version,
        changelog: "First version",
        expectedArtifactSha256: artifact.sha256,
        files: staged.files,
        artifact: { ...artifact, ...overrides },
        ...(source ? { source } : {}),
      },
    });
  const snapshot = (releaseId: Id<"packageReleases">) =>
    t.run((ctx) =>
      ctx.db
        .query("templateDisplaySnapshots")
        .withIndex("by_release", (q) => q.eq("releaseId", releaseId))
        .unique(),
    );
  return { t, publish, snapshot, artifact, archiveBlob, actorUserId: staged.actorUserId };
}

afterEach(() => {
  vi.useRealTimers();
});

it("binds the stored archive's display data to the pending release without exposing it or rebinding on retry", async () => {
  const { t, publish, snapshot, artifact, archiveBlob } = await fixture();
  const result = await publish();
  expect(result).toMatchObject({ publicationStatus: "pending", artifactSha256: artifact.sha256 });
  const saved = await snapshot(result.releaseId);
  expect(saved).toMatchObject({
    releaseId: result.releaseId,
    packageId: result.packageId,
    binding: {
      packageName: name,
      version,
      storageId: artifact.storageId,
      sha256: artifact.sha256,
      npmIntegrity: artifact.npmIntegrity,
      npmShasum: artifact.npmShasum,
      size: archiveBlob.size,
    },
    data: {
      manifestPath: "CLAW.md",
      templateManifestSummary: { agent: { name: "Exact archive" } },
      contents: { instructions: [{ name: "SOUL.md", source: "CLAW.md#body" }] },
    },
  });
  expect(JSON.stringify(saved)).not.toContain("Internal guide text");
  expect(
    await t.query(internal.packages.getPublicTemplateInventoryInternal, { name, version }),
  ).toBeNull();
  const secondStorageId = await t.run((ctx) => ctx.storage.store(archiveBlob));
  expect(await publish({ storageId: secondStorageId })).toEqual(result);
  expect(await snapshot(result.releaseId)).toEqual(saved);
});

it("captures the first pending Template even when its reserved name still has a plugin family", async () => {
  const { t, publish, snapshot, actorUserId } = await fixture();
  await t.mutation(internal.packages.reservePackageNameInternal, {
    name,
    actorUserId,
    ownerUserId: actorUserId,
  });
  const result = await publish();
  expect(result.publicationStatus).toBe("pending");
  expect(await t.run((ctx) => ctx.db.get(result.packageId))).toMatchObject({
    family: "code-plugin",
    channel: "private",
  });
  expect(await snapshot(result.releaseId)).toMatchObject({
    data: { templateManifestSummary: { agent: { name: "Exact archive" } } },
  });
  expect(
    await t.query(internal.packages.getPublicTemplateInventoryInternal, { name, version }),
  ).toBeNull();
});

it("accepts a Template beyond inventory capacity without giving the pending release public access", async () => {
  const { t, publish, snapshot } = await fixture(name, true);
  const result = await publish();
  expect(result.publicationStatus).toBe("pending");
  expect(await snapshot(result.releaseId)).toBeNull();
  expect(await t.run((ctx) => ctx.db.get(result.releaseId))).toMatchObject({
    extractedPackageJson: { name, version, openclaw: { template: "CLAW.md" } },
    clawManifestSummary: { schemaVersion: 1 },
  });
  expect(await t.query(internal.packages.getPublicTemplateInventoryInternal, { name })).toBeNull();
});

it("keeps publication compatible but writes no display snapshot for a different archive envelope", async () => {
  const { publish, snapshot } = await fixture("@maker/another-template");
  const result = await publish();
  expect(result.publicationStatus).toBe("pending");
  expect(await snapshot(result.releaseId)).toBeNull();
});

const declaredSource = (repo: string): ServerPackagePublishRequest["source"] => ({
  kind: "github",
  url: repo,
  repo,
  ref: "private-ref-value",
  commit: "0123456789abcdef0123456789abcdef01234567",
  path: "private/path-value",
  importedAt: 1,
});
const packagePath = `/api/v1/packages/${encodeURIComponent(name)}`;
const websiteViews = ["?view=template-detail", "?view=template-inventory"];
const otherReads = ["", `/versions/${version}`, "/versions"];

async function publishTemplate(repo?: string) {
  const f = await fixture();
  registerRateLimiter(f.t, "rateLimiterV2");
  const result = await f.publish({}, repo === undefined ? undefined : declaredSource(repo));
  const read = async (suffix: string) => {
    const response = await f.t.fetch(packagePath + suffix);
    return { status: response.status, body: await response.text() };
  };
  const approve = () =>
    f.t.mutation(internal.packages.publishPendingReleaseInternal, { releaseId: result.releaseId });
  return { ...f, ...result, read, approve };
}

it.each([
  ["maker/source-test", "https://github.com/maker/source-test"],
  [
    "https://github.com/maker/source-test.git?token=fake-query-value#fake-fragment",
    "https://github.com/maker/source-test",
  ],
  [
    "https://git.example.com/maker/source-test?token=fake-query-value",
    "https://git.example.com/maker/source-test",
  ],
  ["https://www.github.com/maker/source-test", "https://github.com/maker/source-test"],
  ["https://github.com/maker/source%2Dtest", "https://github.com/maker/source-test"],
])("links a published Template to its declared repository: %s", async (repo, repositoryUrl) => {
  const { read, approve } = await publishTemplate(repo);
  await approve();
  for (const view of websiteViews) {
    const { status, body } = await read(view);
    expect(status).toBe(200);
    expect(JSON.parse(body).repositoryUrl).toBe(repositoryUrl);
    expect(body).not.toMatch(/fake-|private-ref-value|private\/path-value|0123456789abcdef/);
  }
  for (const suffix of otherReads) {
    const { status, body } = await read(suffix);
    expect(status).toBe(200);
    expect(body).not.toContain("source-test.git");
    expect(body).not.toMatch(/fake-|private-ref-value|private\/path-value|0123456789abcdef/);
  }
});

// Older releases predate the stored package.json that the Template preview is selected from.
async function dropStoredEnvelope(
  { t }: Awaited<ReturnType<typeof publishTemplate>>,
  releaseId: Id<"packageReleases">,
) {
  await t.run(async (ctx) => {
    await ctx.db.patch(releaseId, { extractedPackageJson: undefined });
    const stored = await ctx.db
      .query("templateDisplaySnapshots")
      .withIndex("by_release", (q) => q.eq("releaseId", releaseId))
      .unique();
    if (stored) await ctx.db.delete(stored._id);
  });
}

it("links a release without a stored package envelope in both website views", async () => {
  const published = await publishTemplate("maker/source-test");
  await published.approve();
  await dropStoredEnvelope(published, published.releaseId);
  for (const view of websiteViews) {
    const { status, body } = await published.read(view);
    expect(status).toBe(200);
    expect(JSON.parse(body).repositoryUrl).toBe("https://github.com/maker/source-test");
    // Absent, not null: the page then reads the document through its file fallback.
    if (view.endsWith("detail")) expect(JSON.parse(body)).not.toHaveProperty("templateRelease");
  }
});

it("returns no link and no trace of a repository URL carrying credentials", async () => {
  const { read, approve } = await publishTemplate(
    "https://fake-user:fake-password@github.com/maker/source-test?token=fake-query-value",
  );
  await approve();
  for (const suffix of [...websiteViews, ...otherReads]) {
    const { status, body } = await read(suffix);
    expect(status).toBe(200);
    expect(body).not.toContain("repositoryUrl");
    expect(body).not.toMatch(/fake-(user|password|query-value)/);
  }
});

it("returns no link for a Template published without source metadata", async () => {
  const { read, approve } = await publishTemplate();
  await approve();
  for (const view of websiteViews) {
    const { status, body } = await read(view);
    expect(status).toBe(200);
    expect(body).not.toContain("repositoryUrl");
  }
});

it.each(
  ["pending", "private", "malicious", "revoked", "deleted"].flatMap((state) => [
    { state, envelope: "with" },
    { state, envelope: "without" },
  ]),
)(
  "returns no link for a $state release $envelope a stored package envelope",
  async ({ state, envelope }) => {
    const published = await publishTemplate("maker/source-test");
    const { t, read, approve, packageId, releaseId } = published;
    if (envelope === "without") await dropStoredEnvelope(published, releaseId);
    if (state !== "pending") {
      await approve();
      expect((await read(websiteViews[0]!)).body).toContain("repositoryUrl");
      await t.run(async (ctx) => {
        if (state === "private") await ctx.db.patch(packageId, { channel: "private" });
        if (state === "malicious") {
          await ctx.db.patch(releaseId, {
            llmAnalysis: { status: "completed", verdict: "malicious", checkedAt: 1 },
          });
          await ctx.db.patch(packageId, { scanStatus: "malicious" });
        }
        if (state === "deleted") await ctx.db.patch(releaseId, { softDeletedAt: 1 });
        if (state === "revoked") {
          const release = (await ctx.db.get(releaseId))!;
          await ctx.db.patch(releaseId, {
            manualModeration: {
              state: "revoked",
              reason: "synthetic",
              reviewerUserId: release.createdBy,
              updatedAt: 1,
            },
          });
        }
      });
    }
    for (const suffix of [...websiteViews, ...otherReads]) {
      const { body } = await read(suffix);
      expect(body).not.toContain("repositoryUrl");
      expect(body).not.toContain("github.com/maker/source-test");
    }
  },
);
