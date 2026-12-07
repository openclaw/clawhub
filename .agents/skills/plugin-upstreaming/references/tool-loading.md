# Tool loading applicability checklist

Re-read the current [Tool Search docs](https://docs.openclaw.ai/tools/tool-search),
[manifest capabilities](https://docs.openclaw.ai/plugins/manifest/capabilities)
and [SDK tools](https://docs.openclaw.ai/plugins/sdk-overview/tools-and-commands).
Pin the corresponding OpenClaw source SHA and inspect registration types,
manifest validation, catalog construction and loading selection tests. The
contract can evolve; do not replace source inspection with this checklist.

1. Separate **deferral eligibility** from **always-loaded preference**. Verify
   how a registered plugin tool enters the searchable catalog, including
   `catalogMode`, wrappers/factories and any host-owned eligibility rules.
   Do not add a fabricated `defer` or `alwaysVisible` registration option.
2. The manifest's `toolMetadata.<name>.loading: "always"` requests direct schema
   loading; unmarked tools remain deferred/searchable when eligible. Verify the
   current shared byte budget, per-plugin fairness, unused-share redistribution
   and `contracts.tools` order. Record the current number, source and checked
   date in run evidence, not as a timeless budget copied into each plugin.
3. Check explicit Tool Search include/exclude selectors, Code Mode, direct-only
   exceptions and Codex/Claude native deferral separately. A loading preference
   is neither permission nor a promise to fit the shared budget in every run.
4. Read the original change and later fixes before choosing hot tools. Mark only
   tools with evidence of frequent use or a justified entrypoint role; do not
   set every tool always loaded, promote MCP bundles to native tools, force
   `direct-only`, reorder registrations or enlarge the budget to create a diff.
   If usage evidence is missing, record that decision as unknown or retain the
   correct existing default. Not adopting an optional preference is not a bug.
5. For an applicable migration, verify declared names match registered names,
   metadata survives any generated-manifest path, and eligible tools still
   discover/execute when over budget. Check non-selected tools remain unchanged
   and explicit policy/selector/native-harness behavior is preserved.

A current plugin can already comply with deferral while requesting no always-
loaded schemas. A no-op cohort is a valid result if every entry was inspected;
unknown source or missing core coverage is not.
