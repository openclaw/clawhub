# Census and source provenance

Read the checkout's [HTTP API](../../../../docs/http-api.md), especially
`GET /api/v1/plugins`, `GET /api/v1/packages/{name}/detail` and exact versions.
Confirm the implementation in `convex/httpApiV1/packagesV1.ts` and
`convex/packages.ts` when deployed behavior differs from prose.

## Public inventory

- Official query: `GET https://clawhub.ai/api/v1/plugins?isOfficial=true&limit=100`.
  Consume `items`, then append `&cursor=<URL-encoded nextCursor>` until
  `nextCursor` is null. Keep both code and bundle plugins and classify each one's
  applicability. Never stop on a short page or add a channel/family filter.
- Keep filters fixed; pass each opaque `nextCursor` verbatim through URL encoding
  until null. A short/empty page is not completion. Repeated/invalid cursors,
  malformed responses, rate limits and inaccessible pages are incomplete census,
  not zero results. Restart an invalidated traversal into a fresh directory.
- Record requests, timestamps, status, response hashes and original bodies.
  The census helper does this and exits nonzero on incomplete collection.
  It accepts only a new output directory, uses no login, cookies, auth headers,
  environment proxy credentials or GitHub CLI, and refuses redirects.
- The listing's `isOfficial` is authoritative. Never substitute `ownerOfficial`,
  namespace, publisher name or channel: official entries can have
  `channel=community`. Preserve those fields independently; the detail's raw
  package flag may differ from the browse classification. Publisher endorsement
  is not write permission or a guarantee that code is safe.
- The authoritative listing is the entire cohort. Exclude community entries and
  all off-list bundled/fallback entries. OpenClaw source catalogs and manifests
  may corroborate a listed package's identity, but never expand selection.
- Use the listing's `ownerHandle` and exact-release detail's owner identity to
  order inspection: OpenClaw's publisher first, then other official publishers.
  Reconcile disagreement before attributing a package. Count the actual distinct
  publishers and packages; never hardcode a presumed organization count.
- The API excludes unpublished, private, deleted and blocked entries. Record that
  scope without claiming access to unseen packages. Never use search for official
  enumeration: a query is needed for candidates and search has no pagination.
  Homepage overviews and Featured shelves are also bounded, not inventories.
  Treat counts and page sizes as dated observations, never constants.

## Resolve each selected entry

The helper pins detail to the listing's exact `latestVersion`. Preserve both
package and selected version metadata; inspect `verification.sourceRepo`,
`sourcePath`, `sourceCommit`, `sourceTag`, provenance and artifact digest.
A source-linked label is not cryptographic provenance. A release commit is not
necessarily the current upstream base.

Resolve the actual default branch and its current SHA anonymously, then inspect
that tree. Keep release SHA and candidate base SHA separate. Confirm package name,
runtime id, manifest, entrypoints and subpath against source. For bundle plugins
inspect their bundle manifest and MCP/skill configuration instead of assuming a
TypeScript registration entry exists. A package's README link is a lead, not a
verified source mapping. Missing provenance requires corroboration from the
published artifact/package metadata and repository; unresolved mappings stay
blocked. Do not drop them, substitute a similarly named repo, or execute the
package to discover its source. Inspect HTTP status and response shape before
iterating history/release arrays: a 403, rate-limit response or error object is
an unknown evidence gap, not an empty history. Use another authorized anonymous
source when available; never escalate credentials to hide a denied read.

Reuse the authorized project checkout/worktree when available. Otherwise retrieve
public source via an anonymous read-only route into task-owned ignored storage;
validate archive paths and reject symlink/path escapes before extracting. No
credential-bearing git helpers, authenticated browser cookies or writable token
may be used for dry-run checking. Do not install the inspected plugins.

Record one row per catalog package, even for aliases sharing source. Normalize
verified repository identity and preserve subpaths; never collapse an entire
monorepo into its first plugin. A repo/ref snapshot can serve many rows, and one
upstream PR can carry their coherent changes without duplicate publications.
