/// <reference types="vite/client" />
/* @vitest-environment edge-runtime */
import { convexTest } from "convex-test";
import { expect, it } from "vitest";
import { createActiveSkillSeedDefaults } from "../src/__tests__/helpers/activeSkillSeed";
import { api } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const query = api.publicPluginDiscovery.resolveOfficialShortlinkPage;
async function fixture() {
  const t = convexTest(schema, modules);
  const user = await t.run((ctx) => ctx.db.insert("users", { handle: "uploader" }));
  async function publisher(handle: string, official = false) {
    return t.run(async (ctx) => {
      const id = await ctx.db.insert("publishers", {
        kind: "org",
        handle,
        displayName: handle,
        createdAt: 1,
        updatedAt: 1,
      });
      if (official)
        await ctx.db.insert("officialPublishers", { publisherId: id, createdAt: 1, updatedAt: 1 });
      return id;
    });
  }
  async function pkg(
    name: string,
    owner: Doc<"publishers">["_id"],
    runtimeId: string,
    overrides: Partial<Doc<"packages">> = {},
  ) {
    return t.run((ctx) =>
      ctx.db.insert("packages", {
        name,
        normalizedName: name,
        displayName: name,
        family: "code-plugin",
        channel: "community",
        isOfficial: false,
        ownerPublisherId: owner,
        ownerUserId: user,
        runtimeId,
        tags: {},
        stats: { downloads: 0, installs: 0, stars: 0, versions: 1 },
        createdAt: 1,
        updatedAt: 1,
        ...overrides,
      }),
    );
  }
  return { t, publisher, pkg, user };
}

it.each([
  ["meta", "meta-provider"],
  ["parallel", "parallel-plugin"],
])("resolves %s by exact runtime id past a same-name community package", async (slug, name) => {
  const { t, publisher, pkg } = await fixture();
  const community = await publisher("community");
  const verified = await publisher("openclaw", true);
  await pkg(slug, community, slug);
  await pkg("@openclaw/" + name, verified, slug);
  expect(await t.query(query, { slug, cursor: null })).toEqual({
    target: { kind: "plugin", name: "@openclaw/" + name, ownerHandle: "openclaw" },
    nextCursor: null,
  });
  expect(await t.query(query, { slug: "@community/" + slug, cursor: null })).toEqual({
    target: null,
    nextCursor: null,
  });
});

it("finds an official partner beyond the first page, not a prefix or a newer tie", async () => {
  const { t, publisher, pkg } = await fixture();
  const verified = await publisher("partner", true);
  const community = await publisher("community");
  await pkg("@partner/similar", verified, "toolbox");
  for (let i = 0; i < 20; i++) await pkg("@community/tool-" + i, community, "tool");
  await pkg("@partner/tool-suite", verified, "tool", { family: "bundle-plugin" });
  await pkg("later-official", community, "tool", { isOfficial: true, channel: "official" });
  const first = await t.query(query, { slug: "tool", cursor: null });
  expect(first).toEqual({ target: null, nextCursor: expect.any(String) });
  expect(await t.query(query, { slug: "tool", cursor: first.nextCursor })).toEqual({
    target: { kind: "plugin", name: "@partner/tool-suite", ownerHandle: "partner" },
    nextCursor: null,
  });
});

it("checks curated aliases for endorsement and uses the current owner badge or registry endorsement", async () => {
  const { t, publisher, pkg } = await fixture();
  const community = await publisher("openclaw");
  const partner = await publisher("partner", true);
  const id = await pkg("@openclaw/anthropic-provider", community, "different");
  await pkg("@partner/anthropic-client", partner, "anthropic");
  const lookup = () => t.query(query, { slug: "anthropic", cursor: null });
  expect((await lookup()).target?.ownerHandle).toBe("partner");
  await t.run((ctx) => ctx.db.patch(id, { isOfficial: true, channel: "official" }));
  expect((await lookup()).target?.ownerHandle).toBe("openclaw");
});

