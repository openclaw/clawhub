/* @vitest-environment node */
import { type Dirent, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { ArkErrors, type } from "arktype";
import { describe, expect, it } from "vitest";
import "./index.js";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const SOURCE_ROOTS = [
  "packages/schema/src",
  "packages/clawhub/src",
  "packages/clawhub-admin/src",
  "src",
  "convex",
  "server",
];
const SKIPPED_DIRECTORIES = new Set(["node_modules", "dist", "_generated"]);

function sourceFiles(directory: string): string[] {
  let entries: Dirent[];
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return SKIPPED_DIRECTORIES.has(entry.name) ? [] : sourceFiles(path);
    if (!/\.(?:ts|tsx|mts)$/.test(entry.name) || /\.test\.(?:ts|tsx)$/.test(entry.name)) return [];
    return [path];
  });
}

// A value import (not `import type`) can create Types, which freezes arktype's config.
const ARKTYPE_VALUE_IMPORT = /^import\s+(?!type\s)[^;]*?\bfrom\s+["']arktype["']/m;
const CONFIG_IMPORT = /^import\s+["'](?:\.\/arkConfig\.js|clawhub-schema\/arkConfig)["'];?$/;

describe("arktype configuration", () => {
  it("is imported first by every module that imports a value from arktype", () => {
    const offenders: string[] = [];
    let checked = 0;
    for (const root of SOURCE_ROOTS) {
      for (const file of sourceFiles(join(repoRoot, root))) {
        const source = readFileSync(file, "utf8");
        if (!ARKTYPE_VALUE_IMPORT.test(source)) continue;
        checked += 1;
        const firstImport = source.split("\n").find((line) => line.startsWith("import "));
        if (!firstImport || !CONFIG_IMPORT.test(firstImport.trim())) {
          offenders.push(relative(repoRoot, file));
        }
      }
    }
    expect(checked).toBeGreaterThan(10);
    expect(offenders).toEqual([]);
  });

  it("keeps arktype 2's number semantics in this process", () => {
    // Infinity and -Infinity stay valid numbers; NaN stays invalid.
    expect(type("number")(Infinity)).toBe(Infinity);
    expect(type("number")(-Infinity)).toBe(-Infinity);
    expect(type({ n: "number >= 0" })({ n: Infinity })).toEqual({ n: Infinity });
    expect(type("number")(Number.NaN)).toBeInstanceOf(ArkErrors);
    expect(type("number.integer")(Infinity)).toBeInstanceOf(ArkErrors);
  });
});
