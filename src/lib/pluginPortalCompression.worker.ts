import { packPluginPortalFolder } from "../../convex/lib/pluginPortalArchive";

self.addEventListener(
  "message",
  (event: MessageEvent<Parameters<typeof packPluginPortalFolder>[0]>) => {
    try {
      const bytes = packPluginPortalFolder(event.data);
      self.postMessage({ bytes }, { transfer: [bytes.buffer] });
    } catch (error) {
      self.postMessage({
        error: error instanceof Error ? error.message : "Could not compress plugin folder.",
      });
    }
  },
);
