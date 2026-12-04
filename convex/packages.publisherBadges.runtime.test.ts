/// <reference types="vite/client" />
/* @vitest-environment edge-runtime */

import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { describe, expect, it, vi } from "vitest";

// Registry tests never depend on a live vendor catalog.
vi.mock("./lib/composioCatalog", () => ({
  createComposioLookup: () => async (key: string) =>
    key === "gmail" ? { app: { slug: "gmail", name: "Gmail" }, appId: "gmail" } : null,
}));

// Route behavior assumes verified ingress; trust validation is covered by httpRateLimit.edge.test.ts.
vi.mock("./lib/verifiedClientIp", () => ({
  getVerifiedClientIp: async () => "203.0.113.1",
}));
import { createPackageSeedDefaults } from "../src/__tests__/helpers/packageSeed";
import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { PublicPackageListPage } from "./lib/packageCatalogRead";
import { upsertPackageSearchDigest } from "./lib/packageSearchDigest";
import { extractPackageDigestFields } from "./lib/packageSearchDigestProjection";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

describe("plugin publisher badges", () => {
  it("returns sparse filtered continuations and keeps grants out of search ranking", async () => {
    const t = convexTest(schema, modules);
    registerRateLimiter(t, "rateLimiterV2");
    const orgId = await t.run(async (ctx) => {
      const ownerUserId = await ctx.db.insert("users", { handle: "uploader" });
      const publisher = (kind: "user" | "org", handle: string) =>
        ctx.db.insert("publishers", {
          kind,
          linkedUserId: kind === "user" ? ownerUserId : undefined,
          handle,
          displayName: handle,
          createdAt: 1,
          updatedAt: 1,
        });
      const org = await publisher("org", "catalog-team");
      const person = await publisher("user", "personal");
      await ctx.db.insert("officialPublishers", {
        publisherId: person,
        createdAt: 1,
        updatedAt: 1,
      });
      const seed = async (
        name: string,
        downloads: number,
        ownerPublisherId?: Id<"publishers">,
        extra?: Partial<Doc<"packages">>,
      ) => {
        const id = await ctx.db.insert("packages", {
          ...createPackageSeedDefaults(),
          name,
          normalizedName: name,
          displayName: name,
          ownerUserId,
          ownerPublisherId,
          scanStatus: "clean",
          updatedAt: downloads,
          stats: { downloads, installs: downloads, stars: 0, versions: 1 },
          latestVersionSummary: { version: "1.0.0", createdAt: 1, changelog: "Fixture" },
          ...extra,
        });
        const pkg = await ctx.db.get(id);
        if (!pkg) throw new Error("Missing fixture");
        await upsertPackageSearchDigest(ctx, extractPackageDigestFields(pkg));
      };
      await seed("inherited-transcript", 1, org);
      await seed("explicit", 2, undefined, { isOfficial: true });
      await seed("personal", 3, person);
      for (let i = 0; i < 51; i++) await seed("background-" + i, 10 + i);
      await seed("transcript", 9999, undefined, { family: "bundle-plugin" });
      await seed("blocked", 100, org, { scanStatus: "malicious" });
      await seed("hidden", 100, org, { channel: "private" });
      for (const family of ["claw", "skill"] as const) {
        await seed("@catalog-team/" + family, 3, org, { family });
      }
      return org;
    });
    const ranked = async () => {
      const response = await t.fetch("/api/v1/plugins/search?q=transcript");
      expect(response.status).toBe(200);
      const result = await response.json();
      return result.results.map((entry: { package: { name: string } }) => entry.package.name);
    };
    expect(await ranked()).toEqual(["transcript", "inherited-transcript"]);
    await t.run((ctx) =>
      ctx.db.insert("officialPublishers", { publisherId: orgId, createdAt: 2, updatedAt: 2 }),
    );
    expect(await ranked()).toEqual(["transcript", "inherited-transcript"]);
    for (const sort of ["downloads", "updated"] as const) {
      let cursor: string | null = null;
      const rows = [];
      for (let i = 0; i < 10; i++) {
        const page: PublicPackageListPage = await t.query(api.packages.listPublicPage, {
          family: "code-plugin",
          sort,
          isOfficial: true,
          paginationOpts: { cursor, numItems: 1 },
        });
        if (i === 0) {
          expect(page.page).toEqual([]);
          expect(page.isDone).toBe(false);
        }
        rows.push(...page.page.map((row) => row.name));
        if (page.isDone) break;
        expect(page.continueCursor).not.toBe(cursor);
        cursor = page.continueCursor;
      }
      expect(rows).toEqual(["explicit", "inherited-transcript"]);
    }
    const search = (query: string, isOfficial: boolean) =>
      t.query(api.packages.searchPublic, { query, isOfficial, family: "code-plugin" });
    const profilePage = await t.query(api.publishers.listPublishedPage, {
      handle: "personal",
      kind: "plugin",
      paginationOpts: { cursor: null, numItems: 5 },
    });
    expect(profilePage.page).toEqual([
      expect.objectContaining({ isOfficial: false, ownerOfficial: true }),
    ]);
    expect(await search("personal", true)).toEqual([]);
    expect((await search("personal", false))[0]?.package).toMatchObject({
      name: "personal",
      ownerOfficial: true,
      isOfficial: false,
    });
    for (const field of ["deactivatedAt", "deletedAt"] as const) {
      await t.run((ctx) => ctx.db.patch(orgId, { [field]: 42 }));
      expect(await search("inherited-transcript", true)).toEqual([]);
      expect((await search("inherited-transcript", false))[0]?.package).toMatchObject({
        isOfficial: false,
      });
      await t.run((ctx) => ctx.db.patch(orgId, { [field]: undefined }));
    }
    for (const family of ["template", "skill"] as const) {
      const page = await t.query(api.packages.listPublicPage, {
        family,
        isOfficial: true,
        paginationOpts: { cursor: null, numItems: 5 },
      });
      expect(page.page).toEqual([
        expect.objectContaining({ family, channel: "community", isOfficial: true }),
      ]);
    }
  });

  it.each(["code-plugin", "bundle-plugin"] as const)(
    "inherits current Official organization status for %s without changing the stored channel or endorsement",
    async (family) => {
      const t = convexTest(schema, modules);
      registerRateLimiter(t, "rateLimiterV2");
      const fixture = await t.run(async (ctx) => {
        const ownerUserId = await ctx.db.insert("users", { handle: "custodian" });
        const publisherId = await ctx.db.insert("publishers", {
          kind: "org",
          handle: "composio",
          displayName: "Composio",
          image: "https://example.test/composio.png",
          createdAt: 1,
          updatedAt: 1,
        });
        const badgeId = await ctx.db.insert("officialPublishers", {
          publisherId,
          createdAt: 1,
          updatedAt: 1,
        });
        const packageId = await ctx.db.insert("packages", {
          ...createPackageSeedDefaults(),
          name: "@composio/composio",
          normalizedName: "@composio/composio",
          displayName: "Composio",
          ownerUserId,
          ownerPublisherId: publisherId,
          family,
          scanStatus: "clean",
          categories: ["integrations"],
          stats: { downloads: 1, installs: 1, stars: 0, versions: 1 },
        });
        const releaseId = await ctx.db.insert("packageReleases", {
          packageId,
          version: "1.0.0",
          publicationStatus: "published",
          changelog: "Initial release",
          distTags: ["latest"],
          files: [],
          integritySha256: "a".repeat(64),
          llmAnalysis: {
            status: "clean",
            checkedAt: 1,
            agenticRiskFindings: [
              {
                categoryId: "permissions",
                categoryLabel: "Permissions",
                riskBucket: "permission_boundary",
                status: "concern",
                severity: "medium",
                confidence: "high",
                evidence: {
                  path: "index.js",
                  snippet: "tool registration",
                  explanation: "Review access",
                },
                userImpact: "Requests broad access",
                recommendation: "Review before enabling",
              },
            ],
          },
          createdAt: 1,
          createdBy: ownerUserId,
        });
        await ctx.db.patch(packageId, {
          latestReleaseId: releaseId,
          latestVersionSummary: { version: "1.0.0", createdAt: 1, changelog: "Initial release" },
          tags: { latest: releaseId },
        });
        const pkg = await ctx.db.get(packageId);
        if (!pkg) throw new Error("Missing fixture");
        await upsertPackageSearchDigest(ctx, {
          ...extractPackageDigestFields(pkg),
          ownerHandle: "composio",
          ownerKind: "org",
        });
        return { publisherId, badgeId, packageId };
      });
      const assertCatalog = async (ownerOfficial: boolean, ownerImage: string | null) => {
        const gmail = await t.fetch("/api/v1/plugins/search?q=gmail");
        expect(await gmail.json()).toMatchObject({
          connections: ownerOfficial
            ? [
                {
                  app: { slug: "gmail" },
                  connectors: [{ packageName: "@composio/composio", appId: "gmail" }],
                },
              ]
            : [],
          connectionsIncomplete: false,
        });
        const detail = await t.fetch("/api/v1/packages/@composio/composio");
        expect(detail.status).toBe(200);
        expect(await detail.json()).toMatchObject({
          owner: { handle: "composio", official: ownerOfficial },
          package: { channel: "community", isOfficial: ownerOfficial },
        });
        for (const route of [
          "/api/v1/plugins/search?q=composio",
          "/api/v1/plugins",
          "/api/v1/plugins?sort=downloads",
          "/api/v1/plugins?category=integrations",
        ]) {
          const response = await t.fetch(route);
          expect(response.status).toBe(200);
          const body = await response.json();
          const items =
            body.items ?? body.results.map((entry: { package: unknown }) => entry.package);
          expect(items).toEqual([
            expect.objectContaining({
              ownerHandle: "composio",
              ownerOfficial,
              ownerImage,
              isOfficial: ownerOfficial,
              channel: "community",
            }),
          ]);
        }
      };
      await assertCatalog(true, "https://example.test/composio.png");
      const grouped = await t.query(api.packages.listPublicPage, {
        category: "integrations",
        officialFirst: true,
        paginationOpts: { cursor: null, numItems: 5 },
      });
      expect(grouped.page.map((row) => row.name)).toEqual(["@composio/composio"]);
      const security = await t.fetch("/api/v1/packages/@composio/composio/versions/1.0.0/security");
      expect(security.status).toBe(200);
      expect(await security.json()).toMatchObject({
        verdict: "review",
        trust: { scanStatus: "clean" },
        securityAuditUrl:
          "https://some.convex.site/composio/plugins/composio/security-audit?version=1.0.0",
      });
      for (const route of [
        "/api/v1/plugins/search?q=composio&",
        "/api/v1/plugins?sort=downloads&",
        "/api/v1/plugins?sort=updated&category=integrations&",
        "/api/v1/plugins?curated=true&sort=downloads&category=integrations&",
      ]) {
        for (const isOfficial of [true, false]) {
          const response = await t.fetch(route + "isOfficial=" + isOfficial);
          expect(response.status).toBe(200);
          const body = await response.json();
          expect(
            body.items ?? body.results.map((entry: { package: unknown }) => entry.package),
          ).toEqual(
            isOfficial
              ? [
                  expect.objectContaining({
                    name: "@composio/composio",
                    isOfficial: true,
                    channel: "community",
                  }),
                ]
              : [],
          );
        }
      }
      expect(await t.run((ctx) => ctx.db.get(fixture.packageId))).toMatchObject({
        channel: "community",
        isOfficial: false,
      });
      // No package/digest write: revocation and grants must take effect immediately.
      await t.run(async (ctx) => {
        await ctx.db.delete(fixture.badgeId);
        await ctx.db.patch(fixture.publisherId, {
          image: "https://example.test/composio-updated.png",
        });
      });
      await assertCatalog(false, "https://example.test/composio-updated.png");
      await t.run(async (ctx) => {
        await ctx.db.insert("officialPublishers", {
          publisherId: fixture.publisherId,
          createdAt: 2,
          updatedAt: 2,
        });
      });
      await assertCatalog(true, "https://example.test/composio-updated.png");
      await t.run(async (ctx) => {
        await ctx.db.patch(fixture.publisherId, { image: undefined });
      });
      await assertCatalog(true, null);
    },
  );
});
