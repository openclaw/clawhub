/* @vitest-environment node */

import { Zip, ZipDeflate, unzipSync } from "fflate";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildDeterministicPackageZip,
  buildLegacyPackageScanZip,
  buildDeterministicZip,
  buildDeterministicZipStream,
  buildMergedExportZipStream,
  buildSkillMeta,
  type AsyncZipEntry,
  type SkillZipMeta,
  validateExportArchivePath,
} from "./skillZip";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

// Let settled stream operations finish without a wall-clock timing assumption.
const drainStreamTasks = () => new Promise<void>((resolve) => setImmediate(resolve));

afterEach(() => vi.restoreAllMocks());

describe("skillZip", () => {
  describe.each([
    { name: "skill", build: (entries: AsyncZipEntry[]) => buildDeterministicZipStream(entries) },
    {
      name: "export",
      build: (entries: AsyncZipEntry[]) => buildMergedExportZipStream(entries, []),
    },
  ])("$name stream ownership", ({ build, name }) => {
    it("cancels a late source with the original reason without adding it to the ZIP", async () => {
      const opened = deferred<void>();
      const sourceReady = deferred<ReadableStream<Uint8Array> | null>();
      const cancel = vi.fn();
      const source = new ReadableStream<Uint8Array>({ cancel });
      const nextOpen = vi.fn(async () => null);
      const add = vi.spyOn(Zip.prototype, "add");
      const reader = build([
        {
          path: "a.txt",
          openStream: () => {
            opened.resolve();
            return sourceReady.promise;
          },
        },
        { path: "b.txt", openStream: nextOpen },
      ]).getReader();
      const read = reader.read();
      await opened.promise;
      const reason = new Error("consumer stopped");
      // This must settle while sourceReady is still unresolved.
      await reader.cancel(reason);
      await expect(read).resolves.toEqual({ done: true, value: undefined });
      sourceReady.resolve(source);
      await drainStreamTasks();
      expect(cancel).toHaveBeenCalledExactlyOnceWith(reason);
      expect(source.locked).toBe(false);
      expect(add).not.toHaveBeenCalled();
      expect(nextOpen).not.toHaveBeenCalled();
    });

    it("does not open the next entry when a canceled pending source resolves null", async () => {
      const opened = deferred<void>();
      const sourceReady = deferred<ReadableStream<Uint8Array> | null>();
      const nextOpen = vi.fn(async () => null);
      const reader = build([
        {
          path: "a.txt",
          openStream: () => {
            opened.resolve();
            return sourceReady.promise;
          },
        },
        { path: "b.txt", openStream: nextOpen },
      ]).getReader();
      const read = reader.read();
      await opened.promise;
      await reader.cancel("stop");
      sourceReady.resolve(null);
      await read;
      await drainStreamTasks();
      expect(nextOpen).not.toHaveBeenCalled();
    });

    it("releases a pending reader without compressing after cancellation", async () => {
      const reading = deferred<void>();
      const pending = deferred<void>();
      const cancel = vi.fn();
      const source = new ReadableStream<Uint8Array>(
        {
          pull() {
            reading.resolve();
            return pending.promise;
          },
          cancel,
        },
        { highWaterMark: 0 },
      );
      const push = vi.spyOn(ZipDeflate.prototype, "push");
      const reader = build([{ path: "a.txt", openStream: async () => source }]).getReader();
      const read = reader.read();
      await reading.promise;
      await reader.cancel("stop");
      pending.resolve();
      await read;
      await drainStreamTasks();
      expect(cancel).toHaveBeenCalledExactlyOnceWith("stop");
      expect(source.locked).toBe(false);
      expect(push).not.toHaveBeenCalled();
    });

    it.each(["add", "push"] as const)(
      "preserves a %s error when source cleanup rejects",
      async (stage) => {
        const primary = new Error(`ZIP ${stage} failed`);
        const cancel = vi.fn(async () => {
          throw new Error("source cleanup failed");
        });
        const source = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array(64 * 1024));
          },
          cancel,
        });
        if (stage === "add")
          vi.spyOn(Zip.prototype, "add").mockImplementation(() => {
            throw primary;
          });
        else
          vi.spyOn(ZipDeflate.prototype, "push").mockImplementation(() => {
            throw primary;
          });
        const reader = build([{ path: "a.txt", openStream: async () => source }]).getReader();
        await expect(reader.read()).rejects.toBe(primary);
        await drainStreamTasks();
        expect(cancel).toHaveBeenCalledExactlyOnceWith(primary);
        expect(source.locked).toBe(false);
      },
    );

    it("keeps null omission, entry order, chunk boundaries and completed source release", async () => {
      const sizes = [0, 1, 65535, 65536, 65537, 131089];
      const files = sizes.map((size, i) => ({
        path: `file-${i}.bin`,
        bytes: Uint8Array.from({ length: size }, (_, offset) => offset % 251),
      }));
      const sources: ReadableStream<Uint8Array>[] = [];
      const cancel = vi.fn();
      const entries = [...files.slice(3), ...files.slice(0, 3)].map(({ path, bytes }) => ({
        path,
        openStream: async () => {
          const source = new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new Uint8Array(0));
              for (let offset = 0; offset < bytes.length; offset += 17003) {
                controller.enqueue(bytes.subarray(offset, offset + 17003));
              }
              controller.close();
            },
            cancel,
          });
          sources.push(source);
          return source;
        },
      }));
      const result = unzipSync(
        new Uint8Array(
          await new Response(
            build([{ path: "absent.txt", openStream: async () => null }, ...entries]),
          ).arrayBuffer(),
        ),
      );
      expect(Object.keys(result)).toEqual([
        ...files.map(({ path }) => path),
        ...(name === "export" ? ["_manifest.json"] : []),
      ]);
      for (const file of files) expect(result[file.path]).toEqual(file.bytes);
      expect(sources.every((source) => !source.locked)).toBe(true);
      expect(cancel).not.toHaveBeenCalled();
      if (name === "export") expect(new TextDecoder().decode(result["_manifest.json"])).toBe("[]");
    });
  });

  describe("validateExportArchivePath", () => {
    it("bounds the signed UTF-8 JSON representation instead of JavaScript characters", () => {
      const prefix = "alice/demo/";
      const asciiPath = `${prefix}${"a".repeat(900 - prefix.length)}`;
      const multibytePath = `${prefix}${"界".repeat(400)}`;

      expect(validateExportArchivePath(asciiPath)).toBe(true);
      expect(validateExportArchivePath(multibytePath)).toBe(false);
    });
  });

  describe("buildSkillMeta", () => {
    it("returns metadata object with all fields", () => {
      const meta: SkillZipMeta = {
        ownerId: "user123",
        slug: "my-skill",
        version: "1.0.0",
        publishedAt: 1700000000000,
      };
      const result = buildSkillMeta(meta);
      expect(result).toEqual({
        ownerId: "user123",
        slug: "my-skill",
        version: "1.0.0",
        publishedAt: 1700000000000,
      });
    });
  });

  describe("buildDeterministicZip", () => {
    it("creates a zip with provided entries", () => {
      const entries = [
        { path: "SKILL.md", bytes: new TextEncoder().encode("# My Skill") },
        { path: "README.txt", bytes: new TextEncoder().encode("Hello") },
      ];
      const zip = buildDeterministicZip(entries);
      const unzipped = unzipSync(zip);

      expect(Object.keys(unzipped).sort()).toEqual(["README.txt", "SKILL.md"]);
      expect(new TextDecoder().decode(unzipped["SKILL.md"])).toBe("# My Skill");
      expect(new TextDecoder().decode(unzipped["README.txt"])).toBe("Hello");
    });

    it("sorts entries alphabetically for deterministic output", () => {
      const entries1 = [
        { path: "b.txt", bytes: new TextEncoder().encode("B") },
        { path: "a.txt", bytes: new TextEncoder().encode("A") },
      ];
      const entries2 = [
        { path: "a.txt", bytes: new TextEncoder().encode("A") },
        { path: "b.txt", bytes: new TextEncoder().encode("B") },
      ];

      const zip1 = buildDeterministicZip(entries1);
      const zip2 = buildDeterministicZip(entries2);

      // Both should produce identical zips regardless of input order
      expect(Array.from(zip1)).toEqual(Array.from(zip2));
    });

    it("includes _meta.json when meta is provided", () => {
      const entries = [{ path: "SKILL.md", bytes: new TextEncoder().encode("# Hello") }];
      const meta: SkillZipMeta = {
        ownerId: "user456",
        slug: "test-skill",
        version: "2.0.0",
        publishedAt: 1700000000000,
      };

      const zip = buildDeterministicZip(entries, meta);
      const unzipped = unzipSync(zip);

      expect(Object.keys(unzipped).sort()).toEqual(["SKILL.md", "_meta.json"]);
      const metaContent = JSON.parse(new TextDecoder().decode(unzipped["_meta.json"]));
      expect(metaContent).toEqual({
        ownerId: "user456",
        slug: "test-skill",
        version: "2.0.0",
        publishedAt: 1700000000000,
      });
    });

    it("does not include _meta.json when meta is undefined", () => {
      const entries = [{ path: "SKILL.md", bytes: new TextEncoder().encode("# Hello") }];
      const zip = buildDeterministicZip(entries);
      const unzipped = unzipSync(zip);

      expect(Object.keys(unzipped)).toEqual(["SKILL.md"]);
    });

    it("produces deterministic output for same inputs", () => {
      const entries = [
        { path: "file1.md", bytes: new TextEncoder().encode("content1") },
        { path: "file2.md", bytes: new TextEncoder().encode("content2") },
      ];
      const meta: SkillZipMeta = {
        ownerId: "owner",
        slug: "slug",
        version: "1.0.0",
        publishedAt: 1700000000000,
      };

      const zip1 = buildDeterministicZip(entries, meta);
      const zip2 = buildDeterministicZip(entries, meta);

      // Should be byte-for-byte identical
      expect(Array.from(zip1)).toEqual(Array.from(zip2));
    });

    it("handles empty entries array", () => {
      const zip = buildDeterministicZip([]);
      const unzipped = unzipSync(zip);

      expect(Object.keys(unzipped)).toEqual([]);
    });

    it("handles empty entries array with meta", () => {
      const meta: SkillZipMeta = {
        ownerId: "owner",
        slug: "slug",
        version: "1.0.0",
        publishedAt: 1700000000000,
      };
      const zip = buildDeterministicZip([], meta);
      const unzipped = unzipSync(zip);

      expect(Object.keys(unzipped)).toEqual(["_meta.json"]);
    });

    it("handles nested paths", () => {
      const entries = [
        { path: "docs/readme.md", bytes: new TextEncoder().encode("docs") },
        { path: "src/index.ts", bytes: new TextEncoder().encode("code") },
        { path: "SKILL.md", bytes: new TextEncoder().encode("skill") },
      ];

      const zip = buildDeterministicZip(entries);
      const unzipped = unzipSync(zip);

      expect(Object.keys(unzipped).sort()).toEqual(["SKILL.md", "docs/readme.md", "src/index.ts"]);
    });
  });

  describe("generated skill metadata collisions", () => {
    it.each([
      { kind: "buffered", path: "_meta.json" },
      { kind: "streamed", path: "_meta.json" },
      { kind: "buffered", path: "_meta.json/permissions.json" },
      { kind: "streamed", path: "_meta.json/permissions.json" },
    ])("preserves the original $path in a $kind archive", async ({ kind, path }) => {
      const originalMetadata = new TextEncoder().encode(
        '{\r\n  "publisher": "original",\r\n  "permissions": ["network"]\r\n}\r\n',
      );
      const entries = [
        { path: "SKILL.md", bytes: new TextEncoder().encode("# Original skill") },
        { path, bytes: originalMetadata },
      ];
      const meta: SkillZipMeta = {
        ownerId: "user456",
        slug: "test-skill",
        version: "2.0.0",
        publishedAt: 1700000000000,
      };
      const zip =
        kind === "buffered"
          ? buildDeterministicZip(entries, meta)
          : new Uint8Array(
              await new Response(
                buildDeterministicZipStream(
                  entries.map((entry) => ({
                    path: entry.path,
                    openStream: async () => new Blob([entry.bytes]).stream(),
                  })),
                  meta,
                ),
              ).arrayBuffer(),
            );
      const unzipped = unzipSync(zip);

      expect(Object.keys(unzipped).sort()).toEqual(entries.map((entry) => entry.path).sort());
      for (const entry of entries) expect(unzipped[entry.path]).toEqual(entry.bytes);
    });
  });

  describe("buildDeterministicPackageZip", () => {
    it("wraps package files under a package/ root", () => {
      const zip = buildDeterministicPackageZip([
        { path: "package.json", bytes: new TextEncoder().encode("{}") },
        { path: "dist/index.js", bytes: new TextEncoder().encode("export default {}") },
      ]);
      const unzipped = unzipSync(zip);

      expect(Object.keys(unzipped).sort()).toEqual([
        "package/dist/index.js",
        "package/package.json",
      ]);
      expect(unzipped["_meta.json"]).toBeUndefined();
    });

    it("rejects file/ancestor collisions before creating the legacy ZIP", () => {
      expect(() =>
        buildDeterministicPackageZip([
          { path: "workspace", bytes: new TextEncoder().encode("file") },
          { path: "workspace/SOUL.md", bytes: new TextEncoder().encode("child") },
        ]),
      ).toThrow("file/ancestor path collision");
    });

    it("rejects Unicode-folded hierarchy collisions before creating the legacy ZIP", () => {
      expect(() =>
        buildDeterministicPackageZip([
          { path: "Straße", bytes: new TextEncoder().encode("file") },
          { path: "STRASSE/child", bytes: new TextEncoder().encode("child") },
        ]),
      ).toThrow("file/ancestor path collision");
    });

    it("rejects unsafe package paths before creating the legacy ZIP", () => {
      expect(() =>
        buildDeterministicPackageZip([
          { path: "workspace/a\u0085.md", bytes: new TextEncoder().encode("unsafe") },
        ]),
      ).toThrow("unsafe package path");
    });
  });

  describe("buildLegacyPackageScanZip", () => {
    it("keeps historical Linux-safe names that modern package publication rejects", () => {
      const zip = buildLegacyPackageScanZip([
        { path: "s2-os-core:requirements.txt", bytes: new TextEncoder().encode("legacy") },
        {
          path: "docs/Standard\u00e2\u0080\u0094_Unit.md",
          bytes: new TextEncoder().encode("legacy"),
        },
      ]);

      expect(Object.keys(unzipSync(zip)).sort()).toEqual([
        "package/docs/Standard\u00e2\u0080\u0094_Unit.md",
        "package/s2-os-core:requirements.txt",
      ]);
    });

    it.each(["../escape", "dir/../escape", "/absolute", "dir\\escape", "dir//escape"])(
      "still rejects archive traversal path %s",
      (path) => {
        expect(() =>
          buildLegacyPackageScanZip([{ path, bytes: new TextEncoder().encode("unsafe") }]),
        ).toThrow("unsafe legacy scan path");
      },
    );
  });
});
