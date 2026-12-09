# Auth Identity Invariants

ClawHub uses Convex Auth with GitHub OAuth for production user sessions.

## OAuth completion query parameter

The app-level OAuth code handler consumes `?code=` on every route, so `code` is
reserved for Convex Auth OAuth completion. Other flows must use a different query
parameter; CLI device login uses `user_code`. As defense in depth, the handler
explicitly ignores device-shaped codes (`XXXX-XXXX`).

## CLI device login

`POST /api/cli/device/code` returns `user_code` separately from `verification_uri`.
The verification URL does not carry the code. `/cli/device` does not copy
`user_code` or a legacy device-shaped `code` into the form. The signed-in user
types the code shown in their terminal. `describePending` then shows the token
label, the start time, and that approval creates a full API token. Authorize
stays disabled until that pending description is loaded. `describePending` does
not read the wall clock. A pending row stays pending and includes `expiresAt`.
The page disables Authorize and Deny when that time has passed. `approve` and
`deny` still reject an expired code.

The page reads the browser clock each time it arms the expiry timer, and again
when the tab becomes visible, because timers do not run while a device sleeps.
It does not schedule from a time kept in React state: a page opened before the
code was typed would then count from the older time and leave the buttons on
past expiry. The browser clock is compared with the server's `expiresAt` as is.
A browser clock that runs ahead turns the buttons off early, and one that runs
behind leaves them on until `approve` or `deny` rejects the code. That
rejection shows the same recovery line as a locally expired code: run
`clawhub login` again and type the new code. The pending query can still say
pending, because the rejected mutation does not keep the expiry write. The
page has no server time to correct this with, and `describePending` cannot
supply one.

Expired, used, and unknown codes each say what to do next: retype a mistyped
code, or run `clawhub login` again for a new one. After this page approves or
denies a code, the row leaves `pending` and `describePending` reports it as
used. The code field locks when that decision starts, and the label and start
time stay the ones for that code. A rejected attempt unlocks the field. The
page then shows only the result of that decision, not the used-code message.

A requested scope other than `read write` is rejected. Device login does not
issue a narrower token. The minted `apiTokens` row is the same full token a
signed-in user creates in settings.

Security invariant: a GitHub OAuth account may link to a ClawHub user only through
the auth-managed GitHub `providerAccountId`, which is the immutable GitHub
numeric account id stored in `authAccounts`. Mutable GitHub usernames and OAuth
profile email values are profile data, not account-linking keys.

The GitHub provider must keep `allowDangerousEmailAccountLinking: false`. This
prevents a fresh GitHub OAuth account whose profile exposes the same email as an
existing user from being attached to that user's ClawHub account. The visible
failure mode is a session whose GitHub login/avatar/handle belongs to one person
while persisted profile fields such as display name, bio, ownership, or API
tokens belong to another user.

The GitHub provider must also fail closed when the OAuth profile does not expose
a valid numeric `id`. Missing or malformed provider ids must never be coerced
into strings such as `"undefined"` and used as `authAccounts.providerAccountId`.
Malformed GitHub API responses during provider outages are authentication
failures, not anonymous or linkable GitHub identities.

When reading GitHub auth accounts for authorization-sensitive checks, duplicate
`authAccounts` rows for the same ClawHub user may only be treated as recoverable
when every row in a bounded reconciliation window has the same GitHub
`providerAccountId`. Any disagreement or overflow beyond that bounded window
means the account binding is ambiguous and must fail closed with
operator-visible diagnostics instead of choosing by creation time or any other
arbitrary tie breaker.

`users.me`, protected mutations, ownership checks, and API token issuance must
derive the actor server-side from Convex Auth (`getAuthUserId` via
`requireUser`/`getOptionalActiveAuthUserId`). They must not accept client-supplied
user ids, usernames, handles, or emails for authorization.

## Organization GitHub profile verification

Organization publisher GitHub links are profile metadata, not ClawHub account
identity or artifact provenance. GitHub OAuth requests `read:org` and uses the
access token only during the OAuth callback to fetch the signed-in user's active
organization memberships. ClawHub stores the resulting immutable GitHub
organization ids and current logins, but never stores the provider access token.

Refreshing memberships from settings is a GitHub reauthentication. Once code
redemption has replaced the browser session, a late token refresh from the
previous session must not overwrite or clear that replacement in storage. The
returning tab and a fresh tab must resolve the same user and the requested
publisher from that user's current memberships. Refresh does not itself link
an organization; the user selects a verified membership and saves it.