it("prefers the public official plugin, then the official skill, then no target", async () => {
  const { t, publisher, pkg, user } = await fixture();
  const community = await publisher("community");
  const partner = await publisher("partner", true);
  await pkg("meta", community, "meta");
  const officialPluginId = await pkg("@partner/meta-provider", partner, "meta");
  const skillId = await t.run((ctx) =>
    ctx.db.insert("skills", {
      ...createActiveSkillSeedDefaults(),
      slug: "meta",
      displayName: "Meta",
      ownerUserId: user,
      ownerPublisherId: partner,
      stats: { comments: 0, downloads: 0, stars: 0, versions: 1 },
    }),
  );
  const lookup = () => t.query(query, { slug: "meta", cursor: null });
  expect((await lookup()).target).toEqual({
    kind: "plugin",
    name: "@partner/meta-provider",
    ownerHandle: "partner",
  });
  await t.run((ctx) => ctx.db.patch(officialPluginId, { softDeletedAt: 1 }));
  expect((await lookup()).target).toEqual({ kind: "skill", slug: "meta", ownerHandle: "partner" });
  await t.run((ctx) => ctx.db.patch(skillId, { softDeletedAt: 1 }));
  expect((await lookup()).target).toBeNull();
});

it("requires an item endorsement for a personal publisher's plugin and skill", async () => {
  const { t, publisher, pkg, user } = await fixture();
  const id = await publisher("maker", true);
  await t.run(async (ctx) => {
    await ctx.db.patch(id, { kind: "user", linkedUserId: user });
    await ctx.db.patch(user, { personalPublisherId: id });
  });
  const pluginId = await pkg("plugin-suite", id, "tool", { ownerPublisherId: undefined });
  const skillId = await t.run((ctx) =>
    ctx.db.insert("skills", {
      ...createActiveSkillSeedDefaults(),
      slug: "solo-skill",
      displayName: "Solo skill",
      ownerUserId: user,
      ownerPublisherId: id,
      stats: { comments: 0, downloads: 0, stars: 0, versions: 1 },
    }),
  );
  const lookup = async (slug: string) => (await t.query(query, { slug, cursor: null })).target;
  expect(await lookup("tool")).toBeNull();
  expect(await lookup("solo-skill")).toBeNull();
  await t.run(async (ctx) => {
    await ctx.db.patch(pluginId, { isOfficial: true });
    await ctx.db.insert("skillBadges", { skillId, kind: "official", byUserId: user, at: 1 });
  });
  expect(await lookup("tool")).toMatchObject({ kind: "plugin", ownerHandle: "maker" });
  expect(await lookup("solo-skill")).toMatchObject({ kind: "skill", ownerHandle: "maker" });
  await t.run((ctx) => ctx.db.patch(id, { deactivatedAt: 1 }));
  expect(await lookup("tool")).toBeNull();
  expect(await lookup("solo-skill")).toBeNull();
});

it("ignores wrong-kind, hidden, pending, malicious and inactive-publisher peers", async () => {
  const { t, publisher, pkg, user } = await fixture();
  const partner = await publisher("partner", true);
  const inactive = await publisher("inactive", true);
  await t.run((ctx) => ctx.db.patch(inactive, { deactivatedAt: 1 }));
  await pkg("@inactive/tool", inactive, "tool");
  const variants: Partial<Doc<"packages">>[] = [
    { family: "skill" },
    { family: "claw" },
    { channel: "private" },
    { softDeletedAt: 1 },
    { scanStatus: "malicious" },
    { stats: { downloads: 0, installs: 0, stars: 0, versions: 0 } },
  ];
  for (const [i, fields] of variants.entries())
    await pkg("@partner/hidden-" + i, partner, "tool", fields);
  const pending = await pkg("@partner/pending", partner, "tool");
  await t.run(async (ctx) => {
    const latestReleaseId = await ctx.db.insert("packageReleases", {
      packageId: pending,
      version: "1.0.0",
      changelog: "",
      files: [],
      distTags: [],
      integritySha256: "a".repeat(64),
      createdAt: 1,
      createdBy: user,
      publicationStatus: "pending",
    });
    await ctx.db.patch(pending, { latestReleaseId });
  });
  expect(await t.query(query, { slug: "tool", cursor: null })).toEqual({
    target: null,
    nextCursor: null,
  });
});
