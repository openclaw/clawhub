import { gzipSync, gunzipSync, zipSync } from "fflate/browser";
import { describe, expect, it } from "vitest";
import {
  inspectPluginPortalArchive,
  MAX_PLUGIN_PORTAL_ARCHIVE_BYTES,
  MAX_PLUGIN_PORTAL_ENTRIES,
  packPluginPortalFolder,
  parsePluginPortalArchive,
  validatePluginPortalFolder,
} from "./pluginPortalArchive";

const text = (s: string) => Uint8Array.from(new TextEncoder().encode(s));
const decode = (b: Uint8Array) => new TextDecoder().decode(b);
const file = (path: string, s = path) => ({ path, bytes: text(s) });
const zip = (bytes: Uint8Array) => parsePluginPortalArchive(bytes, "zip");
const tgz = (bytes: Uint8Array) => parsePluginPortalArchive(bytes, "tgz");
const base64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const centralOffset = (z: Uint8Array) => view(z).getUint32(z.length - 6, true);
// Output of npm pack --ignore-scripts, including a UTF-8 filename with npm's PAX header.
const npmPack = base64(
  "H4sIAAAAAAAC/+2VQU7DMBBFvc4pLK9pMk5so1TKniVXGCVuG2jiyHGrCMSBOAcXQ6WUTUCwSCPRztt8aTbWSPP8OywfcW2T7pjxQ+9aNjEAYAD4d/MPdMpZpg1IaQwozkBKnWWcAZuBXR/QM4AJloTDkqf8JzyLFhsrlgJ9uan3dtF551biRuyt72vXiqWQMcQgXhhxgXx6n8Slq+yw6La7dd0mx5jqM/jNfxj5ryRo8n8W/8nrq+YehzuLlfVJiau31zgMYfI3Dv4r9bP/xoz6/xYMZwP5f3ZSwzsMm+LUA19XEMmcN6FubKHyXJpUA0Q57+snW6iIvLm0/j+f/X/ofzXyP5NA/T8HFQYkCwiCIK6Pd2OOTbwAFAAA",
);

// One regular file in a small ustar; mutate a single header field in rejection tests.
function tarHeader(path: string, type = "0", body = new Uint8Array(), size = body.length) {
  const block = new Uint8Array(512 + Math.ceil(body.length / 512) * 512);
  block.set(text(path));
  block.set(text(size.toString(8).padStart(11, "0")), 124);
  block.fill(32, 148, 156);
  block[156] = type.charCodeAt(0);
  block.set(text("ustar\x0000"), 257);
  const sum = block.subarray(0, 512).reduce((a, b) => a + b, 0);
  block.set(text(sum.toString(8).padStart(6, "0") + "\0 "), 148);
  block.set(body, 512);
  return block;
}
function concat(...parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((n, b) => n + b.length, 0));
  let p = 0;
  for (const b of parts) {
    out.set(b, p);
    p += b.length;
  }
  return out;
}
function tar(...headers: Uint8Array[]) {
  return gzipSync(concat(...headers, new Uint8Array(1024)));
}

