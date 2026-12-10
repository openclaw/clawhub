import { getDownloadIdentity } from "./lib/downloadIdentity";
export { getDownloadIdentity, buildDownloadMetricArgs } from "./lib/downloadIdentity";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalMutation, internalQuery } from "./functions";
import { areDownloadMetricsPaused } from "./lib/downloadMetricsSwitch";
import { installSource, installSources } from "./lib/installSource";
import { RETENTION_STANDARD_BATCH_SIZE } from "./lib/retentionPolicy";
import { insertStatEvent } from "./skillStatEvents";

const DAY_MS = 86_400_000;
const DEDUPE_RETENTION_MS = 14 * DAY_MS;
const PRUNE_BATCH_SIZE = RETENTION_STANDARD_BATCH_SIZE;
const DEDUPE_TABLES = [
  "downloadMetricDedupes",
  "packageInstallMetricDedupes",
  "packageInstallSourceMetricDedupes",
] as const;
const INSTALL_SOURCE_REPORT_MAX_DAYS = 31;
const INSTALL_SOURCE_REPORT_PACKAGE_ROWS = 2_000;
const INSTALL_SOURCE_REPORT_TOP_PACKAGES = 50;

const identityKindValidator = v.union(v.literal("user"), v.literal("ip"));

const targetValidator = v.union(
  v.object({ kind: v.literal("skill"), id: v.id("skills") }),
  v.object({ kind: v.literal("package"), id: v.id("packages") }),
);

export const recordDownloadMetricInternal = internalMutation({
  args: {
    target: targetValidator,
    identityKind: identityKindValidator,
    identityHash: v.string(),
    dayStart: v.number(),
    occurredAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    // Queued jobs become no-ops while metrics are paused for write pressure.
    if (areDownloadMetricsPaused()) return;
    const targetId = args.target.id;
    const existing = await ctx.db
      .query("downloadMetricDedupes")
      .withIndex("by_target_identity_day", (q) =>
        q
          .eq("targetKind", args.target.kind)
          .eq("targetId", targetId)
          .eq("identityKind", args.identityKind)
          .eq("identityHash", args.identityHash)
          .eq("dayStart", args.dayStart),
      )
      .unique();
    if (existing) return;

    const now = Date.now();
    await ctx.db.insert("downloadMetricDedupes", {
      targetKind: args.target.kind,
      targetId,
      identityKind: args.identityKind,
      identityHash: args.identityHash,
      dayStart: args.dayStart,
      createdAt: now,
    });

    if (args.target.kind === "skill") {
      await insertStatEvent(ctx, {
        skillId: args.target.id,
        kind: "download",
        occurredAt: args.occurredAt,
      });
      return;
    }

    const eventId = await ctx.db.insert("packageStatEvents", {
      packageId: args.target.id,
      kind: "download",
      occurredAt: args.occurredAt ?? now,
      processedAt: undefined,
    });
    const pkg = await ctx.db.get(args.target.id);
    if (pkg?.family === "claw" && pkg.channel !== "private" && !pkg.softDeletedAt) {
      // Scheduling is atomic with the stat insert: a rolled-back count cannot emit.
      await ctx.scheduler.runAfter(
        0,
        internal.downloadMetrics.emitTemplateDownloadCountedInternal,
        { eventId, dayStart: args.dayStart },
      );
    }
  },
});

/**
 * Counts where an OpenClaw plugin install started, apart from the download and install counters.
 * Per source and UTC day, an identity adds one to the source total however many packages it
 * downloads, and one to each package it downloads.
 */
