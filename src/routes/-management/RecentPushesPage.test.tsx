import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, render, screen, within } from "@testing-library/react";
import { createContext, useContext } from "react";
import { afterAll, expect, it, vi } from "vitest";
import type { Id } from "../../../convex/_generated/dataModel";
import { createInitialSkillStats } from "../../../convex/lib/skillStats";
import type { RecentVersionEntry } from "./managementShared";
import { RecentPushesPage } from "./RecentPushesPage";

// Set a non-UTC clock before the page's module-level formatter is constructed.
vi.hoisted(() => vi.stubEnv("TZ", "America/Los_Angeles"));
afterAll(() => vi.unstubAllEnvs());

const ownerUserId = "fixture-owner" as Id<"users">;
const skillId = "fixture-skill" as Id<"skills">;
const skill: NonNullable<RecentVersionEntry["skill"]> = {
  _id: skillId,
  _creationTime: 1,
  ownerUserId,
  displayName: "Release Notes Helper",
  slug: "release-notes-helper",
  summary: "Fixture skill",
  tags: {},
  ...createInitialSkillStats(2),
  createdAt: 1,
  updatedAt: 1,
};

function push(
  version: string,
  entrySkill: RecentVersionEntry["skill"],
  creationTime = 1,
): RecentVersionEntry {
  return {
    skill: entrySkill,
    owner: null,
    publicOwnerHandle: entrySkill ? ownerUserId : null,
    version: {
      _id: `fixture-${version}` as Id<"skillVersions">,
      _creationTime: creationTime,
      version,
      skillId,
      createdBy: ownerUserId,
      createdAt: 1,
      changelog: "Fixture version",
      files: [],
      parsed: { frontmatter: {}, metadata: {} },
    },
  };
}

it("shows each push's full UTC date and minute with an exact machine-readable time", () => {
  expect(new Intl.DateTimeFormat().resolvedOptions().timeZone).toBe("America/Los_Angeles");
  render(
    <RecentPushesPage
      recentVersions={[
        push("2.0.0", null, Date.parse("2026-01-01T00:07:12.345Z")),
        push("1.0.0", null, Date.parse("2025-12-31T23:58:03.210Z")),
      ]}
    />,
  );

  const afterMidnight = screen.getByText("Jan 1, 2026, 00:07 UTC");
  const beforeMidnight = screen.getByText("Dec 31, 2025, 23:58 UTC");
  expect(afterMidnight.tagName).toBe("TIME");
  expect(afterMidnight.getAttribute("datetime")).toBe("2026-01-01T00:07:12.345Z");
  expect(beforeMidnight.tagName).toBe("TIME");
  expect(beforeMidnight.getAttribute("datetime")).toBe("2025-12-31T23:58:03.210Z");
});

it("only attributes a push to the matching account, without inventing handles", async () => {
  const owner = { _id: ownerUserId, _creationTime: 1 };
  const otherUserId = "different-account" as Id<"users">;
  renderRecentPushes([
    { ...push("1", skill), owner: { ...owner, displayName: "Release Team", name: "gh-login" } },
    { ...push("2", skill), owner: { ...owner, email: "private@example.invalid" } },
    {
      ...push("3", { ...skill, ownerUserId: otherUserId }),
      owner: { ...owner, _id: otherUserId, handle: "new-owner" },
    },
    push("4", null),
    { ...push("5", skill), owner: { ...owner, handle: "user" } },
    { ...push("6", skill), owner: { ...owner, name: "unverified-handle" } },
  ]);

  expect(await screen.findByText("v1 · Release Team ·")).toBeTruthy();
  for (const version of ["2", "3", "4", "6"]) {
    expect(screen.getByText(`v${version} · Publisher unavailable ·`)).toBeTruthy();
  }
  expect(screen.getByText("v5 · @user ·")).toBeTruthy();
});

