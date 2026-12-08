/* @vitest-environment jsdom */
import { render, screen, waitFor } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { expect, it, vi } from "vitest";
import { TemplateDependencyIdentity } from "./TemplateDependencyIdentity";

const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("../convex/client", () => ({ convexHttp: { query } }));
const icon = "/api/v1/skill-icons/" + "a".repeat(64);

function row(kind: "skill" | "plugin", ref: string) {
  return render(<TemplateDependencyIdentity kind={kind} packageRef={ref} />);
}

it("reads the scoped skill, shows its artwork and attributes the verified publisher", async () => {
  query.mockResolvedValue({
    skill: { slug: "places", displayName: "Places", icon },
    owner: { handle: "maps", official: true },
  });
  const { container } = row("skill", "@maps/places");
  expect(await screen.findByText("Places")).toBeTruthy();
  expect(screen.getByText("@maps")).toBeTruthy();
  expect(screen.getByLabelText("Official")).toBeTruthy();
  expect(container.querySelector("img")?.getAttribute("src")).toBe(icon);
  const [fn, args] = query.mock.lastCall!;
  expect(getFunctionName(fn)).toBe("publicSkillPage:getBySlug");
  expect(args).toEqual({ slug: "places", ownerHandle: "maps" });
});

it.each([true, false])(
  "uses the exact unscoped plugin owner; verified publisher = %s",
  async (official) => {
    query.mockResolvedValue({
      package: {
        name: "trip-tools",
        displayName: "Trip Tools",
        family: "code-plugin",
        isOfficial: true,
      },
      owner: { handle: "travel", official, image: "https://example.org/logo.png" },
    });
    const { container } = row("plugin", "trip-tools");
    expect(await screen.findByText("Trip Tools")).toBeTruthy();
    expect(screen.getByText("@travel")).toBeTruthy();
    expect(Boolean(screen.queryByLabelText("Official"))).toBe(official);
    expect(container.querySelector("img")?.getAttribute("src") ?? null).toBe(
      official ? "https://example.org/logo.png" : null,
    );
    expect(query.mock.lastCall?.[1]).toEqual({ name: "trip-tools" });
  },
);

it.each([
  [
    "skill",
    {
      skill: { slug: "demo", displayName: "Wrong" },
      owner: { handle: "elsewhere", official: true },
    },
  ],
  ["skill", { skill: null, ambiguous: true }],
  [
    "plugin",
    {
      package: { name: "@maker/demo", family: "template", displayName: "Wrong" },
      owner: { handle: "maker", official: true },
    },
  ],
  ["plugin", null],
] as const)(
  "keeps the declared %s ref when an exact identity cannot be verified",
  async (kind, result) => {
    query.mockResolvedValue(result);
    row(kind, "@maker/demo");
    await waitFor(() => expect(query).toHaveBeenCalled());
    expect(screen.getByText("@maker/demo")).toBeTruthy();
    expect(screen.queryByLabelText("Official")).toBeNull();
  },
);