describe("plugin portal archives", () => {
  it("preserves opaque file bytes, unselected host manifests, hidden and object-key names", () => {
    const entries = [
      file(".codex-plugin/plugin.json"),
      file(".cursor-plugin/plugin.json"),
      file(".claude-plugin/plugin.json"),
      file("openclaw.plugin.json"),
      file("hooks/postinstall.js"),
      file(".git/config"),
      file("__proto__"),
      file("empty", ""),
      { path: "bin/é", bytes: Uint8Array.of(0, 255) },
    ];
    const packed = packPluginPortalFolder(entries);
    expect(zip(packed)).toEqual(entries);
    expect(packPluginPortalFolder(entries)).toEqual(packed);
  });
  it("compresses a text-heavy plugin folder and retains its exact file bytes", () => {
    const entries = [
      file(".codex-plugin/plugin.json", "{}"),
      file("skills/guide/SKILL.md", "A repeatable instruction.\n".repeat(4096)),
    ];
    const packed = packPluginPortalFolder(entries);
    expect(packed.length).toBeLessThan(entries[1].bytes.length / 10);
    expect(zip(packed)).toEqual(entries);
  });
  it("strips exactly one shared, manifest-bearing wrapper and reports the original root", () => {
    const wrapped = zipSync({
      "plugin/": new Uint8Array(),
      "plugin/.cursor-plugin/plugin.json": text("{}"),
      "plugin/support": text("x"),
    });
    expect(inspectPluginPortalArchive(wrapped, "zip")).toEqual({
      wrapper: "plugin",
      entries: [file(".cursor-plugin/plugin.json", "{}"), file("support", "x")],
    });
    for (const inputs of [
      ["outer/inner/openclaw.plugin.json"],
      ["foo/bar"],
      ["foo/openclaw.plugin.json", "other/"],
      [".claude-plugin/plugin.json"],
    ]) {
      const z = zipSync(Object.fromEntries(inputs.map((p) => [p, new Uint8Array()])));
      expect(inspectPluginPortalArchive(z, "zip").wrapper).toBeUndefined();
      expect(zip(z).map((f) => f.path)).toEqual(inputs.filter((p) => !p.endsWith("/")));
    }
  });
  it("identifies a competing top-level package directory that would change the install root", () => {
    const raw = zipSync({ ".codex-plugin/plugin.json": text("{}"), "Package/": new Uint8Array() });
    expect(inspectPluginPortalArchive(raw, "zip")).toMatchObject({
      requiresNormalizedZip: true,
      entries: [file(".codex-plugin/plugin.json", "{}")],
    });
  });
  it("reads the macOS Archive Utility layout with Info-ZIP timestamp fields", () => {
    // Generated with ditto -c -k --sequesterRsrc --keepParent plugin finder.zip.
    const result = inspectPluginPortalArchive(
      base64(
        "UEsDBAoAAAAAAL19gV0AAAAAAAAAAAAAAAAHABAAcGx1Z2luL1VYDAA1XA9rNVwPa/UBAABQSwMEFAAIAAgAvX2BXQAAAAAAAAAAAAAAABAAEABwbHVnaW4vUkVBRE1FLm1kVVgMADVcD2s1XA9r9QEAAFNWcMvMS0ktUigoys9P4wIAUEsHCIC1gr0RAAAADwAAAFBLAwQKAAAAAAC9fYFdAAAAAAAAAAAAAAAAFQAQAHBsdWdpbi8uY29kZXgtcGx1Z2luL1VYDAA1XA9rNVwPa/UBAABQSwMEFAAIAAgAvX2BXQAAAAAAAAAAAAAAACAAEABwbHVnaW4vLmNvZGV4LXBsdWdpbi9wbHVnaW4uanNvblVYDAA1XA9rNVwPa/UBAACrVspLzE1VslJKy8xLSS3SLSjKz09T0lEqSy0qzszPA0oY6hnoGSjVAgBQSwcIqDUgfCoAAAApAAAAUEsBAhUDCgAAAAAAvX2BXQAAAAAAAAAAAAAAAAcADAAAAAAAAAAAQMBBAAAAAHBsdWdpbi9VWAgANVwPazVcD2tQSwECFQMUAAgACAC9fYFdgLWCvREAAAAPAAAAEAAMAAAAAAAAAABAgIE1AAAAcGx1Z2luL1JFQURNRS5tZFVYCAA1XA9rNVwPa1BLAQIVAwoAAAAAAL19gV0AAAAAAAAAAAAAAAAVAAwAAAAAAAAAAEDAQZQAAABwbHVnaW4vLmNvZGV4LXBsdWdpbi9VWAgANVwPazVcD2tQSwECFQMUAAgACAC9fYFdqDUgfCoAAAApAAAAIAAMAAAAAAAAAABAgIHXAAAAcGx1Z2luLy5jb2RleC1wbHVnaW4vcGx1Z2luLmpzb25VWAgANVwPazVcD2tQSwUGAAAAAAQABAA0AQAAXwEAAAAA",
      ),
      "zip",
    );
    expect(result.wrapper).toBe("plugin");
    expect(result.entries.map((e) => e.path).sort()).toEqual([
      ".codex-plugin/plugin.json",
      "README.md",
    ]);
  });
  it("accepts tar's current-directory marker without accepting path aliases", () => {
    expect(
      tgz(tar(tarHeader("./", "5"), tarHeader("./.codex-plugin/plugin.json", "0", text("{}")))),
    ).toEqual([file(".codex-plugin/plugin.json", "{}")]);
    expect(() => tgz(tar(tarHeader("./safe"), tarHeader("safe")))).toThrow(/colliding/);
  });
  it("reads a real npm-pack tarball with PAX filenames and unmodified data", () => {
    const { wrapper, entries } = inspectPluginPortalArchive(npmPack, "tgz");
    expect(wrapper).toBe("package");
    expect(Object.fromEntries(entries.map((e) => [e.path, decode(e.bytes)]))).toEqual({
      "package.json": '{"name":"archive-proof","version":"1.0.0"}',
      ".codex-plugin/plugin.json": "{}",
      "café.txt": "data",
    });
    expect(tgz(tar(tarHeader("root.txt", "0", text("data"))))).toEqual([file("root.txt", "data")]);
  });
  it.each([
    "../file",
    "/root",
    "c:/data",
    "a\\b",
    "dir//file",
    "a/./b",
    "com1.txt",
    "a\0b",
    "dir./f",
    "p/ leading",
    "aux",
    "CONIN$",
    "a/../b",
  ])("rejects unsafe path %j at every input", (path) => {
    expect(() => validatePluginPortalFolder([{ path, size: 0 }])).toThrow();
    expect(() => zip(zipSync({ [path]: text("x") }))).toThrow();
    expect(() => tgz(tar(tarHeader(path)))).toThrow();
  });
  it.each([
    ["File", "file"],
    ["e\u0301", "é"],
    ["one", "one/x"],
    ["one/x", "one"],
    ["one/x", "One/y"],
    ["same", "same"],
  ])("rejects ambiguous and colliding paths %s, %s", (a, b) => {
    expect(() => packPluginPortalFolder([file(a), file(b)])).toThrow(/colliding/);
    expect(() => tgz(tar(tarHeader(a), tarHeader(b)))).toThrow(/colliding/);
  });
  it("preflights folder sizes and counts without reading files", () => {
    const limit = 10 * 1024 * 1024;
    expect(() => validatePluginPortalFolder([{ path: "a", size: limit + 1 }])).toThrow(/10 MiB/);
    expect(() =>
      validatePluginPortalFolder(
        Array.from({ length: 6 }, (_, i) => ({ path: String(i), size: limit })),
      ),
    ).toThrow(/50 MiB/);
    expect(() =>
      validatePluginPortalFolder(
        Array.from({ length: MAX_PLUGIN_PORTAL_ENTRIES + 1 }, () => ({ path: "f", size: 0 })),
      ),
    ).toThrow(/entries/);
    expect(() => zip(new Uint8Array(MAX_PLUGIN_PORTAL_ARCHIVE_BYTES + 1))).toThrow(
      /encoded archive/,
    );
  });
  it("checks ZIP local/central agreement, CRC and data descriptors", () => {
    const z = packPluginPortalFolder([file("a", "value")]);
    for (const offset of [6, 30, 31, centralOffset(z) - 4, centralOffset(z) + 46]) {
      const altered = z.slice();
      altered[offset] ^= 1;
      expect(() => zip(altered)).toThrow();
    }
    expect(() => zip(z.slice(0, -1))).toThrow();
  });
  it("checks the expanded size, not just ZIP's declared sizes", () => {
    const z = zipSync({ file: new Uint8Array(128 * 1024) });
    view(z).setUint32(22, 100, true);
    view(z).setUint32(centralOffset(z) + 24, 100, true);
    expect(() => zip(z)).toThrow(/expanded data exceeds/);
  });
  it("rejects oversized ZIP metadata before inflating and rejects special entries/features", () => {
    const original = zipSync({ a: text("x") });
    const central = centralOffset(original);
    for (const [at, value] of [
      [24, 10 * 1024 * 1024 + 1],
      [38, 0xa000 << 16],
      [38, 0o104755 << 16],
      [38, 0x1000 << 16],
      [38, 0x400],
      [38, 0x8],
    ]) {
      const z = original.slice();
      view(z).setUint32(central + at, value, true);
      expect(() => zip(z)).toThrow();
    }
    for (const [at, value] of [
      [8, 1],
      [10, 99],
      [34, 1],
      [6, 45],
    ]) {
      const z = original.slice();
      view(z).setUint16(central + at, value, true);
      expect(() => zip(z)).toThrow();
    }
  });
  it("preflights the whole ZIP inventory before the first member is expanded", () => {
    const empty = new Uint8Array();
    const z = zipSync({ a: empty, b: empty, c: empty, d: empty, e: empty, f: empty });
    const dv = view(z);
    let central = centralOffset(z);
    for (let i = 0; i < 6; i++) {
      const local = dv.getUint32(central + 42, true);
      dv.setUint32(central + 24, 10 * 1024 * 1024, true);
      dv.setUint32(local + 22, 10 * 1024 * 1024, true);
      central += 47;
    }
    expect(() => zip(z)).toThrow(/50 MiB/);
    const tooMany = zipSync({ a: empty });
    const directoryEnd = tooMany.length - 22;
    view(tooMany).setUint16(directoryEnd + 8, MAX_PLUGIN_PORTAL_ENTRIES + 1, true);
    view(tooMany).setUint16(directoryEnd + 10, MAX_PLUGIN_PORTAL_ENTRIES + 1, true);
    expect(() => zip(tooMany)).toThrow(/entry count/);
  });
  it.each(["1", "2", "3", "4", "6", "g", "L", "K", "S"])(
    "rejects tar link, device, or unsupported metadata type %s",
    (type) => {
      expect(() => tgz(tar(tarHeader("file", type)))).toThrow();
    },
  );
  it("requires coherent tar framing and checksums, including the gzip footer", () => {
    const header = tarHeader("foo", "0", text("x"));
    const broken = header.slice();
    broken[3] ^= 1;
    expect(() => tgz(tar(broken))).toThrow(/checksum/);
    const padding = header.slice();
    padding[513] = 1;
    expect(() => tgz(tar(padding))).toThrow(/padding/);
    for (const payload of [
      header,
      concat(header, new Uint8Array(512)),
      concat(header, new Uint8Array(66 * 1024)),
      concat(header, new Uint8Array(1024), header),
    ])
      expect(() => tgz(gzipSync(payload))).toThrow();
    const checksum = tar(header);
    checksum[checksum.length - 8] ^= 1;
    expect(() => tgz(checksum)).toThrow(/checksum/);
    const wrongSize = npmPack.slice();
    view(wrongSize).setUint32(wrongSize.length - 4, 1024, true);
    expect(() => tgz(wrongSize)).toThrow();
    expect(() => tgz(concat(npmPack, npmPack))).toThrow();
    expect(() => tgz(gzipSync(gunzipSync(npmPack).slice(0, 511)))).toThrow();
  });
  it("does not apply conflicting PAX sizes, path escapes or link overrides", () => {
    for (const line of [
      "10 size=1\n",
      "19 path=../outside\n",
      "14 linkpath=x\n",
      "10 size=0\n10 size=0\n",
    ]) {
      const z = tar(tarHeader("PaxHeader/x", "x", text(line)), tarHeader("valid"));
      expect(() => tgz(z)).toThrow();
    }
  });
});
