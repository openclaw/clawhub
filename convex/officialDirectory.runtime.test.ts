/// <reference types="vite/client" />
/* @vitest-environment edge-runtime */
import { convexTest } from "convex-test";
import { expect, it } from "vitest";
import { createPackageSeedDefaults } from "../src/__tests__/helpers/packageSeed";
import { api } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

it("reads just membership and the organization row when stored counters exist", async () => {
  const t = convexTest({ schema, modules, transactionLimits: true });
  await t.run(async (ctx) => {
    const publisherId = await ctx.db.insert("publishers", {
      kind: "org",
      handle: "example",
      displayName: "Example",
      createdAt: 1,
      updatedAt: 1,
      publishedSkills: 2,
      publishedPackages: 3,
      totalInstalls: 4,
      totalDownloads: 5,
      totalStars: 6,
    });
    await ctx.db.insert("officialPublishers", { publisherId, createdAt: 1, updatedAt: 1 });
  });
  const rows = await t.run((ctx) =>
    ctx.runQuery(
      api.publishers.listOfficialOrganizations,
      {},
      { transactionLimits: { databaseQueries: 2, documentsRead: 2 } },
    ),
  );
  expect(rows.map((row) => row.stats)).toEqual([{ skills: 2, packages: 3, downloads: 5 }]);
});

it("lists every active official organization, including empty ones, without returning inventory", async () => {
  const t = convexTest(schema, modules);
  const expected = await t.run(async (ctx) => {
    async function publisher(
      handle: string,
      overrides: Partial<Doc<"publishers">> = {},
      official = true,
    ) {
      const publisherId = await ctx.db.insert("publishers", {
        kind: "org",
        handle,
        displayName: handle,
        createdAt: 1,
        updatedAt: 1,
        publishedSkills: 0,
        publishedPackages: 0,
        totalInstalls: 0,
        totalDownloads: 0,
        totalStars: 0,
        ...overrides,
      });
      if (official) {
        await ctx.db.insert("officialPublishers", { publisherId, createdAt: 1, updatedAt: 1 });
      }
      return publisherId;
    }
    const handles = Array.from(
      { length: 59 },
      (_, index) => `org-${String(index).padStart(2, "0")}`,
    );
    for (const handle of handles) await publisher(handle);
    const ownerUserId = await ctx.db.insert("users", { handle: "maintainer" });
    await publisher("official-person", { kind: "user", linkedUserId: ownerUserId });
    await publisher("not-official", {}, false);
    await publisher("deleted", { deletedAt: 1 });
    await publisher("inactive", { deactivatedAt: 1 });
    const danglingId = await publisher("missing");
    await ctx.db.delete(danglingId);

    // Legacy counters must stay accurate without hydrating a preview into the response.
    const legacyId = await publisher("legacy", {
      publishedPackages: undefined,
      totalDownloads: undefined,
    });
    await ctx.db.insert("packages", {
      ...createPackageSeedDefaults(),
      name: "plugin",
      normalizedName: "plugin",
      displayName: "Plugin",
      ownerUserId,
      ownerPublisherId: legacyId,
      stats: { installs: 1, downloads: 3, stars: 4, versions: 1 },
    });
    return ["legacy", ...handles];
  });

  const rows = await t.query(api.publishers.listOfficialOrganizations, {});
  expect(rows.map((row) => row.handle)).toEqual(expected);
  expect(rows[0]).toEqual({
    _id: expect.any(String),
    kind: "org",
    handle: "legacy",
    displayName: "legacy",
    stats: { packages: 1, skills: 0, downloads: 3 },
  });
});
