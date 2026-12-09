# skills.sh Test discovery: Vercel OIDC self-identity check

This note records the intended behaviour of the Vercel OIDC check in
`server/skillsShCatalogSource.ts` (`authorizeSkillsShCatalogTestRequest`) and
of its verifier, `server/vercelOidcVerify.ts`.

## What the check protects

The live Test discovery route, `POST /ops/skills-sh/catalog-test`, sends the
deployment's own Vercel OIDC token to skills.sh as a bearer credential. Before
it does, the route verifies that token and requires it to name the ClawHub
Vercel project (`prj_UVAJPNPYrBwTEkPJwkpEySsge8Mc`), the ClawHub team
(`team_pLdjXbfy0XvPRiNmAygTjTSH`), and the `test` environment. A runtime that
is not the ClawHub Test deployment therefore never presents a token to
skills.sh under this route.

- The token is not supplied by the operator who calls the route. It comes from
  `getVercelOidcToken()` with no audience: the Vercel request-context header
  `x-vercel-oidc-token`, then `VERCEL_OIDC_TOKEN_FILE`, then
  `VERCEL_OIDC_TOKEN`. No token exchange happens, so ClawHub never mints a
  token with a custom audience or an `act` claim on this path.
- Operator authorization is separate: the route requires a bearer credential
  that it forwards to the Convex Test operator endpoint.
- The route returns 404 unless `getSkillsShCatalogTestSourcePolicy` allows it,
  which requires the Test build marker and the Vercel `test` target
  environment. The production mirror route (`/ops/skills-sh/mirror-test` in
  production mode) uses `getVercelOidcToken()` but does not call this verifier.

## Verifier contract

`verifyVercelOidcToken(token, { projectId, ownerId, environment })` accepts a
token only when all of these hold:

- The JWS signature verifies against a key in
  `https://oidc.vercel.com/.well-known/jwks` (jose remote key set, default
  5 s fetch timeout, 30 s cooldown, 10 min cache), with `RS256` as the only
  allowed algorithm.
- `exp`, when present, is in the future and `nbf`, when present, is not, with no
  clock tolerance. Vercel always sets `exp`.
- `iss` is exactly `https://oidc.vercel.com` or starts with
  `https://oidc.vercel.com/` (global or team issuer mode).
- `project_id`, `owner_id`, and `environment` equal the expected strings
  exactly. Empty expectations are a programming error and throw.

It deliberately does not check `aud`, `sub`, `iat`, or `act`.

## Why ClawHub owns this code

`@vercel/oidc` 4.0.8 shipped `verifyVercelOidcToken`. Version 5 moved it to a
new package, `@vercel/oidc-verify` (0.1.0), which also rejects any token with
an `act` claim unless the caller passes an audience. ClawHub ported the 4.0.8
logic onto the `jose` it already depends on instead of adding that package.
The port keeps every 4.0.8 accept/reject decision for this call shape,
including accepting `act`, so the dependency upgrade does not change who
passes. `server/vercelOidcVerify.test.ts` pins those decisions.

## Changing it

Tightening is allowed but must be deliberate and recorded here:

- Rejecting `act` would match `@vercel/oidc-verify`. Vercel documents `act` as
  marking an exchanged token; the token on this path is never exchanged.
- Checking `aud` (`https://vercel.com/openclaw-foundation`), the team issuer
  (`https://oidc.vercel.com/openclaw-foundation`), and `sub` would match the
  stricter Convex-side verifier in `convex/lib/clawhubVercelOidc.ts`.

Do not loosen it: in particular, do not accept a different project, team, or
environment, other algorithms, or issuers outside `https://oidc.vercel.com`.

Open question: this check expects the OIDC `environment` claim `test`, which is
what a Vercel Custom Environment named `test` issues. The archive-manifest
boundary in `specs/spec.md` describes the permanent Test frontend as a
preview-target deployment whose OIDC environment is `preview`. Both
expectations predate this note and are unchanged by it.
