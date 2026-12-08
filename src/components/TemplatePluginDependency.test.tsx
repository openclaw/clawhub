/* @vitest-environment jsdom */
import { fireEvent, render, screen } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { expect, it, vi } from "vitest";
import { TemplateReleaseInventory } from "./TemplateReleaseInventory";

vi.mock("../convex/client", () => ({ convexHttp: { query: async () => null } }));

const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("convex/react", () => ({ useQuery: query }));

function openPlugin(ref: string) {
  render(
    <TemplateReleaseInventory
      packageName="@template-author/starter"
      manifest={null}
      dependencies={[{ kind: "plugin", source: "clawhub", ref, version: "1.0.0" }]}
      workspace={null}
      personality={null}
      documentLoading={false}
    />,
  );
  expect(query).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: ref }));
}

it("links an unscoped dependency to its exact package owner, not the Template owner or an official shortcut", () => {
  query.mockReturnValue({
    package: { name: "demo", family: "code-plugin" },
    owner: { handle: "community" },
  });
  openPlugin("demo");
  expect(screen.getByRole("link", { name: "View plugin on ClawHub" }).getAttribute("href")).toBe(
    "/community/plugins/demo",
  );
  const [fn, args] = query.mock.lastCall!;
  expect(getFunctionName(fn)).toBe("packages:getByName");
  expect(args).toEqual({ name: "demo" });
});

it("keeps a scoped reference direct without a package lookup", () => {
  openPlugin("@named/demo");
  expect(screen.getByRole("link", { name: "View plugin on ClawHub" }).getAttribute("href")).toBe(
    "/named/plugins/demo",
  );
  expect(query).not.toHaveBeenCalled();
});

it.each([
  undefined,
  null,
  { package: { name: "demo", family: "bundle-plugin" }, owner: null },
  { package: { name: "demo", family: "skill" }, owner: { handle: "community" } },
])("never offers an ownerless fallback for an unresolved plugin: %j", (result) => {
  query.mockReturnValue(result);
  openPlugin("demo");
  expect(screen.queryByRole("link", { name: "View plugin on ClawHub" })).toBeNull();
});
