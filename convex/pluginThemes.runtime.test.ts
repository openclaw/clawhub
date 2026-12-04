/// <reference types="vite/client" />
/* @vitest-environment edge-runtime */
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { describe, expect, it, vi } from "vitest";

vi.mock("./lib/verifiedClientIp", () => ({
  getVerifiedClientIp: async () => "203.0.113.1",
}));
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { sha256Hex } from "./lib/hash";
import { upsertPackageSearchDigest } from "./lib/packageSearchDigest";
import { extractPackageDigestFields } from "./lib/packageSearchDigestProjection";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const backgroundPng = new Uint8Array(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  ),
);
const backgroundSha = await sha256Hex(backgroundPng);
const notImage = new TextEncoder().encode("not an image");
const description = "Carbon-black panels and sage-green signals.";
const darkTheme = JSON.stringify({
  name: "Artemis Canopy",
  description,
  dark: Object.fromEntries(
    [
      "background",
      "foreground",
      "card",
      "card-foreground",
      "popover",
      "popover-foreground",
      "primary",
      "primary-foreground",
      "secondary",
      "secondary-foreground",
      "muted",
      "muted-foreground",
      "accent",
      "accent-foreground",
      "destructive",
      "destructive-foreground",
      "border",
      "input",
      "ring",
    ].map((key) => [key, key === "primary" ? "#e6c178" : "#061009"]),
  ),
});
// pluginManifestSummary exactly as current main stores it: no themes field.
const mainShapeSummary = {
  schemaVersion: 1 as const,
  categories: ["other"],
  configFields: [],
  mcpServers: [],
  bundledSkills: [],
};

// Rows in the shape current main writes, before this change: no summary themes, no themePreview.
async function mainShapeFixture() {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiterV2");
  await t.run(async (ctx) => {
    const ownerUserId = await ctx.db.insert("users", { handle: "maintainer" });
    const ownerPublisherId = await ctx.db.insert("publishers", {
      kind: "user",
      handle: "maintainer",
      displayName: "Maintainer",
      createdAt: 1,
      updatedAt: 1,
    });
    const insert = async (
      name: string,
      manifest: Record<string, unknown>,
      files: Array<{ path: string; size: number; sha256: string; storageId: Id<"_storage"> }>,
    ) => {
      const packageId = await ctx.db.insert("packages", {
        name,
        normalizedName: name,
        displayName: name,
        summary: `${name} summary`,
        ownerUserId,
        ownerPublisherId,
        family: "code-plugin",
        channel: "community",
        isOfficial: false,
        scanStatus: "clean",
        categories: ["other"],
        stats: { downloads: 1, installs: 0, stars: 0, versions: 1 },
        tags: {},
        createdAt: 1,
        updatedAt: 1,
      });
      const releaseId = await ctx.db.insert("packageReleases", {
        packageId,
        version: "1.0.0",
        publicationStatus: "published",
        changelog: "Initial release",
        distTags: ["latest"],
        files,
        integritySha256: "b".repeat(64),
        createdAt: 1,
        createdBy: ownerUserId,
        extractedPluginManifest: manifest,
        pluginManifestSummary: mainShapeSummary,
      });
      await ctx.db.patch(packageId, {
        latestReleaseId: releaseId,
        latestVersionSummary: { version: "1.0.0", createdAt: 1, changelog: "Initial release" },
        tags: { latest: releaseId },
      });
      await upsertPackageSearchDigest(ctx, {
        ...extractPackageDigestFields((await ctx.db.get(packageId))!),
        ownerHandle: "maintainer",
        ownerKind: "user",
      });
    };
    const storageId = await ctx.storage.store(new Blob([darkTheme]));
    const backgroundId = await ctx.storage.store(new Blob([backgroundPng]));
    const notImageId = await ctx.storage.store(new Blob([notImage]));
    await insert("ordinary-plugin", { id: "ordinary-plugin" }, []);
    await insert(
      "canopy-theme",
      {
        id: "canopy-theme",
        themes: [
          {
            id: "canopy-dark",
            name: "Artemis Canopy",
            description,
            source: "themes/canopy-dark.json",
            // Valid dark image, and a light "image" that isn't one: only the latter drops.
            backgrounds: { dark: "assets/dark.png", light: "assets/light.webp" },
          },
        ],
      },
      [
        {
          path: "themes/canopy-dark.json",
          size: darkTheme.length,
          sha256: "d".repeat(64),
          storageId,
        },
        {
          path: "assets/dark.png",
          size: backgroundPng.byteLength,
          sha256: backgroundSha,
          storageId: backgroundId,
        },
        {
          path: "assets/light.webp",
          size: notImage.byteLength,
          sha256: await sha256Hex(notImage),
          storageId: notImageId,
        },
      ],
    );
  });
  return t;
}

