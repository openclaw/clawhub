/// <reference types="vite/client" />
/* @vitest-environment edge-runtime */
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { hashToken } from "./lib/tokens";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const token = "owner-list-fixture";

beforeEach(() => {
  vi.stubEnv("CLAWHUB_ENV", "");
  vi.stubEnv("CONVEX_CLOUD_URL", "http://127.0.0.1:3210");
});
afterEach(() => vi.unstubAllEnvs());

async function fixture(extraHeldUpdates = 0) {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiterV2");
  await t.run(async (ctx) => {
    const owner = await ctx.db.insert("users", { handle: "alice" });
    const publisher = {
      kind: "user" as const,
      displayName: "Alice",
      linkedUserId: owner,
      createdAt: 1,
      updatedAt: 1,
    };
    const alice = await ctx.db.insert("publishers", { ...publisher, handle: "alice" });
    const other = await ctx.db.insert("publishers", { ...publisher, kind: "org", handle: "team" });
    const empty = await ctx.db.insert("publishers", {
      ...publisher,
      kind: "org",
      handle: "only-hidden",
    });
    await ctx.db.patch(owner, { personalPublisherId: alice });
    await ctx.db.insert("apiTokens", {
      userId: owner,
      label: "fixture",
      prefix: "fixture",
      tokenHash: await hashToken(token),
      createdAt: 1,
    });
    const skill = {
      ownerUserId: owner,
      ownerPublisherId: alice,
      displayName: "Fixture",
      tags: {},
      badges: {},
      stats: { downloads: 0, stars: 0, comments: 0, versions: 0 },
      createdAt: 1,
      updatedAt: 1,
    };
    const rows: Record<string, Partial<Doc<"skills">>> = {
      "public-new": { updatedAt: 5 },
      "public-old": {},
      "other-public": { ownerPublisherId: other },
      hidden: { moderationStatus: "hidden", moderationReason: "manual.report" },
      "owner-withdrawn": { softDeletedAt: 2, hiddenBy: owner, unpublishedSlugReservedUntil: 3 },
      "soft-deleted": { softDeletedAt: 2 },
      removed: { moderationStatus: "removed" },
      "moderation-held": { moderationFlags: ["blocked.malware"] },
      "first-publication-held": {
        moderationStatus: "active",
        moderationReason: "pending.scan",
        stats: { ...skill.stats, versions: 1 },
      },
      "private-pending": { moderationStatus: "hidden", moderationReason: "pending.scan" },
    };
    for (const [slug, overrides] of Object.entries(rows))
      await ctx.db.insert("skills", { ...skill, slug, ...overrides });
    // Version counts alone are not proof that a pending hosted skill has a public fallback.
    for (const [slug, publisherId, hasApproved] of [
      ["public-old", alice, true],
      ["only-held-versions", empty, false],
      ...Array.from(
        { length: extraHeldUpdates },
        (_, i) => [`held-update-${i}`, alice, false] as const,
      ),
    ] as const) {
      const existing = await ctx.db
        .query("skills")
        .withIndex("by_slug", (q) => q.eq("slug", slug))
        .unique();
      const skillId =
        existing?._id ??
        (await ctx.db.insert("skills", { ...skill, slug, ownerPublisherId: publisherId }));
      const version = {
        skillId,
        changelog: "Fixture",
        files: [],
        parsed: { frontmatter: {} },
        createdBy: owner,
        fingerprint: "fixture",
      };
      const prior = await ctx.db.insert("skillVersions", {
        ...version,
        version: "1.0.0",
        createdAt: 1,
        publicationStatus: hasApproved ? "published" : "blocked",
      });
      const pending = await ctx.db.insert("skillVersions", {
        ...version,
        version: "2.0.0",
        createdAt: 2,
        publicationStatus: "pending",
      });
      await ctx.db.patch(skillId, {
        moderationStatus: "active",
        moderationReason: "pending.scan",
        moderationSourceVersionId: pending,
        latestVersionId: pending,
        tags: { latest: pending, stable: prior },
        stats: { ...skill.stats, versions: 2 },
      });
    }
    // A staged first publication is private and has no catalog row yet.
    await ctx.db.insert("publishAttempts", {
      kind: "skill",
      status: "pending_checks",
      userId: owner,
      ownerPublisherId: alice,
      slug: "private-draft",
      displayName: "Private draft",
      version: "1.0.0",
      idempotencyKey: "draft",
      artifactFingerprint: "fixture",
      files: [],
      checks: { trufflehog: { status: "pending" }, clawscan: { status: "pending" } },
      createdAt: 1,
      updatedAt: 1,
      expiresAt: 10,
    });
    // More hidden rows than one internal batch may not surface a public continuation.
    for (let i = 0; i < 40; i++)
      await ctx.db.insert("skills", {
        ...skill,
        slug: `private-${i}`,
        ownerPublisherId: empty,
        moderationStatus: "hidden",
      });
  });
  return t;
}

