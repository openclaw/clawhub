/* @vitest-environment node */

import { afterEach, describe, expect, it, vi } from "vitest";
import { makeApiSkill } from "../../../test/apiFixtures.js";
import {
  createAuthTokenModuleMocks,
  createHttpModuleMocks,
  createRegistryModuleMocks,
  createUiModuleMocks,
  makeGlobalOpts,
} from "../../../test/cliCommandTestKit.js";
import { ApiRoutes } from "../../schema/index.js";
const authTokenMocks = createAuthTokenModuleMocks();
const registryMocks = createRegistryModuleMocks();
const httpMocks = createHttpModuleMocks();
const uiMocks = createUiModuleMocks();

vi.mock("../../http.js", () => httpMocks.moduleFactory());
vi.mock("../registry.js", () => registryMocks.moduleFactory());
vi.mock("../authToken.js", () => authTokenMocks.moduleFactory());
vi.mock("../ui.js", () => uiMocks.moduleFactory());

const { cmdInspect, cmdSkillPublication, cmdVerifySkill } = await import("./inspect");

const mockLog = vi.spyOn(console, "log").mockImplementation(() => {});
const mockWrite = vi.spyOn(process.stdout, "write").mockImplementation(() => true);

function loggedOutput() {
  return mockLog.mock.calls.map((call) => String(call[0])).join("\n");
}

afterEach(() => {
  vi.clearAllMocks();
  mockLog.mockClear();
  mockWrite.mockClear();
  process.exitCode = undefined;
});

