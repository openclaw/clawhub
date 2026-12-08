/// <reference types="vite/client" />
/* @vitest-environment edge-runtime */
import { convexTest } from "convex-test";
import { expect, it } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { resolveSkillBySlugOrAliasForOwner } from "./lib/skillPageRead";
import { createInitialSkillStats } from "./lib/skillStats";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

it("projects the current publisher namespace separately from the release's user", async () => {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const staff = await ctx.db.insert("users", { handle: "reviewer", role: "moderator" });
    const author = await ctx.db.insert("users", { handle: "author" });
    const org = await ctx.db.insert("publishers", {
      kind: "org",
      handle: "release-team",
      displayName: "Release Team",
      createdAt: 1,
      updatedAt: 1,
    });
    for (const ownerPublisherId of [org, undefined]) {
      const skillId = await ctx.db.insert("skills", {
        slug: "shared-slug",
        displayName: "Release Check",
        ownerUserId: author,
        ownerPublisherId,
        tags: {},
        ...createInitialSkillStats(),
        createdAt: 1,
        updatedAt: 1,
      });
      await ctx.db.insert("skillVersions", {
        skillId,
        version: "1.0.0",
        createdBy: ownerPublisherId ? author : staff,
        createdAt: 1,
        changelog: "First release",
        files: [],
        parsed: { frontmatter: {}, metadata: {} },
      });
    }
    return { staff, org, author };
  });
  const feed = () =>
    t.withIdentity({ subject: ids.staff }).query(api.skills.listRecentVersions, {});
  const rows = await feed();
  expect(rows).toHaveLength(2);
  expect(rows.find((row) => row.skill?.ownerPublisherId === ids.org)).toMatchObject({
    publicOwnerHandle: "release-team",
    owner: { _id: ids.author, handle: "author" },
    version: { createdBy: ids.author },
  });
  expect(rows.find((row) => !row.skill?.ownerPublisherId)?.publicOwnerHandle).toBe("author");

  // The user's old handle now names the organization, which has a real skill at the same slug.
  await t.run(async (ctx) => {
    await ctx.db.patch(ids.org, { handle: "author" });
    await ctx.db.insert("publishers", {
      kind: "user",
      handle: "renamed-author",
      displayName: "Renamed Author",
      linkedUserId: ids.author,
      createdAt: 2,
      updatedAt: 2,
    });
  });
  const shadowed = await feed();
  expect(shadowed).toHaveLength(2);
  expect(shadowed.find((row) => !row.skill?.ownerPublisherId)).toMatchObject({
    owner: { _id: ids.author },
    version: { createdBy: ids.staff },
  });
  for (const { skill, version, publicOwnerHandle } of shadowed) {
    if (!skill || !publicOwnerHandle) throw new Error("Expected a link for both public owners");
    const target = await t.run((ctx) =>
      resolveSkillBySlugOrAliasForOwner(ctx, skill.slug, publicOwnerHandle),
    );
    expect(target.skill?._id, `Wrong record at /${publicOwnerHandle}/skills/${skill.slug}`).toBe(
      version.skillId,
    );
  }

  await t.run((ctx) => ctx.db.patch(ids.org, { deactivatedAt: 2 }));
  expect(
    (await feed()).find((row) => row.skill?.ownerPublisherId === ids.org)?.publicOwnerHandle,
  ).toBeNull();
});

async function recentFeedFixture() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const staff = await ctx.db.insert("users", { handle: "reviewer", role: "moderator" });
    const owner = await ctx.db.insert("users", { handle: "editor" });
    const publisher = await ctx.db.insert("publishers", {
      kind: "user",
      handle: "editor",
      displayName: "Editor",
      createdAt: 1,
      updatedAt: 1,
    });
    return { staff, owner, publisher };
  });
  const add = (slug: string, explicit: boolean, retired = false) =>
    t.run((ctx) =>
      ctx.db.insert("skills", {
        slug,
        displayName: slug,
        ownerUserId: ids.owner,
        ownerPublisherId: explicit ? ids.publisher : undefined,
        softDeletedAt: retired ? 2 : undefined,
        tags: {},
        ...createInitialSkillStats(),
        createdAt: 1,
        updatedAt: 1,
      }),
    );
  const push = (skillId: Id<"skills">) =>
    t.run((ctx) =>
      ctx.db.insert("skillVersions", {
        skillId,
        version: "1.0.0",
        createdBy: ids.staff,
        createdAt: 1,
        changelog: "Preview",
        files: [],
        parsed: { frontmatter: {}, metadata: {} },
      }),
    );
  const feed = () =>
    t.withIdentity({ subject: ids.staff }).query(api.skills.listRecentVersions, {});
  return { t, ids, add, push, feed };
}

it("does not send an explicit publisher's retired release to its live same-slug successor", async () => {
  const { t, add, push, feed } = await recentFeedFixture();
  const retired = await add("shared", true, true);
  const live = await add("shared", true);
  await push(retired);
  await push(live);
  const rows = await feed();
  expect(rows).toHaveLength(2);
  expect(rows.find((r) => r.version.skillId === retired)?.publicOwnerHandle).toBeNull();
  const row = rows.find((r) => r.version.skillId === live);
  expect(row?.publicOwnerHandle).toBe("editor");
  const target = await t.run((ctx) =>
    resolveSkillBySlugOrAliasForOwner(ctx, "shared", row!.publicOwnerHandle!),
  );
  expect(target.skill?._id).toBe(live);
});

