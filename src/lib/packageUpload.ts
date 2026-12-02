import { isSafeTemplatePackagePath } from "clawhub-schema/templatePaths";
import ignore from "ignore";

export type PluginFileEntry = { path: string; file: File };

// Directory pickers include the selected directory itself. Validate before
// removing that one component; never turn an absolute or traversing path into a safe one.
export function pluginFolderEntries(files: File[]): PluginFileEntry[] {
  const paths = files.map((file) => file.webkitRelativePath || file.name);
  for (const path of paths) {
    if (!isSafeTemplatePackagePath(path)) throw new Error(`Unsafe plugin folder path: ${path}`);
  }
  const root = paths[0]?.split("/")[0] + "/";
  const stripRoot = paths.length > 0 && paths.every((path) => path.startsWith(root));
  return files.map((file, index) => ({
    file,
    path: stripRoot ? paths[index].slice(root.length) : paths[index],
  }));
}

const localMetadata = /(?:^|\/)(?:\.git|__macosx)(?:\/|$)|(?:^|\/)(?:\.ds_store|\._[^/]*)$/i;

export async function filterIgnoredPackageFiles(
  entries: PluginFileEntry[],
  archiveWrapper?: string,
) {
  const defaults = [".git/", "node_modules/", ".clawhub/", ".clawdhub/"];
  const ig = ignore().add(defaults);
  // A normalized archive wrapper might itself have been local-only (e.g. __MACOSX/plugin.json).
  const ignoredWrapper =
    archiveWrapper &&
    (localMetadata.test(archiveWrapper) ||
      ignore()
        .add(defaults)
        .ignores(archiveWrapper + "/"));
  for (const { path, file } of entries) {
    if (path !== ".clawhubignore" && path !== ".clawdhubignore") continue;
    // Unlike ordinary package content, ignore rules run against every candidate path.
    if (file.size > 256 * 1024) throw new Error(path + " exceeds the 256KB ignore-file limit.");
    const patterns = (await file.text()).split(/\r?\n/);
    if (patterns.length > 2048 || patterns.some((pattern) => pattern.length > 1024)) {
      throw new Error(
        path + " exceeds the ignore pattern limit (2,048 lines; 1,024 characters per line).",
      );
    }
    ig.add(patterns);
  }
  const kept: PluginFileEntry[] = [];
  const ignoredPaths: string[] = [];
  for (const entry of entries) {
    if (ignoredWrapper || localMetadata.test(entry.path) || ig.ignores(entry.path))
      ignoredPaths.push(entry.path);
    else kept.push(entry);
  }
  return { kept, ignoredPaths };
}
