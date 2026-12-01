import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchOfficialShortlinkTarget } from "./publicPluginBrowse";

const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("convex/browser", () => ({
  ConvexHttpClient: class {
    query = query;
  },
}));
vi.mock("./runtimeEnv", () => ({ getRequiredRuntimeEnv: () => "https://example.invalid" }));

const missing = new Error(
  "Could not find public function for 'publicPluginDiscovery:resolveOfficialShortlinkPage'.",
);
describe("official shortlink rollout compatibility", () => {
  beforeEach(() => query.mockReset());
  it("uses the historical lookup when an older deployment lacks the query", async () => {
    query.mockRejectedValueOnce(missing);
    await expect(fetchOfficialShortlinkTarget("meta")).resolves.toBeNull();
  });
  it("does not send users to a different publisher on a failed lookup", async () => {
    query.mockRejectedValueOnce(new Error("unavailable"));
    await expect(fetchOfficialShortlinkTarget("meta")).rejects.toThrow("unavailable");
  });
  it("does not downgrade an already-started lookup", async () => {
    query
      .mockResolvedValueOnce({ target: null, nextCursor: "next" })
      .mockRejectedValueOnce(missing);
    await expect(fetchOfficialShortlinkTarget("meta")).rejects.toThrow(missing.message);
  });
});
