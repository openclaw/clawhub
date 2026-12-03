---
summary: "Public REST API (v1) overview and conventions."
read_when:
  - Building API clients
  - Adding endpoints or schemas
---

# API v1

Base: `https://clawhub.ai`

OpenAPI: `/api/v1/openapi.json`

## Public catalog reuse

You can build a third-party catalog, directory, or search surface on top of ClawHub's public read APIs. Public skill metadata and skill files are published under ClawHub's skill license rules, while the API itself is rate-limited and should be consumed responsibly.

Guidelines:

- Use public read endpoints such as `GET /api/v1/skills`, `GET /api/v1/search`, and `GET /api/v1/skills/{slug}` for catalog listings.
- Cache responses and respect `429`, `Retry-After`, and rate-limit headers instead of polling aggressively.
- Link back to the canonical ClawHub skill URL when displaying listings so users can inspect the source registry record.
- Use canonical page URLs in the form `https://clawhub.ai/<owner>/skills/<slug>`.
- Do not imply that ClawHub endorses, verifies, or operates the third-party site.
- Do not mirror hidden, private, or moderation-blocked content by bypassing public API filters or auth boundaries.

## Auth

- Public read: no token required.
- Write + account: `Authorization: Bearer clh_...`.

## Rate limits

Auth-aware enforcement:

- Anonymous requests: per IP.
- Authenticated requests (valid Bearer token): per user bucket.
- Missing/invalid token falls back to IP enforcement.

- Read: 3000/min per IP, 12000/min per key
- Write: 300/min per IP, 3000/min per key
- Download: 1200/min per IP, 6000/min per key

Rate-limit headers are sent only on a `429` that the limiter actually denied:
`X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`,
`RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset`, and `Retry-After`.
Admitted requests, including ones that later fail for another reason, carry no
rate-limit headers. A response without them was not rate limited.

Semantics:

- `X-RateLimit-Reset`: Unix epoch seconds (absolute reset time)
- `RateLimit-Reset`: delay seconds until reset
- `X-RateLimit-Remaining` / `RateLimit-Remaining`: `0` on a denied request
- `Retry-After`: delay seconds to wait

Example `429`:

```http
HTTP/2 429
x-ratelimit-limit: 20
x-ratelimit-remaining: 0
x-ratelimit-reset: 1771404540
ratelimit-limit: 20
ratelimit-remaining: 0
ratelimit-reset: 34
retry-after: 34
```

Client handling:

- Prefer `Retry-After` when present.
- Otherwise use `RateLimit-Reset` or derive delay from `X-RateLimit-Reset`.
- Add jitter to retries.

## Errors

- v1 errors are plain text (`text/plain; charset=utf-8`), including `400`,
  `401`, `403`, `404`, `429`, `503`, and blocked-download responses.
- `4xx` means the request itself was rejected (validation, auth, permissions,
  conflicts, or a real `429`); the message is the actual reason.
- `503` with `Retry-After` means a temporary backend failure (overload, internal
  error, or write contention), not a validation or rate-limit failure. Retry
  after the hinted delay with jitter. For publish requests that already reached
  the publish step, the body says the earlier attempt may have completed; check
  the version before changing it if a retry reports a conflict.
- Unknown query parameters are ignored for compatibility.
- Known query parameters with invalid values return `400`.

## Endpoints

Public read:

- `GET /api/v1/search?q=...`
  - Optional filters: `category=<skill-category-slug>`, `highlightedOnly=true`, `nonSuspiciousOnly=true`
  - Optional mode: `mode=exact` for deterministic exact-slug matches
  - Invalid `mode` values return `400 Invalid search mode`
  - Legacy alias: `nonSuspicious=true`
- `GET /api/v1/trending?kind=skills` — ranked, mixed-source skill overview. This feed, native skill listings, and skill search expose optional `categories: string[]` containing canonical browse slugs; an unclassified external row has no category field.
- `GET /api/v1/skills/-/categories` — browse categories in website order (`slug`, `label`, `description`, `icon`).
- `GET /api/v1/skills?limit=&cursor=&sort=`
  - `category`: restrict to a category slug from the endpoint above; incompatible with `prefix`. Follow `nextCursor` even for short or empty pages.
  - `sort`: `updated` (default), `recommended` (`default`), `createdAt` (`newest`), `downloads`, `stars` (`rating`), `name`, legacy install aliases `installsCurrent`/`installs`/`installsAllTime` map to `downloads`, `trending`
  - `prefix`: deterministic slug-prefix listing in ascending slug order; continue with `nextCursor`
  - Invalid `sort` values return `400`
  - `cursor` applies to non-`trending` sorts
  - Optional filter: `nonSuspiciousOnly=true`
  - Legacy alias: `nonSuspicious=true`
  - With `nonSuspiciousOnly=true`, cursor-based pages may contain fewer than `limit` items; use `nextCursor` to continue.
  - `recommended` uses engagement and recency signals.
