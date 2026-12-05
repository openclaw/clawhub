import { getFunctionName } from "convex/server";
import { describe, expect, it, vi } from "vitest";
import { createMockDb } from "../src/__tests__/helpers/convexDb";
import { getTestHandler } from "../src/__tests__/helpers/convexHandler";
import {
  claimPendingPublishAttemptChecksInternal,
  claimPrePublicationChecks,
  claimReadyPublishAttemptFinalizationRetryInternal,
  completePendingPublishAttemptChecksInternal,
  createPackagePublishAttemptInternal,
  createSkillPublishAttemptInternal,
  findExistingPublishAttemptForArtifactInternal,
  getPackagePublishAttemptStatusInternal,
  recordSkillPublishAttemptFinalizedInternal,
  releasePackagePublishAttemptFinalizationClaimInternal,
  releasePrePublicationChecksClaimInternal,
  releaseSkillPublishAttemptFinalizationClaimInternal,
} from "./publishAttempts";

const claimPendingChecksHandler = getTestHandler<unknown>(claimPendingPublishAttemptChecksInternal);
const completePendingChecksHandler = getTestHandler<unknown>(
  completePendingPublishAttemptChecksInternal,
);
const claimReadyFinalizationHandler = getTestHandler<unknown>(
  claimReadyPublishAttemptFinalizationRetryInternal,
);
const claimPrePublicationChecksHandler = getTestHandler<unknown>(claimPrePublicationChecks);
const releasePrePublicationChecksClaimHandler = getTestHandler<unknown>(
  releasePrePublicationChecksClaimInternal,
);
const releaseSkillFinalizationHandler = getTestHandler<unknown>(
  releaseSkillPublishAttemptFinalizationClaimInternal,
);
const releasePackageFinalizationHandler = getTestHandler<unknown>(
  releasePackagePublishAttemptFinalizationClaimInternal,
);
const recordSkillFinalizedHandler = getTestHandler<unknown>(
  recordSkillPublishAttemptFinalizedInternal,
);
const createSkillPublishAttemptHandler = getTestHandler<unknown>(createSkillPublishAttemptInternal);
const createPackagePublishAttemptHandler = getTestHandler<unknown>(
  createPackagePublishAttemptInternal,
);
const getPackagePublishAttemptStatusHandler = getTestHandler<unknown>(
  getPackagePublishAttemptStatusInternal,
);

const findExistingPublishAttemptForArtifactHandler = getTestHandler<unknown>(
  findExistingPublishAttemptForArtifactInternal,
);

function makeAttemptLookupCtx(
  attempts: Array<Record<string, unknown>>,
  options: { missingIds?: string[] } = {},
) {
  let requestedStatus = "";
  const indexQuery = {
    eq: vi.fn((field: string, value: unknown) => {
      if (field === "status") requestedStatus = String(value);
      return indexQuery;
    }),
  };
  return {
    db: {
      get: vi.fn(async (id: string) => (options.missingIds?.includes(id) ? null : { _id: id })),
      query: vi.fn(() => ({
        withIndex: vi.fn(
          (_indexName: string, buildQuery: (query: typeof indexQuery) => unknown) => {
            requestedStatus = "";
            buildQuery(indexQuery);
            return {
              order: vi.fn(() => ({
                take: vi.fn(async () =>
                  attempts.filter((attempt) => attempt.status === requestedStatus),
                ),
              })),
            };
          },
        ),
      })),
    },
  };
}

function makeClaimCtx(attempt: Record<string, unknown>) {
  return {
    db: {
      ...createMockDb(),
      get: vi.fn(async () => attempt),
    },
  };
}

const TARGETED_CLAIM_CASES = [
  {
    name: "pending-check",
    handler: claimPendingChecksHandler,
    status: "pending_checks",
  },
  {
    name: "ready-finalization",
    handler: claimReadyFinalizationHandler,
    status: "ready_to_finalize",
  },
] as const;

function makeTargetedClaimAttempt(
  status: (typeof TARGETED_CLAIM_CASES)[number]["status"],
  claimId: string,
) {
  return {
    _id: "publishAttempts:targeted",
    kind: "skill",
    status,
    userId: "users:publisher",
    slug: "demo-skill",
    displayName: "Demo Skill",
    version: "1.0.0",
    artifactFingerprint: "fingerprint",
    files: [],
    checkClaimId: claimId,
    checkClaimExpiresAt: Date.now() + 60_000,
    createdAt: Date.now(),
  };
}

