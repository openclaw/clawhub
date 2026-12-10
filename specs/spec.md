---
summary: "ClawHub spec: skills registry, versioning, vector search, moderation"
read_when:
  - Bootstrapping ClawHub
  - Implementing schema/auth/search/versioning
  - Reviewing API and upload/download flows
---

# ClawHub — product + implementation spec (v1)

## Goals

- Minimal, fast SPA for browsing and publishing agent skills.
- Skills stored in Convex (files + metadata + versions + stats).
- GitHub OAuth login; Convex backups with file storage are the source of truth
  for hosted registry artifact disaster recovery.
- Vector-based search over skill text + metadata.
- Versioning, tags (`latest` + user tags), changelog, rollback (tag movement).
- Public read access; upload requires auth.
- Moderation: badges + report handling; audit everything.

## Non-goals (v1)

- Paid features, private skills, or binary assets.
- GitHub App sync beyond backups (future phase).

## Core objects

### User

- `authId` (from Convex Auth provider)
- `handle` (GitHub login)
- reserved org/platform handles are held separately so official account names cannot be auto-claimed by unrelated sign-ins
- `name`, `bio`
- `avatarUrl` (GitHub, fallback gravatar)
- `role`: `admin | moderator | user` (moderators can soft-delete and flag; admins can hard-delete + change owners)
- `createdAt`, `updatedAt`

### Skill

- `slug` (unique)
- `displayName`
- `ownerUserId`
- `summary` (from SKILL.md frontmatter `description`)
- `latestVersionId`
- `latestTagVersionId` (for `latest` tag)
- `tags` map: `{ tag -> versionId }`
- `badges`: `{ redactionApproved?: { byUserId, at }, highlighted?: { byUserId, at }, official?: { byUserId, at }, deprecated?: { byUserId, at } }`
  - `official` marks admin-verified/official skills.
  - `deprecated` marks skills that should not be used for new integrations.
- `moderationStatus`: `active | hidden | removed`
- `moderationFlags`: `string[]` (automatic detection)
- `moderationNotes`, `moderationReason`
- `hiddenAt`, `hiddenBy`, `lastReviewedAt`, `reportCount`
- `stats`: legacy nested compatibility counters; canonical migrated counters live
  in top-level fields.
- `statsDownloads`: native ClawHub downloads.
- `statsSkillsShInstalls`: upstream skills.sh installs, stored separately.
- `statsInstallsCurrent`, `statsInstallsAllTime`: OpenClaw install telemetry.
- `statsGithubStars`: upstream GitHub popularity.
- `statsStars`: ClawHub Bookmarks; existing `stars` rows and API names remain for
  compatibility.
- Public Downloads are always `statsDownloads`; skills.sh lifetime installs are
  independently attributed and never folded into Downloads.
- Canonical mixed skill search gives lifetime Downloads and skills.sh lifetime
  installs zero ranking weight.
  It uses lexical/semantic relevance first, then ClawHub-observed rolling
  60-day installs, rolling Bookmarks, and freshness for comparable matches.
- `createdAt`, `updatedAt`

### SkillVersion

- `skillId`
- `version` (semver string)
- `tag` (string, optional; `latest` always maintained separately)
- `changelog` (required)
- `files`: list of file metadata
  - `path`, `size`, `storageId`, `sha256`
- `parsed` (metadata extracted from SKILL.md)
- `vectorDocId` (if using RAG component) OR `embeddingId`
- `createdBy`, `createdAt`
- `softDeletedAt` (nullable)

### Parsed Skill Metadata

From SKILL.md frontmatter + AgentSkills + Clawdis extensions:

- `name`, `description`, `homepage`, `website`, `url`, `emoji`
- `metadata.clawdis`: `always`, `skillKey`, `primaryEnv`, `emoji`, `homepage`, `os`,
  `requires` (`bins`, `anyBins`, `env`, `config`), `install[]`, `nix` (`plugin`, `systems`),
  `config` (`requiredEnv`, `stateDirs`, `example`), `cliHelp` (string; `cli --help` output)
- `metadata.clawdbot`: alias of `metadata.clawdis` (preferred for nix-clawdbot plugin pointers)
  - Nix plugins are different from regular skills; they bundle the skill pack, the CLI binary, and config flags/requirements together.
  - `metadata` in frontmatter is YAML (object) preferred; legacy JSON-string accepted.

### Skill name compatibility

- The Agent Skills `name` field is a portable identifier: 1–64 lowercase
  alphanumeric or hyphen characters, matching the parent directory.
- ClawHub routes skills by `slug` and stores `displayName` as the user-facing
  catalog label. Publishing, importing, and GitHub sync must preserve that label
  instead of applying a catalog-preview limit as write validation.
- Clients should tolerate non-conforming legacy names when they can load them
  safely. ClawHub follows that compatibility model rather than blocking or
  silently renaming existing ecosystem content.