- `GET /api/v1/skills/{slug}`
- `GET /api/v1/skills/{slug}/moderation`
- `GET /api/v1/skills/{slug}/versions?limit=&cursor=`
- `GET /api/v1/skills/{slug}/versions/{version}`
- `GET /api/v1/skills/{slug}/scan?version=&tag=`
- `GET /api/v1/skills/{slug}/file?path=&version=&tag=`
- `GET /api/v1/resolve?slug=&hash=`
- `GET /api/v1/download?slug=&version=&tag=`
  - Hosted skills return deterministic ZIP bytes.
  - Current GitHub-backed skills with a `clean` or `suspicious` scan return a
    JSON `public-github` handoff descriptor instead of ClawHub bytes.
- `GET /api/v1/skills/export?startDate=&endDate=&limit=&cursor=`
  - Hosted skills are exported as stored files.
  - Current GitHub-backed skills with a `clean` or `suspicious` scan are exported
    as `public-github` handoff descriptors.
- `GET /api/v1/packages?limit=&cursor=&sort=`
  - `sort`: `updated` (default), `recommended`, `downloads`, legacy alias `installs`
  - Invalid `sort` values return `400`
- `GET /api/v1/plugins?limit=&cursor=&sort=`
  - `sort`: `recommended` (default), `downloads`, `updated`, legacy alias `installs`
- `GET /api/v1/plugins?category=memory&curated=true&sort=downloads`
  - Complete category browse: eligible pins in configured order, then unpinned official plugins, then community plugins. Each unpinned tier uses downloads descending and canonical package name ascending before the page limit. Official status follows the public catalog, including official organization badges. All listing languages remain available.
  - Returns cursor pagination and category metadata with ordered `pinnedPackages`; unavailable pins are skipped.
  - Search and ordinary catalog reads retain listings in every language.
- `GET /api/v1/plugins/overview`
  - Cacheable bounded marketplace shelves and category metadata with `pinnedPackages`. Category shelves use the same pins, official, community ordering before their eight-card limit. Other is omitted. With `?previewCursors=true`, an optional category `previewCursor` continues its English-only shelf on the curated category endpoint; starting without that cursor browses all languages.
- `GET /api/v1/plugins/categories`
  - Complete plugin taxonomy, including Computer use, and the current per-category pin policy.
- `GET /api/v1/plugins/search?q=...`
- `GET /api/v1/packages/{name}/versions/{version}/artifact`
- `GET /api/v1/packages/{name}/versions/{version}/security`
- `GET /api/v1/packages/{name}/versions/{version}/artifact/download`
- `GET /api/npm/{package}`
- `GET /api/npm/{package}/-/{tarball}.tgz`

Auth required:

- `POST /api/v1/skills` (publish, multipart preferred)
- `DELETE /api/v1/skills/{slug}`
- `DELETE /api/v1/packages/{name}`
- `POST /api/v1/skills/{slug}/undelete`
- `POST /api/v1/packages/{name}/undelete`
- `POST /api/v1/skills/{slug}/rename`
- `POST /api/v1/skills/{slug}/merge`
- `POST /api/v1/skills/{slug}/transfer`
- `POST /api/v1/packages/{name}/transfer`
- `POST /api/v1/skills/{slug}/transfer/accept`
- `POST /api/v1/skills/{slug}/transfer/reject`
- `POST /api/v1/skills/{slug}/transfer/cancel`
- `GET /api/v1/skills/export?startDate=&endDate=&limit=&cursor=`
- `GET /api/v1/plugins/export?startDate=&endDate=&limit=&cursor=&family=`
- `GET /api/v1/transfers/incoming`
- `GET /api/v1/transfers/outgoing`
- `GET /api/v1/whoami`

Admin only:

- `POST /api/v1/users/reserve` reserves root slugs and private no-release package placeholders for an owner handle.

## Legacy

Legacy `/api/*` and `/api/cli/*` still available. See `DEPRECATIONS.md`.
