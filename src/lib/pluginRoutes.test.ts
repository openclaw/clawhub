/* @vitest-environment node */

import { describe, expect, it } from "vitest";
import {
  buildLegacyPluginRedirectHref,
  buildPluginDetailHref,
  buildPluginSecurityAuditHref,
  displayPluginPackageName,
  packageNameFromScopedRoute,
  parseScopedPackageName,
} from "./pluginRoutes";

describe("plugin routes", () => {
  it("keeps scoped package routes readable", () => {
    expect(buildPluginDetailHref("@openclaw/codex")).toBe("/openclaw/plugins/codex");
    expect(buildPluginSecurityAuditHref("@openclaw/codex")).toBe(
      "/openclaw/plugins/codex/security-audit",
    );
    expect(buildPluginSecurityAuditHref("@openclaw/codex", { version: "1.2.3+build" })).toBe(
      "/openclaw/plugins/codex/security-audit?version=1.2.3%2Bbuild",
    );
  });

  it("keeps unscoped package routes single-segment encoded", () => {
    expect(buildPluginDetailHref("demo plugin")).toBe("/plugins/demo%20plugin");
  });

  it("uses explicit owner handles for unscoped package detail routes", () => {
    expect(buildPluginDetailHref("demo-plugin", { ownerHandle: "acme" })).toBe(
      "/acme/plugins/demo-plugin",
    );
    expect(buildPluginSecurityAuditHref("demo-plugin", { ownerHandle: "@acme" })).toBe(
      "/acme/plugins/demo-plugin/security-audit",
    );
  });

  it("does not rewrite scoped package names to unrelated owner handles", () => {
    expect(buildPluginDetailHref("@scope/demo-plugin", { ownerHandle: "acme" })).toBe(
      "/scope/plugins/demo-plugin",
    );
  });

  it.each(["security-audit", "security/virustotal"])(
    "preserves audit search through %s redirects",
    (suffix) => {
      expect(
        buildLegacyPluginRedirectHref("/acme/plugins/demo-plugin", {
          pathname: "/plugins/demo-plugin/" + suffix,
          searchStr: "?version=1.2.3%2Bbuild&view=detail",
        }),
      ).toBe("/acme/plugins/demo-plugin/security-audit?version=1.2.3%2Bbuild&view=detail");
    },
  );

  it("parses scoped package names and scoped routes", () => {
    expect(parseScopedPackageName("@openclaw/codex")).toEqual({
      scope: "@openclaw",
      name: "codex",
    });
    expect(packageNameFromScopedRoute("@openclaw", "codex")).toBe("@openclaw/codex");
    expect(packageNameFromScopedRoute("openclaw", "codex")).toBeNull();
  });

  it("formats scoped package names for display without changing unscoped names", () => {
    expect(displayPluginPackageName("@openclaw/firecrawl-plugin")).toBe("firecrawl-plugin");
    expect(displayPluginPackageName("web-search-plus-plugin-v2")).toBe("web-search-plus-plugin-v2");
  });
});