describe("cmdInspect", () => {
  it("reports held-version publication status when the owner's first upload has no public detail", async () => {
    authTokenMocks.getOptionalAuthToken.mockResolvedValueOnce("fixture-token");
    httpMocks.apiRequest
      .mockRejectedValueOnce(
        Object.assign(new Error("Skill is pending publication"), { status: 423 }),
      )
      .mockResolvedValueOnce({
        skill: { slug: "demo", displayName: "Demo" },
        publication: {
          version: "2.0.0",
          stage: "checks_failed",
          retrying: true,
          updatedAt: 3,
          checks: { trufflehog: "clean", clawscan: "failed" },
        },
      });

    await cmdInspect(makeGlobalOpts(), "@openclaw/demo", { version: "2.0.0", json: true });

    const output = JSON.parse(String(mockLog.mock.calls[0]?.[0]));
    expect(output).toMatchObject({
      publication: { version: "2.0.0", stage: "checks_failed", retrying: true },
      version: null,
      file: null,
    });
    expect(httpMocks.fetchBinary).not.toHaveBeenCalled();
  });

  it("fetches latest version files when --files is set", async () => {
    httpMocks.apiRequest
      .mockResolvedValueOnce({
        skill: makeApiSkill({
          tags: { latest: "1.2.3" },
          createdAt: 1,
          updatedAt: 2,
        }),
        latestVersion: { version: "1.2.3", createdAt: 3, changelog: "init", license: "MIT-0" },
        owner: null,
      })
      .mockResolvedValueOnce({
        skill: { slug: "demo", displayName: "Demo" },
        version: { version: "1.2.3", createdAt: 3, changelog: "init", files: [] },
      });

    await cmdInspect(makeGlobalOpts(), "demo", { files: true });

    const firstArgs = httpMocks.apiRequest.mock.calls[0]?.[1];
    const secondArgs = httpMocks.apiRequest.mock.calls[1]?.[1];
    expect(new URL(String(firstArgs?.url)).pathname).toBe(
      `${ApiRoutes.skills}/${encodeURIComponent("demo")}`,
    );
    expect(new URL(String(secondArgs?.url)).pathname).toBe(
      `${ApiRoutes.skills}/${encodeURIComponent("demo")}/versions/${encodeURIComponent("1.2.3")}`,
    );
  });

  it("distinguishes a held candidate from an older public release in inspect JSON", async () => {
    authTokenMocks.getOptionalAuthToken.mockResolvedValueOnce("fixture-token");
    httpMocks.apiRequest
      .mockResolvedValueOnce({
        skill: {
          slug: "demo",
          displayName: "Demo",
          tags: { latest: "1.0.0" },
          stats: {},
          createdAt: 1,
          updatedAt: 2,
        },
        latestVersion: { version: "1.0.0", createdAt: 1, changelog: "Public release" },
        owner: { handle: "openclaw" },
      })
      .mockResolvedValueOnce({ moderation: null })
      .mockRejectedValueOnce(Object.assign(new Error("Version not found"), { status: 404 }))
      .mockResolvedValueOnce({
        skill: { slug: "demo", displayName: "Demo" },
        publication: {
          version: "2.0.0",
          stage: "checks_incomplete",
          retrying: true,
          updatedAt: 3,
          checks: { trufflehog: "clean", clawscan: "clean" },
        },
      });

    await cmdInspect(makeGlobalOpts(), "@openclaw/demo", { version: "2.0.0", json: true });

    expect(JSON.parse(String(mockLog.mock.calls[0]?.[0]))).toMatchObject({
      publication: { version: "2.0.0", stage: "checks_incomplete" },
      latestVersion: { version: "1.0.0" },
      version: null,
      file: null,
    });
  });

  it("prints recovery guidance while refusing a held version's file request", async () => {
    authTokenMocks.getOptionalAuthToken.mockResolvedValueOnce("fixture-token");
    httpMocks.apiRequest
      .mockRejectedValueOnce(
        Object.assign(new Error("Skill is pending publication"), { status: 423 }),
      )
      .mockResolvedValueOnce({
        skill: { slug: "demo", displayName: "Demo" },
        publication: {
          version: "2.0.0",
          stage: "checks_failed",
          retrying: true,
          updatedAt: 3,
          checks: { trufflehog: "clean", clawscan: "failed" },
        },
      });
    await cmdInspect(makeGlobalOpts(), "@openclaw/demo", { version: "2.0.0", file: "SKILL.md" });
    expect(loggedOutput()).toContain("Publication checks failed");
    expect(loggedOutput()).toContain("not public or installable");
    expect(loggedOutput()).toContain("you do not need a new version");
    expect(loggedOutput()).toContain("clawhub scan download @openclaw/demo --version 2.0.0");
    expect(loggedOutput()).toContain("https://github.com/openclaw/clawhub/issues/new");
    expect(httpMocks.fetchBinary).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
  });

  it("describes a blocked submission without promising retained uploaded content", async () => {
    authTokenMocks.getOptionalAuthToken.mockResolvedValueOnce("fixture-token");
    httpMocks.apiRequest
      .mockRejectedValueOnce(Object.assign(new Error("Version not found"), { status: 404 }))
      .mockResolvedValueOnce({
        skill: { slug: "demo", displayName: "Demo" },
        publication: {
          version: "2.0.0",
          stage: "blocked",
          retrying: false,
          updatedAt: 3,
          checks: { trufflehog: "blocked", clawscan: "pending" },
        },
      });

    await cmdInspect(makeGlobalOpts(), "@openclaw/demo", { version: "2.0.0" });

    expect(loggedOutput()).toContain("The submitted version is still recorded.");
    expect(loggedOutput()).not.toContain("uploaded content is retained");
    expect(httpMocks.fetchBinary).not.toHaveBeenCalled();
  });

  it.each([401, 403, 404])(
    "preserves the original read error when diagnostics returns %s",
    async (status) => {
      authTokenMocks.getOptionalAuthToken.mockResolvedValueOnce("fixture-token");
      const original = Object.assign(new Error("Version not found"), { status: 404 });
      httpMocks.apiRequest
        .mockRejectedValueOnce(original)
        .mockRejectedValueOnce(Object.assign(new Error("No owner diagnostics"), { status }))
        .mockResolvedValueOnce({ moderation: null });
      await expect(
        cmdInspect(makeGlobalOpts(), "@openclaw/demo", { version: "2.0.0", json: true }),
      ).rejects.toBe(original);
      expect(mockLog).not.toHaveBeenCalled();
    },
  );

  it("surfaces a status service failure without claiming a candidate status", async () => {
    authTokenMocks.getOptionalAuthToken.mockResolvedValueOnce("fixture-token");
    const failure = Object.assign(new Error("Status service unavailable"), { status: 503 });
    httpMocks.apiRequest
      .mockRejectedValueOnce(Object.assign(new Error("Version not found"), { status: 404 }))
      .mockRejectedValueOnce(failure);
    await expect(
      cmdInspect(makeGlobalOpts(), "@openclaw/demo", { version: "2.0.0", json: true }),
    ).rejects.toBe(failure);
    expect(mockLog).not.toHaveBeenCalled();
  });

  it.each([
    ["@openclaw/demo", "openclaw", "demo"],
    [" @@OpenClaw / Demo ", "OpenClaw", "Demo"],
  ])("passes the published owner and slug from %s unchanged", async (ref, ownerHandle, slug) => {
    httpMocks.apiRequest.mockResolvedValueOnce({
      skill: makeApiSkill({
        createdAt: 1,
        updatedAt: 2,
      }),
      latestVersion: null,
      owner: { handle: "openclaw" },
    });

    await cmdInspect(makeGlobalOpts(), ref);

    const args = httpMocks.apiRequest.mock.calls[0]?.[1];
    const url = new URL(String(args?.url));
    expect(url.pathname).toBe(`/api/v1/skills/${slug}`);
    expect(url.searchParams.get("ownerHandle")).toBe(ownerHandle);
  });

  it.each([
    ["  ", "Skill required"],
    [" /Demo ", "Invalid skill: /Demo"],
    [" @ /Demo ", "Invalid skill: @ /Demo"],
    [" @Owner/ ", "Invalid skill: @Owner/"],
    [" @Owner/Demo/extra ", "Invalid skill: @Owner/Demo/extra"],
  ])("rejects malformed published reference %j before fetching", async (ref, message) => {
    await expect(cmdInspect(makeGlobalOpts(), ref)).rejects.toThrow(message);
    expect(uiMocks.fail).toHaveBeenCalledWith(message);
    expect(httpMocks.apiRequest).not.toHaveBeenCalled();
  });

  it("fails when the requested tag does not exist", async () => {
    httpMocks.apiRequest.mockResolvedValueOnce({
      skill: makeApiSkill({ tags: { latest: "2.0.0" } }),
      latestVersion: { version: "2.0.0", createdAt: 3, changelog: "init" },
      owner: null,
    });

    await expect(cmdInspect(makeGlobalOpts(), "demo", { tag: "missing" })).rejects.toThrow(
      'Unknown tag "missing"',
    );
  });

  it("uses tag param when fetching a file", async () => {
    httpMocks.apiRequest
      .mockResolvedValueOnce({
        skill: makeApiSkill({
          tags: { latest: "2.0.0" },
          createdAt: 1,
          updatedAt: 2,
        }),
        latestVersion: { version: "2.0.0", createdAt: 3, changelog: "init", license: "MIT-0" },
        owner: null,
      })
      .mockResolvedValueOnce({
        skill: { slug: "demo", displayName: "Demo" },
        version: { version: "2.0.0", createdAt: 3, changelog: "init", files: [] },
      });
    const fileBytes = new TextEncoder().encode("content");
    httpMocks.fetchBinary.mockResolvedValue(fileBytes);

    await cmdInspect(makeGlobalOpts(), "demo", { file: "SKILL.md", tag: "latest" });

    const fetchArgs = httpMocks.fetchBinary.mock.calls[0]?.[1];
    const url = new URL(String(fetchArgs?.url));
    expect(url.pathname).toBe("/api/v1/skills/demo/file");
    expect(url.searchParams.get("path")).toBe("SKILL.md");
    expect(url.searchParams.get("tag")).toBe("latest");
    expect(url.searchParams.get("version")).toBeNull();
    expect(mockWrite).toHaveBeenCalledTimes(1);
    expect(mockWrite).toHaveBeenCalledWith(fileBytes);
  });

  it("represents opaque file bytes losslessly in JSON", async () => {
    const opaqueBytes = Uint8Array.from([0, 1, 2, 255]);
    httpMocks.apiRequest
      .mockResolvedValueOnce({
        skill: makeApiSkill({
          tags: { latest: "2.0.0" },
          createdAt: 1,
          updatedAt: 2,
        }),
        latestVersion: { version: "2.0.0", createdAt: 3, changelog: "init", license: "MIT-0" },
        owner: null,
      })
      .mockResolvedValueOnce({
        skill: { slug: "demo", displayName: "Demo" },
        version: { version: "2.0.0", createdAt: 3, changelog: "init", files: [] },
      });
    httpMocks.fetchBinary.mockResolvedValue(opaqueBytes);

    await cmdInspect(makeGlobalOpts(), "demo", { file: "payload.bin", json: true });

    const output = JSON.parse(String(mockLog.mock.calls.at(-1)?.[0])) as {
      file: { content: string | null; contentBase64: string };
    };
    expect(output.file).toEqual({
      path: "payload.bin",
      content: null,
      contentBase64: "AAEC/w==",
    });
    expect(mockWrite).not.toHaveBeenCalled();
  });

  it("prints security summary when version security metadata exists", async () => {
    httpMocks.apiRequest
      .mockResolvedValueOnce({
        skill: makeApiSkill({
          tags: { latest: "2.0.0" },
          createdAt: 1,
          updatedAt: 2,
        }),
        latestVersion: { version: "2.0.0", createdAt: 3, changelog: "init", license: "MIT-0" },
        owner: null,
      })
      .mockResolvedValueOnce({
        skill: { slug: "demo", displayName: "Demo" },
        version: {
          version: "2.0.0",
          createdAt: 3,
          changelog: "init",
          files: [],
          security: {
            status: "suspicious",
            hasWarnings: true,
            checkedAt: 1_700_000_000_000,
            model: "gpt-5.2",
          },
        },
      });

    await cmdInspect(makeGlobalOpts(), "demo", { version: "2.0.0" });

    const output = loggedOutput();
    expect(output).toMatch(/License\s+MIT-0/);
    expect(output).toMatch(/Security\s+SUSPICIOUS/);
    expect(output).toMatch(/Warnings\s+yes/);
    expect(output).toMatch(/Checked\s+2023-11-14 22:13 UTC/);
    expect(output).toMatch(/Model\s+gpt-5.2/);
  });

  it("prints skill moderation status without requiring a version fetch", async () => {
    httpMocks.apiRequest.mockResolvedValueOnce({
      skill: makeApiSkill({
        tags: { latest: "2.0.0" },
        createdAt: 1,
        updatedAt: 2,
      }),
      latestVersion: { version: "2.0.0", createdAt: 3, changelog: "init", license: "MIT-0" },
      owner: null,
      moderation: {
        isSuspicious: true,
        isMalwareBlocked: false,
        verdict: "suspicious",
        reasonCodes: ["network-send", "credential-pattern"],
        updatedAt: 1_700_000_000_000,
        engineVersion: "scanner-v2",
        summary: "Found credential-like configuration and outbound network behavior.",
      },
    });

    await cmdInspect(makeGlobalOpts(), "demo");

    expect(httpMocks.apiRequest).toHaveBeenCalledTimes(1);
    const output = loggedOutput();
    expect(output).toMatch(/Moderate\s+SUSPICIOUS/);
    expect(output).toMatch(/Reasons\s+network-send, credential-pattern/);
    expect(output).toMatch(/Mod Time\s+2023-11-14 22:13 UTC/);
    expect(output).toMatch(/Engine\s+scanner-v2/);
    expect(output).toMatch(
      /Mod Note\s+Found credential-like configuration and outbound network behavior/,
    );
  });

  it("fetches owner moderation diagnostics when authenticated", async () => {
    authTokenMocks.getOptionalAuthToken.mockResolvedValueOnce("tkn");
    httpMocks.apiRequest
      .mockResolvedValueOnce({
        skill: makeApiSkill({
          tags: { latest: "2.0.0" },
          createdAt: 1,
          updatedAt: 2,
        }),
        latestVersion: { version: "2.0.0", createdAt: 3, changelog: "init", license: "MIT-0" },
        owner: null,
        moderation: null,
      })
      .mockResolvedValueOnce({
        moderation: {
          isSuspicious: true,
          isMalwareBlocked: false,
          verdict: "suspicious",
          reasonCodes: ["suspicious.dynamic_code_execution"],
          updatedAt: 1_700_000_000_000,
          engineVersion: "scanner-v2",
          summary: "Detected dynamic code execution.",
          legacyReason: "quality.low",
          evidence: [],
        },
      });

    await cmdInspect(makeGlobalOpts(), "demo");

    expect(httpMocks.apiRequest).toHaveBeenCalledTimes(2);
    expect(httpMocks.apiRequest.mock.calls[1]?.[1]).toMatchObject({
      method: "GET",
      token: "tkn",
    });
    expect(new URL(String(httpMocks.apiRequest.mock.calls[1]?.[1].url)).pathname).toBe(
      `${ApiRoutes.skills}/${encodeURIComponent("demo")}/moderation`,
    );
    const output = loggedOutput();
    expect(output).toMatch(/Moderate\s+SUSPICIOUS/);
    expect(output).toMatch(/Reasons\s+suspicious.dynamic_code_execution/);
    expect(output).toMatch(/Reason\s+quality.low/);
    expect(output).toMatch(/Guidance\s+Visibility Guidance: publish a substantive update/);
  });

  it("prints owner moderation diagnostics when public detail is hidden", async () => {
    authTokenMocks.getOptionalAuthToken.mockResolvedValueOnce("tkn");
    httpMocks.apiRequest
      .mockRejectedValueOnce(new Error("Skill is hidden by quality checks."))
      .mockResolvedValueOnce({
        moderation: {
          isSuspicious: true,
          isMalwareBlocked: false,
          verdict: "suspicious",
          reasonCodes: [],
          updatedAt: null,
          engineVersion: null,
          summary: null,
          legacyReason: "quality.low",
          evidence: [],
        },
      });

    await cmdInspect(makeGlobalOpts(), "demo");

    expect(httpMocks.apiRequest).toHaveBeenCalledTimes(2);
    expect(mockLog).toHaveBeenCalledWith("demo is not publicly visible.");
    expect(mockLog).toHaveBeenCalledWith("Detail: Skill is hidden by quality checks.");
    const output = loggedOutput();
    expect(output).toMatch(/Reason\s+quality.low/);
    expect(output).toMatch(/Guidance\s+Visibility Guidance: publish a substantive update/);
  });

  it("includes moderation metadata in inspect JSON output", async () => {
    httpMocks.apiRequest.mockResolvedValueOnce({
      skill: makeApiSkill({
        createdAt: 1,
        updatedAt: 2,
      }),
      latestVersion: null,
      owner: null,
      moderation: {
        isSuspicious: false,
        isMalwareBlocked: false,
        verdict: "clean",
        reasonCodes: [],
        updatedAt: null,
        engineVersion: null,
        summary: null,
      },
    });

    await cmdInspect(makeGlobalOpts(), "demo", { json: true });

    const output = JSON.parse(String(mockLog.mock.calls[0]?.[0]));
    expect(output.moderation).toEqual({
      isSuspicious: false,
      isMalwareBlocked: false,
      verdict: "clean",
      reasonCodes: [],
      updatedAt: null,
      engineVersion: null,
      summary: null,
    });
  });

  it("rejects when both version and tag are provided", async () => {
    await expect(
      cmdInspect(makeGlobalOpts(), "demo", { version: "1.0.0", tag: "latest" }),
    ).rejects.toThrow("Use either --version or --tag");
  });
});

