/* @vitest-environment node */
import { afterEach, expect, it, vi } from "vitest";
import { compressPluginFolder } from "./compressPluginFolder";

afterEach(() => vi.unstubAllGlobals());

it.each(["message", "error", "messageerror"])(
  "finishes the dedicated worker on %s",
  async (event) => {
    const bytes = Uint8Array.of(1, 2, 3);
    const archive = Uint8Array.of(5, 4);
    const entries = [{ path: "README.md", bytes }];
    const terminate = vi.fn();
    const transfers = vi.fn();
    vi.stubGlobal(
      "Worker",
      class extends EventTarget {
        terminate = terminate;
        postMessage(input: typeof entries, transfer: ArrayBuffer[]) {
          transfers(input, transfer);
          this.dispatchEvent(
            event === "message"
              ? new MessageEvent(event, { data: { bytes: archive } })
              : new Event(event),
          );
        }
      },
    );
    const result = compressPluginFolder(entries);
    if (event === "message") await expect(result).resolves.toEqual(archive);
    else await expect(result).rejects.toThrow("Could not compress");
    expect(transfers).toHaveBeenCalledWith(entries, [bytes.buffer]);
    expect(terminate).toHaveBeenCalledOnce();
  },
);
