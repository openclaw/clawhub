/// <reference types="vite/client" />
/* @vitest-environment edge-runtime */
import { convexTest } from "convex-test";
import { expect, it } from "vitest";
import { resolveLegacySkillBySlugOrAlias } from "./lib/skills/slugResolution";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

it("does not resolve one skill when more than 25 rows share the slug", async () => {
  const t = convexTest(schema, modules);
  const result = await t.run(async (ctx) => {
    const firstOwnerId = await ctx.db.insert("users", { handle: "slug-page-first" });
    const laterOwnerId = await ctx.db.insert("users", { handle: "slug-page-later" });
    const deletedOwnerId = await ctx.db.insert("users", { handle: "slug-page-deleted" });
    const skillFields = {
      slug: "shared-page",
      displayName: "Shared page",
      tags: {},
      badges: {},
      stats: { comments: 0, downloads: 0, stars: 0, versions: 1 },
      createdAt: 1,
      updatedAt: 1,
    };
    await ctx.db.insert("skills", {
      ...skillFields,
      ownerUserId: firstOwnerId,
      moderationStatus: "active",
      moderationVerdict: "clean",
    });
    for (let index = 0; index < 24; index += 1) {
      await ctx.db.insert("skills", {
        ...skillFields,
        displayName: `Deleted ${index}`,
        ownerUserId: deletedOwnerId,
        moderationStatus: "hidden",
        softDeletedAt: 1,
      });
    }
    await ctx.db.insert("skills", {
      ...skillFields,
      ownerUserId: laterOwnerId,
      moderationStatus: "active",
      moderationVerdict: "clean",
    });
    return await resolveLegacySkillBySlugOrAlias(ctx, "shared-page");
  });

  expect(result.skill).toBeNull();
  expect(result.ambiguous).toBe(true);
});