async function snapshot(t: Awaited<ReturnType<typeof mainShapeFixture>>) {
  return await t.run(async (ctx) => {
    const packages = await ctx.db.query("packages").collect();
    const releases = await ctx.db.query("packageReleases").collect();
    return Object.fromEntries(
      packages.map((pkg) => [
        pkg.name,
        {
          latestVersionSummary: pkg.latestVersionSummary,
          pluginManifestSummary: releases.find((release) => release.packageId === pkg._id)
            ?.pluginManifestSummary,
        },
      ]),
    );
  });
}

async function catalogItems(t: Awaited<ReturnType<typeof mainShapeFixture>>) {
  const list = await (await t.fetch("/api/v1/plugins")).json();
  const search = await (await t.fetch("/api/v1/plugins/search?q=canopy")).json();
  return {
    list: Object.fromEntries(list.items.map((item: { name: string }) => [item.name, item])),
    search: search.results.map((entry: { package: unknown }) => entry.package),
  };
}

describe("existing-data compatibility for theme previews", () => {
  it("refreshes existing theme categories through the reviewed path and exposes the real Themes filter", async () => {
    const t = await mainShapeFixture();
    vi.stubEnv("OPENAI_API_KEY", "");
    try {
      const categoriesResponse = await t.fetch("/api/v1/plugins/categories");
      expect(categoriesResponse.status).toBe(200);
      expect((await categoriesResponse.json()).categories).toContainEqual(
        expect.objectContaining({ slug: "themes", label: "Themes", icon: "paintbrush" }),
      );
      const listThemes = async () => {
        const response = await t.fetch("/api/v1/plugins?category=themes&sort=updated");
        expect(response.status).toBe(200);
        return (await response.json()).items;
      };
      expect(await listThemes()).toEqual([]);
      const args = { runId: "themes-category", packageNames: ["canopy-theme"] };
      expect(await t.action(internal.pluginCategoryRefresh.preview, args)).toMatchObject({
        previewed: 1,
        failed: 0,
      });
      // Preview is read-only with respect to release/package categories.
      expect(await listThemes()).toEqual([]);
      const rows = await t.query(internal.pluginCategoryRefresh.list, {
        runId: args.runId,
        paginationOpts: { cursor: null, numItems: 10 },
      });
      const row = rows.page[0]!;
      expect(row).toMatchObject({ categories: ["themes"], classification: { source: "manifest" } });
      expect(
        await t.mutation(internal.pluginCategoryRefresh.accept, {
          ids: [row._id],
          confirm: "apply-plugin-category-refresh",
        }),
      ).toEqual({ accepted: 1 });
      expect(
        await t.mutation(internal.pluginCategoryRefresh.applyAccepted, { id: row._id }),
      ).toEqual({ applied: true });
      // Trigger-maintained digests support filtering, not merely a UI label.
      const items = await listThemes();
      expect(items.map((item: { name: string }) => item.name)).toEqual(["canopy-theme"]);
      expect(items[0].categories).toEqual(["themes"]);
      const search = await t.fetch("/api/v1/plugins/search?q=canopy&category=themes");
      expect(search.status).toBe(200);
      expect(
        (await search.json()).results.map(
          (entry: { package: { name: string } }) => entry.package.name,
        ),
      ).toEqual(["canopy-theme"]);
      const detail = await t.fetch("/api/v1/packages/canopy-theme/detail?version=1.0.0");
      expect((await detail.json()).version.pluginManifestSummary.categories).toEqual(["themes"]);
      const ordinary = await t.fetch("/api/v1/packages/ordinary-plugin/detail?version=1.0.0");
      expect((await ordinary.json()).version.pluginManifestSummary.categories).toEqual(["other"]);
      expect(await t.action(internal.pluginCategoryRefresh.preview, args)).toMatchObject({
        previewed: 0,
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("reads current-main rows unchanged, then backfills only the theme plugin", async () => {
    const t = await mainShapeFixture();
    const before = await snapshot(t);

    // (a) Old rows load through the public catalog, search, and detail paths unchanged.
    const catalog = await catalogItems(t);
    expect(Object.keys(catalog.list).sort()).toEqual(["canopy-theme", "ordinary-plugin"]);
    for (const item of [...Object.values(catalog.list), ...catalog.search]) {
      expect(item).not.toHaveProperty("themePreview");
    }
    expect(catalog.search.map((item: { name: string }) => item.name)).toContain("canopy-theme");
    for (const name of ["ordinary-plugin", "canopy-theme"]) {
      const response = await t.fetch(`/api/v1/packages/${name}/detail?version=1.0.0`);
      expect(response.status).toBe(200);
      expect((await response.json()).version.pluginManifestSummary).toEqual(mainShapeSummary);
    }

    // (b) Dry run reports only the theme plugin and writes nothing.
    const args = { family: "code-plugin" as const };
    expect(
      await t.action(internal.migrations.runPluginManifestSummaryBackfillPage, args),
    ).toMatchObject({
      eligibleReleases: 2,
      changedReleases: 1,
      unchangedReleases: 1,
      patchedReleases: 0,
    });
    expect(await snapshot(t)).toEqual(before);
    expect(await t.run(async (ctx) => ctx.db.query("skillPresentationAssets").collect())).toEqual(
      [],
    );

    const apply = { ...args, dryRun: false, confirm: "backfill-plugin-manifest-summaries" };
    expect(
      await t.action(internal.migrations.runPluginManifestSummaryBackfillPage, apply),
    ).toMatchObject({ changedReleases: 1, patchedReleases: 1 });
    const after = await snapshot(t);
    expect(after["ordinary-plugin"]).toEqual(before["ordinary-plugin"]);
    expect(after["canopy-theme"]?.pluginManifestSummary).toEqual({
      ...mainShapeSummary,
      themes: [
        expect.objectContaining({
          id: "canopy-dark",
          dark: expect.any(Object),
          backgrounds: { dark: `/api/v1/skill-icons/${backgroundSha}` },
        }),
      ],
    });
    const image = await t.fetch(`/api/v1/skill-icons/${backgroundSha}`);
    expect(image.status).toBe(200);
    expect(image.headers.get("content-type")).toBe("image/png");
    expect(after["canopy-theme"]?.latestVersionSummary).toEqual({
      ...before["canopy-theme"]?.latestVersionSummary,
      themePreview: expect.objectContaining({ id: "canopy-dark", name: "Artemis Canopy" }),
      themeChips: [expect.objectContaining({ id: "canopy-dark" })],
    });
    const upgraded = await catalogItems(t);
    expect(upgraded.list["canopy-theme"].themePreview.dark.primary).toBe("#e6c178");
    // The pack card previews the first theme with its background and lists one chip per theme.
    expect(upgraded.list["canopy-theme"].themePreview.backgrounds).toEqual({
      dark: `/api/v1/skill-icons/${backgroundSha}`,
    });
    expect(upgraded.list["canopy-theme"].themeChips).toEqual([
      expect.objectContaining({
        id: "canopy-dark",
        dark: expect.objectContaining({ primary: "#e6c178" }),
      }),
    ]);
    expect(upgraded.list["ordinary-plugin"]).toEqual(catalog.list["ordinary-plugin"]);

    // Re-running is a no-op.
    expect(
      await t.action(internal.migrations.runPluginManifestSummaryBackfillPage, apply),
    ).toMatchObject({ changedReleases: 0, unchangedReleases: 2, patchedReleases: 0 });
    expect(await snapshot(t)).toEqual(after);
  });
});
