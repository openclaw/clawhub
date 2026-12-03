"use node";

import { parseArk, PackagePublishMetadataSchema } from "clawhub-schema";
import { ConvexError, v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { internalAction } from "./_generated/server";
import { describePortalNpmPack, parseClawPack } from "./lib/clawpack";
import { sha256Hex } from "./lib/hash";
import {
  assertClawPackPublicationIdentity,
  buildPackagePublishRequestFromClawPack,
  readStoredPackageTarball,
  storePackageArchiveFiles,
  storeRequestPackageBlob,
  bytesToArrayBuffer,
} from "./lib/packageClawpackPublish";
import { inspectPluginPortalArchive } from "./lib/pluginPortalArchive";
import { pluginPortalFormat } from "./lib/pluginPortalContract";

export const preparePluginPortalInternal = internalAction({
  args: { storageId: v.id("_storage"), format: pluginPortalFormat, metadataJson: v.string() },
  handler: async (ctx, { storageId, format, metadataJson }) => {
    const requestStorageIds = new Set<Id<"_storage">>();
    try {
      const metadata = parseArk(
        PackagePublishMetadataSchema,
        JSON.parse(metadataJson),
        "Plugin release metadata",
      );
      const bytes = await readStoredPackageTarball(ctx, storageId);
      const { entries, wrapper, requiresNormalizedZip } = (() => {
        try {
          return inspectPluginPortalArchive(bytes, format);
        } catch (error) {
          throw new ConvexError(error instanceof Error ? error.message : "Invalid plugin archive");
        }
      })();
      // Never hand the expiring ticket's blob to a release. Server-owned copies
      // survive ticket cleanup; failed/duplicate releases reclaim their copies.
      const copyArchive = (type: string) =>
        storeRequestPackageBlob(
          ctx,
          requestStorageIds,
          new Blob([bytesToArrayBuffer(bytes)], { type }),
        );
      // The portal reader has already bounded and validated the whole container. If
      // it is also a supported, real npm-pack tarball, retain the original bytes
      // and npm integrity. Non-npm bundles never acquire synthetic package.json.
      if (
        format === "tgz" &&
        wrapper === "package" &&
        entries.some((entry) => entry.path === "package.json")
      ) {
        const parsed = await describePortalNpmPack(bytes, entries).catch((error) => {
          throw new ConvexError(
            error instanceof Error ? error.message : "Invalid npm-pack archive",
          );
        });
        const payload = await buildPackagePublishRequestFromClawPack(
          ctx,
          metadata,
          parsed,
          bytes,
          await copyArchive("application/gzip"),
          requestStorageIds,
        );
        return { payloadJson: JSON.stringify(payload), requestStorageIds: [...requestStorageIds] };
      }
      // OpenClaw installs ZIPs with root markers or one wrapping directory.
      // Non-npm tarballs publish as the normal compatibility ZIP, not an npm release.
      const verifiedPortalZip =
        format === "zip" && !requiresNormalizedZip
          ? {
              storageId: await copyArchive("application/zip"),
              sha256: await sha256Hex(bytes),
              size: bytes.length,
            }
          : undefined;
      const files = await storePackageArchiveFiles(ctx, entries, requestStorageIds);
      return {
        payloadJson: JSON.stringify({ ...metadata, files }),
        requestStorageIds: [...requestStorageIds],
        ...(verifiedPortalZip ? { verifiedPortalZip } : {}),
      };
    } catch (error) {
      await Promise.allSettled([...requestStorageIds].map((id) => ctx.storage.delete(id)));
      throw error;
    }
  },
});

export const prepareClawPackInternal = internalAction({
  args: {
    artifactStorageId: v.id("_storage"),
    metadataJson: v.string(),
  },
  returns: v.object({
    payloadJson: v.string(),
    requestStorageIds: v.array(v.id("_storage")),
  }),
  handler: async (ctx, { artifactStorageId, metadataJson }) => {
    const requestStorageIds = new Set<Id<"_storage">>();
    try {
      const metadata = parseArk(
        PackagePublishMetadataSchema,
        JSON.parse(metadataJson),
        "Package publish payload",
      );
      const bytes = await readStoredPackageTarball(ctx, artifactStorageId);
      const parsed = await parseClawPack(bytes);
      assertClawPackPublicationIdentity(metadata, parsed);
      const payload = await buildPackagePublishRequestFromClawPack(
        ctx,
        metadata,
        parsed,
        bytes,
        artifactStorageId,
        requestStorageIds,
      );
      return { payloadJson: JSON.stringify(payload), requestStorageIds: [...requestStorageIds] };
    } catch (error) {
      // The original staged archive remains available; only extracted blobs are ours.
      await Promise.allSettled([...requestStorageIds].map((id) => ctx.storage.delete(id)));
      throw error;
    }
  },
});
