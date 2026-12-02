import { packPluginPortalFolder } from "../../convex/lib/pluginPortalArchive";

export async function compressPluginFolder(
  entries: Array<{ path: string; bytes: Uint8Array<ArrayBuffer> }>,
): Promise<Uint8Array<ArrayBuffer>> {
  if (typeof Worker === "undefined") return packPluginPortalFolder(entries);
  const worker = new Worker(new URL("./pluginPortalCompression.worker.ts", import.meta.url), {
    type: "module",
  });
  try {
    return await new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => {
      worker.addEventListener(
        "message",
        (event: MessageEvent<{ bytes: Uint8Array<ArrayBuffer> } | { error: string }>) => {
          if ("error" in event.data) reject(new Error(event.data.error));
          else resolve(event.data.bytes);
        },
        { once: true },
      );
      const fail = () =>
        reject(new Error("Could not compress the plugin folder. Try selecting it again."));
      worker.addEventListener("error", fail, { once: true });
      worker.addEventListener("messageerror", fail, { once: true });
      worker.postMessage(
        entries,
        entries.map((entry) => entry.bytes.buffer),
      );
    });
  } finally {
    worker.terminate();
  }
}
