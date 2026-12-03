import { v } from "convex/values";

export const PORTAL_UPLOAD_TYPE_PREFIX = "application/x-clawhub-portal-";
export const pluginPortalFormat = v.union(v.literal("zip"), v.literal("tgz"));
export const pluginPortalReceipt = v.object({
  ok: v.literal(true),
  packageId: v.id("packages"),
  releaseId: v.id("packageReleases"),
  publicationStatus: v.union(v.literal("pending"), v.literal("published")),
  status: v.optional(v.literal("pending")),
  attemptId: v.optional(v.id("publishAttempts")),
  packageName: v.string(),
  version: v.string(),
});
