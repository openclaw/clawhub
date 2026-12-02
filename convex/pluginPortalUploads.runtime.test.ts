/// <reference types="vite/client" />
/* @vitest-environment edge-runtime */
import { convexTest } from "convex-test";
import { strToU8, unzipSync, zipSync } from "fflate";
import { afterEach, expect, it, vi } from "vitest";
import { npmPackFixture } from "../packages/clawhub/test/npmPack";
import { api, internal } from "./_generated/api";
import { sha256Hex } from "./lib/hash";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const metadata = {
  name: "portal-demo",
  version: "1.0.0",
  family: "bundle-plugin",
  changelog: "Initial release",
};
const contents = {
  ".codex-plugin/plugin.json": strToU8(
    JSON.stringify({ name: metadata.name, version: metadata.version }),
  ),
  ".cursor-plugin/plugin.json": strToU8(JSON.stringify({ name: "cursor-demo" })),
  ".claude-plugin/plugin.json": strToU8(JSON.stringify({ name: "claude-demo" })),
  "README.md": strToU8("# Portal demo"),
  "payload.bin": new Uint8Array([0, 255, 3]),
};

async function fixture(archive = zipSync(contents), format: "zip" | "tgz" = "zip") {
  vi.useFakeTimers();
  vi.stubEnv("OPENAI_API_KEY", "");
  const t = convexTest(schema, modules);
  const [userId, otherId] = await t.run(async (ctx) => [
    await ctx.db.insert("users", { role: "admin", handle: "plugin-portal" }),
    await ctx.db.insert("users", { role: "user", handle: "other-portal" }),
  ]);
  const viewer = t.withIdentity({ subject: userId });
  const input = {
    format,
    size: archive.length,
    sha256: await sha256Hex(archive),
    reference: crypto.randomUUID(),
  };
  const { ticket, uploadUrl, contentType } = await viewer.mutation(
    api.pluginPortalUploads.begin,
    input,
  );
  const store = (type: string, bytes = archive) =>
    t.run((ctx) => ctx.storage.store(new Blob([Uint8Array.from(bytes)], { type })));
  const storageId = await store(contentType);
  const publish = (id = storageId, overrides = {}) =>
    viewer.action(api.pluginPortalUploads.publish, {
      ticket,
      storageId: id,
      metadata: { ...metadata, ...overrides },
    });
  return {
    t,
    input,
    ticket,
    uploadUrl,
    contentType,
    archive,
    userId,
    otherId,
    viewer,
    storageId,
    store,
    publish,
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it("publishes a no-package.json bundle from a single tagged blob; retry returns the same pending receipt and inventory", async () => {
  const f = await fixture();
  const receipt = await f.publish();
  expect(receipt).toMatchObject({
    ok: true,
    status: "pending",
    packageName: metadata.name,
    version: metadata.version,
    attemptId: expect.any(String),
  });
  const read = () =>
    f.t.run(async (ctx) => ({
      releases: await ctx.db.query("packageReleases").collect(),
      attempts: await ctx.db.query("publishAttempts").collect(),
      blobs: await ctx.db.system.query("_storage").collect(),
    }));
  const initial = await read();
  expect(initial.releases).toHaveLength(1);
  expect(initial.attempts).toHaveLength(1);
  const release = initial.releases[0];
  expect(release.extractedPackageJson).toBeUndefined();
  expect(release.normalizedBundleManifest).toMatchObject({ name: metadata.name });
  expect(release.files.map((file) => file.path).sort()).toEqual(Object.keys(contents).sort());
  expect(initial.attempts[0].files?.map((file) => file.path).sort()).toEqual(
    Object.keys(contents).sort(),
  );
  for (const file of release.files) {
    const bytes = contents[file.path as keyof typeof contents];
    expect(file.sha256).toBe(await sha256Hex(bytes));
    expect(file.size).toBe(bytes.length);
  }
  expect(await f.publish()).toEqual(receipt);
  expect(await read()).toEqual(initial);
  await expect(f.publish(f.storageId, { version: "1.0.1" })).rejects.toThrow(
    "another archive or release",
  );
  await f.t.run((ctx) => ctx.db.patch(f.ticket, { expirationTime: Date.now() - 1 }));
  await f.t.mutation(internal.pluginPortalUploads.expire, { ticket: f.ticket });
  expect(await f.t.run((ctx) => ctx.storage.get(f.storageId))).toBeNull();
  expect(
    await f.t.run(async (ctx) =>
      sha256Hex(
        new Uint8Array(await (await ctx.storage.get(release.clawpackStorageId!))!.arrayBuffer()),
      ),
    ),
  ).toEqual(f.input.sha256);
});

it("wraps a competing package/ companion so the installer and scanner share a single root", async () => {
  const files = { ...contents, "package/notes.txt": strToU8("unchanged companion") };
  const f = await fixture(zipSync(files));
  const receipt = await f.publish();
  const release = await f.t.run((ctx) => ctx.db.get(receipt.releaseId));
  expect(release?.files.map((file) => file.path).sort()).toEqual(Object.keys(files).sort());
  expect(release?.clawpackSha256).not.toBe(f.input.sha256);
  const download = await f.t.run(async (ctx) =>
    (await ctx.storage.get(release!.clawpackStorageId!))!.arrayBuffer(),
  );
  const packed = unzipSync(new Uint8Array(download));
  expect(Object.keys(packed).sort()).toEqual(
    Object.keys(files)
      .map((path) => "package/" + path)
      .sort(),
  );
  for (const [path, bytes] of Object.entries(files))
    expect(packed["package/" + path]).toEqual(bytes);
});

it("a second archive with identical file inventory but different container bytes cannot claim the earlier receipt", async () => {
  const f = await fixture();
  const receipt = await f.publish();
  const archive = zipSync(contents, { level: 0 });
  const sha256 = await sha256Hex(archive);
  expect(sha256).not.toEqual(f.input.sha256);
  const second = await f.viewer.mutation(api.pluginPortalUploads.begin, {
    ...f.input,
    sha256,
    size: archive.length,
  });
  const storageId = await f.store(second.contentType, archive);
  await expect(
    f.viewer.action(api.pluginPortalUploads.publish, {
      ticket: second.ticket,
      storageId,
      metadata,
    }),
  ).rejects.toThrow("already exists");
  expect(await f.t.run((ctx) => ctx.db.query("packageReleases").collect())).toHaveLength(1);
  expect(await f.publish()).toEqual(receipt);
});

it.each([true, false])(
  "retains exact supported npm tarballs without inventing npm metadata for plain bundle tarballs: npm=%s",
  async (npm) => {
    const archive = npmPackFixture({
      "package/.codex-plugin/plugin.json": JSON.stringify({
        name: metadata.name,
        version: metadata.version,
      }),
      ...(npm
        ? {
            "package/package.json": JSON.stringify({
              name: metadata.name,
              version: metadata.version,
              scripts: { prepare: "exit 97" },
            }),
          }
        : {}),
    });
    const f = await fixture(archive, "tgz");
    const result = await f.publish();
    const release = await f.t.run((ctx) => ctx.db.get(result.releaseId));
    expect(release?.artifactKind).toBe(npm ? "npm-pack" : "legacy-zip");
    expect(release?.files.some((file) => file.path === "package.json")).toBe(npm);
    if (npm) expect(release?.clawpackSha256).toBe(f.input.sha256);
    else expect(release?.npmIntegrity).toBeUndefined();
    expect(await f.publish()).toEqual(result);
  },
);

it("requires an active actor, immutable upload metadata and possession of this ticket's storage tag", async () => {
  const f = await fixture();
  await expect(f.t.mutation(api.pluginPortalUploads.begin, f.input)).rejects.toThrow(
    "Unauthorized",
  );
  await expect(
    f.t.withIdentity({ subject: f.otherId }).action(api.pluginPortalUploads.publish, {
      ticket: f.ticket,
      storageId: f.storageId,
      metadata,
    }),
  ).rejects.toThrow("unavailable");
  // The right bytes/digest, storage id and public support reference do not establish ownership.
  const cliTicket = await f.t.run((ctx) =>
    ctx.db.insert("packagePublishUploadTickets", {
      kind: "user",
      userId: f.otherId,
      createdAt: Date.now() - 1000,
      expiresAt: Date.now() + 1000,
    }),
  );
  await expect(
    f.t.mutation(internal.uploads.consumePackagePublishUploadTicketInternal, {
      uploadTicket: cliTicket,
      storageId: f.storageId,
      auth: { kind: "user", userId: f.otherId },
    }),
  ).rejects.toThrow("original portal upload ticket");
  const wrongTag = await f.store("application/zip");
  await expect(f.publish(wrongTag)).rejects.toThrow("does not match this upload ticket");
  const wrongHash = await f.store(f.contentType, new Uint8Array(f.archive.length));
  await expect(f.publish(wrongHash)).rejects.toThrow("does not match this upload ticket");
  await expect(
    f.publish(f.storageId, { files: [], artifact: { storageId: wrongTag } }),
  ).rejects.toThrow();
  expect(await f.t.run((ctx) => ctx.db.get(f.ticket))).not.toHaveProperty("storageId");
});

it("holds a single release claim and preserves the uploaded archive after a release error", async () => {
  const f = await fixture();
  const target = JSON.stringify(["", metadata.family, metadata.name, metadata.version]);
  const claimArgs = { ticket: f.ticket, storageId: f.storageId, userId: f.userId, target };
  const claimed = await f.t.mutation(internal.pluginPortalUploads.claim, claimArgs);
  expect(claimed.claimUntil).toBeTypeOf("number");
  await expect(f.publish()).rejects.toThrow("already being submitted");
  await f.t.mutation(internal.pluginPortalUploads.finish, {
    ticket: f.ticket,
    claimUntil: claimed.claimUntil!,
  });
  // Real publisher account age gate, not a simulated transport failure.
  await f.t.run((ctx) => ctx.db.patch(f.userId, { role: "user", githubCreatedAt: Date.now() }));
  await expect(f.publish()).rejects.toThrow("14 days");
  expect(await f.t.run((ctx) => ctx.db.query("packageReleases").collect())).toEqual([]);
  expect(
    await f.t.run(async (ctx) =>
      (await ctx.db.system.query("_storage").collect()).map((blob) => blob._id),
    ),
  ).toEqual([f.storageId]);
  await f.t.run((ctx) => ctx.db.patch(f.userId, { githubCreatedAt: Date.now() - 20 * 86_400_000 }));
  expect(await f.publish()).toMatchObject({ status: "pending" });
});

it("rejects an invalid archive and reclaims the bound input on expiry without adopting unrelated blobs", async () => {
  const f = await fixture(new Uint8Array([3, 4, 5]));
  await expect(f.publish()).rejects.toThrow();
  const other = await f.store("application/zip");
  expect(await f.t.run((ctx) => ctx.db.query("publishAttempts").collect())).toEqual([]);
  await f.t.run((ctx) => ctx.db.patch(f.ticket, { expirationTime: Date.now() - 1 }));
  await expect(f.publish()).rejects.toThrow("expired");
  await f.t.mutation(internal.pluginPortalUploads.expire, { ticket: f.ticket });
  expect(await f.t.run((ctx) => ctx.storage.get(f.storageId))).toBeNull();
  expect(await f.t.run(async (ctx) => Boolean(await ctx.storage.get(other)))).toBe(true);
});
