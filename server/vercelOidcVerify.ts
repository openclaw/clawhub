import { createRemoteJWKSet, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from "jose";

// Intended behaviour lives in specs/skills-sh-vercel-oidc-identity.md.
//
// This is a port of `verifyVercelOidcToken` from @vercel/oidc 4.0.8, restricted
// to the call shape ClawHub uses (exact project, owner and environment strings),
// onto the jose version the app already ships. @vercel/oidc 5 moved the function
// to the separate @vercel/oidc-verify package, which also rejects tokens that
// carry an `act` claim unless an audience is passed. This port keeps the 4.0.8
// accept/reject decisions, including accepting `act`, so the upgrade does not
// change which tokens pass. Tighten deliberately and update the spec if needed.

const VERCEL_OIDC_ISSUER = "https://oidc.vercel.com";
const VERCEL_OIDC_ALGORITHMS = ["RS256"];
// Same global key set as @vercel/oidc 4.0.8, for both global and team issuers.
const VERCEL_OIDC_JWKS = createRemoteJWKSet(new URL(`${VERCEL_OIDC_ISSUER}/.well-known/jwks`));

export type VercelOidcPayload = JWTPayload & {
  owner_id: string;
  project_id: string;
  environment: string;
  external_sub?: string;
  sub: string;
  aud: string;
  iss: string;
};

type VercelOidcExpectedIdentity = {
  projectId: string;
  ownerId: string;
  environment: string;
};

class VercelOidcTokenValidationError extends TypeError {
  readonly code = "ERR_VERCEL_OIDC_TOKEN_VALIDATION";

  constructor(message: string) {
    super(message);
    this.name = "VercelOidcTokenValidationError";
  }
}

export async function verifyVercelOidcToken(
  token: string,
  expected: VercelOidcExpectedIdentity,
  jwks: JWTVerifyGetKey = VERCEL_OIDC_JWKS,
) {
  for (const [option, value] of Object.entries(expected)) {
    // 4.0.8 refused to run with an empty expectation instead of matching it.
    if (typeof value !== "string" || value.length === 0) {
      throw new TypeError(`Expected ${option} to be a non-empty string`);
    }
  }
  // Signature, algorithm, `exp` and `nbf` (no clock tolerance). No audience,
  // subject or issuer option is passed, matching how ClawHub called 4.0.8.
  const result = await jwtVerify<VercelOidcPayload>(token, jwks, {
    algorithms: VERCEL_OIDC_ALGORITHMS,
  });
  const { iss } = result.payload;
  if (
    iss !== VERCEL_OIDC_ISSUER &&
    (typeof iss !== "string" || !iss.startsWith(`${VERCEL_OIDC_ISSUER}/`))
  ) {
    throw new VercelOidcTokenValidationError(
      `Expected Vercel OIDC token iss claim to be "${VERCEL_OIDC_ISSUER}" or to start with "${VERCEL_OIDC_ISSUER}/".`,
    );
  }
  assertClaim(result.payload.project_id, "project_id", expected.projectId);
  assertClaim(result.payload.environment, "environment", expected.environment);
  assertClaim(result.payload.owner_id, "owner_id", expected.ownerId);
  return result;
}

function assertClaim(actual: unknown, claim: string, expected: string) {
  if (actual !== expected) {
    throw new VercelOidcTokenValidationError(
      `Expected Vercel OIDC token ${claim} claim to be "${expected}".`,
    );
  }
}
