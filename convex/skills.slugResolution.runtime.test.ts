/// <reference types="vite/client" />
/* @vitest-environment edge-runtime */
import { convexTest } from "convex-test";
import { expect, it } from "vitest";
import { createActiveSkillSeedDefaults } from "../src/__tests__/helpers/activeSkillSeed";
import { api, internal } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

it("prefers the current official skill for web shortcuts without changing scoped or bare API reads", async () => {
  const {
    t,
    owners: [alice, bob],
  } = await createOwnerCollisionVerdictFixture();
  const lookup = async (slug = "shared-skill") =>
    (await t.query(api.publicPluginDiscovery.resolveOfficialShortlinkPage, { slug, cursor: null }))
      .target;
  await expect(lookup()).resolves.toBeNull();
  const officialOrgId = await t.run(async (ctx) => {
    const orgId = await ctx.db.insert("publishers", {
      kind: "org",
      handle: "bob-labs",
      displayName: "Bob Labs",
      createdAt: 1,
      updatedAt: 1,
    });
    await ctx.db.insert("officialPublishers", { publisherId: orgId, createdAt: 1, updatedAt: 1 });
    return orgId;
  });
  // The org's endorsement only applies while it owns this skill.
  await expect(lookup()).resolves.toBeNull();
  await t.run((ctx) => ctx.db.patch(bob.skillId, { ownerPublisherId: officialOrgId }));
  await expect(lookup()).resolves.toEqual({
    kind: "skill",
    ownerHandle: "bob-labs",
    slug: "shared-skill",
  });
  await expect(t.query(api.skills.getBySlug, { slug: "shared-skill" })).resolves.toMatchObject({
    ambiguous: true,
    skill: null,
  });
  await expect(
    t.query(api.skills.getBySlug, { slug: "shared-skill", ownerHandle: "alice" }),
  ).resolves.toMatchObject({ skill: { _id: alice.skillId } });

  const badge = await t.run(async (ctx) => {
    await ctx.db.insert("skillSlugAliases", {
      slug: "old_name.v1",
      skillId: alice.skillId,
      ownerUserId: alice.userId,
      ownerPublisherId: alice.publisherId,
      createdAt: 1,
      updatedAt: 1,
    });
    return await ctx.db.insert("skillBadges", {
      skillId: alice.skillId,
      kind: "official",
      byUserId: alice.userId,
      at: 1,
    });
  });
  const aliceTarget = { kind: "skill", ownerHandle: "alice", slug: "shared-skill" };
  // Equally official exact slugs follow stable index order (Alice was first).
  await expect(lookup()).resolves.toEqual(aliceTarget);
  await expect(lookup("old_name.v1")).resolves.toEqual(aliceTarget);
  await t.run((ctx) => ctx.db.patch(bob.skillId, { ownerPublisherId: bob.publisherId }));
  await expect(lookup()).resolves.toEqual(aliceTarget);
  await t.run(async (ctx) => {
    await ctx.db.delete(badge);
    await ctx.db.patch(alice.skillId, { badges: { official: { byUserId: alice.userId, at: 1 } } });
  });
  // A stale projection left after badge removal cannot claim the shortcut.
  await expect(lookup()).resolves.toBeNull();
  await expect(lookup("old_name.v1")).resolves.toBeNull();
  await expect(lookup("missing-skill")).resolves.toBeNull();
  await expect(lookup("@alice/shared-skill")).resolves.toBeNull();
});

it("does not redirect a public shortlink to a hidden skill or inactive owning publisher", async () => {
  const {
    t,
    owners: [alice],
  } = await createOwnerCollisionVerdictFixture();
  await t.run(async (ctx) => {
    await ctx.db.insert("skillBadges", {
      skillId: alice.skillId,
      kind: "official",
      byUserId: alice.userId,
      at: 1,
    });
    await ctx.db.patch(alice.skillId, { moderationStatus: "hidden" });
  });
  const lookup = () =>
    t.query(api.publicPluginDiscovery.resolveOfficialShortlinkPage, {
      slug: "shared-skill",
      cursor: null,
    });
  await expect(lookup()).resolves.toEqual({ target: null, nextCursor: null });
  await t.run(async (ctx) => {
    await ctx.db.patch(alice.skillId, { moderationStatus: "active" });
    await ctx.db.patch(alice.publisherId, { deactivatedAt: 1 });
  });
  await expect(lookup()).resolves.toEqual({ target: null, nextCursor: null });
});

