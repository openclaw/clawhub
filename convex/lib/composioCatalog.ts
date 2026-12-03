import { z } from "zod";
import { readBoundedText } from "./boundedText";
import { normalizeAppName, type ConnectorApp } from "./connectionApp";

const COMPOSIO_URL = "https://docs.composio.dev/data/toolkits-list.json";
const toolkit = z.object({
  slug: z.string().regex(/^[a-z0-9_-]{1,160}$/),
  name: z.string().trim().min(1).max(200),
  logo: z
    .url({ protocol: /^https$/ })
    .max(2048)
    .optional(),
  category: z.string().max(200),
  toolCount: z.number().int().nonnegative(),
});

async function loadComposio(fetchCatalog: typeof fetch) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1500);
  try {
    const response = await fetchCatalog(COMPOSIO_URL, {
      signal: controller.signal,
      redirect: "error",
    });
    if (!response.ok) throw new Error("Composio catalog unavailable");
    const body = await readBoundedText(response, 1024 * 1024);
    if (body === null) throw new Error("Missing or oversized Composio catalog");
    const rows: unknown = JSON.parse(body);
    if (!Array.isArray(rows) || !rows.length || rows.length > 10_000)
      throw new Error("Invalid Composio catalog");
    const index = new Map<string, ConnectorApp | null>();
    for (const row of rows) {
      const { slug, name, logo } = toolkit.parse(row);
      const key = normalizeAppName(name);
      // Two different toolkit names can normalize to the same key. Never guess.
      index.set(
        key,
        index.has(key)
          ? null
          : { app: { slug, name, ...(logo ? { iconUrl: logo } : {}) }, appId: slug },
      );
    }
    return index;
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

// Like the GitHub JWKS cache, retain only validated external data, with a TTL.
// A warm Node action can reuse the index across requests; a cold one rebuilds it.
export function createComposioLookup(fetchCatalog: typeof fetch) {
  let cached: { expiresAt: number; index: ReturnType<typeof loadComposio> } | undefined;
  return async (key: string) => {
    if (!cached || cached.expiresAt <= Date.now()) {
      const index = loadComposio(fetchCatalog);
      cached = { expiresAt: Date.now() + 5 * 60_000, index };
      // Join concurrent cold reads, but never cache an outage as an empty catalog.
      void index.catch(() => {
        if (cached?.index === index) cached = undefined;
      });
    }
    return (await cached.index).get(key) ?? null;
  };
}
