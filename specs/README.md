# Specs

`specs/` holds maintainer-only or non-navigated records that should not publish
to the public ClawHub docs tab by default.

Use this folder for:

- Product and implementation specs.
- Forward-looking plans and migration notes.
- Regression notes and design history.
- Maintainer validation or CI policy records.
- Cross-repo extraction notes that reviewers need but users do not.

Public/user/operator docs belong in `docs/`. If a spec graduates into something
users should read on `docs.openclaw.ai`, move or summarize the public material
into `docs/` and leave only the design record here.

## Index

- `spec.md`: product + implementation spec for the original registry model.
- `orgs.md`: org, publisher membership, and scoped identity plan.
- `github-import.md`: GitHub import feature spec.
- `github-backed-skills.md`: source-backed GitHub skills catalog and install invariants.
- `skills-sh-vercel-oidc-identity.md`: Vercel OIDC self-identity check before live skills.sh Test discovery.
- `diffing.md`: skill version diffing UI/API design.
- `slug-routing.md`: internal web route precedence and plugin alias contract.
- `og-routes.md`: public OG card metadata fetches and hang timeouts.
- `cli-request-deadlines.md`: CLI HTTP total-transfer deadlines, retries, and the package-publish override.
- `content-rights-proxy.md`: Hermit content-rights proxy deadline, body coverage, and archive recovery.
- `catalog-taxonomy.md`: stored category, author topic, browse ordering, and correction contract.
- `ci.md`: PR check and production deploy audit-tag policy.
- `rate-limiting.md`: HTTP quota buckets, batching, switches, and truthful rate-limit headers.
- `http-error-semantics.md`: publish-path 4xx/503 mapping for transient Convex failures and the CLI retry contract.
- `arktype-validation-contract.md`: what arktype-backed validation promises publishers, the global arktype config, and the arktype 3 upgrade record.
- `manual-testing.md`: maintainer CLI smoke checklist.
- `dev-worktrees.md`: disposable Worktrunk/Codex worktree lifecycle contract.
- `dev-seeding.md`: local development fixture seeding ownership rules.
- `feature-flags.md`: Krill Switch SSR, hydration, context, and fallback contract.
- `mintlify.md`: docs publishing setup notes.
- `openclaw-docs-extraction.md`: CLAW-89 extraction classification.
- `deploy.md`: maintainer deploy checklist for the ClawHub project.
- `security-moderation.md`: detailed moderation implementation and scanner behavior notes.
- `publication-outcome-alerts.md`: terminal publish-attempt outcome rollup, failure classes, and alert rules.
- `readme-image-proxy.md`: README image host allow-list, `img` and `source` handling, and package-relative resolution.
- `webhook.md`: Discord webhook environment and payload notes.
- `plans/plugins.md`: long-term OpenClaw plugin hosting plan.
- `regression-notes/`: regression guard notes.
  - `2026-08-06-discovery-icon-hierarchy.md`: discovery icon policy across content types, viewports, and loading states.
- `superpowers/`: install-surface design history.
