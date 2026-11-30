export function mergeHeaders(...inits: Array<HeadersInit | undefined>): Record<string, string> {
  const out = new Headers();
  for (const init of inits) {
    if (!init) continue;
    for (const [key, value] of new Headers(init)) {
      out.set(key, value);
    }
  }
  return Object.fromEntries(out.entries());
}

/**
 * Lets the public edge cache anonymous catalog reads briefly. Cached responses
 * skip the batched public-version checks that dominate database reads.
 * Requests with credentials are never marked cacheable.
 */
export function anonymousCatalogCacheHeaders(request: Request, headers: HeadersInit): HeadersInit {
  if (request.headers.has("authorization") || request.headers.has("cookie")) return headers;
  return mergeHeaders(headers, {
    "Cache-Control": "public, max-age=0, s-maxage=60, stale-while-revalidate=300",
  });
}

export function corsHeaders(origin: string = "*"): Record<string, string> {
  return { "Access-Control-Allow-Origin": origin };
}

export function json(value: unknown, status = 200, headers?: HeadersInit) {
  return new Response(JSON.stringify(value), {
    status,
    headers: mergeHeaders(
      {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      },
      headers,
      corsHeaders(),
    ),
  });
}

export function text(value: string, status: number, headers?: HeadersInit) {
  return new Response(value, {
    status,
    headers: mergeHeaders(
      {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
      },
      headers,
      corsHeaders(),
    ),
  });
}
