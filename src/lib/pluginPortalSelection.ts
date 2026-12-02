import type { Id } from "../../convex/_generated/dataModel";
import { sha256Hex } from "../../convex/lib/hash";
import {
  inspectPluginPortalArchive,
  MAX_PLUGIN_PORTAL_ARCHIVE_BYTES,
  validatePluginPortalFolder,
} from "../../convex/lib/pluginPortalArchive";
import { compressPluginFolder } from "./compressPluginFolder";
import {
  filterIgnoredPackageFiles,
  pluginFolderEntries,
  type PluginFileEntry,
} from "./packageUpload";
import { derivePluginPrefill } from "./pluginPublishPrefill";

export type PackagePickSource = "archive" | "folder";
export type PluginPortalSelection = Awaited<ReturnType<typeof preparePluginPortalSelection>>;

export async function preparePluginPortalSelection(files: File[], sourceKind: PackagePickSource) {
  let archive: File;
  let archiveBytes: Uint8Array<ArrayBuffer>;
  let format: "zip" | "tgz";
  let entries: PluginFileEntry[];
  let repackDownload = false;
  let ignoredPaths: string[] = [];
  if (sourceKind === "archive") {
    const selected = files[0];
    if (files.length !== 1 || !selected || !/\.(zip|tgz|tar\.gz)$/i.test(selected.name)) {
      throw new Error("Choose one .zip, .tgz or .tar.gz archive, or choose a plugin folder.");
    }
    if (!selected.size || selected.size > MAX_PLUGIN_PORTAL_ARCHIVE_BYTES)
      throw new Error(
        `Archive must be nonempty and no larger than ${MAX_PLUGIN_PORTAL_ARCHIVE_BYTES / 1024 / 1024} MiB.`,
      );
    archive = selected;
    format = /\.zip$/i.test(archive.name) ? "zip" : "tgz";
    archiveBytes = new Uint8Array(await archive.arrayBuffer());
    const {
      entries: parsed,
      wrapper,
      requiresNormalizedZip,
    } = inspectPluginPortalArchive(archiveBytes, format);
    // Match the release download policy. Uploads are always the original bytes.
    repackDownload =
      format === "zip"
        ? Boolean(requiresNormalizedZip)
        : !(wrapper === "package" && parsed.some((e) => e.path === "package.json"));
    entries = parsed.map(({ path, bytes }) => ({
      path,
      file: new File([Uint8Array.from(bytes)], path),
    }));
    // Exact archive bytes are sent, so never present a filtered inventory while uploading its excluded content.
    const filtered = await filterIgnoredPackageFiles(entries, wrapper);
    if (filtered.ignoredPaths.length)
      throw new Error(
        "Archive contains ignored or local files: " +
          filtered.ignoredPaths.slice(0, 3).join(", ") +
          ". Remove them from the archive, or choose the folder to apply ignore rules.",
      );
  } else {
    // Ignore rules may exclude a large node_modules directory. Check kept files' declared sizes before reading any file contents for packing.
    const filtered = await filterIgnoredPackageFiles(pluginFolderEntries(files));
    entries = filtered.kept;
    ignoredPaths = filtered.ignoredPaths;
    validatePluginPortalFolder(entries.map(({ path, file }) => ({ path, size: file.size })));
    const contents = [];
    // Don't open thousands of filesystem-backed Blobs simultaneously on large directory picks.
    for (let i = 0; i < entries.length; i += 32) {
      const batch = await Promise.all(
        entries.slice(i, i + 32).map(async ({ file, path }) => ({
          path,
          bytes: new Uint8Array(await file.arrayBuffer()),
        })),
      );
      contents.push(...batch);
    }
    archiveBytes = await compressPluginFolder(contents);
    archive = new File([archiveBytes], "plugin.zip", {
      type: "application/zip",
    });
    format = "zip";
  }
  const prefill = await derivePluginPrefill(entries);
  return {
    archive,
    format,
    sourceKind,
    entries,
    prefill,
    repackDownload,
    ignoredPaths,
    sha256: await sha256Hex(archiveBytes),
  };
}

export async function uploadPluginArchive(uploadUrl: string, contentType: string, archive: File) {
  const response = await fetch(uploadUrl, {
    method: "POST",
    headers: { "Content-Type": contentType },
    body: archive,
  });
  if (!response.ok) throw new Error("Storage returned HTTP " + response.status + ".");
  const result: unknown = await response.json();
  if (
    !result ||
    typeof result !== "object" ||
    !("storageId" in result) ||
    typeof result.storageId !== "string" ||
    !result.storageId
  )
    throw new Error("Storage did not return an upload receipt.");
  return result.storageId as Id<"_storage">;
}