it("finds an official skill past the first bounded page of both direct and historical names", async () => {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    for (let i = 0; i < 28; i++) {
      const userId = await ctx.db.insert("users", { handle: "maker-" + i });
      const skillId = await ctx.db.insert("skills", {
        ...createActiveSkillSeedDefaults(),
        slug: "shared",
        displayName: "Shared",
        ownerUserId: userId,
        stats: { comments: 0, downloads: 0, stars: 0, versions: 1 },
      });
      await ctx.db.insert("skillSlugAliases", {
        slug: "old-shared",
        skillId,
        ownerUserId: userId,
        createdAt: 1,
        updatedAt: 1,
      });
      if (i === 27)
        await ctx.db.insert("skillBadges", { skillId, kind: "official", byUserId: userId, at: 1 });
    }
  });
  for (const slug of ["shared", "old-shared"]) {
    const lookup = (cursor: string | null) =>
      t.query(api.publicPluginDiscovery.resolveOfficialShortlinkPage, { slug, cursor });
    const initial = await lookup(null);
    expect(initial).toEqual({ target: null, nextCursor: expect.any(String) });
    const first = await lookup(initial.nextCursor);
    expect(first).toEqual({ target: null, nextCursor: expect.any(String) });
    await expect(lookup(first.nextCursor)).resolves.toEqual({
      target: { kind: "skill", ownerHandle: "maker-27", slug: "shared" },
      nextCursor: null,
    });
  }
});

async function createPublisherSlugFixture(options: {
  activeCount: number;
  softDeletedCount: number;
}) {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", { handle: "owner" });
    const publisherId = await ctx.db.insert("publishers", {
      kind: "user",
      handle: "owner",
      displayName: "Owner",
      linkedUserId: userId,
      createdAt: 1,
      updatedAt: 1,
    });
    await ctx.db.patch(userId, { personalPublisherId: publisherId });

    const activeSkillIds = [];
    for (let index = 0; index < options.activeCount; index += 1) {
      activeSkillIds.push(
        await ctx.db.insert("skills", {
          slug: "same-slug",
          displayName: `Active ${index}`,
          ownerUserId: userId,
          ownerPublisherId: publisherId,
          tags: {},
          badges: {},
          moderationStatus: "active",
          stats: { comments: 0, downloads: 0, stars: 0, versions: 0 },
          createdAt: index + 1,
          updatedAt: index + 1,
        }),
      );
    }

    const softDeletedSkillIds = [];
    for (let index = 0; index < options.softDeletedCount; index += 1) {
      const canonicalSkillId = activeSkillIds[0];
      softDeletedSkillIds.push(
        await ctx.db.insert("skills", {
          slug: "same-slug",
          displayName: `History ${index}`,
          ownerUserId: userId,
          ownerPublisherId: publisherId,
          canonicalSkillId,
          forkOf: canonicalSkillId
            ? { skillId: canonicalSkillId, kind: "duplicate", at: 10 + index }
            : undefined,
          tags: {},
          badges: {},
          moderationStatus: "hidden",
          moderationReason: "owner.merged",
          softDeletedAt: 10 + index,
          stats: { comments: 0, downloads: 0, stars: 0, versions: 0 },
          createdAt: 10 + index,
          updatedAt: 10 + index,
        }),
      );
    }

    return { activeSkillIds, softDeletedSkillIds };
  });
  return { t, ...ids };
}