- Public catalog cards and rows may preview normalized names up to 70 characters
  and then show an ellipsis. The full stored label remains available on the
  detail page and as hover text; 70 is a presentation rule, not a storage,
  publish, API, or sync constraint.

### Bookmark

- `skillId`, `userId`, `createdAt`
- Stored in the legacy `stars` table and exposed through compatibility API
  routes named `stars`; user-facing product language is Bookmark.

### AuditLog

- `actorUserId`
- `action` (enum: `badge.set`, `badge.unset`, `role.change`)
- `targetType` / `targetId`
- `metadata` (json)
- `createdAt`

## Auth + roles

- Convex Auth with GitHub OAuth App.
- Default role `user`; bootstrap `steipete` to `admin` on first login.
- Management console: moderators can hide/restore skills + mark duplicates + ban users; admins can change owners, approve badges, hard-delete skills, and ban users (deletes owned skills).
- Role changes are admin-only and audited.
- Reporting: any user can report skills; per-user cap 20 active reports; skill targets auto-hide after >3 unique reports (mods can review/unhide/delete/ban).

## Upload flow (50MB per version)

1. Client requests upload session.
2. Client uploads each bounded regular file via Convex upload URLs.
3. Client submits metadata + file list + changelog + version + tags.
4. Server validates:
   - total size ≤ 50MB
   - path and size limits
   - SKILL.md exists and frontmatter parseable
   - version uniqueness
   - GitHub account age ≥ 14 days
5. Server stores files + metadata, sets `latest` tag, updates stats.

Multipart uploads remain request-owned until `skills.insertVersion` commits a
pending or published version. `publishVersionForUser` signals that ownership
transfer immediately after the mutation returns, before attempt creation or
scan scheduling. Request cleanup deletes only unadopted uploads, including
partial stores and rejected publication; a later failure must not delete files
referenced by a committed version. Pending-version compensation owns its own
file cleanup, even if compensation itself fails. Upload cleanup must not infer
ownership from the final HTTP status or publishing helper success.

GitHub imports validate publish metadata and resolve the owner before storing
selected files. They use the same persistence signal to end request cleanup;
failed stores or pre-persistence publication remove only that import's uploads.

The reusable skill-publish workflow keeps its tooling files outside the caller's
publish input, including when the skill lives at the repository root. The original
tooling checkout retains its `.git` directory for `actions/checkout` post-action
cleanup. Relocation failures stop the workflow before publishing; moving tooling
does not change caller content or source provenance.

The reusable package-publish workflow keeps tooling files outside local package
inputs, including repository-root packages. It retains the original tooling
checkout `.git` for post-action cleanup and stops before publishing if relocation
fails. Inspector and identity verification use the relocated tooling; caller
content, source provenance, and authorization remain unchanged.

Local fixture data lives in `convex/devSeed.ts` and `fixtures/public-corpus/`.

## Versioning + tags

- Each upload is a new `SkillVersion`.
- `latest` tag always points to most recent version unless user re-tags.
- Rollback: move `latest` (and optionally other tags) to an older version.
- Tag movement requires personal ownership or org owner/admin membership, records an audit event,
  and may target only an available version of the same skill.
- Changelog is optional.
- Skill and plugin publish previews fill an untouched changelog draft only. A manual edit,
  including clearing the field, keeps control of that draft for the rest of the form session.
  Changing the selected files or version invalidates pending previews and clears generated text,
  but preserves manual text. A stale file read or preview response must not replace the current draft.

## Search

- Vector search over: SKILL.md + other text files + metadata summary.
- Convex embeddings + vector index.
- Filters: tag, owner, `redactionApproved` only, min stars, updatedAt.

## Download API

- JSON API for skill metadata + versions.
- Convex remains the download control plane: it resolves the version, applies
  moderation and rate limits, preserves auth-derived metering, and returns the
  Nitro API owner a bounded, no-store manifest of Convex File Storage URLs.
- Nitro streams those source files into the deterministic ZIP with backpressure
  and owns the public response headers. Archive bytes must not pass through a
  Convex HTTP action because those responses are capped at 20 MiB.
- Direct requests to a hosted Convex-site download URL redirect to the
  canonical public API origin before rate limiting, database reads, or storage
  access so the archive still crosses the Nitro manifest boundary.
- The manifest is an internal server-to-server capability, not a client token.
  Nitro overwrites the internal request headers and authenticates to Convex with
  its Vercel OIDC identity; Convex verifies the Vercel signature plus the exact
  ClawHub team, project, subject, audience, and target environment before
  returning any storage URL. The permanent ClawHub Test frontend is a Vercel
  preview-target deployment, so its OIDC environment and subject use `preview`;
  the app-level `test` label is not an OIDC trust claim. Convex derives this
  expected target from its explicit runtime environment markers, not a fixed
  deployment hostname, and fails closed when a remote runtime is unclassified.
