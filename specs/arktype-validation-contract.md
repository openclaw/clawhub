---
summary: "What ClawHub's arktype-backed validation promises publishers, and how the arktype 3 upgrade preserved it."
read_when:
  - Upgrading arktype or changing arktype configuration
  - Changing parseArk, formatArkErrors, or Template manifest issue mapping
  - Adding a module that imports a value from arktype
---

# Arktype validation contract

ArkType defines the shared schemas in `packages/schema`, which Convex, the site, the
public CLI and the admin CLI all load. Which uploads and requests ClawHub accepts, and
the text and codes publishers receive when one is rejected, are part of ClawHub's API
contract. They must not change as a side effect of a library upgrade. An older CLI and
a newer backend (or the reverse) run different arktype versions for a while after each
upgrade, because the CLI is released separately and the backend only picks up a new
version at its next Convex deploy.

## Invariants

- **Acceptance.** `number` accepts `Infinity` and `-Infinity` and rejects `NaN`, as
  arktype 2 did. Publishers can produce non-finite numbers: YAML spells them `.inf` and
  `.nan`, and `JSON.parse` turns an overflowing literal such as `1e999` into `Infinity`.
  Fields that must be finite check it themselves with ClawHub's own codes (Template MCP
  timeouts: `template_v1_invalid_timeout`; agent heartbeat and human-delay settings:
  `template_v1_invalid_agent_settings`).
- **One global configuration.** `packages/schema/src/arkConfig.ts` configures arktype
  for every runtime. Arktype 3 freezes its configuration when the first Type is created
  and throws if `configure()` is later called with a different one, so every module
  that imports a value from `arktype` imports the config module first: `./arkConfig.js`
  inside `packages/schema/src` and `packages/clawhub/src/schema`, and
  `clawhub-schema/arkConfig` elsewhere. `arkConfig.test.ts` enforces this for every
  source root, and checks the resulting number semantics in-process. The CLI ships
  `arkConfig` as one of its copied schema modules (`cli-schema-artifact.md`).
- **Error text comes from codes, not from arktype's current wording.** `arkProblems`
  in `packages/schema/src/ark.ts` turns arktype errors into one problem per failed
  location. A problem shows arktype's description only for node-level checks (`domain`,
  `unit`, `proto`, `pattern`, length and numeric bounds, `divisor`, and `predicate`
  errors that carry a description). Missing keys (`required`), undeclared keys, union
  and discriminant misses, and `ctx.mustBe` failures show the caller's fallback:
  `invalid value` from `formatArkErrors`, and "Manifest must match the strict Template
  v1 shape." for Template issues. Several failed checks at one location collapse into
  one undescribed problem; `+N more` counts failed checks, as it always did.
- **Template issue codes.** Every arktype shape failure is
  `template_v1_invalid_manifest_shape`; all other Template codes come from ClawHub's
  own checks after the shape passes.

`packages/schema/src/arktypeContract.test.ts` pins these at the real entry points:
CLAW.md frontmatter through `parseTemplateMarkdownDocument` and
`validateTemplateManifest`, skill and package publish payloads, plugin manifest
summaries, skill metadata, appeals and install telemetry, and admin featured
selections. It was recorded against arktype 2.2.10. When a snapshot there changes,
treat it as a publisher-visible change that needs an explicit decision.

## Arktype 3 upgrade (2.2.10 to 3.0.4)

Behavior changes in arktype 3 that touch what ClawHub uses, and how each was handled:

| arktype 3 change                                                          | Where ClawHub relies on it                                                                                                           | Outcome                                                                                                      |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `number` rejects `±Infinity`                                              | Every numeric field (Template timeouts and agent settings, publish file and artifact sizes, `importedAt`, plugin manifest summaries) | Preserved with `numberAllowsInfinity: true`                                                                  |
| Literal-union misses gain a description and the `discriminant` code       | Package `family` and `channel`, Template `session`, Clawdis `install.kind`, booleans                                                 | Preserved: fallback text by code                                                                             |
| Each failed check is its own error                                        | `number.integer >= 0` (featured selections, Endor counts)                                                                            | Preserved: grouped per location                                                                              |
| Undeclared keys use the `undeclared` code                                 | Every `"+": "reject"` object                                                                                                         | Preserved: fallback text by code                                                                             |
| Errors are plain objects; `ArkErrors` is not an array                     | `parseArk`, `formatArkErrors`, Template issue mapping                                                                                | Preserved: iteration, `count`, `path` and `description` read the same way                                    |
| Errors follow declaration order (was required keys sorted, then optional) | Any payload with several errors                                                                                                      | **Accepted:** same issues, different order; `formatArkErrors` may name a different three before `+N more`    |
| A union miss can be reported at the union rather than one branch's key    | Install telemetry (`event` matching no shape)                                                                                        | **Accepted:** `invalid value` instead of `roots: invalid value`; the CLI ignores telemetry failures          |
| Length bounds name their unit                                             | Featured selections (admin), Endor analysis (scanner)                                                                                | **Accepted:** `at most 8 items` instead of `at most length 8`; no publisher payload has length bounds        |
| `string.email` / `string.url` tightened                                   | Not used                                                                                                                             | No effect                                                                                                    |
| `@ark/*` packages merged into `arktype`                                   | The Vite Safari `in`-operator patch, which listed `@ark/*` files                                                                     | Replaced by a rewrite of every `"key" in value` in arktype's own modules (`scripts/lib/safariInOperator.ts`) |

Not affected because ClawHub does not use them: `ctx.reject` strings, configured
messages, `onUndeclaredKey: "delete"`, defaults, morphs, date keywords,
`string.numeric`, `object.json`, `"@"` keys, `clone`, `toJsonSchema`.

### Mixed versions during rollout

Acceptance and error codes are identical on both sides, so an arktype 2 CLI talking
to an arktype 3 backend (or the reverse) accepts and rejects the same payloads. The
only differences a publisher could notice are the accepted ones above: the order of
several errors in one message, and which three are named before `+N more`.

## Safari `in`-operator patch

Older Safari/WebKit failed to parse some minified `"key" in value` expressions in
arktype's code (#1554), which blocked the whole site. The Vite plugin rewrites every
such expression in arktype's modules (arktype 3's `arktype/out`, arktype 2's
`@ark/*/out`, and the dev pre-bundle) to `Reflect.has(value, "key")`, which looks the
key up the same way and throws the same `TypeError` for non-objects.
`scripts/lib/safariInOperator.test.ts` checks the rewrite against the installed
arktype, so an upgrade that moves arktype's files fails a test instead of silently
leaving the patch inert, as the arktype 3 file layout would have.
