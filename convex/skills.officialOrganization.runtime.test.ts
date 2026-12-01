/// <reference types="vite/client" />
/* @vitest-environment edge-runtime */
import { convexTest } from "convex-test";
import { expect, it } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { syncSkillSearchDigestForSkill } from "./lib/skillSearchDigest";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

it("paginates inherited and explicit Official skills without changing badges, channels or Featured", async () => {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const user = await ctx.db.insert("users", { handle: "author" });
    const publisher = (handle: string, kind: "org" | "user", deactivatedAt?: number) =>
      ctx.db.insert("publishers", {
        handle,
        kind,
        displayName: handle,
        createdAt: 1,
        updatedAt: 1,
        deactivatedAt,
        linkedUserId: kind === "user" ? user : undefined,
      });
    const org = await publisher("foundation", "org");
    const personal = await publisher("personal", "user");
    const inactive = await publisher("retired", "org", 123);
    const community = await publisher("community", "org");
    const addOfficial = (publisherId: Id<"publishers">) =>
      ctx.db.insert("officialPublishers", { publisherId, createdAt: 1, updatedAt: 1 });
    await addOfficial(personal);
    await addOfficial(inactive);
    const insert = async (
      slug: string,
      ownerPublisherId: Id<"publishers">,
      badge?: "official" | "highlighted",
    ) => {
      const id = await ctx.db.insert("skills", {
        ownerPublisherId,
        ownerUserId: user,
        slug,
        displayName: slug,
        tags: {},
        badges: badge ? { [badge]: { at: 10, byUserId: user } } : {},
        moderationStatus: "active",
        stats: { downloads: 0, comments: 0, stars: 0, versions: 0 },
        createdAt: 1,
        updatedAt: 1,
      });
      await syncSkillSearchDigestForSkill(ctx, await ctx.db.get(id));
      return id;
    };
    const orgSkills = [await insert("org-one", org), await insert("org-two", org)];
    await insert("personal", personal);
    await insert("explicit", personal, "official");
    await insert("community", community, "highlighted");
    await insert("inactive", inactive);
    const officialRow = await addOfficial(org); // Grant after publication; no digest backfill.
    return { personal, officialRow, orgSkills };
  });

  const officialSlugs = async () => {
    const slugs: string[] = [];
    let cursor: string | undefined;
    const cursors = new Set<string | undefined>();
    do {
      expect(cursors.has(cursor)).toBe(false);
      cursors.add(cursor);
      const page = await t.query(api.skills.listPublicPageV4, {
        cursor,
        officialOnly: true,
        sort: "newest",
        numItems: 1,
      });
      slugs.push(...page.page.map((entry) => entry.skill.slug));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    return slugs.sort();
  };
  expect(await officialSlugs()).toEqual(["explicit", "org-one", "org-two"]);
  const catalog = await t.query(api.skills.listPackageCatalogPage, {
    isOfficial: true,
    channel: "community",
    paginationOpts: { cursor: null, numItems: 20 },
  });
  expect(catalog.page.map((pkg) => pkg.name).sort()).toEqual(["org-one", "org-two"]);
  expect(catalog.page.every((pkg) => pkg.isOfficial && pkg.featuredAt === undefined)).toBe(true);
  await t.run(async (ctx) => {
    expect((await ctx.db.get(ids.orgSkills[0]))?.badges).toEqual({});
    // Transfers refresh owner identity; revoking a grant requires no digest refresh.
    await ctx.db.patch(ids.orgSkills[0], { ownerPublisherId: ids.personal });
    await syncSkillSearchDigestForSkill(ctx, await ctx.db.get(ids.orgSkills[0]));
    await ctx.db.delete(ids.officialRow);
  });
  expect(await officialSlugs()).toEqual(["explicit"]);
});

it("finds an older Official organization skill outside the recent package search window", async () => {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    const ownerUserId = await ctx.db.insert("users", { handle: "author" });
    const org = await ctx.db.insert("publishers", {
      kind: "org",
      handle: "studio",
      displayName: "Studio",
      createdAt: 1,
      updatedAt: 1,
    });
    await ctx.db.insert("officialPublishers", { publisherId: org, createdAt: 1, updatedAt: 1 });
    for (let index = 0; index < 53; index++) {
      const skillId = await ctx.db.insert("skills", {
        slug: "helper-" + index,
        displayName: index ? "Community" : "Needle Helper",
        ownerUserId,
        ownerPublisherId: index ? undefined : org,
        tags: {},
        stats: { downloads: 0, stars: 0, versions: 0, comments: 0 },
        createdAt: index + 1,
        updatedAt: index + 1,
      });
      await syncSkillSearchDigestForSkill(ctx, await ctx.db.get(skillId));
    }
  });
  const hits = await t.query(api.skills.searchPackageCatalogPublic, {
    query: "needle",
    limit: 1,
    isOfficial: true,
  });
  expect(hits.map((hit) => hit.package.name)).toEqual(["helper-0"]);
  expect(hits[0]).not.toHaveProperty("rankingOfficial");
  const httpHits = await t.query(internal.skills.searchPackageCatalogForHttpInternal, {
    query: "needle",
    limit: 1,
    isOfficial: true,
  });
  expect(httpHits[0]).toMatchObject({
    rankingOfficial: false,
    package: { isOfficial: true, channel: "community" },
  });
});

it("continues from the sparse pool to the full sorted index without losing tied rows", async () => {
  const t = convexTest(schema, modules);
  const org = await t.run(async (ctx) => {
    const ownerUserId = await ctx.db.insert("users", { handle: "author" });
    const ownerPublisherId = await ctx.db.insert("publishers", {
      kind: "org",
      handle: "org",
      displayName: "Org",
      createdAt: 1,
      updatedAt: 1,
    });
    await ctx.db.insert("officialPublishers", {
      publisherId: ownerPublisherId,
      createdAt: 1,
      updatedAt: 1,
    });
    for (let i = 0; i < 4; i++) {
      const id = await ctx.db.insert("skills", {
        slug: "item-" + i,
        displayName: "Item",
        ownerUserId,
        ownerPublisherId,
        tags: {},
        stats: { comments: 0, downloads: 0, stars: 0, versions: 0 },
        createdAt: 1,
        updatedAt: 1,
      });
      await syncSkillSearchDigestForSkill(ctx, await ctx.db.get(id));
    }
    return ownerPublisherId;
  });
  const options = { sort: "newest" as const, officialOnly: true, numItems: 1 };
  const first = await t.query(api.skills.listPublicPageV4, options);
  // Only the read plan changes: a high count asks the next page to use the
  // large-pool path. Membership and tie ordering must remain identical.
  await t.run((ctx) => ctx.db.patch(org, { publishedSkills: 100 }));
  const seen = first.page.map((row) => row.skill.slug);
  let cursor = first.nextCursor;
  const cursors = new Set<string>();
  while (cursor) {
    expect(cursors.has(cursor)).toBe(false);
    cursors.add(cursor);
    const page = await t.query(api.skills.listPublicPageV4, { ...options, cursor });
    seen.push(...page.page.map((row) => row.skill.slug));
    cursor = page.nextCursor;
  }
  expect(seen).toEqual(["item-3", "item-2", "item-1", "item-0"]);
});
