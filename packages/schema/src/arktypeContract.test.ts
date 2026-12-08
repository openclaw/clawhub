/* @vitest-environment node */

// Characterizes what ClawHub accepts and what publishers are told at the real schema
// entry points, independent of the arktype version underneath. These expectations were
// recorded against arktype 2.2.10; see specs/arktype-validation-contract.md before
// changing any of them.
import { ArkErrors, type } from "arktype";
import { describe, expect, it } from "vitest";
import { formatArkErrors, parseArk } from "./ark";
import { FeaturedEditorialSaveSchema } from "./featuredSelections";
import { PackagePublishMetadataSchema, ServerPackagePublishRequestSchema } from "./packages";
import { PackageAppealRequestSchema, PluginManifestSummarySchema } from "./packageShared";
import {
  ClawdisSkillMetadataSchema,
  CliPublishRequestSchema,
  CliTelemetryInstallRequestSchema,
  SkillAppealRequestSchema,
} from "./schemas";
import { parseTemplateMarkdownDocument } from "./templatePackage";
import { validateTemplateManifest } from "./templates";

type Outcome = { ok: true; value: unknown } | { ok: false; message: string };

function outcome(run: () => unknown): Outcome {
  try {
    return { ok: true, value: run() };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}

function withSortedIssues<T extends { ok: boolean; issues?: { path: string }[] }>(result: T): T {
  if (!result.issues) return result;
  return { ...result, issues: [...result.issues].sort((a, b) => a.path.localeCompare(b.path)) };
}

function templateFromClawMarkdown(frontmatter: string) {
  const parsed = parseTemplateMarkdownDocument(
    `---\n${frontmatter}\n---\nInstructions.\n`,
    "CLAW.md",
  );
  if (!("value" in parsed)) throw new Error(`CLAW.md did not parse: ${JSON.stringify(parsed)}`);
  return validateTemplateManifest(parsed.value);
}

const BASE_CLAW = "schemaVersion: 1\nagent:\n  id: demo";

// YAML is the publisher-facing format that can spell non-finite numbers directly.
const NON_FINITE_YAML = [".inf", "-.inf", ".nan"] as const;

const TEMPLATE_NUMERIC_FIELDS: Record<string, (value: string) => string> = {
  "agent.heartbeat.timeoutSeconds": (value) =>
    `schemaVersion: 1\nagent:\n  id: demo\n  heartbeat:\n    timeoutSeconds: ${value}`,
  "agent.humanDelay.minMs": (value) =>
    `schemaVersion: 1\nagent:\n  id: demo\n  humanDelay:\n    mode: custom\n    minMs: ${value}`,
  "agent.humanDelay.maxMs": (value) =>
    `schemaVersion: 1\nagent:\n  id: demo\n  humanDelay:\n    mode: custom\n    maxMs: ${value}`,
  "mcpServers.<stdio>.timeout": (value) =>
    `${BASE_CLAW}\nmcpServers:\n  local:\n    command: node\n    args: [server.js]\n    timeout: ${value}`,
  "mcpServers.<stdio>.connectTimeout": (value) =>
    `${BASE_CLAW}\nmcpServers:\n  local:\n    command: node\n    args: [server.js]\n    connectTimeout: ${value}`,
  "mcpServers.<remote>.timeout": (value) =>
    `${BASE_CLAW}\nmcpServers:\n  remote:\n    url: https://mcp.example.com/mcp\n    transport: streamable-http\n    timeout: ${value}`,
  "mcpServers.<remote>.connectTimeout": (value) =>
    `${BASE_CLAW}\nmcpServers:\n  remote:\n    url: https://mcp.example.com/mcp\n    transport: streamable-http\n    connectTimeout: ${value}`,
};

describe("Template manifests (CLAW.md frontmatter)", () => {
  it("keeps the issues publishers see for non-finite numbers in every numeric field", () => {
    const results = Object.fromEntries(
      Object.entries(TEMPLATE_NUMERIC_FIELDS).map(([field, build]) => [
        field,
        Object.fromEntries(
          NON_FINITE_YAML.map((literal) => [literal, templateFromClawMarkdown(build(literal))]),
        ),
      ]),
    );
    expect(results).toMatchInlineSnapshot(`
      {
        "agent.heartbeat.timeoutSeconds": {
          "-.inf": {
            "issues": [
              {
                "code": "template_v1_invalid_agent_settings",
                "message": "Must be a positive integer.",
                "path": "$.agent.heartbeat.timeoutSeconds",
                "phase": "schema",
              },
            ],
            "ok": false,
          },
          ".inf": {
            "issues": [
              {
                "code": "template_v1_invalid_agent_settings",
                "message": "Must be a positive integer.",
                "path": "$.agent.heartbeat.timeoutSeconds",
                "phase": "schema",
              },
            ],
            "ok": false,
          },
          ".nan": {
            "issues": [
              {
                "code": "template_v1_invalid_manifest_shape",
                "message": "a number",
                "path": "$.agent.heartbeat.timeoutSeconds",
                "phase": "schema",
              },
            ],
            "ok": false,
          },
        },
        "agent.humanDelay.maxMs": {
          "-.inf": {
            "issues": [
              {
                "code": "template_v1_invalid_agent_settings",
                "message": "Must be a nonnegative integer.",
                "path": "$.agent.humanDelay.maxMs",
                "phase": "schema",
              },
            ],
            "ok": false,
          },
          ".inf": {
            "issues": [
              {
                "code": "template_v1_invalid_agent_settings",
                "message": "Must be a nonnegative integer.",
                "path": "$.agent.humanDelay.maxMs",
                "phase": "schema",
              },
            ],
            "ok": false,
          },
          ".nan": {
            "issues": [
              {
                "code": "template_v1_invalid_manifest_shape",
                "message": "a number",
                "path": "$.agent.humanDelay.maxMs",
                "phase": "schema",
              },
            ],
            "ok": false,
          },
        },
        "agent.humanDelay.minMs": {
          "-.inf": {
            "issues": [
              {
                "code": "template_v1_invalid_agent_settings",
                "message": "Must be a nonnegative integer.",
                "path": "$.agent.humanDelay.minMs",
                "phase": "schema",
              },
            ],
            "ok": false,
          },
          ".inf": {
            "issues": [
              {
                "code": "template_v1_invalid_agent_settings",
                "message": "Must be a nonnegative integer.",
                "path": "$.agent.humanDelay.minMs",
                "phase": "schema",
              },
            ],
            "ok": false,
          },
          ".nan": {
            "issues": [
              {
                "code": "template_v1_invalid_manifest_shape",
                "message": "a number",
                "path": "$.agent.humanDelay.minMs",
                "phase": "schema",
              },
            ],
            "ok": false,
          },
        },
        "mcpServers.<remote>.connectTimeout": {
          "-.inf": {
            "issues": [
              {
                "code": "template_v1_invalid_timeout",
                "message": "Must be positive.",
                "path": "$.mcpServers.remote.connectTimeout",
                "phase": "schema",
              },
            ],
            "ok": false,
          },
          ".inf": {
            "issues": [
              {
                "code": "template_v1_invalid_timeout",
                "message": "Must be positive.",
                "path": "$.mcpServers.remote.connectTimeout",
                "phase": "schema",
              },
            ],
            "ok": false,
          },
          ".nan": {
            "issues": [
              {
                "code": "template_v1_invalid_manifest_shape",
                "message": "Manifest must match the strict Template v1 shape.",
                "path": "$.mcpServers.remote",
                "phase": "schema",
              },
            ],
            "ok": false,
          },
        },
        "mcpServers.<remote>.timeout": {
          "-.inf": {
            "issues": [
              {
                "code": "template_v1_invalid_timeout",
                "message": "Must be positive.",
                "path": "$.mcpServers.remote.timeout",
                "phase": "schema",
              },
            ],
            "ok": false,
          },
          ".inf": {
            "issues": [
              {
                "code": "template_v1_invalid_timeout",
                "message": "Must be positive.",
                "path": "$.mcpServers.remote.timeout",
                "phase": "schema",
              },
            ],
            "ok": false,
          },
          ".nan": {
            "issues": [
              {
                "code": "template_v1_invalid_manifest_shape",
                "message": "Manifest must match the strict Template v1 shape.",
                "path": "$.mcpServers.remote",
                "phase": "schema",
              },
            ],
            "ok": false,
          },
        },
        "mcpServers.<stdio>.connectTimeout": {
          "-.inf": {
            "issues": [
              {
                "code": "template_v1_invalid_timeout",
                "message": "Must be positive.",
                "path": "$.mcpServers.local.connectTimeout",
                "phase": "schema",
              },
            ],
            "ok": false,
          },
          ".inf": {
            "issues": [
              {
                "code": "template_v1_invalid_timeout",
                "message": "Must be positive.",
                "path": "$.mcpServers.local.connectTimeout",
                "phase": "schema",
              },
            ],
            "ok": false,
          },
          ".nan": {
            "issues": [
              {
                "code": "template_v1_invalid_manifest_shape",
                "message": "Manifest must match the strict Template v1 shape.",
                "path": "$.mcpServers.local",
                "phase": "schema",
              },
            ],
            "ok": false,
          },
        },
        "mcpServers.<stdio>.timeout": {
          "-.inf": {
            "issues": [
              {
                "code": "template_v1_invalid_timeout",
                "message": "Must be positive.",
                "path": "$.mcpServers.local.timeout",
                "phase": "schema",
              },
            ],
            "ok": false,
          },
          ".inf": {
            "issues": [
              {
                "code": "template_v1_invalid_timeout",
                "message": "Must be positive.",
                "path": "$.mcpServers.local.timeout",
                "phase": "schema",
              },
            ],
            "ok": false,
          },
          ".nan": {
            "issues": [
              {
                "code": "template_v1_invalid_manifest_shape",
                "message": "Manifest must match the strict Template v1 shape.",
                "path": "$.mcpServers.local",
                "phase": "schema",
              },
            ],
            "ok": false,
          },
        },
      }
    `);
  });

  it("accepts the finite control values for every numeric field", () => {
    for (const build of Object.values(TEMPLATE_NUMERIC_FIELDS)) {
      expect(templateFromClawMarkdown(build("30"))).toMatchObject({ ok: true });
    }
  });

  it("keeps the codes, paths and messages of shape errors", () => {
    const base = { schemaVersion: 1, agent: { id: "demo" } };
    const cases: Record<string, unknown> = {
      notAnObject: 5,
      arrayRoot: [],
      undeclaredRootKey: { ...base, extra: 1 },
      undeclaredAgentKey: { ...base, agent: { id: "demo", nope: true } },
      missingAgentId: { schemaVersion: 1, agent: {} },
      wrongSchemaVersion: { ...base, schemaVersion: 2 },
      wrongPrimitive: { ...base, agent: { id: "demo", name: 5 } },
      wrongContainer: { ...base, categories: "productivity" },
      nanInAgentSettings: { ...base, agent: { id: "demo", humanDelay: { minMs: Number.NaN } } },
      mcpServerMatchingNoTransport: { ...base, mcpServers: { s: { foo: 1 } } },
      mcpServerWithUnknownTransport: {
        ...base,
        mcpServers: { s: { url: "https://mcp.example.com/mcp", transport: "ws" } },
      },
      dependencyWithoutVersion: { ...base, skills: [{ ref: "@publisher/skill" }] },
      automationWithUnknownSession: {
        ...base,
        automations: [
          {
            id: "daily",
            schedule: { cron: "0 9 * * *", timezone: "UTC" },
            session: "shared",
            message: "Summarize.",
          },
        ],
      },
    };
    // Several issues come in arktype's traversal order, which changed in arktype 3
    // (declaration order); the set of issues is the contract, so compare it sorted.
    const results = Object.fromEntries(
      Object.entries(cases).map(([name, value]) => [
        name,
        withSortedIssues(validateTemplateManifest(value)),
      ]),
    );
    expect(results).toMatchInlineSnapshot(`
      {
        "arrayRoot": {
          "issues": [
            {
              "code": "template_v1_invalid_manifest_shape",
              "message": "Manifest must match the strict Template v1 shape.",
              "path": "$.agent",
              "phase": "schema",
            },
            {
              "code": "template_v1_invalid_manifest_shape",
              "message": "Manifest must match the strict Template v1 shape.",
              "path": "$.schemaVersion",
              "phase": "schema",
            },
          ],
          "ok": false,
        },
        "automationWithUnknownSession": {
          "issues": [
            {
              "code": "template_v1_invalid_manifest_shape",
              "message": "Manifest must match the strict Template v1 shape.",
              "path": "$.automations.0.session",
              "phase": "schema",
            },
          ],
          "ok": false,
        },
        "dependencyWithoutVersion": {
          "issues": [
            {
              "code": "template_v1_invalid_manifest_shape",
              "message": "Manifest must match the strict Template v1 shape.",
              "path": "$.skills.0",
              "phase": "schema",
            },
          ],
          "ok": false,
        },
        "mcpServerMatchingNoTransport": {
          "issues": [
            {
              "code": "template_v1_invalid_manifest_shape",
              "message": "Manifest must match the strict Template v1 shape.",
              "path": "$.mcpServers.s",
              "phase": "schema",
            },
          ],
          "ok": false,
        },
        "mcpServerWithUnknownTransport": {
          "issues": [
            {
              "code": "template_v1_invalid_manifest_shape",
              "message": "Manifest must match the strict Template v1 shape.",
              "path": "$.mcpServers.s",
              "phase": "schema",
            },
          ],
          "ok": false,
        },
        "missingAgentId": {
          "issues": [
            {
              "code": "template_v1_invalid_manifest_shape",
              "message": "Manifest must match the strict Template v1 shape.",
              "path": "$.agent.id",
              "phase": "schema",
            },
          ],
          "ok": false,
        },
        "nanInAgentSettings": {
          "issues": [
            {
              "code": "template_v1_invalid_manifest_shape",
              "message": "a number",
              "path": "$.agent.humanDelay.minMs",
              "phase": "schema",
            },
          ],
          "ok": false,
        },
        "notAnObject": {
          "issues": [
            {
              "code": "template_v1_invalid_manifest_shape",
              "message": "an object",
              "path": "$",
              "phase": "schema",
            },
          ],
          "ok": false,
        },
        "undeclaredAgentKey": {
          "issues": [
            {
              "code": "template_v1_invalid_manifest_shape",
              "message": "Manifest must match the strict Template v1 shape.",
              "path": "$.agent.nope",
              "phase": "schema",
            },
          ],
          "ok": false,
        },
        "undeclaredRootKey": {
          "issues": [
            {
              "code": "template_v1_invalid_manifest_shape",
              "message": "Manifest must match the strict Template v1 shape.",
              "path": "$.extra",
              "phase": "schema",
            },
          ],
          "ok": false,
        },
        "wrongContainer": {
          "issues": [
            {
              "code": "template_v1_invalid_manifest_shape",
              "message": "an array",
              "path": "$.categories",
              "phase": "schema",
            },
          ],
          "ok": false,
        },
        "wrongPrimitive": {
          "issues": [
            {
              "code": "template_v1_invalid_manifest_shape",
              "message": "a string",
              "path": "$.agent.name",
              "phase": "schema",
            },
          ],
          "ok": false,
        },
        "wrongSchemaVersion": {
          "issues": [
            {
              "code": "template_v1_invalid_manifest_shape",
              "message": "1",
              "path": "$.schemaVersion",
              "phase": "schema",
            },
          ],
          "ok": false,
        },
      }
    `);
  });

  it("reports every shape error when several fail at once", () => {
    const result = validateTemplateManifest({
      schemaVersion: 2,
      agent: { name: 5 },
      categories: "x",
      zz: 1,
    });
    expect(result.ok).toBe(false);
    // Order is arktype's traversal order; the set of issues is the contract.
    expect(result.ok ? [] : [...result.issues].sort((a, b) => a.path.localeCompare(b.path)))
      .toMatchInlineSnapshot(`
        [
          {
            "code": "template_v1_invalid_manifest_shape",
            "message": "Manifest must match the strict Template v1 shape.",
            "path": "$.agent.id",
            "phase": "schema",
          },
          {
            "code": "template_v1_invalid_manifest_shape",
            "message": "a string",
            "path": "$.agent.name",
            "phase": "schema",
          },
          {
            "code": "template_v1_invalid_manifest_shape",
            "message": "an array",
            "path": "$.categories",
            "phase": "schema",
          },
          {
            "code": "template_v1_invalid_manifest_shape",
            "message": "1",
            "path": "$.schemaVersion",
            "phase": "schema",
          },
          {
            "code": "template_v1_invalid_manifest_shape",
            "message": "Manifest must match the strict Template v1 shape.",
            "path": "$.zz",
            "phase": "schema",
          },
        ]
      `);
  });
});

const PUBLISH_FILE = { path: "SKILL.md", size: 120, storageId: "storage", sha256: "a".repeat(64) };
const SKILL_PUBLISH = {
  slug: "demo-skill",
  displayName: "Demo skill",
  version: "1.0.0",
  changelog: "",
  files: [PUBLISH_FILE],
};
const SOURCE = {
  kind: "github",
  url: "https://github.com/acme/demo",
  repo: "acme/demo",
  ref: "main",
  commit: "b".repeat(40),
  path: "skills/demo",
  importedAt: 1,
};

describe("skill publish payloads", () => {
  it("keeps which non-finite numbers are accepted, including JSON overflow to Infinity", () => {
    const withSize = (size: unknown) => ({ ...SKILL_PUBLISH, files: [{ ...PUBLISH_FILE, size }] });
    const withImportedAt = (importedAt: unknown) => ({
      ...SKILL_PUBLISH,
      source: { ...SOURCE, importedAt },
    });
    const parse = (body: unknown) =>
      outcome(() => parseArk(CliPublishRequestSchema, body, "Publish payload"));
    const results = {
      sizeInfinity: parse(withSize(Infinity)),
      sizeNegativeInfinity: parse(withSize(-Infinity)),
      sizeNaN: parse(withSize(Number.NaN)),
      // JSON has no Infinity literal, but JSON.parse turns an overflowing number into one.
      sizeJsonOverflow: parse(
        JSON.parse(JSON.stringify(withSize(1)).replace('"size":1', '"size":1e999')),
      ),
      importedAtInfinity: parse(withImportedAt(Infinity)),
      importedAtNaN: parse(withImportedAt(Number.NaN)),
    };
    expect(
      Object.fromEntries(
        Object.entries(results).map(([name, result]) => [
          name,
          result.ok ? "accepted" : result.message,
        ]),
      ),
    ).toMatchInlineSnapshot(`
      {
        "importedAtInfinity": "accepted",
        "importedAtNaN": "Publish payload: source.importedAt: a number",
        "sizeInfinity": "accepted",
        "sizeJsonOverflow": "accepted",
        "sizeNaN": "Publish payload: files.0.size: a number",
        "sizeNegativeInfinity": "accepted",
      }
    `);
  });

  it("keeps the error text publishers receive", () => {
    const parse = (body: unknown) =>
      outcome(() => parseArk(CliPublishRequestSchema, body, "Publish payload"));
    const results = {
      slugUndefined: parse({ ...SKILL_PUBLISH, slug: undefined }),
      missingFiles: parse({ ...SKILL_PUBLISH, files: undefined }),
      wrongSourceKind: parse({ ...SKILL_PUBLISH, source: { ...SOURCE, kind: "gitlab" } }),
      wrongTagType: parse({ ...SKILL_PUBLISH, tags: [1] }),
    };
    expect(results).toMatchInlineSnapshot(`
      {
        "missingFiles": {
          "message": "Publish payload: files: an array",
          "ok": false,
        },
        "slugUndefined": {
          "message": "Publish payload: slug: a string",
          "ok": false,
        },
        "wrongSourceKind": {
          "message": "Publish payload: source.kind: "github"",
          "ok": false,
        },
        "wrongTagType": {
          "message": "Publish payload: tags.0: a string",
          "ok": false,
        },
      }
    `);
  });

  it("names three problems and counts the rest", () => {
    const result = outcome(() =>
      parseArk(
        CliPublishRequestSchema,
        { slug: 1, displayName: 2, version: 3, changelog: 4, files: "x" },
        "Publish payload",
      ),
    );
    expect(result.ok).toBe(false);
    const message = result.ok ? "" : result.message;
    expect(message.startsWith("Publish payload: ")).toBe(true);
    expect(message.endsWith("; +2 more")).toBe(true);
    // Which three are named follows arktype's traversal order; see the spec.
    const named = message.slice("Publish payload: ".length, -"; +2 more".length).split("; ").sort();
    expect(named).toHaveLength(3);
    for (const entry of named) {
      expect([
        "changelog: a string",
        "displayName: a string",
        "files: an array",
        "slug: a string",
        "version: a string",
      ]).toContain(entry);
    }
  });
});

describe("package publish payloads", () => {
  const META = { name: "demo-plugin", family: "code-plugin", version: "1.0.0", changelog: "" };
  const ARTIFACT = {
    kind: "npm-pack",
    storageId: "storage",
    sha256: "c".repeat(64),
    size: 2048,
    format: "tgz",
    npmIntegrity: "sha512-x",
    npmShasum: "d".repeat(40),
    npmTarballName: "demo-plugin-1.0.0.tgz",
    npmUnpackedSize: 4096,
    npmFileCount: 3,
  };

  it("keeps the error text publishers receive for metadata", () => {
    const parse = (body: unknown) =>
      outcome(() => parseArk(PackagePublishMetadataSchema, body, "Package publish payload"));
    const results = {
      undeclaredKey: parse({ ...META, extra: 1 }),
      unknownFamily: parse({ ...META, family: "theme" }),
      nonStringFamily: parse({ ...META, family: 5 }),
      unknownChannel: parse({ ...META, channel: "beta" }),
      nonStringTag: parse({ ...META, tags: [1] }),
    };
    expect(results).toMatchInlineSnapshot(`
      {
        "nonStringFamily": {
          "message": "Package publish payload: family: invalid value",
          "ok": false,
        },
        "nonStringTag": {
          "message": "Package publish payload: tags.0: a string",
          "ok": false,
        },
        "undeclaredKey": {
          "message": "Package publish payload: extra: invalid value",
          "ok": false,
        },
        "unknownChannel": {
          "message": "Package publish payload: channel: invalid value",
          "ok": false,
        },
        "unknownFamily": {
          "message": "Package publish payload: family: invalid value",
          "ok": false,
        },
      }
    `);
  });

  it("keeps which non-finite artifact and file numbers are accepted", () => {
    const parse = (body: unknown) =>
      outcome(() => parseArk(ServerPackagePublishRequestSchema, body, "Package publish payload")).ok
        ? "accepted"
        : "rejected";
    const request = { ...META, artifact: ARTIFACT, files: [PUBLISH_FILE] };
    const results: Record<string, string> = {};
    for (const field of ["size", "npmUnpackedSize", "npmFileCount"] as const) {
      for (const [label, value] of [
        ["Infinity", Infinity],
        ["-Infinity", -Infinity],
        ["NaN", Number.NaN],
      ] as const) {
        results[`artifact.${field} ${label}`] = parse({
          ...request,
          artifact: { ...ARTIFACT, [field]: value },
        });
      }
    }
    results["files.size Infinity"] = parse({
      ...request,
      files: [{ ...PUBLISH_FILE, size: Infinity }],
    });
    expect(results).toMatchInlineSnapshot(`
      {
        "artifact.npmFileCount -Infinity": "accepted",
        "artifact.npmFileCount Infinity": "accepted",
        "artifact.npmFileCount NaN": "rejected",
        "artifact.npmUnpackedSize -Infinity": "accepted",
        "artifact.npmUnpackedSize Infinity": "accepted",
        "artifact.npmUnpackedSize NaN": "rejected",
        "artifact.size -Infinity": "accepted",
        "artifact.size Infinity": "accepted",
        "artifact.size NaN": "rejected",
        "files.size Infinity": "accepted",
      }
    `);
  });
});

describe("other API request bodies", () => {
  it("keeps the error text for install telemetry and appeals", () => {
    const results = {
      telemetryMissingSlug: outcome(() =>
        parseArk(
          CliTelemetryInstallRequestSchema,
          { event: "install" },
          "Install telemetry payload",
        ),
      ),
      skillAppealMissingMessage: outcome(() =>
        parseArk(SkillAppealRequestSchema, { version: "1.0.0" }, "Skill appeal payload"),
      ),
    };
    expect(results).toMatchInlineSnapshot(`
      {
        "skillAppealMissingMessage": {
          "message": "Skill appeal payload: message: invalid value",
          "ok": false,
        },
        "telemetryMissingSlug": {
          "message": "Install telemetry payload: invalid value",
          "ok": false,
        },
      }
    `);
  });

  it("names every problem when several fail, in traversal order", () => {
    const result = outcome(() =>
      parseArk(PackageAppealRequestSchema, { version: 1, message: null }, "Package appeal payload"),
    );
    // arktype 2 named these in key order (message, version); arktype 3 names them in
    // declaration order (version, message). Accepted: see the spec.
    expect(
      result.ok ? [] : result.message.slice("Package appeal payload: ".length).split("; ").sort(),
    ).toEqual(["message: a string", "version: a string"]);
  });

  it("reports an install telemetry event that matches no shape at the payload root", () => {
    const result = outcome(() =>
      parseArk(
        CliTelemetryInstallRequestSchema,
        { event: "uninstall", slug: "x" },
        "Install telemetry payload",
      ),
    );
    // Accepted difference: arktype 2 reported this union miss at `roots` ("roots: invalid
    // value"), arktype 3 at the payload itself. Rejected either way; the CLI ignores
    // telemetry failures, so no publisher sees this text.
    expect(result).toEqual({ ok: false, message: "Install telemetry payload: invalid value" });
  });
});

describe("plugin manifest summaries", () => {
  const SUMMARY = { schemaVersion: 1, configFields: [], mcpServers: [], bundledSkills: [] };
  it("keeps which non-finite numbers are accepted", () => {
    const parse = (value: unknown) =>
      outcome(() => parseArk(PluginManifestSummarySchema, value, "Plugin manifest summary"));
    const skill = {
      name: "demo",
      rootPath: "skills/demo",
      skillMdPath: "skills/demo/SKILL.md",
      sha256: "e".repeat(64),
    };
    const results = {
      schemaVersionInfinity: parse({ ...SUMMARY, schemaVersion: Infinity }),
      schemaVersionNaN: parse({ ...SUMMARY, schemaVersion: Number.NaN }),
      bundledSkillSizeNegativeInfinity: parse({
        ...SUMMARY,
        bundledSkills: [{ ...skill, size: -Infinity }],
      }),
      unknownMcpTransport: parse({ ...SUMMARY, mcpServers: [{ name: "x", transport: "ws" }] }),
    };
    expect(
      Object.fromEntries(
        Object.entries(results).map(([name, result]) => [
          name,
          result.ok ? "accepted" : result.message,
        ]),
      ),
    ).toMatchInlineSnapshot(`
      {
        "bundledSkillSizeNegativeInfinity": "accepted",
        "schemaVersionInfinity": "accepted",
        "schemaVersionNaN": "Plugin manifest summary: schemaVersion: a number",
        "unknownMcpTransport": "Plugin manifest summary: mcpServers.0.transport: invalid value",
      }
    `);
  });
});

describe("skill metadata (SKILL.md metadata.clawdis)", () => {
  it("keeps the error text for invalid metadata", () => {
    const result = outcome(() =>
      parseArk(
        ClawdisSkillMetadataSchema,
        { os: [1], install: [{ kind: "zzz" }], always: "yes" },
        "Clawdis metadata",
      ),
    );
    expect(result.ok).toBe(false);
    const message = result.ok ? "" : result.message;
    expect(message.slice("Clawdis metadata: ".length).split("; ").sort()).toMatchInlineSnapshot(`
      [
        "always: invalid value",
        "install.0.kind: invalid value",
        "os.0: a string",
      ]
    `);
  });
});

describe("error formatting", () => {
  it("reports several failed checks at one path as one entry", () => {
    const result = FeaturedEditorialSaveSchema({ expectedRevision: -1.5, items: [] });
    if (!(result instanceof ArkErrors)) throw new Error("expected validation errors");
    expect(formatArkErrors(result)).toMatchInlineSnapshot(
      `"expectedRevision: invalid value; +1 more"`,
    );
  });

  it("keeps a dotted key and the nested path it resembles as separate problems", () => {
    const result = type({ "a.b": "string", a: { b: "string" } })({ "a.b": 1, a: { b: 1 } });
    if (!(result instanceof ArkErrors)) throw new Error("expected validation errors");
    expect(formatArkErrors(result)).toBe("a.b: a string; a.b: a string");
  });

  // Accepted difference: arktype 3 words length bounds with their unit ("at most 8 items";
  // arktype 2: "at most length 8"). Only admin and scanner payloads have length bounds.
  it("keeps the admin-visible bound messages", () => {
    const parse = (body: unknown) =>
      outcome(() => parseArk(FeaturedEditorialSaveSchema, body, "Featured editorial"));
    const item = { id: "i", name: "n", displayName: "d", reason: "r" };
    const results = {
      negativeRevision: parse({ expectedRevision: -1, items: [] }),
      fractionalRevision: parse({ expectedRevision: 1.5, items: [] }),
      infiniteRevision: parse({ expectedRevision: Infinity, items: [] }),
      tooManyItems: parse({ expectedRevision: 0, items: Array.from({ length: 9 }, () => item) }),
      undeclaredKey: parse({ expectedRevision: 0, items: [], extra: true }),
    };
    expect(results).toMatchInlineSnapshot(`
      {
        "fractionalRevision": {
          "message": "Featured editorial: expectedRevision: an integer",
          "ok": false,
        },
        "infiniteRevision": {
          "message": "Featured editorial: expectedRevision: an integer",
          "ok": false,
        },
        "negativeRevision": {
          "message": "Featured editorial: expectedRevision: non-negative",
          "ok": false,
        },
        "tooManyItems": {
          "message": "Featured editorial: items: at most 8 items",
          "ok": false,
        },
        "undeclaredKey": {
          "message": "Featured editorial: extra: invalid value",
          "ok": false,
        },
      }
    `);
  });
});