it("links to the owning organization without crediting it for the user's push", async () => {
  const orgSkill = { ...skill, ownerPublisherId: "fixture-org" as Id<"publishers"> };
  const owner = { _id: ownerUserId, _creationTime: 1, handle: "release-author" };
  renderRecentPushes([
    { ...push("2", orgSkill), owner, publicOwnerHandle: "release-org" },
    { ...push("1", orgSkill), owner, publicOwnerHandle: null },
  ]);

  expect(await screen.findByText("v2 · @release-author ·")).toBeTruthy();
  const [link] = screen.getAllByRole("link", { name: /^View public page:/ });
  expect(link.getAttribute("href")).toBe("/release-org/skills/release-notes-helper");
  const metadata = screen.getByText("v1 · @release-author ·");
  const row = metadata.closest<HTMLElement>(".management-item");
  if (!row) throw new Error("Missing release row");
  const title = within(row).getByText(orgSkill.displayName);
  const time = within(metadata).getByText("Jan 1, 1970, 00:00 UTC");
  expect(time.getAttribute("datetime")).toBe(new Date(1).toISOString());

  const control = 'a, button, [href], [role="link"], [role="button"], [tabindex]';
  for (const text of [title, metadata, time]) {
    expect(text.closest(control)).toBeNull();
    expect(text.querySelector(control)).toBeNull();
  }
  const manage = within(row).getByRole("link", { name: /Manage skill:.*v1 push/ });
  expect(manage.getAttribute("href")).toBe("/management?view=skills&skill=release-notes-helper");
  expect(Array.from(row.querySelectorAll(control))).toEqual([manage]);
  expect(within(row).queryByText("View public page")).toBeNull();
});

it("announces when loading resolves to an empty result in the same status region", () => {
  const { rerender } = render(<RecentPushesPage recentVersions={undefined} />);
  const status = screen.getByRole("status");
  expect(status.textContent).toBe("Loading recent pushes…");

  rerender(<RecentPushesPage recentVersions={[]} />);

  expect(screen.getByRole("status")).toBe(status);
  expect(status.textContent).toBe("No recent versions.");
  expect(status.className).toBe("management-empty");
  expect(screen.queryByRole("link")).toBeNull();
});

function renderRecentPushes(initial?: RecentVersionEntry[]) {
  const RecentVersions = createContext<RecentVersionEntry[] | undefined>(undefined);
  const root = createRootRoute();
  const management = createRoute({
    getParentRoute: () => root,
    path: "/management",
    component: function RecentPushesFixture() {
      return <RecentPushesPage recentVersions={useContext(RecentVersions)} />;
    },
  });
  const publicSkill = createRoute({ getParentRoute: () => root, path: "/$owner/skills/$slug" });
  const router = createRouter({
    routeTree: root.addChildren([management, publicSkill]),
    history: createMemoryHistory({ initialEntries: ["/management?view=recent"] }),
  });
  function tree(versions?: RecentVersionEntry[]) {
    return (
      <RecentVersions.Provider value={versions}>
        <RouterProvider router={router} />
      </RecentVersions.Provider>
    );
  }
  const { rerender } = render(tree(initial));
  return (versions: RecentVersionEntry[]) => rerender(tree(versions));
}

it("announces loaded results without including the individual push links in the status", async () => {
  const update = renderRecentPushes();
  const status = await screen.findByRole("status");
  expect(status.textContent).toBe("Loading recent pushes…");

  await act(async () => {
    update([push("2.0.0", skill), push("1.0.0", skill), push("0.1.0", null)]);
  });

  expect(screen.getByRole("status")).toBe(status);
  expect(status.textContent).toBe("Recent pushes loaded.");
  expect(status.className).toBe("sr-only");
  expect(within(status).queryByRole("link")).toBeNull();

  for (const version of ["2.0.0", "1.0.0"]) {
    const context = `Release Notes Helper (release-notes-helper), v${version} push`;
    const manage = screen.getByRole("link", { name: `Manage skill: ${context}` });
    const view = screen.getByRole("link", {
      name: `View public page: Release Notes Helper (fixture-owner/release-notes-helper), v${version} push`,
    });
    expect(manage.getAttribute("href")).toBe("/management?view=skills&skill=release-notes-helper");
    expect(view.getAttribute("href")).toBe("/fixture-owner/skills/release-notes-helper");
  }
  expect(screen.getByText("Unknown skill")).toBeTruthy();
  expect(screen.getAllByRole("link")).toHaveLength(4);
});