describe("publishAttempts", () => {
  it("returns a finalized package attempt only for the exact actor, owner, and artifact", async () => {
    const result = {
      ok: true,
      packageId: "packages:demo",
      releaseId: "packageReleases:demo",
    };
    const attempt = {
      _id: "publishAttempts:demo",
      kind: "package",
      status: "finalized",
      userId: "users:publisher",
      ownerUserId: "users:owner",
      ownerPublisherId: "publishers:owner",
      packageId: result.packageId,
      packageReleaseId: result.releaseId,
      slug: "demo-claw",
      version: "1.0.0",
      artifactFingerprint: "exact-fingerprint",
      result,
    };
    const ctx = makeAttemptLookupCtx([attempt]);
    const args = {
      kind: "package",
      slug: "demo-claw",
      version: "1.0.0",
      userId: "users:publisher",
      ownerUserId: "users:owner",
      ownerPublisherId: "publishers:owner",
      artifactFingerprint: "exact-fingerprint",
    };

    await expect(findExistingPublishAttemptForArtifactHandler(ctx, args)).resolves.toMatchObject({
      attemptId: attempt._id,
      status: "finalized",
      reusable: true,
      packageId: result.packageId,
      releaseId: result.releaseId,
      result,
    });

    for (const mismatch of [
      { artifactFingerprint: "different-fingerprint" },
      { userId: "users:different" },
      { ownerUserId: "users:different" },
      { ownerPublisherId: "publishers:different" },
    ]) {
      await expect(
        findExistingPublishAttemptForArtifactHandler(ctx, { ...args, ...mismatch }),
      ).resolves.toBeNull();
    }
  });

  it("reports an exact terminal package attempt as non-reusable", async () => {
    const attempt = {
      _id: "publishAttempts:blocked",
      kind: "package",
      status: "blocked",
      userId: "users:owner",
      ownerUserId: "users:owner",
      packageId: "packages:demo",
      packageReleaseId: "packageReleases:demo",
      slug: "demo-claw",
      version: "1.0.0",
      artifactFingerprint: "exact-fingerprint",
    };

    await expect(
      findExistingPublishAttemptForArtifactHandler(makeAttemptLookupCtx([attempt]), {
        kind: "package",
        slug: "demo-claw",
        version: "1.0.0",
        userId: "users:owner",
        ownerUserId: "users:owner",
        artifactFingerprint: "exact-fingerprint",
      }),
    ).resolves.toMatchObject({
      attemptId: attempt._id,
      status: "blocked",
      reusable: false,
    });
  });

  it("does not reserve a package version for a hard-deleted publish target", async () => {
    const attempt = {
      _id: "publishAttempts:orphaned",
      kind: "package",
      status: "finalized",
      userId: "users:owner",
      ownerUserId: "users:owner",
      ownerPublisherId: "publishers:deleted",
      packageId: "packages:deleted",
      packageReleaseId: "packageReleases:deleted",
      slug: "@example/deleted-plugin",
      version: "1.0.0",
      artifactFingerprint: "old-fingerprint",
    };

    await expect(
      findExistingPublishAttemptForArtifactHandler(
        makeAttemptLookupCtx([attempt], {
          missingIds: ["packages:deleted", "packageReleases:deleted"],
        }),
        {
          kind: "package",
          slug: "@example/deleted-plugin",
          version: "1.0.0",
        },
      ),
    ).resolves.toBeNull();
  });

  it("returns the stored package artifact digest while publication is pending", async () => {
    const get = vi
      .fn()
      .mockResolvedValueOnce({
        _id: "publishAttempts:demo",
        kind: "package",
        userId: "users:publisher",
        packageId: "packages:demo",
        packageReleaseId: "packageReleases:demo",
        slug: "demo-claw",
        version: "1.0.0",
        status: "pending_checks",
        checks: {
          trufflehog: { status: "pending" },
          clawscan: { status: "pending" },
        },
      })
      .mockResolvedValueOnce({ clawpackSha256: "a".repeat(64) });

    await expect(
      getPackagePublishAttemptStatusHandler(
        {
          db: {
            normalizeId: vi.fn(() => "publishAttempts:demo"),
            get,
          },
        },
        { attemptId: "publishAttempts:demo" },
      ),
    ).resolves.toMatchObject({
      attemptId: "publishAttempts:demo",
      artifactSha256: "a".repeat(64),
      status: "pending_checks",
    });
    expect(get).toHaveBeenNthCalledWith(2, "packageReleases:demo");
  });

  it("schedules exact dispatch for fresh skill attempts", async () => {
    vi.stubEnv("SECURITY_SCAN_EVENT_DISPATCH_ENABLED", "1");
    vi.stubEnv("GITHUB_APP_ID", "configured");
    vi.stubEnv("GITHUB_APP_INSTALLATION_ID", "configured");
    vi.stubEnv("GITHUB_APP_PRIVATE_KEY", "configured");
    const runAfter = vi.fn();
    const insert = vi.fn(async () => "publishAttempts:fresh");
    const ctx = {
      db: {
        ...createMockDb(),
        insert,
        query: vi.fn(() => ({
          withIndex: vi.fn(() => ({
            order: vi.fn(() => ({
              take: vi.fn(async () => []),
            })),
          })),
        })),
      },
      scheduler: { runAfter },
    };

    try {
      await expect(
        createSkillPublishAttemptHandler(ctx, {
          userId: "users:publisher",
          skillId: "skills:demo",
          skillVersionId: "skillVersions:demo",
          slug: "demo",
          displayName: "Demo",
          version: "1.0.0",
          idempotencyKey: "skill:demo",
          artifactFingerprint: "fingerprint",
          files: [],
          followup: {},
        }),
      ).resolves.toMatchObject({
        attemptId: "publishAttempts:fresh",
        status: "pending_checks",
      });
    } finally {
      vi.unstubAllEnvs();
    }

    expect(runAfter).toHaveBeenCalledWith(0, expect.anything(), {
      attemptId: "publishAttempts:fresh",
      retryCount: 0,
    });
  });

  it("redispatches pending idempotent package attempts", async () => {
    vi.stubEnv("SECURITY_SCAN_EVENT_DISPATCH_ENABLED", "1");
    vi.stubEnv("GITHUB_APP_ID", "configured");
    vi.stubEnv("GITHUB_APP_INSTALLATION_ID", "configured");
    vi.stubEnv("GITHUB_APP_PRIVATE_KEY", "configured");
    const runAfter = vi.fn();
    const ctx = {
      db: {
        ...createMockDb(),
        query: vi.fn(() => ({
          withIndex: vi.fn(() => ({
            order: vi.fn(() => ({
              take: vi.fn(async () => [
                {
                  _id: "publishAttempts:existing",
                  status: "pending_checks",
                  result: undefined,
                },
              ]),
            })),
          })),
        })),
      },
      scheduler: { runAfter },
    };

    try {
      await expect(
        createPackagePublishAttemptHandler(ctx, {
          userId: "users:publisher",
          ownerUserId: "users:publisher",
          packageId: "packages:demo",
          packageReleaseId: "packageReleases:demo",
          name: "@openclaw/demo",
          displayName: "Demo",
          version: "1.0.0",
          idempotencyKey: "package:demo",
          artifactFingerprint: "fingerprint",
          files: [],
          packageFollowup: {},
        }),
      ).resolves.toEqual({
        attemptId: "publishAttempts:existing",
        status: "pending_checks",
        result: undefined,
      });
    } finally {
      vi.unstubAllEnvs();
    }

    expect(runAfter).toHaveBeenCalledWith(0, expect.anything(), {
      attemptId: "publishAttempts:existing",
      retryCount: 0,
    });
  });

  it("leases staged publish check claims long enough for scanner timeouts", async () => {
    const attempt = {
      _id: "publishAttempts:demo",
      kind: "skill",
      status: "pending_checks",
      userId: "users:publisher",
      slug: "demo-skill",
      displayName: "Demo Skill",
      version: "1.0.0",
      artifactFingerprint: "fingerprint",
      files: [{ path: "SKILL.md", storageId: "_storage:skill", size: 10, sha256: "sha" }],
      skillInsertArgs: {
        staticScan: { status: "clean" },
      },
      createdAt: Date.now(),
    };
    const ctx = {
      db: {
        ...createMockDb(),
        query: vi.fn(() => ({
          withIndex: vi.fn(() => ({
            order: vi.fn(() => ({
              take: vi.fn(async () => [attempt]),
            })),
          })),
        })),
      },
    };

    await expect(
      claimPendingChecksHandler(ctx, { claimId: "checks:claim" }),
    ).resolves.toMatchObject({
      attemptId: "publishAttempts:demo",
      claimId: "checks:claim",
    });

    expect(ctx.db.patch).toHaveBeenCalledWith(
      "publishAttempts:demo",
      expect.objectContaining({
        checkClaimId: "checks:claim",
        checkClaimedAt: expect.any(Number),
        checkClaimExpiresAt: expect.any(Number),
      }),
    );
    const patch = ctx.db.patch.mock.calls[0]?.[1] as {
      checkClaimedAt: number;
      checkClaimExpiresAt: number;
    };
    expect(patch.checkClaimExpiresAt - patch.checkClaimedAt).toBe(55 * 60 * 1000);
  });

  it.each([undefined, "bundle-plugin", "code-plugin"])(
    "carries the registry family through a package check claim with stored family=%s",
    async (storedFamily) => {
      const attempt = {
        _id: "publishAttempts:bundle",
        kind: "package",
        status: "pending_checks",
        userId: "users:publisher",
        packageId: "packages:bundle",
        slug: "bundle",
        version: "1.0.0",
        artifactFingerprint: "exact-fingerprint",
        files: [],
        scanContext: {
          ...(storedFamily ? { package: { family: storedFamily } } : {}),
          release: { artifactKind: "legacy-zip" },
        },
        createdAt: Date.now(),
      };
      const ctx = {
        db: {
          get: vi.fn(async (id: string) =>
            id === attempt.packageId ? { family: "bundle-plugin" } : null,
          ),
          normalizeId: vi.fn(),
          patch: vi.fn(),
          query: vi.fn(() => ({
            withIndex: vi.fn(() => ({
              order: vi.fn(() => ({ take: vi.fn(async () => [attempt]) })),
            })),
          })),
        },
      };
      const claim = claimPendingChecksHandler(ctx, { claimId: "checks:bundle" });
      if (storedFamily === "code-plugin") {
        await expect(claim).rejects.toThrow("does not match its registry family");
      } else {
        await expect(claim).resolves.toMatchObject({
          scanContext: {
            package: { family: "bundle-plugin" },
            release: { artifactKind: "legacy-zip" },
          },
        });
        const patch = ctx.db.patch.mock.calls.find(([id]) => id === attempt._id)?.[1] as {
          checkClaimedAt: number;
          checkClaimExpiresAt: number;
        };
        expect(patch.checkClaimExpiresAt - patch.checkClaimedAt).toBe(70 * 60_000);
      }
    },
  );

  it.each([
    {
      snapshot: "bundle-plugin",
      stored: "bundle-plugin",
      fingerprint: "exact",
      expected: "bundle-plugin",
    },
    {
      snapshot: "code-plugin",
      stored: "code-plugin",
      fingerprint: "exact",
      expected: "code-plugin",
    },
    {
      snapshot: "bundle-plugin",
      stored: "code-plugin",
      fingerprint: "exact",
      error: "registry family",
    },
    {
      snapshot: "bundle-plugin",
      stored: "bundle-plugin",
      fingerprint: "changed",
      error: "original publish artifact",
    },
  ])(
    "binds historical check claims to admitted release family $snapshot/$stored/$fingerprint",
    async ({ snapshot, stored, fingerprint, expected, error }) => {
      const attempt = {
        _id: "publishAttempts:historical",
        kind: "package",
        status: "pending_checks",
        userId: "users:publisher",
        packageId: "packages:native",
        packageReleaseId: "packageReleases:old",
        slug: "native",
        version: "1.0.0",
        artifactFingerprint: "exact",
        files: [],
        scanContext: { package: { family: stored } },
        createdAt: Date.now(),
      };
      const ctx = {
        db: {
          get: vi.fn(async (id: string) =>
            id === attempt.packageId
              ? { family: "code-plugin" }
              : id === attempt.packageReleaseId
                ? {
                    packageId: attempt.packageId,
                    pluginFamily: snapshot,
                    integritySha256: fingerprint,
                  }
                : null,
          ),
          normalizeId: vi.fn(),
          patch: vi.fn(),
          query: vi.fn(() => ({
            withIndex: vi.fn(() => ({
              order: vi.fn(() => ({ take: vi.fn(async () => [attempt]) })),
            })),
          })),
        },
      };
      const claim = claimPendingChecksHandler(ctx, { claimId: "checks:historical" });
      if (error) await expect(claim).rejects.toThrow(error);
      else
        await expect(claim).resolves.toMatchObject({
          scanContext: { package: { family: expected } },
        });
    },
  );

  it("claims fresh staged publishes before older scanner retries", async () => {
    const now = Date.now();
    const freshAttempt = {
      _id: "publishAttempts:fresh",
      kind: "skill",
      status: "pending_checks",
      userId: "users:publisher",
      slug: "fresh-skill",
      displayName: "Fresh Skill",
      version: "1.0.0",
      artifactFingerprint: "fresh-fingerprint",
      files: [{ path: "SKILL.md", storageId: "_storage:fresh", size: 10, sha256: "fresh-sha" }],
      skillInsertArgs: {
        staticScan: { status: "clean" },
      },
      createdAt: now,
    };
    const retryAttempt = {
      ...freshAttempt,
      _id: "publishAttempts:retry",
      slug: "retry-skill",
      artifactFingerprint: "retry-fingerprint",
      checkClaimExpiresAt: now - 1,
      checkClaimLastError: "ClawScan judge status was failed",
      createdAt: now - 60_000,
    };
    const ctx = {
      db: {
        ...createMockDb(),
        query: vi.fn(() => ({
          withIndex: vi.fn((indexName: string) => ({
            order: vi.fn(() => ({
              take: vi.fn(async () =>
                indexName === "by_status_check_claim_expires_at_created"
                  ? [freshAttempt, retryAttempt]
                  : [retryAttempt, freshAttempt],
              ),
            })),
          })),
        })),
      },
    };

    await expect(
      claimPendingChecksHandler(ctx, { claimId: "checks:claim" }),
    ).resolves.toMatchObject({
      attemptId: "publishAttempts:fresh",
      slug: "fresh-skill",
    });
    expect(ctx.db.patch).toHaveBeenCalledWith(
      "publishAttempts:fresh",
      expect.objectContaining({ checkClaimId: "checks:claim" }),
    );
  });

  it("terminalizes orphaned pending attempts and claims healthy work behind them", async () => {
    const orphan = {
      _id: "publishAttempts:orphan",
      kind: "skill",
      status: "pending_checks",
      userId: "users:publisher",
      skillVersionId: "skillVersions:deleted",
      slug: "deleted-skill",
      displayName: "Deleted Skill",
      version: "1.0.0",
      artifactFingerprint: "fingerprint",
      files: [{ path: "SKILL.md", storageId: "_storage:skill", size: 10, sha256: "sha" }],
      createdAt: Date.now(),
    };
    const healthy = {
      ...orphan,
      _id: "publishAttempts:healthy",
      skillVersionId: "skillVersions:healthy",
      slug: "healthy-skill",
    };
    const ctx = {
      db: {
        ...createMockDb(),
        get: vi.fn(async (id: string) =>
          id === "skillVersions:healthy"
            ? { _id: id, fingerprint: healthy.artifactFingerprint }
            : null,
        ),
        query: vi.fn(() => ({
          withIndex: vi.fn(() => ({
            order: vi.fn(() => ({
              take: vi.fn(async () => [orphan, healthy]),
            })),
          })),
        })),
      },
    };

    await expect(
      claimPendingChecksHandler(ctx, { claimId: "checks:claim" }),
    ).resolves.toMatchObject({
      attemptId: "publishAttempts:healthy",
      slug: "healthy-skill",
    });

    expect(ctx.db.patch).toHaveBeenCalledWith(
      "publishAttempts:orphan",
      expect.objectContaining({
        status: "failed",
        checkClaimId: undefined,
        checkClaimLastError: "Pending skill version not found.",
        failedAt: expect.any(Number),
      }),
    );
    expect(ctx.db.patch).toHaveBeenCalledWith(
      "publishAttempts:healthy",
      expect.objectContaining({ checkClaimId: "checks:claim" }),
    );
  });

  it("reuses a completed ClawScan verdict only for the exact staged artifact", async () => {
    const attempt = {
      _id: "publishAttempts:reusable",
      kind: "skill",
      status: "pending_checks",
      userId: "users:publisher",
      skillVersionId: "skillVersions:reusable",
      slug: "reusable-skill",
      displayName: "Reusable Skill",
      version: "1.0.0",
      artifactFingerprint: "exact-fingerprint",
      files: [{ path: "SKILL.md", storageId: "_storage:skill", size: 10, sha256: "sha" }],
      skillInsertArgs: {
        staticScan: { status: "clean" },
      },
      createdAt: Date.now(),
    };
    const analysis = {
      checkedAt: Date.now(),
      confidence: "high",
      status: "suspicious",
      summary: "Completed exact-artifact review.",
      verdict: "suspicious",
    };
    const ctx = {
      db: {
        ...createMockDb(),
        get: vi.fn(async (id: string) =>
          id === "skillVersions:reusable"
            ? { fingerprint: "exact-fingerprint", llmAnalysis: analysis }
            : null,
        ),
        query: vi.fn(() => ({
          withIndex: vi.fn(() => ({
            order: vi.fn(() => ({
              take: vi.fn(async () => [attempt]),
            })),
          })),
        })),
      },
    };

    await expect(
      claimPendingChecksHandler(ctx, { claimId: "checks:claim" }),
    ).resolves.toMatchObject({
      attemptId: "publishAttempts:reusable",
      existingClawscanAnalysis: analysis,
    });
  });

  it("omits invalid retained A.I.G evidence so the worker rescans", async () => {
    const attempt = {
      _id: "publishAttempts:invalid-aig",
      kind: "skill",
      status: "pending_checks",
      userId: "users:publisher",
      skillVersionId: "skillVersions:invalid-aig",
      slug: "invalid-aig-skill",
      displayName: "Invalid A.I.G Skill",
      version: "1.0.0",
      artifactFingerprint: "exact-fingerprint",
      files: [{ path: "SKILL.md", storageId: "_storage:skill", size: 10, sha256: "sha" }],
      skillInsertArgs: { staticScan: { status: "clean" } },
      createdAt: Date.now(),
    };
    const ctx = {
      db: {
        ...createMockDb(),
        get: vi.fn(async (id: string) =>
          id === "skillVersions:invalid-aig"
            ? {
                fingerprint: "exact-fingerprint",
                aigAnalysis: {
                  status: "error",
                  issueCount: 0,
                  findings: [],
                  checkedAt: Date.now(),
                },
              }
            : null,
        ),
        query: vi.fn(() => ({
          withIndex: vi.fn(() => ({
            order: vi.fn(() => ({
              take: vi.fn(async () => [attempt]),
            })),
          })),
        })),
      },
    };

    const claim = await claimPendingChecksHandler(ctx, { claimId: "checks:claim" });

    expect(claim).toMatchObject({ attemptId: "publishAttempts:invalid-aig" });
    expect(claim).not.toHaveProperty("existingAigAnalysis");
  });

  it("hydrates staged package attempts with ClawPack URL and review context", async () => {
    const previousToken = process.env.SECURITY_SCAN_WORKER_TOKEN;
    process.env.SECURITY_SCAN_WORKER_TOKEN = "worker-token";
    const ctx = {
      runMutation: vi.fn(async () => ({
        attemptId: "publishAttempts:demo-package",
        claimId: "claim-1",
        kind: "package",
        userId: "users:publisher",
        ownerUserId: "users:publisher",
        slug: "@demo/plugin",
        displayName: "Demo Plugin",
        version: "1.0.0",
        artifactFingerprint: "fingerprint",
        files: [
          {
            path: "package.json",
            size: 10,
            storageId: "_storage:manifest",
            sha256: "manifest-sha",
          },
        ],
        clawpackStorageId: "_storage:clawpack",
        scanContext: {
          trustedOpenClawPlugin: true,
          release: {
            artifactKind: "npm-pack",
            pluginManifestSummary: { bundledSkills: [{ rootPath: "skills/demo" }] },
            staticScan: { status: "clean" },
          },
        },
        checkClaimExpiresAt: Date.now() + 60_000,
        createdAt: Date.now(),
      })),
      storage: {
        getUrl: vi.fn(async (storageId: string) => `https://signed.example.invalid/${storageId}`),
      },
    };

    try {
      await expect(
        claimPrePublicationChecksHandler(ctx, { token: "worker-token" }),
      ).resolves.toMatchObject({
        attemptId: "publishAttempts:demo-package",
        files: [
          expect.objectContaining({
            path: "package.json",
            url: "https://signed.example.invalid/_storage:manifest",
          }),
        ],
        clawpackUrl: "https://signed.example.invalid/_storage:clawpack",
        scanContext: {
          trustedOpenClawPlugin: true,
          release: {
            artifactKind: "npm-pack",
            pluginManifestSummary: { bundledSkills: [{ rootPath: "skills/demo" }] },
          },
        },
      });
    } finally {
      if (previousToken === undefined) delete process.env.SECURITY_SCAN_WORKER_TOKEN;
      else process.env.SECURITY_SCAN_WORKER_TOKEN = previousToken;
    }

    expect(ctx.storage.getUrl).toHaveBeenCalledWith("_storage:manifest");
    expect(ctx.storage.getUrl).toHaveBeenCalledWith("_storage:clawpack");
  });

  it("prioritizes ready-to-finalize attempts over pending scanner work", async () => {
    const previousToken = process.env.SECURITY_SCAN_WORKER_TOKEN;
    process.env.SECURITY_SCAN_WORKER_TOKEN = "worker-token";
    const ctx = {
      runMutation: vi.fn().mockResolvedValueOnce({
        attemptId: "publishAttempts:ready",
        status: "ready_to_finalize",
        claimId: "claim-1",
        kind: "skill",
        userId: "users:publisher",
        slug: "demo-skill",
        displayName: "Demo Skill",
        version: "1.0.0",
        artifactFingerprint: "fingerprint",
        files: [],
        checkClaimExpiresAt: Date.now() + 60_000,
        createdAt: Date.now(),
      }),
      storage: {
        getUrl: vi.fn(),
      },
    };

    try {
      await expect(
        claimPrePublicationChecksHandler(ctx, { token: "worker-token" }),
      ).resolves.toMatchObject({
        attemptId: "publishAttempts:ready",
        status: "ready_to_finalize",
        files: [],
      });
    } finally {
      if (previousToken === undefined) delete process.env.SECURITY_SCAN_WORKER_TOKEN;
      else process.env.SECURITY_SCAN_WORKER_TOKEN = previousToken;
    }

    expect(ctx.runMutation).toHaveBeenCalledTimes(1);
    expect(
      getFunctionName(ctx.runMutation.mock.calls[0]?.[0] as Parameters<typeof getFunctionName>[0]),
    ).toBe("publishAttempts:claimReadyPublishAttemptFinalizationRetryInternal");
    expect(ctx.storage.getUrl).not.toHaveBeenCalled();
  });

  it("uses reserved claims for expired pending-check retries before finalization work", async () => {
    const previousToken = process.env.SECURITY_SCAN_WORKER_TOKEN;
    process.env.SECURITY_SCAN_WORKER_TOKEN = "worker-token";
    const retry = {
      attemptId: "publishAttempts:retry",
      status: "pending_checks",
      claimId: "claim-1",
      kind: "skill",
      userId: "users:publisher",
      slug: "retry-skill",
      displayName: "Retry Skill",
      version: "1.0.0",
      artifactFingerprint: "fingerprint",
      files: [],
      checkClaimExpiresAt: Date.now() + 60_000,
      createdAt: Date.now(),
    };
    const ctx = {
      runMutation: vi.fn(async (ref: Parameters<typeof getFunctionName>[0], _args?: unknown) => {
        const name = getFunctionName(ref);
        return name === "publishAttempts:claimPendingPublishAttemptChecksInternal"
          ? retry
          : { ...retry, attemptId: "publishAttempts:ready", status: "ready_to_finalize" };
      }),
      storage: {
        getUrl: vi.fn(),
      },
    };

    try {
      await expect(
        claimPrePublicationChecksHandler(ctx, {
          token: "worker-token",
          preferRetry: true,
        }),
      ).resolves.toMatchObject({
        attemptId: "publishAttempts:retry",
        status: "pending_checks",
      });
    } finally {
      if (previousToken === undefined) delete process.env.SECURITY_SCAN_WORKER_TOKEN;
      else process.env.SECURITY_SCAN_WORKER_TOKEN = previousToken;
    }

    expect(ctx.runMutation).toHaveBeenCalledTimes(1);
    expect(
      getFunctionName(ctx.runMutation.mock.calls[0]?.[0] as Parameters<typeof getFunctionName>[0]),
    ).toBe("publishAttempts:claimPendingPublishAttemptChecksInternal");
    expect(ctx.runMutation.mock.calls[0]?.[1]).toMatchObject({ retryOnly: true });
  });

  it("lets targeted pending attempts fall through the ready-finalization lookup", async () => {
    const ctx = {
      db: {
        ...createMockDb(),
        get: vi.fn(async () => ({
          _id: "publishAttempts:pending",
          status: "pending_checks",
        })),
      },
    };

    await expect(
      claimReadyFinalizationHandler(ctx, {
        attemptId: "publishAttempts:pending",
        claimId: "claim-1",
      }),
    ).resolves.toBeNull();
  });

  it.each(TARGETED_CLAIM_CASES)(
    "handles targeted $name lease contention and recovery",
    async ({ handler, status }) => {
      const foreignCtx = makeClaimCtx(makeTargetedClaimAttempt(status, "existing-claim"));
      await expect(
        handler(foreignCtx, {
          attemptId: "publishAttempts:targeted",
          claimId: "new-claim",
        }),
      ).resolves.toEqual({ outcome: "active_claim" });
      expect(foreignCtx.db.patch).not.toHaveBeenCalled();

      const sameClaimCtx = makeClaimCtx(makeTargetedClaimAttempt(status, "same-claim"));
      await expect(
        handler(sameClaimCtx, {
          attemptId: "publishAttempts:targeted",
          claimId: "same-claim",
        }),
      ).resolves.toMatchObject({
        attemptId: "publishAttempts:targeted",
        claimId: "same-claim",
      });
      expect(sameClaimCtx.db.patch).toHaveBeenCalledWith(
        "publishAttempts:targeted",
        expect.objectContaining({ checkClaimId: "same-claim" }),
      );

      const previousToken = process.env.SECURITY_SCAN_WORKER_TOKEN;
      process.env.SECURITY_SCAN_WORKER_TOKEN = "worker-token";
      const readyClaim = "publishAttempts:claimReadyPublishAttemptFinalizationRetryInternal";
      const pendingClaim = "publishAttempts:claimPendingPublishAttemptChecksInternal";
      const results =
        status === "ready_to_finalize"
          ? [{ outcome: "active_claim" }]
          : [null, { outcome: "active_claim" }];
      const ctx = {
        runMutation: vi.fn(),
        storage: {
          getUrl: vi.fn(),
        },
      };
      for (const result of results) ctx.runMutation.mockResolvedValueOnce(result);

      try {
        await expect(
          claimPrePublicationChecksHandler(ctx, {
            token: "worker-token",
            attemptId: "publishAttempts:targeted",
            preferRetry: true,
          }),
        ).resolves.toBeNull();
      } finally {
        if (previousToken === undefined) delete process.env.SECURITY_SCAN_WORKER_TOKEN;
        else process.env.SECURITY_SCAN_WORKER_TOKEN = previousToken;
      }

      expect(
        ctx.runMutation.mock.calls.map(([ref]) =>
          getFunctionName(ref as Parameters<typeof getFunctionName>[0]),
        ),
      ).toEqual(status === "ready_to_finalize" ? [readyClaim] : [readyClaim, pendingClaim]);
      expect(ctx.storage.getUrl).not.toHaveBeenCalled();
    },
  );

  it("treats targeted attempts terminalized by the ready queue as drained", async () => {
    const ctx = {
      db: {
        ...createMockDb(),
        get: vi.fn(async () => ({
          _id: "publishAttempts:orphan-package",
          kind: "package",
          status: "failed",
        })),
      },
    };

    await expect(
      claimPendingChecksHandler(ctx, {
        attemptId: "publishAttempts:orphan-package",
        claimId: "finalize:claim",
      }),
    ).resolves.toBeNull();
    expect(ctx.db.patch).not.toHaveBeenCalled();
  });

  it.each(TARGETED_CLAIM_CASES)(
    "rejects targeted $name claims with mismatched filters before active leases",
    async ({ handler, status }) => {
      const mismatches = [
        [{ kind: "package" }, "Publish attempt kind does not match worker claim."],
        [{ slug: "different-skill" }, "Publish attempt slug does not match worker claim."],
        [{ version: "2.0.0" }, "Publish attempt version does not match worker claim."],
      ] as const;

      for (const [mismatch, message] of mismatches) {
        const ctx = makeClaimCtx({
          _id: "publishAttempts:targeted",
          status,
          kind: "skill",
          slug: "expected-skill",
          version: "1.0.0",
          checkClaimId: "existing-claim",
          checkClaimExpiresAt: Date.now() + 60_000,
        });

        await expect(
          handler(ctx, {
            attemptId: "publishAttempts:targeted",
            claimId: "new-claim",
            ...mismatch,
          }),
        ).rejects.toThrow(message);
        expect(ctx.db.patch).not.toHaveBeenCalled();
      }
    },
  );

  it("lets worker completion retries reclaim expired finalization leases", async () => {
    const now = Date.now();
    const ctx = {
      db: {
        ...createMockDb(),
        get: vi.fn(async () => ({
          _id: "publishAttempts:demo",
          kind: "skill",
          status: "finalizing",
          artifactFingerprint: "fingerprint",
          finalizationClaimExpiresAt: now - 1,
        })),
      },
      storage: {
        delete: vi.fn(),
      },
    };

    await expect(
      completePendingChecksHandler(ctx, {
        attemptId: "publishAttempts:demo",
        claimId: "checks:claim",
        artifactFingerprint: "fingerprint",
        trufflehog: { status: "clean" },
        clawscan: { status: "clean" },
      }),
    ).resolves.toEqual({
      attemptId: "publishAttempts:demo",
      kind: "skill",
      status: "ready_to_finalize",
    });

    expect(ctx.db.patch).not.toHaveBeenCalled();
  });

  it("keeps scanner execution failures fail-closed and retryable", async () => {
    const now = Date.now();
    const ctx = {
      db: {
        ...createMockDb(),
        get: vi.fn(async () => ({
          _id: "publishAttempts:demo",
          kind: "skill",
          status: "pending_checks",
          artifactFingerprint: "fingerprint",
          checkClaimId: "checks:claim",
          checkClaimExpiresAt: now + 60_000,
          checks: {
            trufflehog: { status: "pending" },
            clawscan: { status: "pending" },
          },
        })),
      },
      storage: {
        delete: vi.fn(),
      },
    };

    await expect(
      completePendingChecksHandler(ctx, {
        attemptId: "publishAttempts:demo",
        claimId: "checks:claim",
        artifactFingerprint: "fingerprint",
        trufflehog: { status: "failed", summary: "scanner unavailable" },
        clawscan: { status: "failed", summary: "scanner unavailable" },
      }),
    ).resolves.toEqual({
      attemptId: "publishAttempts:demo",
      kind: "skill",
      status: "pending_checks",
    });

    expect(ctx.db.patch).toHaveBeenCalledWith(
      "publishAttempts:demo",
      expect.objectContaining({
        status: "pending_checks",
        checkClaimId: undefined,
        checkClaimedAt: undefined,
        checkClaimExpiresAt: expect.any(Number),
        checkClaimLastError: "scanner unavailable",
        checkFailureCount: 1,
        failedAt: undefined,
      }),
    );
    const patch = ctx.db.patch.mock.calls[0]?.[1] as { checkClaimExpiresAt: number };
    expect(patch.checkClaimExpiresAt).toBeGreaterThan(now);
  });

  describe("non-retryable ClawScan failures", () => {
    function failingCtx(now: number, overrides: Record<string, unknown> = {}) {
      return {
        db: {
          ...createMockDb(),
          get: vi.fn(async () => ({
            _id: "publishAttempts:demo",
            kind: "skill",
            status: "pending_checks",
            artifactFingerprint: "fingerprint",
            checkClaimId: "checks:claim",
            checkClaimExpiresAt: now + 60_000,
            checks: { trufflehog: { status: "pending" }, clawscan: { status: "pending" } },
            ...overrides,
          })),
        },
        scheduler: { runAfter: vi.fn(async () => "_scheduled_functions:1") },
        storage: { delete: vi.fn() },
      };
    }
    const args = {
      attemptId: "publishAttempts:demo",
      claimId: "checks:claim",
      artifactFingerprint: "fingerprint",
      trufflehog: { status: "clean" as const },
      clawscan: {
        status: "failed" as const,
        summary: "ClawScan judge evidence cannot be delivered",
      },
    };

    it("fails the attempt once instead of spending automatic retries", async () => {
      const ctx = failingCtx(Date.now());
      await expect(
        completePendingChecksHandler(ctx, {
          ...args,
          clawscanFailure: { nonRetryable: true, code: "input_too_large" },
        }),
      ).resolves.toEqual({ attemptId: "publishAttempts:demo", kind: "skill", status: "failed" });
      expect(ctx.db.patch).toHaveBeenCalledWith(
        "publishAttempts:demo",
        expect.objectContaining({
          status: "failed",
          checkClaimExpiresAt: undefined,
          checkClaimLastError: "ClawScan judge evidence cannot be delivered",
          checkFailureCount: 1,
          failedAt: expect.any(Number),
        }),
      );
      expect(ctx.scheduler.runAfter).not.toHaveBeenCalledWith(
        5 * 60_000,
        expect.anything(),
        expect.anything(),
      );
    });

    it("keeps the retry budget for ordinary ClawScan failures and TruffleHog failures", async () => {
      for (const failure of [
        args,
        {
          ...args,
          trufflehog: { status: "failed" as const, summary: "scanner unavailable" },
          clawscanFailure: { nonRetryable: true as const, code: "input_too_large" as const },
        },
      ]) {
        const ctx = failingCtx(Date.now());
        await expect(completePendingChecksHandler(ctx, failure)).resolves.toMatchObject({
          status: "pending_checks",
        });
        expect(ctx.db.patch).toHaveBeenCalledWith(
          "publishAttempts:demo",
          expect.objectContaining({
            status: "pending_checks",
            checkFailureCount: 1,
            failedAt: undefined,
          }),
        );
      }
    });
  });

  describe("stalled check retries", () => {
    function enableDispatch() {
      vi.stubEnv("SECURITY_SCAN_EVENT_DISPATCH_ENABLED", "1");
      vi.stubEnv("GITHUB_APP_ID", "configured");
      vi.stubEnv("GITHUB_APP_INSTALLATION_ID", "configured");
      vi.stubEnv("GITHUB_APP_PRIVATE_KEY", "configured");
    }
    function claimedCtx(now: number, overrides: Record<string, unknown> = {}) {
      return {
        db: {
          ...createMockDb(),
          get: vi.fn(async () => ({
            _id: "publishAttempts:demo",
            kind: "package",
            status: "pending_checks",
            artifactFingerprint: "fingerprint",
            checkClaimId: "checks:claim",
            checkClaimExpiresAt: now + 70 * 60_000,
            checkFailureCount: 1,
            checks: { trufflehog: { status: "pending" }, clawscan: { status: "pending" } },
            ...overrides,
          })),
        },
        scheduler: { runAfter: vi.fn(async () => "_scheduled_functions:1") },
        storage: { delete: vi.fn() },
      };
    }

    it("dispatches a targeted retry after the backoff instead of waiting for a sweep", async () => {
      enableDispatch();
      const ctx = claimedCtx(Date.now());
      await completePendingChecksHandler(ctx, {
        attemptId: "publishAttempts:demo",
        claimId: "checks:claim",
        artifactFingerprint: "fingerprint",
        trufflehog: { status: "failed", summary: "scanner unavailable" },
        clawscan: { status: "failed", summary: "scanner unavailable" },
      });
      expect(ctx.scheduler.runAfter).toHaveBeenCalledWith(5 * 60_000, expect.anything(), {
        attemptId: "publishAttempts:demo",
        retryCount: 0,
      });
      vi.unstubAllEnvs();
    });

    it("releases an exact claim into backoff and counts it against the failure budget", async () => {
      enableDispatch();
      const now = Date.now();
      const ctx = claimedCtx(now);
      await expect(
        releasePrePublicationChecksClaimHandler(ctx, {
          attemptId: "publishAttempts:demo",
          claimId: "checks:claim",
        }),
      ).resolves.toEqual({ released: true, terminal: false });
      const patch = ctx.db.patch.mock.calls[0]?.[1] as Record<string, unknown>;
      expect(patch.checkClaimExpiresAt).toBeLessThanOrEqual(Date.now() + 5 * 60_000);
      expect(patch.checkFailureCount).toBe(2);
      expect(patch.checkClaimLastError).toBe(
        "ClawScan container cleanup was unconfirmed; retrying on another worker.",
      );
      expect(patch).not.toHaveProperty("status");
      expect(patch).not.toHaveProperty("checks");
      expect(ctx.scheduler.runAfter).toHaveBeenCalledWith(5 * 60_000, expect.anything(), {
        attemptId: "publishAttempts:demo",
        retryCount: 0,
      });
      vi.unstubAllEnvs();
    });

    it("starts the budget for a first release without prior failure history", async () => {
      enableDispatch();
      const ctx = claimedCtx(Date.now(), { checkFailureCount: undefined });
      await expect(
        releasePrePublicationChecksClaimHandler(ctx, {
          attemptId: "publishAttempts:demo",
          claimId: "checks:claim",
        }),
      ).resolves.toEqual({ released: true, terminal: false });
      expect(ctx.db.patch.mock.calls[0]?.[1]).toMatchObject({ checkFailureCount: 1 });
      vi.unstubAllEnvs();
    });

    it("terminalizes a repeatedly released attempt instead of redispatching it forever", async () => {
      enableDispatch();
      const now = Date.now();
      const ctx = claimedCtx(now, {
        checkFailureCount: 2,
        checks: {
          trufflehog: { status: "clean", checkedAt: now - 60_000 },
          clawscan: { status: "pending" },
        },
      });
      await expect(
        releasePrePublicationChecksClaimHandler(ctx, {
          attemptId: "publishAttempts:demo",
          claimId: "checks:claim",
        }),
      ).resolves.toEqual({ released: true, terminal: true });
      expect(ctx.db.patch).toHaveBeenCalledTimes(1);
      expect(ctx.db.patch).toHaveBeenCalledWith(
        "publishAttempts:demo",
        expect.objectContaining({
          status: "failed",
          checkFailureCount: 3,
          checkClaimId: undefined,
          checkClaimExpiresAt: undefined,
          checkClaimLastError: expect.stringContaining("an operator must review"),
          failedAt: expect.any(Number),
          checks: {
            trufflehog: { status: "clean", checkedAt: now - 60_000 },
            clawscan: {
              status: "failed",
              summary: expect.stringContaining("cleanup could not be confirmed"),
              checkedAt: expect.any(Number),
            },
          },
        }),
      );
      // An operational failure is never a publication policy verdict.
      const patch = ctx.db.patch.mock.calls[0]?.[1] as Record<string, unknown>;
      expect(patch).not.toHaveProperty("blockedAt");
      expect(ctx.scheduler.runAfter).not.toHaveBeenCalled();
      vi.unstubAllEnvs();
    });

    it("ignores a release from a worker that no longer owns the claim", async () => {
      enableDispatch();
      const ctx = claimedCtx(Date.now(), { checkClaimId: "checks:newer" });
      await expect(
        releasePrePublicationChecksClaimHandler(ctx, {
          attemptId: "publishAttempts:demo",
          claimId: "checks:claim",
        }),
      ).resolves.toEqual({ released: false });
      expect(ctx.db.patch).not.toHaveBeenCalled();
      expect(ctx.scheduler.runAfter).not.toHaveBeenCalled();
      vi.unstubAllEnvs();
    });
  });

  it("terminalizes an attempt after three consecutive scanner execution failures", async () => {
    const now = Date.now();
    const ctx = {
      db: {
        ...createMockDb(),
        get: vi.fn(async () => ({
          _id: "publishAttempts:poison",
          kind: "skill",
          status: "pending_checks",
          artifactFingerprint: "fingerprint",
          checkClaimId: "checks:claim",
          checkClaimExpiresAt: now + 60_000,
          checkFailureCount: 2,
          checks: {
            trufflehog: { status: "clean", checkedAt: now - 300_000 },
            clawscan: {
              status: "failed",
              checkedAt: now - 300_000,
              summary: "ClawScan scanner did not complete: skillspector=failed",
            },
          },
        })),
      },
      storage: {
        delete: vi.fn(),
      },
    };

    await expect(
      completePendingChecksHandler(ctx, {
        attemptId: "publishAttempts:poison",
        claimId: "checks:claim",
        artifactFingerprint: "fingerprint",
        trufflehog: { status: "clean" },
        clawscan: {
          status: "failed",
          summary: "ClawScan scanner did not complete: skillspector=failed",
        },
      }),
    ).resolves.toEqual({
      attemptId: "publishAttempts:poison",
      kind: "skill",
      status: "failed",
    });

    expect(ctx.db.patch).toHaveBeenCalledWith(
      "publishAttempts:poison",
      expect.objectContaining({
        status: "failed",
        checkFailureCount: 3,
        checkClaimExpiresAt: undefined,
        checkClaimLastError: "ClawScan scanner did not complete: skillspector=failed",
        failedAt: expect.any(Number),
      }),
    );
  });

  it("terminalizes an attempt when its staged target disappears during scanning", async () => {
    const now = Date.now();
    const ctx = {
      db: {
        ...createMockDb(),
        get: vi.fn(async (id: string) =>
          id === "publishAttempts:orphan"
            ? {
                _id: "publishAttempts:orphan",
                kind: "skill",
                status: "pending_checks",
                skillVersionId: "skillVersions:deleted",
                artifactFingerprint: "fingerprint",
                checkClaimId: "checks:claim",
                checkClaimExpiresAt: now + 60_000,
                checks: {
                  trufflehog: { status: "pending" },
                  clawscan: { status: "pending" },
                },
              }
            : null,
        ),
        patch: vi.fn(async (id: string) => {
          if (id === "skillVersions:deleted") {
            throw new Error("Update on nonexistent document ID skillVersions:deleted");
          }
        }),
      },
      storage: {
        delete: vi.fn(),
      },
    };

    await expect(
      completePendingChecksHandler(ctx, {
        attemptId: "publishAttempts:orphan",
        claimId: "checks:claim",
        artifactFingerprint: "fingerprint",
        trufflehog: { status: "clean" },
        clawscan: { status: "clean" },
        clawscanAnalysis: {
          status: "clean",
          verdict: "benign",
          checkedAt: now,
        },
      }),
    ).resolves.toEqual({
      attemptId: "publishAttempts:orphan",
      kind: "skill",
      status: "failed",
    });

    expect(ctx.db.patch).toHaveBeenCalledWith(
      "publishAttempts:orphan",
      expect.objectContaining({
        status: "failed",
        checkClaimLastError: "Pending skill version not found.",
        failedAt: expect.any(Number),
      }),
    );
    expect(ctx.db.patch).not.toHaveBeenCalledWith("skillVersions:deleted", expect.anything());
  });

  it("terminalizes duplicate skill versions instead of retrying finalization", async () => {
    const ctx = {
      db: {
        ...createMockDb(),
        get: vi.fn(async () => ({
          _id: "publishAttempts:demo",
          kind: "skill",
          status: "finalizing",
          skillInsertArgs: { slug: "demo-skill", version: "1.0.0" },
          followup: {},
          finalizationClaimId: "finalize:claim",
        })),
      },
    };
    const error =
      "Uncaught ConvexError: Version 1.0.0 already exists. Increment the version number and try again.";

    await expect(
      releaseSkillFinalizationHandler(ctx, {
        attemptId: "publishAttempts:demo",
        claimId: "finalize:claim",
        error,
      }),
    ).resolves.toEqual({ attemptId: "publishAttempts:demo", status: "failed" });

    expect(ctx.db.patch).toHaveBeenCalledWith(
      "publishAttempts:demo",
      expect.objectContaining({
        status: "failed",
        checkClaimId: undefined,
        finalizationClaimId: undefined,
        finalizationLastError: error,
        failedAt: expect.any(Number),
      }),
    );
  });

  it("terminalizes ambiguous legacy fork slugs instead of retrying finalization", async () => {
    const ctx = {
      db: {
        ...createMockDb(),
        get: vi.fn(async () => ({
          _id: "publishAttempts:ambiguous-fork",
          kind: "skill",
          status: "finalizing",
          skillInsertArgs: {
            slug: "demo-skill",
            version: "1.0.0",
            forkOf: { slug: "shared-upstream" },
          },
          followup: {},
          finalizationClaimId: "finalize:claim",
        })),
      },
    };
    const error =
      "Uncaught ConvexError: Slug is used by multiple publishers. Use an owner-qualified skill URL.";

    await expect(
      releaseSkillFinalizationHandler(ctx, {
        attemptId: "publishAttempts:ambiguous-fork",
        claimId: "finalize:claim",
        error,
      }),
    ).resolves.toEqual({
      attemptId: "publishAttempts:ambiguous-fork",
      status: "failed",
    });

    expect(ctx.db.patch).toHaveBeenCalledWith(
      "publishAttempts:ambiguous-fork",
      expect.objectContaining({
        status: "failed",
        checkClaimId: undefined,
        finalizationClaimId: undefined,
        finalizationLastError: error,
        failedAt: expect.any(Number),
      }),
    );
  });

  it.each([
    [
      "redirected legacy slugs",
      "Uncaught ConvexError: Slug redirects to an existing skill. Choose a different slug. Existing skill: /orchune/personal-finance",
    ],
    ["deleted fork sources", "Uncaught ConvexError: Upstream skill not found"],
    ["deleted staged versions", "Uncaught ConvexError: Pending skill version not found."],
  ])("terminalizes %s instead of retrying finalization", async (_caseName, error) => {
    const ctx = {
      db: {
        ...createMockDb(),
        get: vi.fn(async () => ({
          _id: "publishAttempts:legacy-fork",
          kind: "skill",
          status: "finalizing",
          skillInsertArgs: {
            slug: "demo-skill",
            version: "1.0.0",
            forkOf: { slug: "legacy-upstream" },
          },
          followup: {},
          finalizationClaimId: "finalize:claim",
        })),
      },
    };

    await expect(
      releaseSkillFinalizationHandler(ctx, {
        attemptId: "publishAttempts:legacy-fork",
        claimId: "finalize:claim",
        error,
      }),
    ).resolves.toEqual({
      attemptId: "publishAttempts:legacy-fork",
      status: "failed",
    });

    expect(ctx.db.patch).toHaveBeenCalledWith(
      "publishAttempts:legacy-fork",
      expect.objectContaining({
        status: "failed",
        checkClaimId: undefined,
        finalizationClaimId: undefined,
        finalizationLastError: error,
        failedAt: expect.any(Number),
      }),
    );
  });

  it("terminalizes duplicate package versions while preserving transient retries", async () => {
    const duplicateCtx = {
      db: {
        ...createMockDb(),
        get: vi.fn(async () => ({
          _id: "publishAttempts:demo-package",
          kind: "package",
          status: "finalizing",
          packageInsertArgs: { name: "@demo/plugin", version: "1.0.0" },
          finalizationClaimId: "finalize:claim",
        })),
      },
    };
    const duplicateError =
      "Version 1.0.0 already exists. Increment the version number and try again.";

    await expect(
      releasePackageFinalizationHandler(duplicateCtx, {
        attemptId: "publishAttempts:demo-package",
        claimId: "finalize:claim",
        error: duplicateError,
      }),
    ).resolves.toEqual({ attemptId: "publishAttempts:demo-package", status: "failed" });

    const transientCtx = {
      db: {
        ...createMockDb(),
        get: vi.fn(async () => ({
          _id: "publishAttempts:retry",
          kind: "skill",
          status: "finalizing",
          skillInsertArgs: { slug: "demo-skill", version: "1.0.1" },
          followup: {},
          finalizationClaimId: "finalize:retry",
        })),
      },
    };

    await expect(
      releaseSkillFinalizationHandler(transientCtx, {
        attemptId: "publishAttempts:retry",
        claimId: "finalize:retry",
        error: "Rate limit exceeded",
      }),
    ).resolves.toEqual({ attemptId: "publishAttempts:retry", status: "ready_to_finalize" });
    expect(transientCtx.db.patch).toHaveBeenCalledWith(
      "publishAttempts:retry",
      expect.objectContaining({
        status: "ready_to_finalize",
        finalizationLastError: "Rate limit exceeded",
      }),
    );
    expect(transientCtx.db.patch.mock.calls[0]?.[1]).not.toHaveProperty("failedAt");
  });

  it.each(["cancelled", "failure"])(
    "terminalizes a staged release when its exact OpenClaw parent concludes %s",
    async (conclusion) => {
      const ctx = {
        db: {
          ...createMockDb(),
          get: vi.fn(async (id: string) =>
            id === "publishAttempts:terminal-parent"
              ? {
                  _id: id,
                  kind: "package",
                  status: "finalizing",
                  packageReleaseId: "packageReleases:pending",
                  packageFollowup: {},
                  finalizationClaimId: "finalize:claim",
                }
              : {
                  _id: "packageReleases:pending",
                  publicationStatus: "pending",
                },
          ),
        },
      };
      const error = `OpenClaw release parent terminal state completed/${conclusion} is not authorized by automated-awaited`;

      await expect(
        releasePackageFinalizationHandler(ctx, {
          attemptId: "publishAttempts:terminal-parent",
          claimId: "finalize:claim",
          error,
        }),
      ).resolves.toEqual({ attemptId: "publishAttempts:terminal-parent", status: "failed" });

      expect(ctx.db.patch).toHaveBeenCalledWith("publishAttempts:terminal-parent", {
        status: "failed",
        checkClaimId: undefined,
        checkClaimedAt: undefined,
        checkClaimExpiresAt: undefined,
        checkClaimLastError: undefined,
        checkFailureCount: undefined,
        finalizationClaimId: undefined,
        finalizationClaimedAt: undefined,
        finalizationClaimExpiresAt: undefined,
        finalizationLastError: error,
        failedAt: expect.any(Number),
        updatedAt: expect.any(Number),
      });
      expect(ctx.db.patch).toHaveBeenCalledOnce();
    },
  );

  it.each([
    "Staged OpenClaw publish authorization token is missing",
    "Staged OpenClaw publish authorization no longer matches the release",
    "Trusted publish authorization no longer matches the current trusted publisher",
  ])("terminalizes permanent staged OpenClaw authorization failure: %s", async (error) => {
    const ctx = {
      db: {
        ...createMockDb(),
        get: vi.fn(async (id: string) =>
          id === "publishAttempts:invalid-auth"
            ? {
                _id: id,
                kind: "package",
                status: "finalizing",
                packageReleaseId: "packageReleases:pending",
                packageFollowup: {},
                finalizationClaimId: "finalize:claim",
              }
            : {
                _id: "packageReleases:pending",
                publicationStatus: "pending",
              },
        ),
      },
    };

    await expect(
      releasePackageFinalizationHandler(ctx, {
        attemptId: "publishAttempts:invalid-auth",
        claimId: "finalize:claim",
        error,
      }),
    ).resolves.toEqual({ attemptId: "publishAttempts:invalid-auth", status: "failed" });

    expect(ctx.db.patch).toHaveBeenCalledWith(
      "publishAttempts:invalid-auth",
      expect.objectContaining({ status: "failed", finalizationLastError: error }),
    );
  });

  it("terminalizes deleted package releases instead of retrying finalization", async () => {
    const ctx = {
      db: {
        ...createMockDb(),
        get: vi.fn(async () => ({
          _id: "publishAttempts:orphan-package",
          kind: "package",
          status: "finalizing",
          packageReleaseId: "packageReleases:deleted",
          finalizationClaimId: "finalize:claim",
        })),
      },
    };
    const error = "Uncaught ConvexError: Pending package release not found";

    await expect(
      releasePackageFinalizationHandler(ctx, {
        attemptId: "publishAttempts:orphan-package",
        claimId: "finalize:claim",
        error,
      }),
    ).resolves.toEqual({
      attemptId: "publishAttempts:orphan-package",
      status: "failed",
    });

    expect(ctx.db.patch).toHaveBeenCalledWith(
      "publishAttempts:orphan-package",
      expect.objectContaining({
        status: "failed",
        finalizationLastError: error,
        failedAt: expect.any(Number),
      }),
    );
  });

  it("clears private pending skill metadata when finalization is recorded", async () => {
    const now = Date.now();
    const ctx = {
      scheduler: { runAfter: vi.fn() },
      db: {
        ...createMockDb(),
        get: vi.fn(async (id: string) =>
          id === "publishAttempts:demo"
            ? {
                _id: "publishAttempts:demo",
                kind: "skill",
                status: "finalizing",
                skillVersionId: "skillVersions:pending",
                followup: {},
                artifactFingerprint: "fingerprint",
                finalizationClaimId: "finalize:claim",
                finalizationClaimExpiresAt: now + 60_000,
              }
            : null,
        ),
        query: vi.fn((table: string) => {
          const query = {
            withIndex: vi.fn(() => query),
            take: vi.fn(async () => []),
            unique: vi.fn(
              async () =>
                ({
                  skills: { _id: "skills:demo" },
                  skillVersions: {
                    _id: "skillVersions:pending",
                    fingerprint: "fingerprint",
                    publicationStatus: "published",
                  },
                  skillEmbeddings: { _id: "skillEmbeddings:demo" },
                })[table],
            ),
          };
          return query;
        }),
      },
    };
    const result = {
      skillId: "skills:demo",
      versionId: "skillVersions:pending",
      embeddingId: "skillEmbeddings:demo",
      publicationStatus: "published",
    };

    await expect(
      recordSkillFinalizedHandler(ctx, {
        attemptId: "publishAttempts:demo",
        claimId: "finalize:claim",
        result,
      }),
    ).resolves.toEqual({
      attemptId: "publishAttempts:demo",
      status: "finalized",
      result,
    });

    expect(ctx.db.patch).toHaveBeenCalledWith(
      "publishAttempts:demo",
      expect.objectContaining({
        status: "finalized",
        result,
      }),
    );
    expect(ctx.db.patch).toHaveBeenCalledWith("skillVersions:pending", {
      pendingPublication: undefined,
    });
  });

  it("stores suspicious analysis with the staged insert before finalization", async () => {
    const now = Date.now();
    const llmAnalysis = {
      status: "completed",
      verdict: "suspicious",
      summary: "Review before installing.",
      checkedAt: now,
    };
    const aigAnalysis = {
      status: "clean",
      issueCount: 0,
      findings: [],
      checkedAt: now,
    };
    const ctx = {
      db: {
        ...createMockDb(),
        get: vi.fn(async () => ({
          _id: "publishAttempts:demo",
          kind: "skill",
          status: "pending_checks",
          artifactFingerprint: "fingerprint",
          checkClaimId: "checks:claim",
          checkClaimExpiresAt: now + 60_000,
          skillInsertArgs: {
            slug: "demo-skill",
            version: "1.0.0",
          },
        })),
      },
      storage: {
        delete: vi.fn(),
      },
    };

    await expect(
      completePendingChecksHandler(ctx, {
        attemptId: "publishAttempts:demo",
        claimId: "checks:claim",
        artifactFingerprint: "fingerprint",
        trufflehog: { status: "clean" },
        clawscan: {
          status: "clean",
          redactedFindings: ["status=completed; verdict=suspicious"],
        },
        clawscanAnalysis: llmAnalysis,
        aigAnalysis,
      }),
    ).resolves.toEqual({
      attemptId: "publishAttempts:demo",
      kind: "skill",
      status: "ready_to_finalize",
    });

    expect(ctx.db.patch).toHaveBeenCalledWith(
      "publishAttempts:demo",
      expect.objectContaining({
        status: "ready_to_finalize",
        skillInsertArgs: {
          slug: "demo-skill",
          version: "1.0.0",
          llmAnalysis,
          aigAnalysis,
        },
      }),
    );
  });

  it("preserves staged AIG evidence when an older worker omits AIG analysis", async () => {
    const now = Date.now();
    const existingAigAnalysis = {
      status: "suspicious",
      issueCount: 1,
      findings: [
        {
          ruleId: "T04",
          level: "error",
          message: "Embedded payload",
        },
      ],
      checkedAt: now - 1_000,
    };
    const ctx = {
      db: {
        ...createMockDb(),
        get: vi.fn(async (id: string) =>
          id === "publishAttempts:demo"
            ? {
                _id: "publishAttempts:demo",
                kind: "skill",
                status: "pending_checks",
                skillVersionId: "skillVersions:demo",
                artifactFingerprint: "fingerprint",
                checkClaimId: "checks:claim",
                checkClaimExpiresAt: now + 60_000,
                skillInsertArgs: {
                  slug: "demo-skill",
                  version: "1.0.0",
                  aigAnalysis: existingAigAnalysis,
                },
              }
            : {
                _id: "skillVersions:demo",
                fingerprint: "fingerprint",
                aigAnalysis: existingAigAnalysis,
              },
        ),
      },
      storage: {
        delete: vi.fn(),
      },
    };

    await expect(
      completePendingChecksHandler(ctx, {
        attemptId: "publishAttempts:demo",
        claimId: "checks:claim",
        artifactFingerprint: "fingerprint",
        trufflehog: { status: "clean" },
        clawscan: { status: "clean" },
        clawscanAnalysis: {
          status: "completed",
          verdict: "benign",
          checkedAt: now,
        },
      }),
    ).resolves.toMatchObject({ status: "ready_to_finalize" });

    const versionPatch = ctx.db.patch.mock.calls.find(
      ([id]) => id === "skillVersions:demo",
    )?.[1] as Record<string, unknown> | undefined;
    expect(versionPatch).toBeDefined();
    expect(versionPatch).not.toHaveProperty("aigAnalysis");
    expect(ctx.db.patch).toHaveBeenCalledWith(
      "publishAttempts:demo",
      expect.objectContaining({
        skillInsertArgs: expect.objectContaining({ aigAnalysis: existingAigAnalysis }),
      }),
    );
  });

  it("persists fresh AIG evidence when ClawScan analysis is omitted", async () => {
    const now = Date.now();
    const aigAnalysis = {
      status: "clean",
      issueCount: 0,
      findings: [],
      checkedAt: now,
    };
    const ctx = {
      db: {
        ...createMockDb(),
        get: vi.fn(async (id: string) =>
          id === "publishAttempts:demo"
            ? {
                _id: "publishAttempts:demo",
                kind: "skill",
                status: "pending_checks",
                skillVersionId: "skillVersions:demo",
                artifactFingerprint: "fingerprint",
                checkClaimId: "checks:claim",
                checkClaimExpiresAt: now + 60_000,
              }
            : {
                _id: "skillVersions:demo",
                fingerprint: "fingerprint",
              },
        ),
      },
      storage: {
        delete: vi.fn(),
      },
    };

    await expect(
      completePendingChecksHandler(ctx, {
        attemptId: "publishAttempts:demo",
        claimId: "checks:claim",
        artifactFingerprint: "fingerprint",
        trufflehog: { status: "clean" },
        clawscan: { status: "clean" },
        aigAnalysis,
      }),
    ).resolves.toMatchObject({ status: "ready_to_finalize" });

    expect(ctx.db.patch).toHaveBeenCalledWith("skillVersions:demo", {
      aigAnalysis,
      publishAttemptId: "publishAttempts:demo",
    });
  });

  it("retries a clean skill completion when AIG evidence is omitted and retained evidence is invalid", async () => {
    const now = Date.now();
    const ctx = {
      db: {
        ...createMockDb(),
        get: vi.fn(async (id: string) =>
          id === "publishAttempts:demo"
            ? {
                _id: "publishAttempts:demo",
                kind: "skill",
                status: "pending_checks",
                skillVersionId: "skillVersions:demo",
                artifactFingerprint: "fingerprint",
                checkClaimId: "checks:claim",
                checkClaimExpiresAt: now + 60_000,
                checks: {
                  trufflehog: { status: "pending" },
                  clawscan: { status: "pending" },
                },
              }
            : {
                _id: "skillVersions:demo",
                fingerprint: "fingerprint",
                aigAnalysis: {
                  status: " CLEAN ",
                  issueCount: 0,
                  findings: [],
                  checkedAt: now - 1_000,
                },
              },
        ),
      },
      storage: {
        delete: vi.fn(),
      },
    };

    await expect(
      completePendingChecksHandler(ctx, {
        attemptId: "publishAttempts:demo",
        claimId: "checks:claim",
        artifactFingerprint: "fingerprint",
        trufflehog: { status: "clean" },
        clawscan: { status: "clean" },
        clawscanAnalysis: {
          status: "completed",
          verdict: "benign",
          checkedAt: now,
        },
      }),
    ).resolves.toEqual({
      attemptId: "publishAttempts:demo",
      kind: "skill",
      status: "pending_checks",
    });

    expect(ctx.db.patch).toHaveBeenCalledWith(
      "publishAttempts:demo",
      expect.objectContaining({
        status: "pending_checks",
        checkClaimId: undefined,
        checkClaimLastError: "A.I.G evidence is required before a skill can be published.",
        checkFailureCount: 1,
      }),
    );
  });

  it("retains malicious analysis while keeping the staged artifact blocked", async () => {
    const now = Date.now();
    const llmAnalysis = {
      status: "completed",
      verdict: "malicious",
      summary: "Credential theft behavior detected.",
      checkedAt: now,
    };
    const ctx = {
      db: {
        ...createMockDb(),
        get: vi.fn(async () => ({
          _id: "publishAttempts:demo",
          kind: "package",
          status: "pending_checks",
          artifactFingerprint: "fingerprint",
          checkClaimId: "checks:claim",
          checkClaimExpiresAt: now + 60_000,
          packageInsertArgs: {
            name: "demo-plugin",
            version: "1.0.0",
          },
        })),
      },
      storage: {
        delete: vi.fn(),
      },
    };

    await expect(
      completePendingChecksHandler(ctx, {
        attemptId: "publishAttempts:demo",
        claimId: "checks:claim",
        artifactFingerprint: "fingerprint",
        trufflehog: { status: "clean" },
        clawscan: {
          status: "blocked",
          redactedFindings: ["status=completed; verdict=malicious"],
        },
        clawscanAnalysis: llmAnalysis,
      }),
    ).resolves.toEqual({
      attemptId: "publishAttempts:demo",
      kind: "package",
      status: "blocked",
    });

    expect(ctx.db.patch).toHaveBeenCalledWith(
      "publishAttempts:demo",
      expect.objectContaining({
        status: "blocked",
        packageInsertArgs: {
          name: "demo-plugin",
          version: "1.0.0",
          llmAnalysis,
        },
      }),
    );
    expect(ctx.storage.delete).not.toHaveBeenCalled();
  });

  it("emails the publisher when TruffleHog blocks a staged publish", async () => {
    const ctx = {
      db: {
        ...createMockDb(),
        get: vi
          .fn()
          .mockResolvedValueOnce({
            _id: "publishAttempts:demo",
            kind: "skill",
            status: "pending_checks",
            userId: "users:publisher",
            skillId: "skills:secret",
            skillVersionId: "skillVersions:secret",
            createdNewParent: true,
            slug: "secret-skill",
            version: "1.0.0",
            artifactFingerprint: "fingerprint",
            checkClaimId: "checks:claim",
            checkClaimExpiresAt: Date.now() + 60_000,
            files: [{ storageId: "_storage:secret-skill" }],
          })
          .mockResolvedValueOnce({
            _id: "skills:secret",
            latestVersionId: undefined,
          })
          .mockResolvedValueOnce({
            _id: "users:publisher",
            handle: "publisher",
            email: "publisher@example.com",
          }),
        query: vi.fn((table: string) => {
          if (table === "skillVersionFingerprints") {
            return {
              withIndex: vi.fn(() => ({
                take: vi.fn(async () => [{ _id: "skillVersionFingerprints:secret" }]),
              })),
            };
          }
          if (table === "skillVersions") {
            return {
              withIndex: vi.fn(() => ({
                take: vi.fn(async () => []),
              })),
            };
          }
          throw new Error(`Unexpected table ${table}`);
        }),
      },
      scheduler: {
        runAfter: vi.fn(),
      },
      storage: {
        delete: vi.fn(),
      },
    };

    await expect(
      completePendingChecksHandler(ctx, {
        attemptId: "publishAttempts:demo",
        claimId: "checks:claim",
        artifactFingerprint: "fingerprint",
        trufflehog: {
          status: "blocked",
          summary: "redacted TruffleHog finding",
          redactedFindings: ["redacted-secret"],
        },
        clawscan: { status: "clean" },
      }),
    ).resolves.toMatchObject({
      attemptId: "publishAttempts:demo",
      kind: "skill",
      status: "blocked",
    });

    expect(ctx.storage.delete).toHaveBeenCalledWith("_storage:secret-skill");
    expect(ctx.db.delete).toHaveBeenCalledWith("skillVersionFingerprints:secret");
    expect(ctx.db.delete).toHaveBeenCalledWith("skillVersions:secret");
    expect(ctx.db.delete).toHaveBeenCalledWith("skills:secret");
    expect(ctx.db.patch).toHaveBeenCalledWith(
      "publishAttempts:demo",
      expect.objectContaining({
        status: "blocked",
        files: [],
        skillInsertArgs: undefined,
        packageInsertArgs: undefined,
        followup: undefined,
        packageFollowup: undefined,
      }),
    );
    expect(ctx.scheduler.runAfter).toHaveBeenCalledWith(0, expect.anything(), {
      attemptId: "publishAttempts:demo",
      userId: "users:publisher",
      to: "publisher@example.com",
      handle: "publisher",
      artifact: { kind: "skill", name: "secret-skill" },
      version: "1.0.0",
    });
  });

  it("keeps existing skill parents when TruffleHog blocks a pending new version", async () => {
    const ctx = {
      db: {
        ...createMockDb(),
        get: vi
          .fn()
          .mockResolvedValueOnce({
            _id: "publishAttempts:demo",
            kind: "skill",
            status: "pending_checks",
            userId: "users:publisher",
            skillId: "skills:existing",
            skillVersionId: "skillVersions:pending",
            createdNewParent: false,
            slug: "existing-skill",
            version: "2.0.0",
            artifactFingerprint: "fingerprint",
            checkClaimId: "checks:claim",
            checkClaimExpiresAt: Date.now() + 60_000,
            files: [{ storageId: "_storage:secret-skill" }],
          })
          .mockResolvedValueOnce({
            _id: "users:publisher",
            handle: "publisher",
            email: "publisher@example.com",
          }),
        query: vi.fn((table: string) => {
          if (table === "skillVersionFingerprints") {
            return {
              withIndex: vi.fn(() => ({
                take: vi.fn(async () => [{ _id: "skillVersionFingerprints:pending" }]),
              })),
            };
          }
          throw new Error(`Unexpected table ${table}`);
        }),
      },
      scheduler: {
        runAfter: vi.fn(),
      },
      storage: {
        delete: vi.fn(),
      },
    };

    await expect(
      completePendingChecksHandler(ctx, {
        attemptId: "publishAttempts:demo",
        claimId: "checks:claim",
        artifactFingerprint: "fingerprint",
        trufflehog: {
          status: "blocked",
          summary: "redacted TruffleHog finding",
          redactedFindings: ["redacted-secret"],
        },
        clawscan: { status: "clean" },
      }),
    ).resolves.toMatchObject({
      attemptId: "publishAttempts:demo",
      kind: "skill",
      status: "blocked",
    });

    expect(ctx.db.delete).toHaveBeenCalledWith("skillVersionFingerprints:pending");
    expect(ctx.db.delete).toHaveBeenCalledWith("skillVersions:pending");
    expect(ctx.db.delete).not.toHaveBeenCalledWith("skills:existing");
  });

  it("keeps TruffleHog-positive attempts pending when secret storage deletion fails", async () => {
    const ctx = {
      db: {
        ...createMockDb(),
        get: vi.fn(async () => ({
          _id: "publishAttempts:demo",
          kind: "skill",
          status: "pending_checks",
          userId: "users:publisher",
          slug: "secret-skill",
          version: "1.0.0",
          artifactFingerprint: "fingerprint",
          checkClaimId: "checks:claim",
          checkClaimExpiresAt: Date.now() + 60_000,
          files: [{ storageId: "_storage:secret-skill" }],
        })),
      },
      scheduler: {
        runAfter: vi.fn(),
      },
      storage: {
        delete: vi.fn(async () => {
          throw new Error("storage unavailable");
        }),
      },
    };

    await expect(
      completePendingChecksHandler(ctx, {
        attemptId: "publishAttempts:demo",
        claimId: "checks:claim",
        artifactFingerprint: "fingerprint",
        trufflehog: {
          status: "blocked",
          summary: "redacted TruffleHog finding",
          redactedFindings: ["redacted-secret"],
        },
        clawscan: { status: "clean" },
      }),
    ).rejects.toThrow("storage unavailable");

    expect(ctx.db.patch).not.toHaveBeenCalled();
    expect(ctx.scheduler.runAfter).not.toHaveBeenCalled();
  });

  it("deletes package artifacts when TruffleHog blocks a staged package publish", async () => {
    const ctx = {
      db: {
        ...createMockDb(),
        get: vi
          .fn()
          .mockResolvedValueOnce({
            _id: "publishAttempts:demo-package",
            kind: "package",
            status: "pending_checks",
            userId: "users:publisher",
            slug: "@demo/plugin",
            version: "1.0.0",
            artifactFingerprint: "fingerprint",
            checkClaimId: "checks:claim",
            checkClaimExpiresAt: Date.now() + 60_000,
            files: [{ storageId: "_storage:manifest" }, { storageId: "_storage:artifact" }],
            packageInsertArgs: { clawpackStorageId: "_storage:artifact" },
          })
          .mockResolvedValueOnce({
            _id: "users:publisher",
            handle: "publisher",
            email: "publisher@example.com",
          }),
      },
      scheduler: {
        runAfter: vi.fn(),
      },
      storage: {
        delete: vi.fn(),
      },
    };

    await expect(
      completePendingChecksHandler(ctx, {
        attemptId: "publishAttempts:demo-package",
        claimId: "checks:claim",
        artifactFingerprint: "fingerprint",
        trufflehog: {
          status: "blocked",
          summary: "redacted TruffleHog finding",
          redactedFindings: ["redacted-secret"],
        },
        clawscan: { status: "clean" },
      }),
    ).resolves.toMatchObject({
      attemptId: "publishAttempts:demo-package",
      kind: "package",
      status: "blocked",
    });

    expect(ctx.storage.delete).toHaveBeenCalledTimes(2);
    expect(ctx.storage.delete).toHaveBeenCalledWith("_storage:manifest");
    expect(ctx.storage.delete).toHaveBeenCalledWith("_storage:artifact");
    expect(ctx.db.patch).toHaveBeenCalledWith(
      "publishAttempts:demo-package",
      expect.objectContaining({
        status: "blocked",
        files: [],
        skillInsertArgs: undefined,
        packageInsertArgs: undefined,
        followup: undefined,
        packageFollowup: undefined,
      }),
    );
    expect(ctx.scheduler.runAfter).toHaveBeenCalledWith(0, expect.anything(), {
      attemptId: "publishAttempts:demo-package",
      userId: "users:publisher",
      to: "publisher@example.com",
      handle: "publisher",
      artifact: { kind: "plugin", name: "@demo/plugin" },
      version: "1.0.0",
    });
  });
});
