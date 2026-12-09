# Local-only loading validation (no plugin PR)

Use this path for a dry run. It does not publish a branch or install a plugin.
Read ClawHub's current CONTRIBUTING Crabbox section, the installed
`crabbox-provider-preflight` skill and the selected Crabbox owner's canonical
workflow before allocating. Documentation recipes and enforced admission are
different: a PR-oriented checkout recipe does not make a PR a schema-placement
requirement, but an actual source/custody/isolation refusal is a blocker.

## Prerequisites, before candidate work

1. Resolve `scripts/crabbox-wrapper.mjs`'s selected executable, version,
   `run --help`, masked effective configuration and
   `doctor --provider aws --json` through that same owner. Keep stdout and exit
   status separately. A healthy doctor does not prove resource admission.
   Check supported class/type, resource minima, source transport, hydration,
   artifact collection, cross-flag constraints and automatic release.
2. Select an explicit task-scoped class, not an inherited default.
   Preserve the creation floor of at least 16 GiB
   (`--min-memory-mib 16384`) and any stronger workload requirement. Never lower
   that floor to clear an HTTP 422. A failure to verify minima through
   `DescribeInstanceTypes` is an allocation-service verification failure, not
   proof that the named machine has insufficient RAM. Compare successful
   same-provider receipts and diagnose the owning boundary before retrying.
3. Freeze the exact invocation only after help/config/source inspection. On the
   native AWS owner, standalone `--script`, `--no-sync`, `--no-hydrate`,
   explicit class/minima and automatic release support a task-owned payload.
   Do not request `--lease-output` without `--keep`; prefer automatic cleanup
   with `--stop-after always` rather than retaining compute for editing.
   Use distinct success/failure download destinations. Check argument
   combinations before allocation with the owner's allocation-free validation
   when available; `run --preflight` can allocate and is not a doctor substitute.
4. Choose the proof boundary below and verify the provider's source/isolation
   admission permits it. Use only public source and explicit data payloads, no
   hydration, environment-profile files, credential helpers or host HOME mounts.
   Refuse unknown source custody. A clean environment alone is not an OS sandbox.
   Pin source refs and input hashes; validate archive paths before extraction.
   Finish the complete payload and shell syntax checks before acquiring compute.

Check: the exact invocation, isolated execution boundary, resource requirement,
collection paths and cleanup owner are known. If a prerequisite fails, continue
independent source work but retain the runtime check as blocked.

For the dependency-heavy host tests below, a task-scoped native AWS invocation is:

```sh
CRABBOX_ENV_ALLOW=CI node scripts/crabbox-wrapper.mjs run \
  --provider aws --target linux --arch amd64 \
  --class standard --min-memory-mib 32768 --min-vcpus 8 \
  --network public --tailscale=false --tailscale-exit-node='' \
  --tailscale-exit-node-allow-lan-access=false \
  --no-sync --no-hydrate --stop-after always --ttl 30m --idle-timeout 10m \
  --label plugin-loading-data-proof --script <sealed-data-proof.sh> \
  --download results.tgz=<success.tgz> \
  --download-on-failure results.tgz=<failure.tgz>
```

Recheck these flags against the selected owner, not an ambient executable.
This requests a stronger memory floor than the minimum; it does not attest the
actual machine. The reviewed script must implement the data-only steps below,
require a fresh private HOME and an allowlisted environment, and check the
IMDSv2 IAM credentials endpoint returns 404 before dependency setup. Require
empty instance-role configuration and public networking with no Tailscale
overrides. Keep the script and result paths task-owned. This command is not an
admission shortcut for untrusted factories or a claim that doctor verified the
entire class candidate batch.

## Default: real descriptors as inert data, owning host code

This proves actual schema placement without executing third-party plugin code.
Do not replace real schemas with names-only or tiny synthetic candidate schemas.

