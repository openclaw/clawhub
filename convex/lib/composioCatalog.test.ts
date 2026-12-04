/* @vitest-environment node */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createComposioLookup } from "./composioCatalog";

const row = { slug: "vendor_gmail", name: "Gmail", category: "email", toolCount: 2 };
const match = { app: { slug: row.slug, name: row.name }, appId: row.slug };

describe("Composio catalog cache", () => {
  afterEach(() => vi.useRealTimers());

  it("shares concurrent reads and refreshes a validated index after five minutes", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn(async () => Response.json([row]));
    const find = createComposioLookup(fetch);
    await expect(Promise.all([find("gmail"), find("unknown")])).resolves.toEqual([match, null]);
    expect(await find("gmail")).toEqual(match);
    expect(fetch).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(300_001);
    expect(await find("gmail")).toEqual(match);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("does not retain a failed refresh or identify an app by an unreviewed vendor ID", async () => {
    const find = createComposioLookup(
      vi
        .fn()
        .mockResolvedValueOnce(Response.json({}))
        .mockResolvedValueOnce(Response.json([row])),
    );
    await expect(find("gmail")).rejects.toThrow();
    expect(await find("gmail")).toEqual(match);
    expect(await find("vendorgmail")).toBeNull();
  });
});
