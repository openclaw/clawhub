# Tool loading applicability checklist

Re-read the current [Tool Search docs](https://docs.openclaw.ai/tools/tool-search),
[manifest capabilities](https://docs.openclaw.ai/plugins/manifest/capabilities)
and [SDK tools](https://docs.openclaw.ai/plugins/sdk-overview/tools-and-commands).
Pin the corresponding OpenClaw source SHA and inspect registration types,
manifest validation, catalog construction and loading selection tests. The
contract can evolve; do not replace source inspection with this checklist.

1. Identify whether the request covers automatic deferral, always-loaded feature
   adoption, or both; assess each independently. Inspect actual registration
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
5. Read the original change and later fixes to distinguish required repair from
   requested feature adoption. Optional loading metadata can be applicable even
   when automatic deferral already works. Derive an everyday entrypoint set from
   plugin-owned capability declarations, prompt builders, tool-selection guidance
   or measured usage, and record the selection rule and evidence. Preserve the
   existing contract order unless that evidence also specifies priority. Do not
   guess hot tools, mark every tool by default, promote MCP bundles to native
   tools, force `direct-only`, reorder registrations or enlarge the host budget.
   If a choice lacks evidence, name that missing choice instead of dismissing all
   optional adoption or manufacturing a diff.
6. For an applicable migration or adoption, pass the actual before/after manifests
   and constructed tool factories through the owning metadata and surface-planning
   path. Verify declared names, direct versus deferred placement, shared-budget
   fairness and searchable overflow. Preserve admission flags, registration order,
   conditional tools and explicit selector/native-harness overrides. Eligibility
   alone does not prove always-loaded adoption. State when only schema placement,
   not execute callbacks or live providers, was exercised.

Automatic deferral may already be implemented by the host for unmarked native
tools. Prove that from the current registration, eligibility and planning owners;
that result neither proves nor rejects a requested always-loaded adoption.
Never change `optional` admission flags to simulate schema deferral. A no-op
decision requires inspected evidence for that candidate; an inaccessible source
stays unknown. Keep such skips distinct from skill implementation readiness and
disclose untested non-empty-patch or publication branches.
