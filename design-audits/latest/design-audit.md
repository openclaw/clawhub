# ClawHub design audit

- Carapace: `v0.6.1`
- ClawHub commit: `0616fc6888c969c9a73963fe72f71bb0026ff092`
- Comparison base: `2319080afe11fc5e3ccacc98e01eeb1b5b806507`
- Generated: 2026-12-28T15:28:53.949Z
- Validation: passed

## Summary

- Errors: 0
- Warnings: 21
- Informational: 1
- Safe source fixes: 4

## Validation

- `bun run test:ui-contract`
- `bun run ci:static`
- `bun run ci:unit`
- `bun run ci:types-build`
- `bun run ci:playwright-smoke`

## Rendered routes

- `/`
- `/skills`
- `/plugins`

## Findings

### WARNING: `token/legacy-alias`

- Evidence: [src/components/dashboard/dashboardDailyReport.css](../../src/components/dashboard/dashboardDailyReport.css#L36)
- Kind: mechanical
- Finding: New code depends on migration-only alias --line.
- Remediation: Use the equivalent canonical --oc-* semantic token.
- Contract: `openclaw-design-system/references/consumer-adapters.md`

### WARNING: `token/legacy-alias`

- Evidence: [src/components/dashboard/dashboardDailyReport.css](../../src/components/dashboard/dashboardDailyReport.css#L36)
- Kind: mechanical
- Finding: Confirmed and fixed all six supplied alias warnings in the daily-report styles.
- Remediation: Applied equivalent canonical border and elevated-surface tokens.
- Contract: `openclaw-carapace/references/consumer-adapters.md`

### WARNING: `token/legacy-alias`

- Evidence: [src/components/dashboard/dashboardDailyReport.css](../../src/components/dashboard/dashboardDailyReport.css#L37)
- Kind: mechanical
- Finding: New code depends on migration-only alias --surface.
- Remediation: Use the equivalent canonical --oc-* semantic token.
- Contract: `openclaw-design-system/references/consumer-adapters.md`

### WARNING: `token/legacy-alias`

- Evidence: [src/components/dashboard/dashboardDailyReport.css](../../src/components/dashboard/dashboardDailyReport.css#L53)
- Kind: mechanical
- Finding: New code depends on migration-only alias --line.
- Remediation: Use the equivalent canonical --oc-* semantic token.
- Contract: `openclaw-design-system/references/consumer-adapters.md`

### WARNING: `token/legacy-alias`

- Evidence: [src/components/dashboard/dashboardDailyReport.css](../../src/components/dashboard/dashboardDailyReport.css#L69)
- Kind: mechanical
- Finding: New code depends on migration-only alias --line.
- Remediation: Use the equivalent canonical --oc-* semantic token.
- Contract: `openclaw-design-system/references/consumer-adapters.md`

17 additional non-error findings are retained in JSON.
