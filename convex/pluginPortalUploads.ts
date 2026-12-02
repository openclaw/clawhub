import type { Infer } from "convex/values";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import { action, internalMutation, mutation } from "./functions";
import { requireUser, requireUserFromAction } from "./lib/access";
import { requireGitHubAccountAge } from "./lib/githubAccount";
import { sha256Hex } from "./lib/hash";
import { MAX_PLUGIN_PORTAL_ARCHIVE_BYTES } from "./lib/pluginPortalArchive";
import {
  pluginPortalFormat,
  pluginPortalReceipt,
  PORTAL_UPLOAD_TYPE_PREFIX,
} from "./lib/pluginPortalContract";
import { matchesStorageSha256 } from "./lib/storageDigests";
import { publishPortalPackage } from "./packages";

const TTL = 60 * 60_000;
// Longer than a Convex action's lifetime, including a lost browser response.
const CLAIM_MS = 12 * 60_000;
const ticketArg = v.id("pluginPortalUploads");
type Receipt = Infer<typeof pluginPortalReceipt>;

export const begin = mutation({
  args: { format: pluginPortalFormat, size: v.number(), sha256: v.string(), reference: v.string() },
  returns: v.object({ ticket: ticketArg, uploadUrl: v.string(), contentType: v.string() }),
  handler: async (ctx, args) => {
    const { userId } = await requireUser(ctx);
    if (
      !Number.isSafeInteger(args.size) ||
      args.size <= 0 ||
      args.size > MAX_PLUGIN_PORTAL_ARCHIVE_BYTES ||
      !/^[a-f0-9]{64}$/.test(args.sha256)
    ) {
      throw new ConvexError("Invalid plugin archive size or digest");
    }
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(args.reference)
    )
      throw new ConvexError("Invalid support reference");
    const uploadUrl = await ctx.storage.generateUploadUrl();
    // Storage URLs don't bind their resulting ID to an application user. Mark the
    // bytes at upload time with a one-way, unguessable tag distinct from the public
    // support reference. A known ID/digest (even from a newer upload) is insufficient.
    const contentType =
      PORTAL_UPLOAD_TYPE_PREFIX + (await sha256Hex(new TextEncoder().encode(uploadUrl)));
    const expirationTime = Date.now() + TTL;
    const ticket = await ctx.db.insert("pluginPortalUploads", {
      ...args,
      userId,
      contentType,
      expirationTime,
    });
    await ctx.scheduler.runAt(expirationTime, internal.pluginPortalUploads.expire, { ticket });
    console.info("plugin_portal_upload", { reference: args.reference, stage: "upload-url" });
    return { ticket, uploadUrl, contentType };
  },
});

export const claim = internalMutation({
  args: {
    ticket: ticketArg,
    storageId: v.id("_storage"),
    userId: v.id("users"),
    target: v.string(),
  },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.ticket);
    const now = Date.now();
    if (!row || row.userId !== args.userId || row.expirationTime <= now)
      throw new ConvexError("Plugin upload expired or unavailable. Select the archive again.");
    if (
      (row.storageId && row.storageId !== args.storageId) ||
      (row.target && row.target !== args.target)
    )
      throw new ConvexError(
        "This upload is bound to another archive or release. Select the archive again to start a different release.",
      );
    if (row.receipt) return { receipt: row.receipt } as const;
    if (row.claimUntil && row.claimUntil > now)
      throw new ConvexError(
        "This release is already being submitted. Retry shortly to retrieve its receipt.",
      );
    const blob = await ctx.db.system.get("_storage", args.storageId);
    if (
      !blob ||
      blob._creationTime < row._creationTime ||
      blob.contentType !== row.contentType ||
      blob.size !== row.size ||
      !matchesStorageSha256(blob.sha256, row.sha256)
    )
      throw new ConvexError("Stored archive does not match this upload ticket");
    const claimUntil = now + CLAIM_MS;
    await ctx.db.patch(row._id, { storageId: args.storageId, target: args.target, claimUntil });
    return { format: row.format, reference: row.reference, claimUntil } as const;
  },
});

export const finish = internalMutation({
  args: { ticket: ticketArg, claimUntil: v.number(), receipt: v.optional(pluginPortalReceipt) },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.ticket);
    if (!row || row.claimUntil !== args.claimUntil) throw new ConvexError("Upload claim expired");
    await ctx.db.patch(row._id, {
      claimUntil: undefined,
      ...(args.receipt ? { receipt: args.receipt } : {}),
    });
  },
});

export const expire = internalMutation({
  args: { ticket: ticketArg },
  handler: async (ctx, { ticket }) => {
    const row = await ctx.db.get(ticket);
    if (!row) return;
    const when = Math.max(row.expirationTime, row.claimUntil ?? 0);
    if (when > Date.now()) {
      await ctx.scheduler.runAt(when, internal.pluginPortalUploads.expire, { ticket });
      return;
    }
    if (row.storageId) await ctx.storage.delete(row.storageId);
    await ctx.db.delete(ticket);
  },
});

export const publish = action({
  args: { ticket: ticketArg, storageId: v.id("_storage"), metadata: v.any() },
  returns: pluginPortalReceipt,
  handler: async (ctx, { ticket, storageId, metadata: raw }): Promise<Receipt> => {
    const { userId } = await requireUserFromAction(ctx);
    const { parseArk, PackagePublishMetadataSchema } = await import("clawhub-schema");
    // Positive schema rejects client file inventories, storage IDs and artifacts.
    const metadata = parseArk(PackagePublishMetadataSchema, raw, "Plugin release metadata");
    if (metadata.family !== "code-plugin" && metadata.family !== "bundle-plugin")
      throw new ConvexError("Only plugins use this upload flow");
    const target = JSON.stringify([
      metadata.ownerHandle ?? "",
      metadata.family,
      metadata.name,
      metadata.version,
    ]);
    const claimed = await ctx.runMutation(internal.pluginPortalUploads.claim, {
      ticket,
      userId,
      storageId,
      target,
    });
    if (claimed.receipt) return claimed.receipt;
    const { claimUntil, reference } = claimed;
    let stage = "account-eligibility";
    try {
      // Refuse ineligible accounts before a single compressed upload can fan out into file stores.
      await requireGitHubAccountAge(ctx, userId);
      stage = "archive-validation";
      console.info("plugin_portal_upload", { reference, stage });
      const prepared = await ctx.runAction(
        internal.packageClawpackNode.preparePluginPortalInternal,
        {
          storageId,
          format: claimed.format,
          metadataJson: JSON.stringify(metadata),
        },
      );
      stage = "release";
      const result = await publishPortalPackage(ctx, userId, prepared);
      const receipt: Receipt = { ...result, packageName: metadata.name, version: metadata.version };
      await ctx.runMutation(internal.pluginPortalUploads.finish, { ticket, claimUntil, receipt });
      console.info("plugin_portal_upload", {
        reference,
        stage: "received",
        releaseId: receipt.releaseId,
      });
      return receipt;
    } catch (error) {
      console.warn("plugin_portal_upload", { reference, stage, outcome: "failed" });
      await ctx
        .runMutation(internal.pluginPortalUploads.finish, { ticket, claimUntil })
        .catch(() => undefined);
      // Convex masks ordinary server errors in production; include only the
      // stage and deliberately public validation/gate messages in the response.
      if (error instanceof ConvexError && typeof error.data === "string") {
        throw new ConvexError(`Plugin ${stage}: ${error.data}`);
      }
      throw new ConvexError(`Plugin ${stage} could not finish. Retry with the same upload.`);
    }
  },
});