The guard lives in `patches/@convex-dev%2Fauth@<version>.patch` and is proved by
`src/components/AppProviders.session.test.tsx`. Every `@convex-dev/auth` bump
must carry the patch forward and keep that test passing. As of 2.1.0, the v2
client (`browser/sessionManager.ts`) still writes a refresh result without
checking that the presented refresh token is still the stored one, so moving to
v2 needs an equivalent guard rather than dropping the patch.

ClawHub deliberately stays on the v1 (`0.0.x`) line. v2 is a rewrite on Convex
components that keeps sessions and GitHub account links in new tables, so
adopting it would sign every user out and detach returning users from their
existing accounts, and its GitHub sign-in cannot request `read:org` or expose
the access token this verification needs. `.github/dependabot.yml` therefore
ignores semver-major `@convex-dev/auth` updates; any v2 move needs a reviewed,
staged migration plan first.

Changing an organization publisher's GitHub link requires both ClawHub
owner/admin access and a fresh server-side GitHub membership snapshot for the
selected immutable organization id. The stored login may determine the public
profile URL, but it must not grant publishing authority, Official status,
trusted-publishing authority, or source/artifact provenance.

Staff recovery for a personal publisher whose GitHub principal is no longer
accessible must not rewrite or merge Convex Auth `authAccounts` rows. The only
supported permanent recovery path is an admin-only personal publisher recovery
operation that requires both immutable GitHub `providerAccountId` values, verifies
that each maps unambiguously to exactly one ClawHub user, confirms staff identity
continuity verification, moves the previous user's handle/personal-publisher
pointer out of the way, links the publisher to the verified replacement user,
updates every bounded legacy `ownerUserId` row that remains authoritative for the
recovered publisher's direct-owner workflows, and writes an audit log. Recovery
must also transfer any active protected-handle reservation for the recovered
handle to the replacement user so subsequent profile synchronization cannot
reassert the former user's authority over that handle. Recovery
must fail closed if the replacement user's current personal publisher has content
or GitHub source state that would be orphaned by the handoff. It must also fail
closed if recovered publisher resources are already attributed to a third user,
or if the affected primary resource rows exceed the bounded single-transaction
limit; those cases require an explicit resumable migration before recovery.

## Docs auth token destination

The `/auth/docs` broker (Ask Molty) POSTs the signed-in user's ClawHub auth
token to a `return_to` origin. That origin is a bearer-token destination, so its
allowlist is a security boundary, not a convenience.

Permitted destinations (`src/lib/docsAuth.ts`):

- The fixed production docs origins: `https://clawhub.ai`,
  `https://documentation.openclaw.ai`, `https://docs.openclaw.ai`.
- A loopback origin (`http://localhost` / `http://127.0.0.1`) only when the app
  is itself served from a loopback origin. The allowance is coupled to the
  current app origin, not to a runtime env flag, so a public staging, preview,
  or misconfigured deployment can never POST the token to a localhost listener.

The deployed Content-Security-Policy `form-action`
(`src/lib/securityHeaders.ts`) must stay aligned with this allowlist: it lists
`'self'` plus the cross-origin docs hosts and must not include loopback origins
in production. The CSP is the browser-side backstop if the application allowlist
ever regresses.

The production script CSP is emitted per request by the TanStack Start server
entry so framework/runtime inline scripts can be nonce-tagged without reopening
global inline execution. Generate the nonce in the request context before router
creation, then use it for both the router's SSR options and the response header:
Start captures the nonce for hydration before the render callback runs.
Do not reintroduce a static global Vercel CSP with
script `'unsafe-inline'`. First-paint theme state is represented with a
server-readable preference cookie plus CSS media queries, not a pre-hydration
theme bootstrap script.

## Server-rendered package reads

Server-side package reads use Nitro's internal API proxy so the proxy supplies
its deployment identity without a separate request through deployment protection.
Read the original request headers through a bundler-visible server-only import;
portable production artifacts must not rely on an unbundled framework dependency.
Preserve the canonical client-IP headers so the proxy can attest the visitor's IP.

Deployment identity is not viewer authorization. Public catalog SSR must continue
to omit viewer cookies and authorization headers, while request-scoped package
reads preserve them for the backend's existing access checks. Browser reads keep
their same-origin fetch behavior. Do not weaken edge verification or private
package visibility to recover a failed server-rendered catalog.