1. Read each actual before/after manifest as bytes. Extract each active tool's
   real `name`, `description`, `parameters` and placement/admission flags into
   a task-private JSON descriptor snapshot. Derive it from inspected source
   literals/AST without importing modules, executing plugin code or running
   hooks. For declarative schema constructors, accept only inspected literal
   forms and a fixed trusted constructor allowlist; reject arbitrary expressions. Preserve dynamic defaults using explicit, source-backed configuration;
   unresolved expressions block that mode. Alternatively reuse a hash-bound
   descriptor receipt from an already authorized isolated factory run.
   Record source paths/SHAs, extraction method and each default/conditional mode.
2. In an admitted disposable executor, load only the pinned OpenClaw host and
   the data snapshots. Use its existing `src/plugins/tools.optional.test.ts`
   harness, `createNamedToolEntry`, `setRegistry` and
   `installToolManifestSnapshots` to register descriptor-backed tool objects.
   Their execute callbacks must throw. Install normalized **actual** manifest
   metadata with `normalizePluginToolMetadata`, not manually assigned loading
   ranks. Resolve via `resolvePluginTools` so declaration, admission and
   `contracts.tools` ordering reach the production metadata projection.
   Read the current harness helpers before adapting a task-only test.
3. Pass the resolved objects to
   `createAgentHarnessToolSurfaceRuntimeCore(...).compactTools(...)` from
   `src/agents/harness/tool-surface-bridge.ts`, or its current owning equivalent.
   Inspect `runtime.toolSearchCatalogRef.current` and the owning catalog lookup,
   not just manifest JSON. Always call `runtime.cleanup()` in a finally block.
   Run the host's existing surface-planning tests alongside the candidate test.
   Do not copy/reimplement the allocator and call that production behavior.
4. Assert before/after registration names, order, schemas and admission flags
   are identical, apart from the selected loading metadata. Exercise every
   relevant conditional/alias mode. Without explicit selectors, verify selected
   schemas become direct when they fit, while nonselected tools remain deferred.
   Verify all eligible tools remain exact-name discoverable, including overflow.
5. Run candidates together plus generic competing plugins through the real
   shared allocator. Assert the source-owned byte budget, per-plugin fairness,
   contract ordering and spare-share redistribution. Force at least one actual
   requested schema to overflow, then resolve it from the catalog. Compare
   reversed plugin enumeration to detect accidental insertion-order favoritism.
   Use synthetic competitors, never synthetic replacements for candidate schemas.
6. Check explicit include/exclude selectors, Tool Search disabled, direct-only
   tools and Code Mode against current source. Report native-harness/provider
   coverage separately; a generic host planner does not test Codex/Claude APIs.

Check: save exact input/output hashes, named assertions, direct/deferred names,
catalog lookup results, budget/fairness observations and terminal test exits.
Label this **data-based production placement proof, not factory execution**.
It validates the manifest change on real descriptors, not plugin initialization,
execution callbacks, live providers or the full Gateway.

## Optional stronger boundary: factory construction

Execute real plugin factories only when the disposable workflow expressly admits
untrusted local source without a PR and its isolation is actually enforced.
Do not turn a PR requirement/refusal into a reason to publish during a dry run.
Keep factory construction in a credential-free, network-fenced sandbox; retain
measured enforcement checks, dependency pins and any source projections.
Disable install hooks and do not invoke execute callbacks or live providers.
Preserve aliases and conditional registration from the original registrar.

If dependencies must be projected away, record every removed import/stub and
hash the unchanged factory/schema bodies. Call that source-derived construction,
not an unmodified full-plugin runtime test. Feed its actual descriptor output
through the production placement path above. If full factory execution is
unavailable, report that limit without silently substituting an eligibility
fixture or marking an explicitly required factory check complete.

## Execute, collect, release

Acquire only immediately before the sealed test. Before dependency preparation,
record actual CPU/RAM and compare them to the admitted request; fail on a smaller
machine. Keep credentials out of both guest environment and payload, check the
chosen isolation enforcement, then run the finite tests. Collect logs and hashes
before automatic release; verify the exact lease is released and cleanup is
complete, including on failure/timeout. Reconcile an uncertain run/lease before
retrying. Never leave compute idle during edits, review or model-trial waits.