it.each([false, true])(
  "preserves an exact personal route for an unlinked legacy publisher (user pointer: %s)",
  async (withPointer) => {
    const { t, ids, add, push, feed } = await recentFeedFixture();
    if (withPointer)
      await t.run((ctx) => ctx.db.patch(ids.owner, { personalPublisherId: ids.publisher }));
    const legacy = await add("personal", false);
    await push(legacy);
    const [row] = await feed();
    expect(row).toMatchObject({
      publicOwnerHandle: "editor",
      owner: { _id: ids.owner },
      version: { createdBy: ids.staff },
    });
    const target = await t.run((ctx) =>
      resolveSkillBySlugOrAliasForOwner(ctx, "personal", row.publicOwnerHandle!),
    );
    expect(target.skill?._id).toBe(legacy);
  },
);

it.each(["unchanged", "missing", "other-skill"] as const)(
  "checks the detail page's canonical legacy destination (%s)",
  async (destination) => {
    const { t, ids, add, push, feed } = await recentFeedFixture();
    // The first lookup finds the legacy row through an unlinked personal publisher.
    // Without a user-side pointer, the detail response synthesizes a hyphenated handle.
    await t.run(async (ctx) => {
      await ctx.db.patch(ids.owner, {
        handle: "release.editor",
        personalPublisherId: destination === "unchanged" ? ids.publisher : undefined,
      });
      await ctx.db.patch(ids.publisher, { handle: "release.editor" });
    });
    const legacy = await add("same-name", false);
    const other =
      destination === "other-skill"
        ? await t.run(async (ctx) => {
            const org = await ctx.db.insert("publishers", {
              kind: "org",
              handle: "release-editor",
              displayName: "Other Publisher",
              createdAt: 1,
              updatedAt: 1,
            });
            return ctx.db.insert("skills", {
              slug: "same-name",
              displayName: "same-name",
              ownerUserId: ids.owner,
              ownerPublisherId: org,
              tags: {},
              ...createInitialSkillStats(),
              createdAt: 1,
              updatedAt: 1,
            });
          })
        : null;
    await push(legacy);
    const detail = (ownerHandle: string, slug = "same-name") =>
      t.query(api.skills.getBySlug, { ownerHandle, slug });
    const first = await detail("release.editor");
    expect(first?.skill?._id).toBe(legacy);
    // These are the two fields createSkillRouteLoader uses for its redirect, not the pusher label.
    const canonical = first?.owner?.handle;
    expect(canonical).toBe(destination === "unchanged" ? "release.editor" : "release-editor");
    const final = await detail(canonical!, first?.resolvedSlug ?? "same-name");
    expect(final?.skill?._id ?? null).toBe(destination === "unchanged" ? legacy : other);

    const [row] = await feed();
    expect(row).toMatchObject({
      skill: { _id: legacy },
      owner: { _id: ids.owner },
      version: { createdBy: ids.staff },
    });
    expect(row.publicOwnerHandle).toBe(destination === "unchanged" ? canonical : null);
    if (row.publicOwnerHandle) {
      const emitted = await detail(row.publicOwnerHandle, row.skill!.slug);
      expect(emitted?.skill?._id).toBe(row.version.skillId);
      expect(emitted?.owner?.handle).toBe(row.publicOwnerHandle);
      expect(emitted?.resolvedSlug).toBe(row.skill!.slug);
    }
  },
);

it.each([
  ["ambiguous retired history", 2, true],
  ["duplicate active history", 2, false],
  ["over-bound history", 26, true],
] as const)("omits only the affected destination for %s", async (_label, count, retired) => {
  const { t, ids, add, push, feed } = await recentFeedFixture();
  await t.run((ctx) => ctx.db.patch(ids.publisher, { linkedUserId: ids.owner }));
  const valid = await add("unrelated", true);
  const legacy = await add("conflict", false);
  let explicit: Id<"skills"> | undefined;
  for (let i = 0; i < count; i++)
    explicit = await add("conflict", true, retired && (count === 2 || i !== count - 1));
  await push(valid);
  await push(legacy);
  await push(explicit!);
  const rows = await feed();
  expect(rows).toHaveLength(3);
  expect(rows.find((r) => r.version.skillId === legacy)?.publicOwnerHandle).toBeNull();
  expect(rows.find((r) => r.version.skillId === explicit)?.publicOwnerHandle).toBeNull();
  expect(rows.find((r) => r.version.skillId === valid)?.publicOwnerHandle).toBe("editor");
  // The public resolver still rejects this inconsistent history; the feed is the tolerant caller.
  await expect(
    t.run((ctx) => resolveSkillBySlugOrAliasForOwner(ctx, "conflict", "editor")),
  ).rejects.toThrow(/ambiguous|invariant violated|safe lookup bound/);
});
