import { PLUGIN_BUNDLE_MANIFESTS } from "clawhub-schema/pluginInput";
import { isSafeTemplatePackagePath, portablePathKey } from "clawhub-schema/templatePaths";
import { Gunzip, Zip, ZipDeflate } from "fflate/browser";
import {
  MAX_CLAWPACK_BYTES,
  MAX_PUBLISH_FILE_BYTES,
  MAX_PUBLISH_TOTAL_BYTES,
} from "./publishLimits";

type PluginPortalEntry = { path: string; bytes: Uint8Array };
// The release inventory is a Convex array (maximum 8,192 items). Bound all
// records, including empty directories, so metadata cannot evade the byte gates.
export const MAX_PLUGIN_PORTAL_ENTRIES = 8192;
export const MAX_PLUGIN_PORTAL_ARCHIVE_BYTES = MAX_CLAWPACK_BYTES;
// Same ceiling as ClawPack: tar headers and block padding need headroom above 50 MiB.
const MAX_TAR_BYTES = 64 * 1024 * 1024;
const entryLimit = `maximum ${MAX_PLUGIN_PORTAL_ENTRIES} entries including directories and tar metadata`;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const markers = new Set<string>([
  "openclaw.plugin.json",
  ...PLUGIN_BUNDLE_MANIFESTS.map((m) => m.path),
]);

