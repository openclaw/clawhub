# Retained plain TXT report

Keep this report, raw responses, logs and patches in an ignored task artifact
directory. Do not commit generated proof, fixture snapshots or media.

Include:

- UTC date, input change, mode, authority boundary, source docs/history URLs and
  source SHAs; distinguish released provenance from current candidate bases.
- Exact discovery/ranking queries, cursor/page history, completeness and scope.
- Complete official census, bundled/catalog reconciliation, and three ranked
  non-official names with download totals and observation time.
- One row per selected/skipped/blocked plugin: classification evidence, family,
  release, repository, subpath, base SHA, source/provenance confidence,
  applicability decision and reason. Preserve unknowns, not just counts.
- Every real unified candidate diff, including added/deleted files; explicit
  no-op reasons where no patch exists. Group by repository without losing
  package/subpath attribution.
- Checks actually run and their outcomes, exact candidate bytes/ref, skipped
  checks, unrelated failures and limitations. State whether a core requirement
  is incomplete rather than calling partial discovery ready.
- For dry runs: empty successful PR list and explicit confirmation of zero
  plugin remote mutations, plus how anonymous/read-only access was enforced.
- For publication: actual verified successful PR URLs/state/head, existing PRs
  reused, authorization refusals, failures, exact-head CI/review outcomes and
  pending actions. Never substitute intended URLs or branch names for PRs.
- Source/helpers, tests, skill/docs and generated-artifact file/line totals
  separately; adds versus removes; UI yes/no; cleanup and retained locations.

Deliver through the current authorized attachment route or supported collection
handoff. State an attachment/transfer blocker honestly and preserve the file.