- Bulk skill export uses the same signed-manifest boundary. Convex records
  recoverable missing-skill, missing-version, missing-file, invalid-path, and
  duplicate-path errors before signing, and those errors remain represented by
  `_errors.json` plus `X-Export-Errors`. The signed manifest then becomes the
  complete archive contract: Nitro must not omit or rewrite a signed entry,
  because doing so would make the embedded `_manifest.json` and response error
  count false. A post-signing storage failure, size mismatch, or digest mismatch
  therefore terminates the stream; clients discard the partial ZIP and retry.
  This integrity rule applies while file reads, compression, and response output
  remain bounded and backpressured.
  Bulk-export archive paths are capped at 900 bytes in their JSON-encoded UTF-8
  representation, so multibyte or escaped legacy names cannot exceed the bounded
  signed-handoff budget while passing a JavaScript character-count check. Files
  outside that archive-path contract are omitted before signing and recorded in
  `_errors.json`.
  Nitro never accepts a
  client-supplied manifest and
  accepts Convex's response only as a short-lived RS256 JWS signed by the
  selected Convex deployment's existing auth key and verified from that
  deployment's JWKS endpoint. The signed issuer, audience, type, and time bounds
  must match the request, and source URLs are allowed only on the single
  build-paired Convex deployment's `/api/storage/` surface. Convex storage URLs
  are reusable bearer URLs, so they must never appear in the public response.
  Nitro preserves control-plane headers such as rate-limit state but discards
  manifest representation metadata before emitting the generated ZIP headers.
- Download metering is also a signed, short-lived capability. It contains only
  the existing pre-hashed identity and metric arguments, stays inside the
  Convex-to-Nitro boundary, and is returned to Convex only after Nitro opens the
  first live source Blob. An archive whose source Blobs are all stale must not
  count. Capability replay remains harmless because the existing
  target/identity/day metric mutation is idempotent.
- Soft-delete versions; downloads remain for non-deleted versions only.

## UI (SPA)

Footer ecosystem links use the same stationary, wrapping layout at every width.
Each link remains visible when focused or clicked; narrow screens must not move
links through a clipped marquee. Destinations and the desktop layout stay unchanged.

- Home: search + filters + trending/featured + “Highlighted” badge.
- Skill detail: README render, files list, version history, tags, stats, badges.
- Upload/edit: file picker + version + tag + changelog.
- Account settings: name + delete account (permanent, non-recoverable; published skills stay public).
- Admin: user role management + badge approvals + audit log.

Skill and plugin version rows keep version/date and expand controls on the first
mobile row, followed by any tags, release badges, and download actions without
overlap. Desktop keeps the shared column layout. Keyboard expansion and version
download links work in both layouts.

Management view selection defaults to Publisher abuse when `view` is absent or
unsupported, including raw search values retained by the router. A selected
skill takes precedence over a selected plugin; both take precedence over `view`.
View selection does not rewrite the URL.

Recent pushes offers a public link only when the detail page's canonical publisher
handle and slug select the release's exact public skill. A match before a redirect
is not sufficient. This includes legacy personal publishers resolved
through their handle user. Do not substitute a same-slug successor, or a personal
page for an unavailable explicit publisher. Unresolvable slug history omits the
link for that row, not the rest of the feed. Push attribution remains separate.

The skill README request belongs to the current stored version. Equivalent live
skill snapshots and publishing loading/result state must not restart it. Reuse
SSR text (including an empty string) or errors for the matching version; reject
late responses after leaving that version. GitHub-backed skills keep displaying
their cached source content.

Skill README heading fragments reveal their section even when the preview is
collapsed. Clicked links, repeated clicks, and direct fragment URLs expand the
README and focus the heading before scrolling below the header. IDs are page-prefixed;
other Markdown surfaces and reserved detail-tab hashes retain their behavior.

Public skill-detail metadata is registered in `publicSkillPage:getBySlug` so
reads do not initialize publishing or schema compilation. The legacy
`skills:getBySlug` registration shares the same implementation. Preserve owner
scope, moderation visibility, public-version selection, and sanitized responses
at both registrations. Deploy the backend registration before moving clients to it.

## Testing + quality

- Vitest 4 with >=70% global coverage.
- Lint: Biome + Oxlint (type-aware).

## Vercel

- Env vars: Convex deployment URLs + GitHub OAuth client + OpenAI key (if used).
- SPA feel: client-side transitions, prefetching, optimistic UI.

## Open questions (carry forward)

- Embeddings provider key + rate limits.
- ZIP generation must remain backpressured; never buffer a whole stored entry
  or completed archive in either Convex or Nitro.
- GitHub App repo sync (phase 2).