export const recordInstallSourceMetricInternal = internalMutation({
  args: {
    source: installSource,
    packageId: v.id("packages"),
    identityKind: identityKindValidator,
    identityHash: v.string(),
    dayStart: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    if (areDownloadMetricsPaused()) return null;
    const dedupes = (packageId?: Id<"packages">) =>
      ctx.db
        .query("packageInstallSourceMetricDedupes")
        .withIndex("by_source_identity_day_package", (q) => {
          const identityToday = q
            .eq("source", args.source)
            .eq("identityKind", args.identityKind)
            .eq("identityHash", args.identityHash)
            .eq("dayStart", args.dayStart);
          return packageId ? identityToday.eq("packageId", packageId) : identityToday;
        });
    if (await dedupes(args.packageId).unique()) return null;
    // Any earlier package today means the source total already includes this identity.
    const knownIdentity = await dedupes().first();

    const now = Date.now();
    await ctx.db.insert("packageInstallSourceMetricDedupes", { ...args, createdAt: now });

    const packageStats = await ctx.db
      .query("packageInstallSourceDailyStats")
      .withIndex("by_source_day_package", (q) =>
        q.eq("source", args.source).eq("dayStart", args.dayStart).eq("packageId", args.packageId),
      )
      .unique();
    if (packageStats) {
      await ctx.db.patch(packageStats._id, {
        downloads: packageStats.downloads + 1,
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("packageInstallSourceDailyStats", {
        source: args.source,
        dayStart: args.dayStart,
        packageId: args.packageId,
        downloads: 1,
        updatedAt: now,
      });
    }

    if (knownIdentity) return null;
    const sourceStats = await ctx.db
      .query("installSourceDailyStats")
      .withIndex("by_source_day", (q) => q.eq("source", args.source).eq("dayStart", args.dayStart))
      .unique();
    if (sourceStats) {
      await ctx.db.patch(sourceStats._id, {
        identities: sourceStats.identities + 1,
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("installSourceDailyStats", {
        source: args.source,
        dayStart: args.dayStart,
        identities: 1,
        updatedAt: now,
      });
    }
    return null;
  },
});

/**
 * Operator read for install source counts over inclusive UTC days:
 * `bunx convex run downloadMetrics:getInstallSourceReportInternal '{"startDay":<ms>,"endDay":<ms>}'`.
 * `identities` sums daily counts, so an identity active on several days counts once per day.
 */
export const getInstallSourceReportInternal = internalQuery({
  args: { startDay: v.number(), endDay: v.number() },
  handler: async (ctx, args) => {
    const startDay = getDayStart(args.startDay);
    const endDay = getDayStart(args.endDay);
    if (endDay < startDay || (endDay - startDay) / DAY_MS >= INSTALL_SOURCE_REPORT_MAX_DAYS) {
      throw new Error(`Choose a window of 1 to ${INSTALL_SOURCE_REPORT_MAX_DAYS} UTC days.`);
    }
    const sources = [];
    for (const source of installSources) {
      const days = await ctx.db
        .query("installSourceDailyStats")
        .withIndex("by_source_day", (q) =>
          q.eq("source", source).gte("dayStart", startDay).lte("dayStart", endDay),
        )
        .take(INSTALL_SOURCE_REPORT_MAX_DAYS);
      const packageRows = await ctx.db
        .query("packageInstallSourceDailyStats")
        .withIndex("by_source_day_package", (q) =>
          q.eq("source", source).gte("dayStart", startDay).lte("dayStart", endDay),
        )
        .take(INSTALL_SOURCE_REPORT_PACKAGE_ROWS);
      const downloadsByPackage = new Map<(typeof packageRows)[number]["packageId"], number>();
      for (const row of packageRows) {
        downloadsByPackage.set(
          row.packageId,
          (downloadsByPackage.get(row.packageId) ?? 0) + row.downloads,
        );
      }
      const top = [...downloadsByPackage]
        .sort((a, b) => b[1] - a[1])
        .slice(0, INSTALL_SOURCE_REPORT_TOP_PACKAGES);
      const packages = [];
      for (const [packageId, downloads] of top) {
        const pkg = await ctx.db.get(packageId);
        packages.push({ packageId, name: pkg?.name ?? null, downloads });
      }
      sources.push({
        source,
        identities: days.reduce((total, day) => total + day.identities, 0),
        downloads: packageRows.reduce((total, row) => total + row.downloads, 0),
        days: days.map(({ dayStart, identities }) => ({ dayStart, identities })),
        packages,
        // A full page means per-package totals may be incomplete; narrow the window.
        packagesTruncated: packageRows.length === INSTALL_SOURCE_REPORT_PACKAGE_ROWS,
      });
    }
    return { startDay, endDay, sources };
  },
});

/** Log only committed counts. Consumers dedupe delivery/OCC retries by eventId. */
export const emitTemplateDownloadCountedInternal = internalMutation({
  args: { eventId: v.id("packageStatEvents"), dayStart: v.number() },
  handler: async (ctx, args) => {
    const event = await ctx.db.get(args.eventId);
    if (!event || event.kind !== "download") return;
    const pkg = await ctx.db.get(event.packageId);
    if (!pkg || pkg.family !== "claw" || pkg.channel === "private" || pkg.softDeletedAt) return;

    // Explicit allowlist: never include download identities or other listing fields.
    console.info(
      JSON.stringify({
        event: "template_download_counted",
        schemaVersion: 1,
        eventId: event._id,
        packageId: pkg._id,
        packageName: pkg.name,
        family: "template",
        occurredAt: event.occurredAt,
        dayStart: args.dayStart,
      }),
    );
  },
});

export const pruneDownloadMetricDedupesInternal = internalMutation({
  args: {},
  handler: async (ctx) => {
    const cutoffDayStart = getDayStart(Date.now() - DEDUPE_RETENTION_MS);
    let deleted = 0;
    // Every dedupe table shares one batch and one retention window for identity hashes.
    for (const table of DEDUPE_TABLES) {
      if (deleted === PRUNE_BATCH_SIZE) break;
      const stale = await ctx.db
        .query(table)
        .withIndex("by_day", (q) => q.lt("dayStart", cutoffDayStart))
        .take(PRUNE_BATCH_SIZE - deleted);
      for (const entry of stale) {
        await ctx.db.delete(entry._id);
      }
      deleted += stale.length;
    }
    const hasMore = deleted === PRUNE_BATCH_SIZE;
    if (hasMore) {
      await ctx.scheduler.runAfter(
        0,
        internal.downloadMetrics.pruneDownloadMetricDedupesInternal,
        {},
      );
    }

    return { deleted, hasMore };
  },
});

function getDayStart(timestamp: number) {
  return Math.floor(timestamp / DAY_MS) * DAY_MS;
}

export const __test = {
  getDayStart,
  getDownloadIdentity,
};
