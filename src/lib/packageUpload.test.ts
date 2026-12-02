/* @vitest-environment node */
import { describe, expect, it } from "vitest";
import { filterIgnoredPackageFiles, pluginFolderEntries } from "./packageUpload";

function folderFile(path: string, text = "") {
  return new File([text], "demo/" + path);
}

describe("plugin folder inventory", () => {
  it("removes only the selected folder prefix and keeps nested paths", () => {
    expect(
      pluginFolderEntries([
        folderFile(".codex-plugin/plugin.json"),
        folderFile("examples/archive.zip"),
      ]).map((e) => e.path),
    ).toEqual([".codex-plugin/plugin.json", "examples/archive.zip"]);
  });
  it.each(["../escape", "/absolute", "demo//pkg", "unsafe\\file"])(
    "rejects unsafe paths before stripping the root: %s",
    (path) => {
      expect(() => pluginFolderEntries([new File([""], path)])).toThrow(/unsafe/i);
    },
  );
  it("bounds ignore files before applying their patterns", async () => {
    for (const text of ["*".repeat(256 * 1024 + 1), "*\n".repeat(2049), "x".repeat(1025)]) {
      await expect(
        filterIgnoredPackageFiles(pluginFolderEntries([folderFile(".clawhubignore", text)])),
      ).rejects.toThrow(/limit/);
    }
  });
  it("applies package ignores and skips local metadata, not .gitignore rules", async () => {
    const entries = pluginFolderEntries([
      folderFile(".clawhubignore", "secret.txt"),
      folderFile(".gitignore", "dist/"),
      ...[
        ".git/config",
        "node_modules/pkg/index.js",
        "src/.DS_Store",
        "__MACOSX/foo",
        "src/._resource",
        "secret.txt",
        "dist/index.js",
      ].map((path) => folderFile(path)),
    ]);
    const { kept, ignoredPaths } = await filterIgnoredPackageFiles(entries);
    expect(kept.map((e) => e.path)).toEqual([".clawhubignore", ".gitignore", "dist/index.js"]);
    expect(ignoredPaths).toEqual([
      ".git/config",
      "node_modules/pkg/index.js",
      "src/.DS_Store",
      "__MACOSX/foo",
      "src/._resource",
      "secret.txt",
    ]);
  });
});