it("keeps the full release and publisher in wrapping text alongside the push actions", async () => {
  const version = "2.4.0+sha." + "b12a397ec12d1b6e".repeat(4);
  const handle = "worldwidereleaseengineeringmaintainers";
  renderRecentPushes([
    {
      ...push(version, skill),
      publicOwnerHandle: handle,
      owner: { _id: ownerUserId, _creationTime: 1, handle },
    },
  ]);

  const metadata = await screen.findByText(`v${version} · @${handle}`, { exact: false });
  expect(metadata.closest(".wrap-anywhere")).not.toBeNull();
  const context = `Release Notes Helper (release-notes-helper), v${version} push`;
  expect(screen.getByRole("link", { name: `Manage skill: ${context}` })).toBeTruthy();
  expect(
    screen
      .getByRole("link", {
        name: `View public page: Release Notes Helper (${handle}/release-notes-helper), v${version} push`,
      })
      .getAttribute("href"),
  ).toBe(`/${handle}/skills/release-notes-helper`);
});

it("keeps same-slug public names tied to destination through live ownership updates", async () => {
  const owner = { _id: ownerUserId, _creationTime: 1, handle: "release-editor" };
  const rows: RecentVersionEntry[] = ["acme-tools", "orbit-labs", null].map((handle, index) => ({
    ...push("1.2.3", { ...skill, _id: `fixture-skill-${index}` as Id<"skills"> }),
    owner,
    publicOwnerHandle: handle,
    version: {
      ...push("1.2.3", skill).version,
      _id: `fixture-release-${index}` as Id<"skillVersions">,
      skillId: `fixture-skill-${index}` as Id<"skills">,
    },
  }));
  const update = renderRecentPushes(rows);
  const name = (handle: string) =>
    `View public page: Release Notes Helper (${handle}/release-notes-helper), v1.2.3 push`;
  const first = await screen.findByRole("link", { name: name("acme-tools") });
  expect(first.getAttribute("href")).toBe("/acme-tools/skills/release-notes-helper");
  expect(screen.getByRole("link", { name: name("orbit-labs") }).getAttribute("href")).toBe(
    "/orbit-labs/skills/release-notes-helper",
  );
  expect(screen.getAllByText("v1.2.3 · @release-editor ·")).toHaveLength(3);
  expect(screen.getAllByRole("link", { name: /^Manage skill:/ })).toHaveLength(3);
  expect(screen.getAllByRole("link", { name: /^View public page:/ })).toHaveLength(2);

  await act(async () => {
    update(
      rows.map((row, index) => ({ ...row, publicOwnerHandle: index === 0 ? "new-owner" : null })),
    );
  });
  const current = screen.getByRole("link", { name: name("new-owner") });
  expect(current).toBe(first);
  expect(current.getAttribute("href")).toBe("/new-owner/skills/release-notes-helper");
  expect(screen.queryByRole("link", { name: name("acme-tools") })).toBeNull();
  expect(screen.queryByRole("link", { name: name("orbit-labs") })).toBeNull();
  expect(screen.getAllByRole("link", { name: /^View public page:/ })).toEqual([current]);
  expect(screen.getAllByRole("link", { name: /^Manage skill:/ })).toHaveLength(3);
  expect(screen.getAllByText("v1.2.3 · @release-editor ·")).toHaveLength(3);
});
