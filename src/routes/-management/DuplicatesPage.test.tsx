/* @vitest-environment jsdom */
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Id } from "../../../convex/_generated/dataModel";
import { DuplicatesPage } from "./DuplicatesPage";
import type { DuplicateCandidateEntry } from "./managementShared";

function makeSkill(slug: string, owner: string): DuplicateCandidateEntry["skill"] {
  return {
    _id: slug as Id<"skills">,
    _creationTime: 0,
    slug,
    displayName: "Calendar Digest",
    ownerUserId: owner as Id<"users">,
    tags: {},
    stats: { downloads: 0, stars: 0, versions: 1, comments: 0 },
    createdAt: 0,
    updatedAt: 0,
  };
}

afterEach(() => vi.restoreAllMocks());

it("links each skill once with a destination-specific name and keeps duplicate actions", async () => {
  vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
  const candidate = makeSkill("calendar-digest", "candidate-owner");
  const original = makeSkill("calendar-digest-original", "original-owner");
  const legacy = makeSkill("calendar-digest-legacy", "legacy-owner-id");
  const entry: DuplicateCandidateEntry = {
    skill: candidate,
    latestVersion: null,
    fingerprint: null,
    owner: { _id: candidate.ownerUserId, _creationTime: 0, handle: "candidate-owner" },
    matches: [
      {
        skill: original,
        owner: { _id: original.ownerUserId, _creationTime: 0, handle: "original-owner" },
      },
      { skill: legacy, owner: null },
    ],
  };
  const onSetDuplicate = vi.fn();
  const root = createRootRoute({
    component: () => (
      <DuplicatesPage duplicateCandidates={[entry]} onSetDuplicate={onSetDuplicate} />
    ),
  });
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({ getParentRoute: () => root, path: "/$owner/skills/$slug" }),
    ]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  render(<RouterProvider router={router} />);

  expect((await screen.findAllByRole("link")).map((link) => link.getAttribute("href"))).toEqual([
    "/candidate-owner/skills/calendar-digest",
    "/original-owner/skills/calendar-digest-original",
    "/legacy-owner-id/skills/calendar-digest-legacy",
  ]);
  for (const name of [
    "Calendar Digest (@candidate-owner/calendar-digest)",
    "Calendar Digest (@original-owner/calendar-digest-original)",
    "Calendar Digest (@legacy-owner-id/calendar-digest-legacy)",
  ]) {
    expect(screen.getByRole("link", { name })).toBeTruthy();
  }

  const actions = screen.getAllByRole("button", { name: "Mark duplicate" });
  expect(actions).toHaveLength(2);
  for (const action of actions) fireEvent.click(action);
  expect(onSetDuplicate.mock.calls).toEqual([
    [candidate._id, original._id],
    [candidate._id, legacy._id],
  ]);
});
