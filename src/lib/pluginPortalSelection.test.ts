/* @vitest-environment node */
import { createHash } from "node:crypto";
import { strToU8, unzipSync, zipSync } from "fflate";
import { expect, it, vi } from "vitest";
import {
  MAX_PLUGIN_PORTAL_ARCHIVE_BYTES,
  MAX_PLUGIN_PORTAL_ENTRIES,
} from "../../convex/lib/pluginPortalArchive";
import { npmPackFixture } from "../../packages/clawhub/test/npmPack";
import { preparePluginPortalSelection } from "./pluginPortalSelection";

const marker = ".claude-plugin/plugin.json";
const metadata = '{"name":"fixture","version":"1.1.0"}';
function fixtureZip(files: Record<string, string>) {
  return new File(
    [
      Uint8Array.from(
        zipSync(
          Object.fromEntries(Object.entries(files).map(([path, text]) => [path, strToU8(text)])),
        ),
      ),
    ],
    "plugin.zip",
  );
}

it.each(["plugin.tgz", "plugin.tar.gz"])(
  "keeps the exact bytes of %s without requiring an npm envelope",
  async (filename) => {
    const input = new File(
      [Uint8Array.from(npmPackFixture({ ["wrapped/" + marker]: metadata }))],
      filename,
    );
    const selection = await preparePluginPortalSelection([input], "archive");
    expect(selection.archive).toBe(input);
    expect(selection.sha256).toBe(
      createHash("sha256")
        .update(new Uint8Array(await input.arrayBuffer()))
        .digest("hex"),
    );
    expect(selection.format).toBe("tgz");
    expect(selection.entries.map((e) => e.path)).toEqual([marker]);
    expect(selection.repackDownload).toBe(true);
    expect(selection.prefill.version).toBe("1.1.0");
  },
);

it("keeps npm-pack and ordinary wrapped ZIPs, but warns if a ZIP has a competing install root", async () => {
  const npmPack = new File(
    [
      Uint8Array.from(
        npmPackFixture({ ["package/" + marker]: metadata, "package/package.json": metadata }),
      ),
    ],
    "fixture.tgz",
  );
  expect((await preparePluginPortalSelection([npmPack], "archive")).repackDownload).toBe(false);
  expect(
    (
      await preparePluginPortalSelection(
        [fixtureZip({ ["wrapped/" + marker]: metadata })],
        "archive",
      )
    ).repackDownload,
  ).toBe(false);
  expect(
    (
      await preparePluginPortalSelection(
        [fixtureZip({ [marker]: metadata, "package/doc.txt": "companion" })],
        "archive",
      )
    ).repackDownload,
  ).toBe(true);
});

it.each([
  { [marker]: metadata, ".clawhubignore": "private.txt", "private.txt": "private" },
  { [marker]: metadata, ".git/config": "private" },
  { ["__MACOSX/" + marker]: metadata },
])("does not silently upload ignored content in an archive", async (files) => {
  const file = fixtureZip(files as Record<string, string>);
  await expect(preparePluginPortalSelection([file], "archive")).rejects.toThrow(
    /ignored or local files/,
  );
});

it("packs a nested archive in a folder as a regular unchanged file", async () => {
  const asset = new Uint8Array([1, 2, 3]);
  const folder = [
    new File([metadata], "folder/" + marker),
    new File([asset], "folder/examples/nested.zip"),
  ];
  const selection = await preparePluginPortalSelection(folder, "folder");
  expect(selection.entries.map((e) => e.path)).toEqual([marker, "examples/nested.zip"]);
  const packed = unzipSync(new Uint8Array(await selection.archive.arrayBuffer()));
  expect(packed["examples/nested.zip"]).toEqual(asset);
});

it("rejects count, size and colliding paths before reading folder file bytes", async () => {
  const one = new File([metadata], "folder/" + marker);
  const read = vi.spyOn(one, "arrayBuffer");
  for (const files of [
    Array.from({ length: MAX_PLUGIN_PORTAL_ENTRIES + 1 }, () => one),
    [one, one],
  ]) {
    await expect(preparePluginPortalSelection(files, "folder")).rejects.toThrow();
  }
  Object.defineProperty(one, "size", { value: 10 * 1024 * 1024 + 1 });
  await expect(preparePluginPortalSelection([one], "folder")).rejects.toThrow(/10 MiB/);
  expect(read).not.toHaveBeenCalled();
});

it("rejects unsupported, mixed, and oversized archive selections before reading", async () => {
  const file = fixtureZip({ [marker]: metadata });
  const read = vi.spyOn(file, "arrayBuffer");
  await expect(preparePluginPortalSelection([new File([], "raw.json")], "archive")).rejects.toThrow(
    /one .zip/,
  );
  await expect(preparePluginPortalSelection([file, file], "archive")).rejects.toThrow(/one .zip/);
  Object.defineProperty(file, "size", { value: MAX_PLUGIN_PORTAL_ARCHIVE_BYTES + 1 });
  await expect(preparePluginPortalSelection([file], "archive")).rejects.toThrow(/no larger than/);
  expect(read).not.toHaveBeenCalled();
});