describe("cmdVerifySkill", () => {
  it("prints an explicit unscanned skills.sh verification from the standard verify route", async () => {
    const sourceRef = "skills-sh:patrick-erichsen/skills/html";
    const payload = {
      schema: "clawhub.skill.verify.v1",
      ok: false,
      decision: "fail",
      reasons: ["Not scanned by ClawHub"],
      slug: sourceRef,
      displayName: "HTML Artifact Chooser",
      pageUrl: "https://clawhub.ai/skills-sh/patrick-erichsen/skills/html",
      publisherHandle: null,
      publisherDisplayName: null,
      publisherProfileUrl: null,
      version: "a".repeat(40),
      resolvedFrom: "latest",
      tag: null,
      createdAt: 123,
      card: {
        available: false,
      },
      artifact: {
        sourceFingerprint: "b".repeat(64),
        bundleFingerprints: ["c".repeat(64)],
        files: [{ path: "SKILL.md", size: 42, sha256: "d".repeat(64) }],
      },
      provenance: {
        source: "skills.sh",
        reference: sourceRef,
      },
      security: {
        clawhubScan: "unscanned",
        label: "Not scanned by ClawHub",
      },
      signature: { status: "unsigned" },
    };
    httpMocks.apiRequest.mockResolvedValueOnce(payload);

    await cmdVerifySkill(makeGlobalOpts(), sourceRef);

    const request = httpMocks.apiRequest.mock.calls[0]?.[1];
    const url = new URL(String(request?.url));
    expect(url.pathname).toBe(`${ApiRoutes.skills}/html/verify`);
    expect(url.searchParams.get("reference")).toBe(sourceRef);
    expect(JSON.parse(String(mockLog.mock.calls[0]?.[0]))).toEqual(payload);
    expect(process.exitCode).toBe(1);
  });

  it("rejects legacy slash-form skills.sh verification references before network access", async () => {
    await expect(
      cmdVerifySkill(makeGlobalOpts(), "skills-sh/patrick-erichsen/skills/html"),
    ).rejects.toThrow("Invalid skills.sh ref: use skills-sh:owner/repo/slug");
    expect(authTokenMocks.getOptionalAuthToken).not.toHaveBeenCalled();
    expect(registryMocks.getRegistry).not.toHaveBeenCalled();
    expect(httpMocks.apiRequest).not.toHaveBeenCalled();
  });

  it("rejects an unscanned skills.sh verification that fabricates a pass", async () => {
    const sourceRef = "skills-sh:patrick-erichsen/skills/html";
    httpMocks.apiRequest.mockResolvedValueOnce({
      schema: "clawhub.skill.verify.v1",
      ok: true,
      decision: "pass",
      reasons: [],
      slug: sourceRef,
      displayName: "HTML",
      pageUrl: "https://clawhub.ai/skills-sh/patrick-erichsen/skills/html",
      publisherHandle: null,
      publisherDisplayName: null,
      publisherProfileUrl: null,
      version: "a".repeat(40),
      resolvedFrom: "latest",
      tag: null,
      createdAt: 123,
      card: {},
      artifact: {},
      provenance: { source: "skills.sh", reference: sourceRef },
      security: { clawhubScan: "unscanned", label: "Not scanned by ClawHub" },
      signature: {},
    });

    await expect(cmdVerifySkill(makeGlobalOpts(), sourceRef)).rejects.toThrow(
      'skills.sh verification must report "Not scanned by ClawHub" rather than pass',
    );
  });

  it("rejects scanned skills.sh verification without a canonical native alias", async () => {
    const sourceRef = "skills-sh:patrick-erichsen/skills/html";
    httpMocks.apiRequest.mockResolvedValueOnce({
      schema: "clawhub.skill.verify.v1",
      ok: true,
      decision: "pass",
      reasons: [],
      slug: "html",
      displayName: "HTML",
      pageUrl: "https://clawhub.ai/openclaw/html",
      publisherHandle: "openclaw",
      publisherDisplayName: "OpenClaw",
      publisherProfileUrl: "https://clawhub.ai/openclaw",
      version: "a".repeat(40),
      resolvedFrom: "skills-sh-alias",
      tag: null,
      createdAt: 123,
      card: {},
      artifact: {},
      provenance: { source: "skills.sh", reference: sourceRef },
      security: { clawhubScan: "scanned", label: "Scanned by ClawHub" },
      signature: {},
    });

    await expect(cmdVerifySkill(makeGlobalOpts(), sourceRef)).rejects.toThrow(
      "scanned skills.sh verification must return a canonical native reference",
    );
  });

  it("rejects scanned skills.sh verification with an invalid trust label", async () => {
    const sourceRef = "skills-sh:patrick-erichsen/skills/html";
    httpMocks.apiRequest.mockResolvedValueOnce({
      schema: "clawhub.skill.verify.v1",
      ok: true,
      decision: "pass",
      reasons: [],
      slug: "html",
      displayName: "HTML",
      pageUrl: "https://clawhub.ai/openclaw/html",
      publisherHandle: "openclaw",
      publisherDisplayName: "OpenClaw",
      publisherProfileUrl: "https://clawhub.ai/openclaw",
      version: "a".repeat(40),
      resolvedFrom: "skills-sh-alias",
      tag: null,
      createdAt: 123,
      card: {},
      artifact: {},
      provenance: { source: "skills.sh", reference: sourceRef },
      security: { clawhubScan: "scanned", label: "Trusted" },
      canonicalRef: "@openclaw/html",
      signature: {},
    });

    await expect(cmdVerifySkill(makeGlobalOpts(), sourceRef)).rejects.toThrow(
      'scanned skills.sh verification must report "Scanned by ClawHub"',
    );
  });

  it("prints scanned Repo Sync alias provenance and canonical verification", async () => {
    const sourceRef = "skills-sh:patrick-erichsen/skills/html";
    const payload = {
      schema: "clawhub.skill.verify.v1",
      ok: true,
      decision: "pass",
      reasons: [],
      slug: "html",
      displayName: "HTML",
      pageUrl: "https://clawhub.ai/openclaw/html",
      publisherHandle: "openclaw",
      publisherDisplayName: "OpenClaw",
      publisherProfileUrl: "https://clawhub.ai/openclaw",
      version: "a".repeat(40),
      resolvedFrom: "skills-sh-alias",
      tag: null,
      createdAt: 123,
      card: {},
      artifact: {
        sourceFingerprint: "b".repeat(64),
        bundleFingerprints: ["c".repeat(64)],
        files: [{ path: "SKILL.md", size: 42, sha256: "d".repeat(64) }],
      },
      provenance: {
        source: "skills.sh",
        reference: sourceRef,
        repository: "patrick-erichsen/skills",
        path: "skills/html",
        commit: "a".repeat(40),
        contentHash: "b".repeat(64),
      },
      security: {
        clawhubScan: "scanned",
        label: "Scanned by ClawHub",
      },
      canonicalRef: "@openclaw/html",
      signature: {},
    };
    httpMocks.apiRequest.mockResolvedValueOnce(payload);

    await cmdVerifySkill(makeGlobalOpts(), sourceRef);

    expect(JSON.parse(String(mockLog.mock.calls[0]?.[0]))).toEqual(payload);
    expect(process.exitCode).not.toBe(1);
  });

  it("fetches and prints JSON verification by default", async () => {
    const payload = {
      schema: "clawhub.skill.verify.v1",
      ok: true,
      decision: "pass",
      reasons: [],
      slug: "demo",
      displayName: "Demo",
      pageUrl: "https://clawhub.ai/acme/skills/demo",
      publisherHandle: "acme",
      publisherDisplayName: "Acme",
      publisherProfileUrl: "https://clawhub.ai/acme",
      version: "1.2.3",
      resolvedFrom: "tag",
      tag: "stable",
      createdAt: 12,
      card: {
        available: true,
        path: "skill-card.md",
        url: "https://clawhub.ai/api/v1/skills/demo/card?version=1.2.3",
      },
      artifact: {
        sourceFingerprint: "source-fingerprint",
        bundleFingerprints: ["bundle-fingerprint"],
        files: [{ path: "SKILL.md", size: 42, sha256: "sha256:file" }],
      },
      provenance: {
        source: "server-resolved-github-import",
        repo: "acme/demo",
        commit: "0123456789abcdef",
        path: "skills/demo",
      },
      security: {
        status: "clean",
        passed: true,
        rawStatus: "clean",
        verdict: "clean",
        summary: "ClawScan clean.",
        scannerReports: {
          aig: { $schema: "sarif", runs: [], vendorExtension: { preserved: true } },
          skillspector: {
            risk_assessment: { score: 0, recommendation: "CAUTION" },
            analysis_completeness: { coverage_percent: 99.1, is_complete: false },
          },
        },
      },
      signature: { status: "unsigned" },
    };
    httpMocks.apiRequest.mockResolvedValueOnce(payload);

    await cmdVerifySkill(makeGlobalOpts(), "demo", { tag: "stable" });

    const request = httpMocks.apiRequest.mock.calls[0]?.[1];
    const url = new URL(String(request?.url));
    expect(url.pathname).toBe("/api/v1/skills/demo/verify");
    expect(url.searchParams.get("tag")).toBe("stable");
    expect(JSON.parse(String(mockLog.mock.calls[0]?.[0]))).toEqual(payload);
    expect(process.exitCode).toBeUndefined();
  });

  it("prints JSON by default and sets a non-zero exit code when verification fails", async () => {
    const payload = {
      schema: "clawhub.skill.verify.v1",
      ok: false,
      decision: "fail",
      reasons: ["security.status_not_clean"],
      slug: "demo",
      displayName: "Demo",
      pageUrl: "https://clawhub.ai/acme/skills/demo",
      publisherHandle: "acme",
      publisherDisplayName: "Acme",
      publisherProfileUrl: "https://clawhub.ai/acme",
      version: "1.2.3",
      resolvedFrom: "latest",
      tag: null,
      createdAt: 12,
      card: { available: false },
      artifact: { sourceFingerprint: "source-fingerprint", bundleFingerprints: [], files: [] },
      provenance: { source: "unavailable" },
      security: { status: "suspicious", passed: false },
      signature: { status: "unsigned" },
    };
    httpMocks.apiRequest.mockResolvedValueOnce(payload);

    await cmdVerifySkill(makeGlobalOpts(), "demo");

    expect(JSON.parse(String(mockLog.mock.calls[0]?.[0]))).toEqual(payload);
    expect(process.exitCode).toBe(1);
  });

  it("exits zero for a clean release that has no Skill Card", async () => {
    const payload = {
      schema: "clawhub.skill.verify.v1",
      ok: true,
      decision: "pass",
      reasons: [],
      slug: "demo",
      displayName: "Demo",
      pageUrl: "https://clawhub.ai/acme/skills/demo",
      publisherHandle: "acme",
      publisherDisplayName: "Acme",
      publisherProfileUrl: "https://clawhub.ai/acme",
      version: "1.2.3",
      resolvedFrom: "version",
      tag: null,
      createdAt: 12,
      card: {
        available: false,
        path: "skill-card.md",
        url: "https://clawhub.ai/api/v1/skills/demo/card?ownerHandle=acme&version=1.2.3",
        sha256: null,
        size: null,
        contentType: null,
      },
      artifact: { sourceFingerprint: "source-fingerprint", bundleFingerprints: [], files: [] },
      provenance: { source: "unavailable" },
      security: { status: "clean", passed: true },
      signature: { status: "unsigned" },
    };
    httpMocks.apiRequest.mockResolvedValueOnce(payload);

    await cmdVerifySkill(makeGlobalOpts(), "@acme/demo", { version: "1.2.3" });

    expect(JSON.parse(String(mockLog.mock.calls[0]?.[0]))).toEqual(payload);
    expect(process.exitCode).toBeUndefined();
  });

  it("prints the generated skill card when --card is set", async () => {
    httpMocks.apiRequest.mockResolvedValueOnce({
      schema: "clawhub.skill.verify.v1",
      ok: true,
      decision: "pass",
      reasons: [],
      slug: "demo",
      displayName: "Demo",
      pageUrl: "https://clawhub.ai/acme/skills/demo",
      publisherHandle: "acme",
      publisherDisplayName: "Acme",
      publisherProfileUrl: "https://clawhub.ai/acme",
      version: "1.2.3",
      resolvedFrom: "latest",
      tag: null,
      createdAt: 12,
      card: {
        available: true,
        path: "skill-card.md",
        url: "https://clawhub.ai/api/v1/skills/demo/card?version=1.2.3",
      },
      artifact: { sourceFingerprint: "source-fingerprint", bundleFingerprints: [], files: [] },
      provenance: { source: "unavailable" },
      security: { status: "clean", passed: true },
      signature: { status: "unsigned" },
    });
    httpMocks.fetchText.mockResolvedValueOnce("# Skill Card\n");

    await cmdVerifySkill(makeGlobalOpts(), "demo", { card: true });

    const fetchArgs = httpMocks.fetchText.mock.calls[0]?.[1];
    expect(fetchArgs?.url).toBe("https://clawhub.ai/api/v1/skills/demo/card?version=1.2.3");
    expect(mockWrite).toHaveBeenCalledWith("# Skill Card\n");
    expect(process.exitCode).toBeUndefined();
  });

  it("rejects when both version and tag are provided", async () => {
    await expect(
      cmdVerifySkill(makeGlobalOpts(), "demo", { version: "1.0.0", tag: "latest" }),
    ).rejects.toThrow("Use either --version or --tag");
  });
});