it("continues the owner's scan in another transaction before exceeding the fallback read budget", async () => {
  const t = await fixture(7);
  const first = await t.query(internal.publishers.listPublicSkillBatchInternal, {
    handle: "alice",
    after: null,
    numItems: 200,
  });
  // The raw batch may contain multiple pending releases with near-limit manifests.
  expect(first.scanAfter).not.toBeNull();
  const response = await t.fetch("/api/v1/skills?owner=alice&limit=200");
  const body = await response.json();
  expect(body.items.map((item: { slug: string }) => item.slug)).toEqual([
    "public-new",
    "public-old",
  ]);
  expect(body.nextCursor).toBeNull();
});

it("preserves a native continuation when pending updates exceed one profile read budget", async () => {
  const t = await fixture(9);
  const page = (cursor: string | null) =>
    t.query(api.publishers.listPublishedPage, {
      handle: "alice",
      kind: "skill",
      sort: "recent",
      paginationOpts: { numItems: 24, cursor },
    });
  let result = await page(null);
  expect(result.isDone).toBe(false);
  const slugs = result.page.map((item) => item.slug);
  const seen = new Set<string>();
  while (!result.isDone) {
    expect(seen.has(result.continueCursor)).toBe(false);
    seen.add(result.continueCursor);
    result = await page(result.continueCursor);
    slugs.push(...result.page.map((item) => item.slug));
  }
  expect(slugs).toEqual(["public-new", "public-old"]);
});

it("rejects invalid scopes, mixed filters and cursors from another publisher", async () => {
  const t = await fixture();
  for (const query of [
    "owner=",
    "owner=%40",
    "owner=a/b",
    "owner=alice&sort=downloads",
    "owner=alice&prefix=p",
    "owner=alice&category=productivity",
    "owner=alice&nonSuspiciousOnly=true",
    "owner=alice&cursor=legacy:1",
    "owner=alice&ownerHandle=team",
  ]) {
    expect((await t.fetch("/api/v1/skills?" + query)).status, query).toBe(400);
  }
  const first = await (
    await t.fetch("/api/v1/skills?ownerHandle=ALICE&sort=updated&limit=1")
  ).json();
  expect(first.owner).toBe("alice");
  expect(
    (await t.fetch("/api/v1/skills?owner=team&cursor=" + encodeURIComponent(first.nextCursor)))
      .status,
  ).toBe(400);
});

it.each(["anonymous", "authenticated owner"])(
  "lists only public profile skills over multiple pages for %s",
  async (caller) => {
    const t = await fixture();
    const profile = await t.query(api.publishers.listPublishedPage, {
      handle: "alice",
      kind: "skill",
      sort: "recent",
      paginationOpts: { numItems: 24, cursor: null },
    });
    const profileSlugs = profile.page.map((item) => item.slug);
    let profilePage = profile;
    while (!profilePage.isDone) {
      profilePage = await t.query(api.publishers.listPublishedPage, {
        handle: "alice",
        kind: "skill",
        sort: "recent",
        paginationOpts: { numItems: 24, cursor: profilePage.continueCursor },
      });
      profileSlugs.push(...profilePage.page.map((item) => item.slug));
    }
    expect(profileSlugs).toEqual(["public-new", "public-old"]);
    const headers = caller === "anonymous" ? undefined : { Authorization: `Bearer ${token}` };
    async function page(owner: string, cursor?: string) {
      const params = new URLSearchParams({ owner, limit: "1", ...(cursor ? { cursor } : {}) });
      const response = await t.fetch(`/api/v1/skills?${params}`, { headers });
      expect(response.status).toBe(200);
      return response.json();
    }
    const first = await page("@ALICE");
    expect(first.owner).toBe("alice");
    expect(first.items.map((item: { slug: string }) => item.slug)).toEqual(["public-new"]);
    expect(first.nextCursor).toEqual(expect.any(String));
    const second = await page("alice", first.nextCursor);
    expect(second.items.map((item: { slug: string }) => item.slug)).toEqual(["public-old"]);
    expect(second.items[0].latestVersion?.version).toBe("1.0.0");
    expect(second.items[0].tags).toEqual({ stable: "1.0.0" });
    expect(second.nextCursor).toBeNull();
    for (const owner of ["missing", "only-hidden"])
      expect(await page(owner)).toEqual({ owner, items: [], nextCursor: null });
    const team = await page("team");
    expect(team.items.map((item: { slug: string }) => item.slug)).toEqual(["other-public"]);
  },
);
