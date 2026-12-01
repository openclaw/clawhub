/// <reference types="vite/client" />
/* @vitest-environment edge-runtime */
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api, internal } from "./_generated/api";
import { EMBEDDING_DIMENSIONS } from "./lib/embeddings";
import { syncSkillSearchDigestForSkill } from "./lib/skillSearchDigest";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

async function fixture() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const dates = { createdAt: 1, updatedAt: 1 };
    const user = await ctx.db.insert("users", { ...dates, handle: "author" });
    const embeddingIds = [];
    for (const handle of [
      "community",
      "personal",
      "org",
      "legacy",
      "inactive",
      "revoked",
      "manual",
    ]) {
      const kind = handle === "personal" ? "user" : "org";
      const publisherId = await ctx.db.insert("publishers", {
        ...dates,
        kind,
        handle,
        displayName: handle,
        linkedUserId: kind === "user" ? user : undefined,
      });
      const designation = ["community", "manual"].includes(handle)
        ? null
        : await ctx.db.insert("officialPublishers", { ...dates, publisherId });
      const skillId = await ctx.db.insert("skills", {
        ...dates,
        slug: "calendar",
        displayName: handle,
        ownerUserId: user,
        ownerPublisherId: publisherId,
        tags: {},
        stats: { downloads: 0, stars: 0, versions: 1, comments: 0 },
        badges: handle === "manual" ? { official: { byUserId: user, at: 1 } } : undefined,
      });
      const versionId = await ctx.db.insert("skillVersions", {
        skillId,
        version: "1.0.0",
        changelog: "Initial",
        files: [],
        parsed: { frontmatter: {} },
        createdBy: user,
        createdAt: 1,
      });
      await ctx.db.patch(skillId, { latestVersionId: versionId });
      await syncSkillSearchDigestForSkill(ctx, await ctx.db.get(skillId));
      if (handle === "legacy" || handle === "inactive") {
        const digest = await ctx.db
          .query("skillSearchDigest")
          .withIndex("by_skill", (q) => q.eq("skillId", skillId))
          .unique();
        if (!digest) throw new Error("missing test digest");
        // Older digests may lack the denormalized owner kind.
        await ctx.db.patch(digest._id, { ownerKind: undefined });
      }
      if (handle === "inactive") await ctx.db.patch(publisherId, { deactivatedAt: 2 });
      // Revocation takes effect without rebuilding the digest.
      if (handle === "revoked" && designation) await ctx.db.delete(designation);
      embeddingIds.push(
        await ctx.db.insert("skillEmbeddings", {
          skillId,
          versionId,
          ownerId: user,
          embedding: Array(EMBEDDING_DIMENSIONS).fill(0),
          isLatest: true,
          isApproved: false,
          visibility: "latest",
          updatedAt: 1,
        }),
      );
    }
    return embeddingIds;
  });
  return { t, ids };
}

const eligible = ["legacy", "manual", "org"];
function names(rows: Array<{ skill: { displayName: string } }>) {
  return rows.map((row) => row.skill.displayName).sort();
}

describe("Official skill search", () => {
  it("includes inherited and manual badges in native exact search", async () => {
    const { t } = await fixture();
    const rows = await t.action(api.search.searchNativeSkills, {
      query: "calendar",
      mode: "exact",
      officialOnly: true,
    });
    expect(names(rows)).toEqual(eligible);
  });

  it("filters projected and legacy digest candidates in prefix, lexical and vector recall", async () => {
    const { t, ids } = await fixture();
    const args = { query: "calendar", officialOnly: true };
    const prefix = await t.query(internal.search.directPrefixSkillMatches, args);
    const lexical = await t.query(internal.search.lexicalFallbackSkills, {
      ...args,
      queryTokens: ["calendar"],
      skipExactSlugLookup: true,
    });
    const vector = await t.query(internal.search.hydrateResults, {
      embeddingIds: ids,
      officialOnly: true,
    });
    for (const rows of [prefix, lexical, vector]) expect(names(rows)).toEqual(eligible);
  });

  it("separates publisher from artifact eligibility in canonical search", async () => {
    const { t } = await fixture();
    const args = { query: "calendar", mode: "exact" as const };
    const all = await t.action(api.search.searchSkills, args);
    expect(all).toContainEqual(
      expect.objectContaining({
        displayName: "personal",
        official: false,
        publisher: expect.objectContaining({ official: true }),
      }),
    );
    expect(all).toContainEqual(
      expect.objectContaining({
        displayName: "manual",
        official: true,
        publisher: expect.objectContaining({ official: false }),
      }),
    );
    const filtered = await t.action(api.search.searchSkills, { ...args, officialOnly: true });
    expect(filtered.map((row: { displayName: string }) => row.displayName).sort()).toEqual(
      eligible,
    );
  });
});
