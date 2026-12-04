import { getOpenClawPackageCandidateNames } from "clawhub-schema/openClawExtensionSlugs";
import { getPackageScopeOwnerMismatch } from "clawhub-schema/packageNames";
import { isPluginCategorySlug } from "clawhub-schema/pluginCategories";
import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { internalQuery, query, type QueryCtx } from "./_generated/server";
import { isOfficialPublisher } from "./lib/officialPublishers";
import {
  getPackageByNormalizedName,
  inheritsOrganizationBadge,
  packageListScanStatusValidator,
} from "./lib/packageCatalogRead";
import { tryNormalizePackageName } from "./lib/packageReadName";
import {
  hasNoPublishedPackageVersions,
  isPublishedPackageRelease,
} from "./lib/packageReleaseVisibility";
import { isPackageBlockedFromPublic, resolvePublicPackageScanStatus } from "./lib/packageSecurity";
import { listCuratedPluginCategoryPage } from "./lib/pluginDiscoveryQueries";
import { withPublicPluginArtwork } from "./lib/publicPluginArtwork";
import {
  derivePersonalPublisherHandle,
  getPersonalPublisherForUser,
  isPublisherActive,
} from "./lib/publishers";
import { isSkillShortcutCursor, resolveOfficialSkillShortcut } from "./lib/skills/slugResolution";

// Badge checks must use a live registry identity, not a synthesized personal publisher.
async function officialShortlinkOwner(ctx: QueryCtx, pkg: Doc<"packages">) {
  let publisher = pkg.ownerPublisherId ? await ctx.db.get(pkg.ownerPublisherId) : null;
  if (pkg.ownerPublisherId && !isPublisherActive(publisher)) return null;
  if (!pkg.ownerPublisherId || publisher?.kind === "user") {
    const user = await ctx.db.get(publisher?.linkedUserId ?? pkg.ownerUserId);
    if (!user || user.deletedAt !== undefined || user.deactivatedAt !== undefined) return null;
    if (!pkg.ownerPublisherId) {
      publisher = user.personalPublisherId
        ? await ctx.db.get(user.personalPublisherId)
        : await getPersonalPublisherForUser(ctx, user._id);
      if (!publisher && !user.personalPublisherId) {
        return pkg.isOfficial ? derivePersonalPublisherHandle(user) : null;
      }
    }
  }
  if (!publisher || !isPublisherActive(publisher)) return null;
  if (pkg.isOfficial) return publisher.handle;
  return inheritsOrganizationBadge(pkg, publisher, await isOfficialPublisher(ctx, publisher))
    ? publisher.handle
    : null;
}

async function officialShortlinkTarget(ctx: QueryCtx, pkg: Doc<"packages"> | null) {
  if (
    !pkg ||
    (pkg.family !== "code-plugin" && pkg.family !== "bundle-plugin") ||
    pkg.channel === "private" ||
    pkg.softDeletedAt !== undefined ||
    hasNoPublishedPackageVersions(pkg)
  )
    return null;
  const ownerHandle = await officialShortlinkOwner(ctx, pkg);
  if (!ownerHandle || getPackageScopeOwnerMismatch(pkg.name, ownerHandle)) return null;
  const latest = pkg.latestReleaseId ? await ctx.db.get(pkg.latestReleaseId) : null;
  if (
    (pkg.latestReleaseId && !isPublishedPackageRelease(latest, pkg._id)) ||
    isPackageBlockedFromPublic(resolvePublicPackageScanStatus(pkg, latest))
  )
    return null;
  return { kind: "plugin" as const, name: pkg.name, ownerHandle };
}

// Web navigation only. Never let an ambiguous runtime id change exact package reads or installs.
export const resolveOfficialShortlinkPage = query({
  args: { slug: v.string(), cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { slug, cursor }) => {
    const name = tryNormalizePackageName(slug);
    if (!name || name.includes("/")) return { target: null, nextCursor: null };
    if (isSkillShortcutCursor(cursor)) return await resolveOfficialSkillShortcut(ctx, name, cursor);
    if (!cursor) {
      // Historical aliases remain useful hints, but confer no authority themselves.
      for (const candidate of getOpenClawPackageCandidateNames(name)) {
        const target = await officialShortlinkTarget(
          ctx,
          await getPackageByNormalizedName(ctx, candidate),
        );
        if (target) return { target, nextCursor: null };
      }
    }
    // The exact index is ordered by creation, so two endorsed runtime ids have a stable winner.
    // Continue past community collisions without reading an unbounded range in one transaction.
    const page = await ctx.db
      .query("packages")
      .withIndex("by_runtime_id", (q) => q.eq("runtimeId", name))
      .paginate({ cursor, numItems: 16 });
    for (const pkg of page.page) {
      const target = await officialShortlinkTarget(ctx, pkg);
      if (target) return { target, nextCursor: null };
    }
    if (!page.isDone) return { target: null, nextCursor: page.continueCursor };
    return await resolveOfficialSkillShortcut(ctx, name);
  },
});

// Public browse uses the same anonymous selection as the curated HTTP route.
// Keep the initial page bounded; filtered and continuation requests retain HTTP.
export const listInitialPage = query({
  args: { category: v.string() },
  handler: async (ctx, args) => {
    if (!isPluginCategorySlug(args.category) || args.category === "other")
      return { page: [], isDone: true, continueCursor: "" };
    const page = await listCuratedPluginCategoryPage(ctx, {
      category: args.category,
      paginationOpts: { cursor: null, numItems: 25 },
    });
    return { ...page, page: await withPublicPluginArtwork(ctx, page.page) };
  },
});

// Keep public category reads independent of publishing-module initialization.
export const listPluginDiscoveryCategoryInternal = internalQuery({
  args: {
    category: v.string(),
    family: v.optional(v.union(v.literal("code-plugin"), v.literal("bundle-plugin"))),
    channel: v.optional(
      v.union(v.literal("official"), v.literal("community"), v.literal("private")),
    ),
    isOfficial: v.optional(v.boolean()),
    topic: v.optional(v.string()),
    excludedScanStatuses: v.optional(v.array(packageListScanStatusValidator)),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args) => {
    if (!isPluginCategorySlug(args.category) || args.category === "other")
      return { page: [], isDone: true, continueCursor: "" };
    return await listCuratedPluginCategoryPage(ctx, { ...args, category: args.category });
  },
});

export const listPluginOverviewCategoryInternal = internalQuery({
  args: {
    category: v.string(),
    numItems: v.number(),
    cursor: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    if (!isPluginCategorySlug(args.category) || args.category === "other")
      return { page: [], isDone: true, continueCursor: "" };
    return await listCuratedPluginCategoryPage(ctx, {
      category: args.category,
      englishOnly: true,
      paginationOpts: { cursor: args.cursor ?? null, numItems: args.numItems },
    });
  },
});
