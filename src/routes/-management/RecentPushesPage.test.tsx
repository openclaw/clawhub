import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import type { Id } from "../../../convex/_generated/dataModel";
import { createInitialSkillStats } from "../../../convex/lib/skillStats";
import type { RecentVersionEntry } from "./managementShared";
import { RecentPushesPage } from "./RecentPushesPage";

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

function push(version: string, entrySkill: RecentVersionEntry["skill"]): RecentVersionEntry {
  return {
    skill: entrySkill,
    owner: null,
    version: {
      _id: `fixture-${version}` as Id<"skillVersions">,
      _creationTime: 1,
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

it("names each push action by the skill, row version, and unchanged destination", async () => {
  const root = createRootRoute();
  const management = createRoute({
    getParentRoute: () => root,
    path: "/management",
    component: () => (
      <RecentPushesPage
        recentVersions={[push("2.0.0", skill), push("1.0.0", skill), push("0.1.0", null)]}
      />
    ),
  });
  const publicSkill = createRoute({ getParentRoute: () => root, path: "/$owner/skills/$slug" });
  const router = createRouter({
    routeTree: root.addChildren([management, publicSkill]),
    history: createMemoryHistory({ initialEntries: ["/management?view=recent"] }),
  });
  await act(async () => {
    render(<RouterProvider router={router} />);
  });

  for (const version of ["2.0.0", "1.0.0"]) {
    const context = `Release Notes Helper (release-notes-helper), v${version} push`;
    const manage = screen.getByRole("link", { name: `Manage skill: ${context}` });
    const view = screen.getByRole("link", { name: `View public page: ${context}` });
    expect(manage.getAttribute("href")).toBe("/management?view=skills&skill=release-notes-helper");
    expect(view.getAttribute("href")).toBe("/fixture-owner/skills/release-notes-helper");
  }
  expect(screen.getByText("Unknown skill")).toBeTruthy();
  expect(screen.getAllByRole("link")).toHaveLength(4);
});
