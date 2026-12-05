import { describe, expect, it } from "vitest";
import {
  canAdmitSecurityScan,
  pluginScanBudget,
  publicationCheckLeaseMs,
  skillScanBudget,
  securityScanLeaseMs,
  securityWorkerDeadline,
} from "./securityWorkerBudgets";

const minute = 60_000;
describe("plugin scan deadline hierarchy", () => {
  it("covers native MCP 30m, judge 20m, overview 5m and process/container cleanup", () => {
    expect(pluginScanBudget.subprocessMs).toBe(60 * minute);
    expect(pluginScanBudget.subprocessMs).toBeGreaterThan((30 + 20 + 5) * minute);
    expect(pluginScanBudget.publicationJobMs).toBe(65 * minute);
    expect(publicationCheckLeaseMs("package", "code-plugin")).toBe(70 * minute);
    expect(publicationCheckLeaseMs("package", "bundle-plugin")).toBe(70 * minute);
    expect(publicationCheckLeaseMs("package", undefined)).toBe(70 * minute);
    expect(publicationCheckLeaseMs("skill", undefined)).toBe(55 * minute);
    expect(publicationCheckLeaseMs("package", "claw")).toBe(70 * minute);
    expect(publicationCheckLeaseMs("package", "template")).toBe(70 * minute);
  });
  it("covers sequential optional Endor plus MCP in explicit rescans without extending skill/report-only leases", () => {
    expect(pluginScanBudget.manualJobMs).toBe(85 * minute);
    expect(securityScanLeaseMs("packageRelease", undefined, minute)).toBe(90 * minute);
    expect(securityScanLeaseMs("packageRelease", "endor-report-only", minute)).toBe(minute);
    expect(securityScanLeaseMs("skillVersion", undefined, minute)).toBe(minute);
    expect(securityScanLeaseMs("skillVersion", undefined, 120 * minute)).toBe(60 * minute);
  });
  it("refuses late claims including the first, while permitting already claimed work to drain", () => {
    expect(canAdmitSecurityScan(0, 15 * minute, 75 * minute, 65 * minute)).toBe(true);
    expect(canAdmitSecurityScan(10 * minute, 15 * minute, 75 * minute, 65 * minute)).toBe(true);
    expect(canAdmitSecurityScan(10 * minute + 1, 15 * minute, 75 * minute, 65 * minute)).toBe(
      false,
    );
    expect(canAdmitSecurityScan(0, 15 * minute, 60 * minute, 65 * minute)).toBe(false);
    expect(canAdmitSecurityScan(15 * minute, 15 * minute, 100 * minute, 65 * minute)).toBe(false);
  });
});

describe("skill scan deadline hierarchy", () => {
  it("lets a large skill run its scanners and a staged judge inside the lease", () => {
    // ~15m measured scanners for 152-file skills plus up to 15m staged judge.
    expect(skillScanBudget.subprocessMs).toBe(45 * minute);
    expect(skillScanBudget.subprocessMs).toBeGreaterThan((15 + 15) * minute);
    // TruffleHog's 3m default, the subprocess and completion fit the job budget,
    // and the job fits the lease, so a verdict is committed before it expires.
    expect(
      3 * minute + skillScanBudget.subprocessMs + skillScanBudget.completionHeadroomMs,
    ).toBeLessThanOrEqual(skillScanBudget.publicationJobMs);
    expect(skillScanBudget.publicationJobMs).toBeLessThan(skillScanBudget.publicationLeaseMs);
    expect(publicationCheckLeaseMs("skill", undefined)).toBe(skillScanBudget.publicationLeaseMs);
    // The worker drains admitted work for the plugin job budget, which also
    // covers the largest skill job, within the 75m hosted worker step.
    expect(skillScanBudget.publicationJobMs).toBeLessThanOrEqual(pluginScanBudget.publicationJobMs);
    expect(
      canAdmitSecurityScan(
        10 * minute,
        15 * minute,
        75 * minute,
        pluginScanBudget.publicationJobMs,
      ),
    ).toBe(true);
  });
});

it("deducts setup time from hosted drain coverage and rejects malformed deadlines", () => {
  expect(securityWorkerDeadline(40 * minute, 75 * minute, String(98 * minute))).toBe(98 * minute);
  expect(canAdmitSecurityScan(40 * minute, 55 * minute, 98 * minute, 65 * minute)).toBe(false);
  expect(securityWorkerDeadline(0, 75 * minute, String(98 * minute))).toBe(75 * minute);
  expect(securityWorkerDeadline(0, 75 * minute, undefined)).toBe(75 * minute);
  expect(() => securityWorkerDeadline(0, 75 * minute, "invalid")).toThrow("Invalid hosted");
});
