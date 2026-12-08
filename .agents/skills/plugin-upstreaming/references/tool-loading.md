# Tool loading eligibility, selection and patching

Re-read the current [Tool Search docs](https://docs.openclaw.ai/tools/tool-search),
[manifest capabilities](https://docs.openclaw.ai/plugins/manifest/capabilities)
and [SDK tools](https://docs.openclaw.ai/plugins/sdk-overview/tools-and-commands).
Pin the OpenClaw source SHA and inspect registration types, manifest validation,
catalog construction and loading selection tests. Check local-only validation
prerequisites before candidate work using [local validation](local-validation.md).

## Gate eligibility before selecting entrypoints

1. Write the change's operator scope separately from the SDK contract. For
   **tool deferral / always-visible native-tool loading adoption across the
   complete official plugin registry cohort**, this skill's documented rollout
   uses **more than five distinct declared native names** as its default operator
   screening rule, even when the request does not repeat a cutoff. Check the
   inspected manifest's `contracts.tools` before selecting entrypoints. This is
   not an SDK requirement or a universal predicate for other changes; automatic
   deferral has no inferred five-tool SDK threshold. Explicit instructions for a
   different change or rollout own their scope and eligibility predicate.
2. Record declared native names/count, default active names/count, conditional
   modes and opt-in aliases separately. A manifest with more than five declared
   tools can have five default active tools and still meet this rollout's gate.
   Conversely, useful everyday tools do not make a smaller declared set eligible.
   MCP-only bundles are not native registrations. Missing, duplicate, malformed
   or unverified declarations are unknown, not zero or compliant.
3. Check current source and host ownership before deciding applicability. Skip
   an already-adopted entry when the requested entrypoints already carry the
   metadata; do not manufacture another diff. Check host-owned placement,
   direct-only exceptions, aliases and configuration-dependent registration.
   An automatic-deferral no-op does not rule out separately requested adoption.
   Preserve deliberate compatibility floors; unsupported host APIs, inaccessible
   source or unresolved provenance block a patch rather than justify guessing.
4. Only after this gate passes, choose a minimal everyday entrypoint set from
   plugin-owned prompt builders, capability declarations, selection guidance or
   measured usage. Record the evidence and selection rule. If evidence cannot
   distinguish everyday tools from administration or escalation, leave the
   selection unknown. Never choose by vendor identity or tool-name similarity,
   mark all tools by default, or use a known answer as evidence.

Check: every census row has a gate disposition and reason; eligible rows have a
separate supported selection or a named missing choice. The official-only census
remains the entire cohort, including unknowns; do not replace blocked entries.

## Preserve the owning contract

The supported preference is `toolMetadata.<name>.loading: "always"`. Verify it
against the pinned SDK. Unmarked eligible tools remain deferred/searchable.
Inspect the current shared byte budget, per-plugin fairness, unused-share
redistribution and `contracts.tools` order; retain the number, source and checked
date in run evidence rather than copying a timeless budget into plugins.

Check explicit Tool Search include/exclude selectors, Code Mode, direct-only
exceptions and native-harness deferral separately. Loading is neither admission
nor a guarantee that a schema fits the shared budget. Do not change `optional`,
invent `defer`/`alwaysVisible`, reorder registrations/contracts or enlarge the
host budget to force the desired outcome.

## Patch only selected loading fields

Keep the original manifest bytes and write a new output file:

```sh
python3 .agents/skills/plugin-upstreaming/scripts/manifest_loading.py \
  <before.json> <after.json> <selected-name> <selected-name>
diff -u --label a/openclaw.plugin.json --label b/openclaw.plugin.json \
  <before.json> <after.json>
```

The helper validates declared names, edits source spans, and compares the
duplicate-preserving parsed result with only the intended metadata changes.
With absent metadata and an indented `contracts` property, two compact entries
insert exactly four lines, removing none; no existing trailing-comma line changes.
Existing metadata retains unrelated fields and property order. Original
whitespace, line endings, duplicate keys outside edited paths, versions,
contracts and admission flags remain byte-for-byte untouched.

Reject ambiguous edited keys, malformed JSON, unsupported layouts or mixed line
endings instead of falling back to whole-document serialization. Inspect any
pre-existing duplicate-key diagnostic separately; this change must not erase its
evidence. Verify the unified diff contains only selected loading edits, and
compare the helper output hash with the final candidate file before testing.

Check: actual before/after manifests and real tool definitions pass the owning
metadata/loading/surface path in local validation, including nonselected and
conditional tools, shared-budget fairness and discoverable overflow. Retain
placement, factory-execution and live-provider limits as separate claims.
