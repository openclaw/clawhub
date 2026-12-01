/// <reference types="vite/client" />
/* @vitest-environment edge-runtime */
import { convexTest } from "convex-test";
import { expect, it } from "vitest";
import { createActiveSkillSeedDefaults } from "../../src/__tests__/helpers/activeSkillSeed";
import { api } from "../_generated/api";
import schema from "../schema";

const modules = import.meta.glob("../**/*.ts");

it("returns the owning organization's current Official badge without endorsing the skill", async () => {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const ownerUserId = await ctx.db.insert("users", { handle: "creator" });
    const ownerPublisherId = await ctx.db.insert("publishers", {
      kind: "org",
      handle: "studio",
      displayName: "Studio",
      createdAt: 1,
      updatedAt: 1,
    });
    const skillId = await ctx.db.insert("skills", {
      ...createActiveSkillSeedDefaults(),
      slug: "example",
      displayName: "Example",
      ownerPublisherId,
      ownerUserId,
      stats: { comments: 0, downloads: 0, stars: 0, versions: 0 },
    });
    return { ownerPublisherId, skillId };
  });
  const lookup = { slug: "example", ownerHandle: "studio" };
  const detail = () => t.query(api.publicSkillPage.getBySlug, lookup);
  expect((await detail())?.owner?.official).toBeUndefined();
  const grant = await t.run((ctx) =>
    ctx.db.insert("officialPublishers", {
      publisherId: ids.ownerPublisherId,
      createdAt: 1,
      updatedAt: 1,
    }),
  );
  const official = await detail();
  expect(official?.owner).toMatchObject({ _id: ids.ownerPublisherId, kind: "org", official: true });
  expect(official?.skill?.badges?.official).toBeUndefined();
  await t.run((ctx) => ctx.db.patch(ids.skillId, { moderationStatus: "hidden" }));
  expect(await detail()).toBeNull();
  await t.run(async (ctx) => {
    await ctx.db.patch(ids.skillId, { moderationStatus: "active" });
    await ctx.db.patch(ids.ownerPublisherId, { deactivatedAt: 2 });
  });
  expect(await detail()).toBeNull();
  expect(
    (await t.query(api.publicSkillPage.getBySlug, { slug: lookup.slug }))?.owner?.official,
  ).toBeUndefined();
  await t.run(async (ctx) => {
    await ctx.db.patch(ids.ownerPublisherId, { deactivatedAt: undefined });
    await ctx.db.delete(grant);
  });
  const revoked = await detail();
  expect(revoked?.owner?._id).toBe(ids.ownerPublisherId);
  expect(revoked?.owner?.official).toBeUndefined();
});
