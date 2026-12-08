/* @vitest-environment node */

import {
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  SignJWT,
  type JWTPayload,
  type JWTVerifyGetKey,
} from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import { verifyVercelOidcToken } from "./vercelOidcVerify";

const EXPECTED = {
  projectId: "prj_UVAJPNPYrBwTEkPJwkpEySsge8Mc",
  ownerId: "team_pLdjXbfy0XvPRiNmAygTjTSH",
  environment: "test",
};

const VALID_CLAIMS = {
  iss: "https://oidc.vercel.com/openclaw-foundation",
  aud: "https://vercel.com/openclaw-foundation",
  sub: "owner:openclaw-foundation:project:clawhub:environment:test",
  owner: "openclaw-foundation",
  owner_id: EXPECTED.ownerId,
  project: "clawhub",
  project_id: EXPECTED.projectId,
  environment: EXPECTED.environment,
};

type KeyPair = Awaited<ReturnType<typeof generateKeyPair>>;

let vercelKey: KeyPair;
let otherKey: KeyPair;
let jwks: JWTVerifyGetKey;

beforeAll(async () => {
  vercelKey = await generateKeyPair("RS256", { extractable: true });
  otherKey = await generateKeyPair("RS256", { extractable: true });
  jwks = createLocalJWKSet({
    keys: [{ ...(await exportJWK(vercelKey.publicKey)), kid: "vercel", alg: "RS256" }],
  });
});

async function sign(
  claims: JWTPayload,
  options: { key?: KeyPair; kid?: string; expiresAt?: number; notBefore?: number } = {},
) {
  const now = Math.floor(Date.now() / 1000);
  return await new SignJWT(claims)
    .setProtectedHeader({ alg: "RS256", kid: options.kid ?? "vercel", typ: "JWT" })
    .setIssuedAt(now - 60)
    .setNotBefore(options.notBefore ?? now - 60)
    .setExpirationTime(options.expiresAt ?? now + 3600)
    .sign((options.key ?? vercelKey).privateKey);
}