async function createOwnerCollisionVerdictFixture() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const owners = [];
    for (const handle of ["alice", "bob"] as const) {
      const userId = await ctx.db.insert("users", { handle });
      const publisherId = await ctx.db.insert("publishers", {
        kind: "user",
        handle,
        displayName: handle,
        linkedUserId: userId,
        createdAt: 1,
        updatedAt: 1,
      });
      await ctx.db.patch(userId, { personalPublisherId: publisherId });
      const skillId = await ctx.db.insert("skills", {
        ...createActiveSkillSeedDefaults(),
        slug: "shared-skill",
        displayName: `${handle} skill`,
        ownerUserId: userId,
        ownerPublisherId: publisherId,
        stats: { comments: 0, downloads: 0, stars: 0, versions: 1 },
      });
      const versionId = await ctx.db.insert("skillVersions", {
        skillId,
        version: "1.2.3",
        changelog: "Initial",
        files: [],
        parsed: { frontmatter: {} },
        createdBy: userId,
        createdAt: 1,
      });
      await ctx.db.patch(skillId, { latestVersionId: versionId });
      owners.push({ handle, userId, publisherId, skillId, versionId });
    }
    return owners;
  });
  return { t, owners: ids };
}

it("resolves the active skill when retained same-publisher history shares its slug", async () => {
  const fixture = await createPublisherSlugFixture({ activeCount: 1, softDeletedCount: 2 });

  const result = await fixture.t.query(api.skills.getBySlug, {
    ownerHandle: "owner",
    slug: "same-slug",
  });

  expect(result?.skill?._id).toBe(fixture.activeSkillIds[0]);
});

it("fails closed when a publisher has multiple active skills with the same slug", async () => {
  const fixture = await createPublisherSlugFixture({ activeCount: 2, softDeletedCount: 1 });

  await expect(
    fixture.t.query(api.skills.getBySlug, { ownerHandle: "owner", slug: "same-slug" }),
  ).rejects.toThrow(/active publisher slug invariant/i);
});

it("preserves a single soft-deleted skill for restore and reclaim flows", async () => {
  const fixture = await createPublisherSlugFixture({ activeCount: 0, softDeletedCount: 1 });

  const result = await fixture.t.query(internal.skills.getSkillBySlugIncludingSoftDeletedInternal, {
    ownerHandle: "owner",
    slug: "same-slug",
  });

  expect(result?._id).toBe(fixture.softDeletedSkillIds[0]);
});

it("fails closed when only multiple soft-deleted skills share a publisher slug", async () => {
  const fixture = await createPublisherSlugFixture({ activeCount: 0, softDeletedCount: 2 });

  await expect(
    fixture.t.query(internal.skills.getSkillBySlugIncludingSoftDeletedInternal, {
      ownerHandle: "owner",
      slug: "same-slug",
    }),
  ).rejects.toThrow(/soft-deleted publisher slug history is ambiguous/i);
});

it("resolves security verdict targets by owner when slug and version collide", async () => {
  const fixture = await createOwnerCollisionVerdictFixture();

  for (const owner of fixture.owners) {
    const verdictTarget = await fixture.t.query(internal.skills.getSecurityVerdictTargetInternal, {
      slug: "shared-skill",
      ownerHandle: owner.handle,
      version: "1.2.3",
    });
    const verifyTarget = await fixture.t.query(internal.skills.getVerifyTargetBySlugInternal, {
      slug: "shared-skill",
      ownerHandle: owner.handle,
    });

    expect(verdictTarget).toMatchObject({
      skill: { _id: owner.skillId },
      owner: { handle: owner.handle },
      version: { _id: owner.versionId, version: "1.2.3" },
    });
    expect(verifyTarget).toMatchObject({
      skill: { _id: owner.skillId },
      owner: { handle: owner.handle },
    });
  }

  await expect(
    fixture.t.query(internal.skills.getSecurityVerdictTargetInternal, {
      slug: "shared-skill",
      version: "1.2.3",
    }),
  ).resolves.toBeNull();
});