describe("cmdSkillPublication", () => {
  const held = {
    skill: { slug: "demo", displayName: "Demo" },
    publication: {
      version: "2.0.0",
      stage: "checks_failed" as const,
      retrying: true,
      updatedAt: 3,
      checks: { trufflehog: "clean" as const, clawscan: "failed" as const },
    },
  };

  it("requires an exact version before contacting the registry", async () => {
    await expect(cmdSkillPublication(makeGlobalOpts(), "@openclaw/demo", {})).rejects.toThrow(
      "Pass --version",
    );
    expect(httpMocks.apiRequest).not.toHaveBeenCalled();
  });

  it("requires a saved login before contacting the registry", async () => {
    authTokenMocks.getOptionalAuthToken.mockResolvedValueOnce(undefined);
    await expect(
      cmdSkillPublication(makeGlobalOpts(), "@openclaw/demo", { version: "2.0.0" }),
    ).rejects.toThrow("Not logged in to this registry. Run: clawhub login");
    expect(httpMocks.apiRequest).not.toHaveBeenCalled();
  });

  it("prints the owner publication stage and the stored-report command", async () => {
    authTokenMocks.getOptionalAuthToken.mockResolvedValueOnce("fixture-token");
    httpMocks.apiRequest.mockResolvedValueOnce(held);

    await cmdSkillPublication(makeGlobalOpts(), "@openclaw/demo", { version: "2.0.0" });

    const request = httpMocks.apiRequest.mock.calls[0]?.[1] as { url?: string; token?: string };
    const url = new URL(String(request?.url));
    expect(url.pathname).toBe("/api/v1/skills/demo/versions/2.0.0/publication");
    expect(url.searchParams.get("ownerHandle")).toBe("openclaw");
    expect(request?.token).toBe("fixture-token");
    expect(loggedOutput()).toContain("Publication checks failed");
    expect(loggedOutput()).toContain("you do not need a new version");
    expect(loggedOutput()).toContain("clawhub scan download @openclaw/demo --version 2.0.0");
    expect(loggedOutput()).not.toContain("attempt-");
  });

  it("prints a public version without the held-upload guidance", async () => {
    authTokenMocks.getOptionalAuthToken.mockResolvedValueOnce("fixture-token");
    httpMocks.apiRequest.mockResolvedValueOnce({
      skill: { slug: "demo", displayName: "Demo" },
      publication: { version: "1.2.3", stage: "published", retrying: false, updatedAt: 4 },
    });

    await cmdSkillPublication(makeGlobalOpts(), "demo", { version: "1.2.3" });

    expect(loggedOutput()).toContain("Published");
    expect(loggedOutput()).toContain("Publication of this version is complete.");
    expect(loggedOutput()).toContain("Current visibility can still be restricted.");
    expect(loggedOutput()).not.toContain("This version is public.");
    expect(loggedOutput()).not.toContain("not public or installable");
  });

  it("writes the publication response unchanged", async () => {
    authTokenMocks.getOptionalAuthToken.mockResolvedValueOnce("fixture-token");
    httpMocks.apiRequest.mockResolvedValueOnce(held);

    await cmdSkillPublication(makeGlobalOpts(), "@openclaw/demo", {
      version: "2.0.0",
      json: true,
    });

    expect(JSON.parse(String(mockWrite.mock.calls[0]?.[0]))).toEqual(held);
    expect(mockLog).not.toHaveBeenCalled();
  });
});