describe("verifyVercelOidcToken (port of @vercel/oidc 4.0.8)", () => {
  it("accepts a Vercel-signed token for the exact project, owner, and environment", async () => {
    const result = await verifyVercelOidcToken(await sign(VALID_CLAIMS), EXPECTED, jwks);
    expect(result.payload).toMatchObject({
      project_id: EXPECTED.projectId,
      owner_id: EXPECTED.ownerId,
      environment: "test",
    });
  });

  it("accepts both the global and team issuer forms", async () => {
    for (const iss of ["https://oidc.vercel.com", "https://oidc.vercel.com/openclaw-foundation"]) {
      await expect(
        verifyVercelOidcToken(await sign({ ...VALID_CLAIMS, iss }), EXPECTED, jwks),
      ).resolves.toBeTruthy();
    }
  });

  it.each([
    ["a foreign host", "https://oidc.example.com"],
    ["a lookalike host", "https://oidc.vercel.com.example.com"],
    ["a path without the separator", "https://oidc.vercel.comx/team"],
    ["plain http", "http://oidc.vercel.com"],
  ])("rejects an issuer on %s", async (_label, iss) => {
    await expect(
      verifyVercelOidcToken(await sign({ ...VALID_CLAIMS, iss }), EXPECTED, jwks),
    ).rejects.toThrow(/iss claim/);
  });

  it("rejects a token without an issuer", async () => {
    const { iss: _iss, ...claims } = VALID_CLAIMS;
    await expect(verifyVercelOidcToken(await sign(claims), EXPECTED, jwks)).rejects.toThrow(
      /iss claim/,
    );
  });

  it.each([
    ["project_id", { project_id: "prj_someoneElse" }],
    ["owner_id", { owner_id: "team_someoneElse" }],
    ["environment", { environment: "production" }],
    ["environment", { environment: "preview" }],
  ])("rejects the wrong %s", async (claim, override) => {
    await expect(
      verifyVercelOidcToken(await sign({ ...VALID_CLAIMS, ...override }), EXPECTED, jwks),
    ).rejects.toThrow(new RegExp(`${claim} claim`));
  });

  it.each(["project_id", "owner_id", "environment"] as const)(
    "rejects a token missing %s",
    async (claim) => {
      const claims: JWTPayload = { ...VALID_CLAIMS };
      delete claims[claim];
      await expect(verifyVercelOidcToken(await sign(claims), EXPECTED, jwks)).rejects.toThrow(
        new RegExp(`${claim} claim`),
      );
    },
  );

  it("rejects an expired token with no clock tolerance", async () => {
    const now = Math.floor(Date.now() / 1000);
    await expect(
      verifyVercelOidcToken(await sign(VALID_CLAIMS, { expiresAt: now - 1 }), EXPECTED, jwks),
    ).rejects.toMatchObject({ code: "ERR_JWT_EXPIRED" });
  });

  it("rejects a token that is not yet valid", async () => {
    const now = Math.floor(Date.now() / 1000);
    await expect(
      verifyVercelOidcToken(await sign(VALID_CLAIMS, { notBefore: now + 300 }), EXPECTED, jwks),
    ).rejects.toMatchObject({ code: "ERR_JWT_CLAIM_VALIDATION_FAILED", claim: "nbf" });
  });

  it("rejects a token signed by a key outside the Vercel key set", async () => {
    await expect(
      verifyVercelOidcToken(await sign(VALID_CLAIMS, { key: otherKey }), EXPECTED, jwks),
    ).rejects.toMatchObject({ code: "ERR_JWS_SIGNATURE_VERIFICATION_FAILED" });
    await expect(
      verifyVercelOidcToken(
        await sign(VALID_CLAIMS, { key: otherKey, kid: "unknown" }),
        EXPECTED,
        jwks,
      ),
    ).rejects.toMatchObject({ code: "ERR_JWKS_NO_MATCHING_KEY" });
  });

  it("rejects a tampered payload", async () => {
    const [header, , signature] = (await sign(VALID_CLAIMS)).split(".");
    const forged = Buffer.from(
      JSON.stringify({ ...VALID_CLAIMS, project_id: "prj_forged", exp: 9_999_999_999 }),
    ).toString("base64url");
    await expect(
      verifyVercelOidcToken(`${header}.${forged}.${signature}`, EXPECTED, jwks),
    ).rejects.toMatchObject({ code: "ERR_JWS_SIGNATURE_VERIFICATION_FAILED" });
  });

  it("rejects algorithms other than RS256", async () => {
    const ecKey = await generateKeyPair("ES256", { extractable: true });
    const ecJwks = createLocalJWKSet({
      keys: [{ ...(await exportJWK(ecKey.publicKey)), kid: "vercel", alg: "ES256" }],
    });
    const token = await new SignJWT(VALID_CLAIMS)
      .setProtectedHeader({ alg: "ES256", kid: "vercel" })
      .setExpirationTime("1h")
      .sign(ecKey.privateKey);
    await expect(verifyVercelOidcToken(token, EXPECTED, ecJwks)).rejects.toMatchObject({
      code: "ERR_JOSE_ALG_NOT_ALLOWED",
    });
    const unsigned = `${Buffer.from(JSON.stringify({ alg: "none" })).toString("base64url")}.${Buffer.from(
      JSON.stringify(VALID_CLAIMS),
    ).toString("base64url")}.`;
    await expect(verifyVercelOidcToken(unsigned, EXPECTED, jwks)).rejects.toThrow();
  });

  it("does not check the audience, as ClawHub's 4.0.8 call passed none", async () => {
    await expect(
      verifyVercelOidcToken(
        await sign({ ...VALID_CLAIMS, aud: "https://some-other-recipient.example" }),
        EXPECTED,
        jwks,
      ),
    ).resolves.toBeTruthy();
  });

  // @vercel/oidc-verify 0.1.0 rejects this token because no audience is passed.
  // 4.0.8 accepted it, and so does this port; see the spec before changing it.
  it("accepts a token that carries an act claim, matching 4.0.8", async () => {
    const result = await verifyVercelOidcToken(
      await sign({ ...VALID_CLAIMS, act: { sub: "owner:other:project:other:environment:x" } }),
      EXPECTED,
      jwks,
    );
    expect(result.payload.act).toBeDefined();
  });

  it("refuses to run with an empty expectation", async () => {
    const token = await sign(VALID_CLAIMS);
    for (const key of ["projectId", "ownerId", "environment"] as const) {
      await expect(verifyVercelOidcToken(token, { ...EXPECTED, [key]: "" }, jwks)).rejects.toThrow(
        new RegExp(`Expected ${key}`),
      );
    }
  });
});
