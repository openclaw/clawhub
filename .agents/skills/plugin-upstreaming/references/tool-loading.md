# Tool loading applicability checklist

Re-read the current [Tool Search docs](https://docs.openclaw.ai/tools/tool-search),
[manifest capabilities](https://docs.openclaw.ai/plugins/manifest/capabilities)
and [SDK tools](https://docs.openclaw.ai/plugins/sdk-overview/tools-and-commands).
Pin the corresponding OpenClaw source SHA and inspect registration types,
manifest validation, catalog construction and loading selection tests. The
contract can evolve; do not replace source inspection with this checklist.

1. Identify the exact requested deferral migration and its source change before
   considering optional always-loaded preferences. Inspect actual registration
   factories, manifest contracts and configuration-dependent branches. Count the
   real native tools, separating default tools, opt-in aliases, MCP tools and
   mutually exclusive modes. Do not infer a required migration from a tool-count
   heuristic unless the current contract actually defines that threshold.
2. Separate **deferral eligibility** from **always-loaded preference**. Verify
   how a registered plugin tool enters the searchable catalog, including
   `catalogMode`, wrappers/factories and any host-owned eligibility rules.
   Do not add a fabricated `defer` or `alwaysVisible` registration option.
3. The manifest's `toolMetadata.<name>.loading: "always"` requests direct schema
   loading; unmarked tools remain deferred/searchable when eligible. Verify the
   current shared byte budget, per-plugin fairness, unused-share redistribution
   and `contracts.tools` order. Record the current number, source and checked
   date in run evidence, not as a timeless budget copied into each plugin.
4. Check explicit Tool Search include/exclude selectors, Code Mode, direct-only
   exceptions and Codex/Claude native deferral separately. A loading preference
   is neither permission nor a promise to fit the shared budget in every run.
5. Read the original change and later fixes to establish whether an edit is
   required at all. A new optional loading preference is not itself a required
   SDK migration. Do not choose hot tools subjectively, set every tool always
   loaded, promote MCP bundles to native tools, force `direct-only`, reorder
   registrations or enlarge the budget merely to create a diff. Preserve the
   correct existing default when no objective migration applies.
6. For an applicable migration, verify declared names match registered names,
   metadata survives any generated-manifest path, and eligible tools still
   discover/execute when over budget. Check non-selected tools remain unchanged
   and explicit policy/selector/native-harness behavior is preserved.

An explicit deferral migration may already be implemented by the host for
unmarked native tools. Prove that from the current registration, eligibility and
planning owners; do not substitute an always-loaded preference analysis for it.
Never change `optional` admission flags to simulate schema deferral. A no-op
decision requires inspected evidence for that candidate; an inaccessible source
stays unknown. Keep such skips distinct from skill implementation readiness and
disclose untested non-empty-patch or publication branches.