function check(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new Error(`Invalid plugin archive: ${reason}`);
}
function allZero(bytes: Uint8Array) {
  return bytes.every((b) => b === 0);
}
function u16(b: Uint8Array, p: number) {
  return b[p] | (b[p + 1] << 8);
}
function u32(b: Uint8Array, p: number) {
  return (u16(b, p) + u16(b, p + 2) * 65536) >>> 0;
}
const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let k = 0; k < 8; k++) i = (i >>> 1) ^ (i & 1 ? 0xedb88320 : 0);
  return i;
});
function crc32(bytes: Uint8Array) {
  let crc = -1;
  for (let i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
  return ~crc >>> 0;
}

// Apply one portable namespace to files, directories and implied ancestors. Never
// repair a name: on a case-insensitive filesystem, A/x and a/y share a directory.
class Inventory {
  private names = new Map<string, { path: string; dir: boolean; explicit: boolean }>();
  private count = 0;
  private total = 0;
  private roots = new Set<string>();
  add(path: string, size: number, dir = false) {
    check(++this.count <= MAX_PLUGIN_PORTAL_ENTRIES, entryLimit);
    check(
      path.length <= 512 &&
        isSafeTemplatePackagePath(path) &&
        !/[\p{Cs}\p{Cf}]/u.test(path) &&
        encoder.encode(path).length <= 512,
      "unsafe path",
    );
    const parts = path.split("/");
    check(parts.length <= 32, "path too deep (maximum 32 components)");
    check(
      parts.every(
        (part) =>
          part === part.trim() && !/^(?:conin\$|conout\$|(?:com|lpt)[¹²³])(?:\.|$)/i.test(part),
      ),
      "unsafe path segment",
    );
    this.roots.add(parts[0]);
    check(
      Number.isSafeInteger(size) && size >= 0 && size <= MAX_PUBLISH_FILE_BYTES,
      "file exceeds 10 MiB limit",
    );
    check(!dir || size === 0, "directory has file contents");
    this.total += size;
    check(this.total <= MAX_PUBLISH_TOTAL_BYTES, "package exceeds 50 MiB limit");
    let prefix = "";
    for (const [i, part] of parts.entries()) {
      prefix = prefix ? prefix + "/" + part : part;
      const leaf = i === parts.length - 1;
      const key = portablePathKey(prefix);
      const previous = this.names.get(key);
      const isDirectory = !leaf || dir;
      check(
        !previous ||
          (previous.path === prefix && previous.dir && isDirectory && !(leaf && previous.explicit)),
        "duplicate or colliding path",
      );
      if (!previous || leaf)
        this.names.set(key, { path: prefix, dir: isDirectory, explicit: leaf });
    }
    check(this.names.size <= MAX_PLUGIN_PORTAL_ENTRIES * 2, "too many directories");
  }
  normalize(files: PluginPortalEntry[]) {
    check(files.length, "archive contains no files");
    const root = files[0].path.split("/")[0];
    const prefix = root + "/";
    const wrapped =
      this.roots.size === 1 &&
      !files.some((f) => markers.has(f.path)) &&
      files.some((f) => f.path.startsWith(prefix) && markers.has(f.path.slice(prefix.length)));
    return {
      // OpenClaw prefers a top-level package/ directory over root markers. If
      // one is merely a companion directory, serve a normalized ZIP so installer,
      // release inventory, and scanner cannot select different plugin roots.
      ...(!wrapped && this.names.get(portablePathKey("package"))?.dir
        ? { requiresNormalizedZip: true as const }
        : {}),
      wrapper: wrapped ? root : undefined,
      entries: wrapped
        ? files.map((f) => ({ path: f.path.slice(prefix.length), bytes: f.bytes }))
        : files,
    };
  }
}

/** Validate the complete folder selection before reading any File.arrayBuffer(). */
export function validatePluginPortalFolder(entries: readonly { path: string; size: number }[]) {
  check(
    entries.length > 0 && entries.length <= MAX_PLUGIN_PORTAL_ENTRIES,
    "empty folder or too many entries; " + entryLimit,
  );
  const inventory = new Inventory();
  for (const { path, size } of entries) inventory.add(path, size);
}

export function packPluginPortalFolder(entries: PluginPortalEntry[]): Uint8Array<ArrayBuffer> {
  check(entries.length <= MAX_PLUGIN_PORTAL_ENTRIES, entryLimit);
  validatePluginPortalFolder(entries.map((e) => ({ path: e.path, size: e.bytes.length })));
  // A filename-keyed object would lose special names such as __proto__.
  // The browser invokes this streaming DEFLATE writer in a dedicated worker.
  const chunks: Uint8Array[] = [];
  let size = 0;
  const archive = new Zip((err, data) => {
    if (err) throw err;
    size += data.byteLength;
    check(size <= MAX_PLUGIN_PORTAL_ARCHIVE_BYTES, "encoded archive too large");
    chunks.push(data);
  });
  for (const { path, bytes } of entries) {
    const file = new ZipDeflate(path, { level: 6 });
    file.mtime = new Date(1980, 0, 1);
    archive.add(file);
    file.push(bytes, true);
  }
  archive.end();
  const output = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output;
}

// fflate's raw Inflate ignores bytes after BFINAL and does not expose consumed input.
// Its public Gunzip.onmember *does* report exact boundaries. Frame one raw stream,
// then append a known empty member to check it consumed exactly the declared range.
const emptyGzip = Uint8Array.of(31, 139, 8, 0, 0, 0, 0, 0, 0, 3, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0);
function inflateExactly(
  input: Uint8Array,
  size: number,
  receive?: (output: Uint8Array, written: number) => void,
) {
  check(input.length > 0, "missing DEFLATE stream");
  const out = new Uint8Array(size);
  let written = 0,
    reachedEnd = false,
    idle = 0;
  const inflater = new Gunzip((chunk) => {
    check(written + chunk.length <= size, "expanded data exceeds declared size");
    if (!chunk.length) return;
    out.set(chunk, written);
    written += chunk.length;
    idle = 0;
    receive?.(out, written);
  });
  inflater.onmember = (offset) => {
    check(
      !reachedEnd && offset === 10 + input.length + 8,
      "trailing or concatenated compressed data",
    );
    reachedEnd = true;
  };
  inflater.push(emptyGzip.subarray(0, 10));
  // Bound transient output per push as well as retained output. Never inflate an
  // attacker-supplied byte range in a single call (DEFLATE can expand ~1000:1).
  for (let p = 0; p < input.length; p += 2048) {
    idle += 2048;
    check(idle <= 128 * 1024, "excessive compressed framing");
    inflater.push(input.subarray(p, p + 2048));
  }
  inflater.push(emptyGzip.subarray(-8));
  inflater.push(emptyGzip, true);
  check(written === size && reachedEnd, "truncated or inconsistent DEFLATE stream");
  return out;
}

// Extras that carry only timestamps or Unix uid/gid. Reject path aliases, links,
// ZIP64, encryption, platform-specific forks, and other unknown semantics.
function zipExtras(bytes: Uint8Array, p: number, end: number) {
  while (p < end) {
    check(p + 4 <= end, "truncated ZIP extra field");
    const id = u16(bytes, p),
      length = u16(bytes, p + 2);
    // Finder/ditto writes Info-ZIP Unix timestamps and an optional uid/gid.
    // No variable payload (which could carry link or device data) is allowed.
    check(
      [0x5455, 0x7875, 0x7855].includes(id) || (id === 0x5855 && (length === 8 || length === 12)),
      "unsupported ZIP extra field",
    );
    p += 4 + length;
    check(p <= end, "truncated ZIP extra field");
  }
}
function readZip(b: Uint8Array, inventory: Inventory) {
  let eocd = b.length - 22;
  while (
    eocd >= Math.max(0, b.length - 65557) &&
    !(u32(b, eocd) === 0x06054b50 && eocd + 22 + u16(b, eocd + 20) === b.length)
  )
    eocd--;
  check(eocd >= Math.max(0, b.length - 65557), "missing ZIP directory");
  const count = u16(b, eocd + 10),
    central = u32(b, eocd + 16);
  check(
    u32(b, eocd + 4) === 0 && u16(b, eocd + 8) === count && central + u32(b, eocd + 12) === eocd,
    "unsupported ZIP directory",
  );
  check(count <= MAX_PLUGIN_PORTAL_ENTRIES, "ZIP entry count exceeds limit; " + entryLimit);
  const records = [];
  let p = central;
  for (let i = 0; i < count; i++) {
    check(p + 46 <= eocd && u32(b, p) === 0x02014b50, "invalid ZIP central header");
    const flags = u16(b, p + 8),
      method = u16(b, p + 10),
      crc = u32(b, p + 16),
      compressed = u32(b, p + 20),
      size = u32(b, p + 24);
    const n = u16(b, p + 28),
      x = u16(b, p + 30),
      next = p + 46 + n + x + u16(b, p + 32);
    check(
      next <= eocd &&
        n <= 513 &&
        [0, 3, 10, 19].includes(b[p + 5]) &&
        u16(b, p + 34) === 0 &&
        u16(b, p + 6) <= 20 &&
        !(flags & ~0x80e) &&
        (method === 0 || method === 8),
      "unsupported ZIP entry",
    );
    check(method !== 0 || (compressed === size && !(flags & 6)), "inconsistent stored ZIP entry");
    zipExtras(b, p + 46 + n, p + 46 + n + x);
    const nameBytes = b.subarray(p + 46, p + 46 + n);
    check(flags & 0x800 || nameBytes.every((c) => c < 128), "ambiguous ZIP filename encoding");
    const name = decoder.decode(nameBytes),
      dir = name.endsWith("/"),
      path = dir ? name.slice(0, -1) : name;
    const attrs = u32(b, p + 38),
      kind = attrs >>> 28;
    check(
      !(attrs & (0x8 | 0x40 | 0x400)) &&
        !((attrs >>> 16) & 0o7000) &&
        (!(attrs & 0x10) || dir) &&
        (!kind || kind === (dir ? 4 : 8)),
      "ZIP links and special entries are not supported",
    );
    inventory.add(path, size, dir);
    const local = u32(b, p + 42);
    check(
      local + 30 <= central &&
        u32(b, local) === 0x04034b50 &&
        u16(b, local + 4) === u16(b, p + 6) &&
        u16(b, local + 6) === flags &&
        u16(b, local + 8) === method &&
        u16(b, local + 26) === n,
      "inconsistent ZIP local header",
    );
    const body = local + 30 + n + u16(b, local + 28);
    let end = body + compressed;
    check(
      end <= central && nameBytes.every((c, j) => c === b[local + 30 + j]),
      "inconsistent ZIP local name or length",
    );
    zipExtras(b, local + 30 + n, body);
    const descriptor = Boolean(flags & 8);
    for (const [at, value] of [
      [14, crc],
      [18, compressed],
      [22, size],
    ]) {
      const localValue = u32(b, local + at);
      check(
        localValue === value || (descriptor && localValue === 0),
        "inconsistent ZIP local sizes or checksum",
      );
    }
    if (descriptor) {
      if (u32(b, end) === 0x08074b50) end += 4;
      check(
        end + 12 <= central &&
          u32(b, end) === crc &&
          u32(b, end + 4) === compressed &&
          u32(b, end + 8) === size,
        "invalid ZIP data descriptor",
      );
      end += 12;
    }
    records.push({ path, dir, local, body, end, compressed, size, method, crc });
    p = next;
  }
  check(p === eocd, "unaccounted ZIP directory bytes");
  records.sort((left, right) => left.local - right.local);
  let boundary = 0;
  for (const r of records) {
    check(r.local === boundary, "overlapping or unlisted ZIP entry");
    boundary = r.end;
  }
  check(boundary === central, "unlisted ZIP data");
  const files: PluginPortalEntry[] = [];
  for (const r of records) {
    const raw = b.subarray(r.body, r.body + r.compressed);
    const bytes = r.method === 0 ? raw : inflateExactly(raw, r.size);
    check(crc32(bytes) === r.crc, "ZIP checksum mismatch");
    if (!r.dir) files.push({ path: r.path, bytes });
  }
  return files;
}

function tarText(bytes: Uint8Array) {
  const end = bytes.indexOf(0);
  check(end < 0 || allZero(bytes.subarray(end)), "ambiguous tar string");
  return decoder.decode(end < 0 ? bytes : bytes.subarray(0, end));
}
function tarOctal(bytes: Uint8Array) {
  const m = /^ *([0-7]+)[\0 ]*$/.exec(decoder.decode(bytes));
  check(m, "invalid tar numeric field");
  return Number.parseInt(m[1], 8);
}
function readPax(bytes: Uint8Array) {
  // npm pack writes POSIX per-file PAX records for long/non-ASCII names. Only
  // accept path, matching size, and timestamps: never links, sparse maps or overrides of type.
  const fields = new Map<string, string>();
  for (const line of decoder.decode(bytes).split(/(?<=\n)/)) {
    const m = /^([1-9]\d*) (path|size|mtime|atime|ctime)=([^\n\0]+)\n$/.exec(line);
    check(
      m && Number(m[1]) === encoder.encode(line).length && !fields.has(m[2]),
      "unsupported or malformed PAX metadata",
    );
    fields.set(m[2], m[3]);
  }
  return fields;
}
function gzipPayload(b: Uint8Array) {
  check(
    b.length >= 20 && b[0] === 31 && b[1] === 139 && b[2] === 8 && !(b[3] & 0xe0),
    "invalid gzip header",
  );
  let p = 10;
  if (b[3] & 4) p += 2 + u16(b, p);
  for (const mask of [8, 16])
    if (b[3] & mask) {
      const end = b.subarray(p, 4096).indexOf(0);
      check(end >= 0, "invalid gzip name or comment");
      p += end + 1;
    }
  if (b[3] & 2) {
    check((crc32(b.subarray(0, p)) & 65535) === u16(b, p), "invalid gzip header checksum");
    p += 2;
  }
  check(p <= 4096 && p < b.length - 8, "unsupported gzip header");
  return b.subarray(p, -8);
}
function readTgz(b: Uint8Array, inventory: Inventory) {
  const input = gzipPayload(b);
  const size = u32(b, b.length - 4);
  check(
    size >= 1024 && size <= MAX_TAR_BYTES && size % 512 === 0,
    "invalid or excessive expanded tar size (maximum 64 MiB including headers and padding)",
  );
  let next = 0,
    end = -1,
    count = 0;
  let previousBodyEnd = 0;
  let paxPayload: Uint8Array | undefined;
  const files: PluginPortalEntry[] = [];
  const tar = inflateExactly(input, size, (output, written) => {
    while (end < 0 && next + 512 <= written) {
      check(allZero(output.subarray(previousBodyEnd, next)), "nonzero tar padding");
      const block = output.subarray(next, next + 512);
      if (allZero(block)) {
        end = next;
        check(
          size - end >= 1024 && size - end <= 64 * 1024,
          "excessive tar padding or missing terminator",
        );
        break;
      }
      check(++count <= MAX_PLUGIN_PORTAL_ENTRIES, entryLimit);
      const sum = block.reduce((s, byte, i) => s + (i >= 148 && i < 156 ? 32 : byte), 0);
      check(tarOctal(block.subarray(148, 156)) === sum, "invalid tar header checksum");
      const magic = decoder.decode(block.subarray(257, 265));
      const ustar = magic === "ustar\x0000";
      check(
        ustar ||
          ((magic === "ustar  \0" || allZero(block.subarray(257, 265))) &&
            allZero(block.subarray(345))),
        "unsupported tar dialect",
      );
      const prefix = ustar ? tarText(block.subarray(345, 500)) : "";
      const name = (prefix ? prefix + "/" : "") + tarText(block.subarray(0, 100));
      const mode = block.subarray(100, 108);
      check(allZero(mode) || !(tarOctal(mode) & 0o7000), "privileged tar mode is not supported");
      const type = block[156],
        dir = type === 53,
        length = tarOctal(block.subarray(124, 136));
      check(
        allZero(block.subarray(157, 257)) && (dir || type === 48 || type === 0 || type === 120),
        "tar links and special entries are not supported",
      );
      // tar -czf plugin.tgz -C plugin . writes one root directory followed by
      // ./member paths. Strip only that literal leading component; aliases and
      // traversal are still rejected by the common portable namespace.
      const pathOf = (s: string) => {
        const relative = s.startsWith("./") ? s.slice(2) : s;
        return dir && relative.endsWith("/") ? relative.slice(0, -1) : relative;
      };
      const rootRecord = count === 1 && dir && length === 0 && (name === "." || name === "./");
      check(rootRecord || isSafeTemplatePackagePath(pathOf(name)), "unsafe tar header path");
      const start = next + 512;
      previousBodyEnd = start + length;
      next = start + Math.ceil(length / 512) * 512;
      check(next <= size, "truncated tar entry");
      if (rootRecord) continue;
      if (type === 120) {
        check(!paxPayload && length > 0 && length <= 4096, "invalid PAX header");
        paxPayload = output.subarray(start, start + length);
        continue;
      }
      const pax = paxPayload && readPax(paxPayload);
      paxPayload = undefined;
      check(!pax?.has("size") || pax.get("size") === String(length), "conflicting PAX size");
      const path = pathOf(pax?.get("path") ?? name);
      inventory.add(path, length, dir);
      if (!dir) files.push({ path, bytes: output.subarray(start, start + length) });
    }
  });
  check(
    !paxPayload && end >= 0 && allZero(tar.subarray(end)),
    "invalid tar terminator or trailing data",
  );
  check(crc32(tar) === u32(b, b.length - 8), "gzip checksum mismatch");
  return files;
}

/** Parse data only. No member is extracted, filtered, executed, or interpreted as code. */
export function inspectPluginPortalArchive(bytes: Uint8Array, format: "zip" | "tgz") {
  check(
    bytes.length > 0 && bytes.length <= MAX_PLUGIN_PORTAL_ARCHIVE_BYTES,
    "encoded archive too large or empty",
  );
  check(format === "zip" || format === "tgz", "unsupported format");
  const inventory = new Inventory();
  return inventory.normalize(
    format === "zip" ? readZip(bytes, inventory) : readTgz(bytes, inventory),
  );
}

export function parsePluginPortalArchive(
  bytes: Uint8Array,
  format: "zip" | "tgz",
): PluginPortalEntry[] {
  return inspectPluginPortalArchive(bytes, format).entries;
}
