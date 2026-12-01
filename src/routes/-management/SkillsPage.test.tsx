/* @vitest-environment jsdom */
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { Id } from "../../../convex/_generated/dataModel";
import type { SkillBySlugResult } from "./managementShared";
import { SkillsPage } from "./SkillsPage";

const skillId = "calendar-digest-copy" as Id<"skills">;
const originalSlug = "calendar-digest-original";
const originalId = originalSlug as Id<"skills">;
const ownerId = "calendar-tools" as Id<"users">;

afterEach(() => vi.restoreAllMocks());

function renderSkill(withDuplicate: boolean) {
  vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
  const onSetDuplicate = vi.fn();
  const noop = () => undefined;
  const selectedSkill: NonNullable<SkillBySlugResult> = {
    requestedSlug: skillId,
    resolvedSlug: skillId,
    skill: {
      _id: skillId,
      _creationTime: 0,
      slug: skillId,
      displayName: "Calendar Digest Copy",
      ownerUserId: ownerId,
      canonicalSkillId: withDuplicate ? originalId : undefined,
      tags: {},
      stats: { downloads: 0, stars: 0, versions: 1, comments: 0 },
      createdAt: 0,
      updatedAt: 0,
      badges: {},
    },
    latestVersion: null,
    owner: null,
    publicationProgress: null,
    auditLogs: [],
    forkOf: null,
    canonical: withDuplicate
      ? {
          skill: { slug: originalSlug, displayName: "Calendar Digest" },
          owner: { handle: "calendar-studio", userId: null },
        }
      : null,
  };
  const root = createRootRoute({
    component: function SkillFixture() {
      const [draft, setDraft] = useState(withDuplicate ? originalSlug : "");
      return (
        <SkillsPage
          admin={false}
          currentUserId={null}
          ownerOptions={[]}
          ownerSearch=""
          ownerSummary=""
          ownerUsers={[]}
          selectedDuplicate={draft}
          selectedOwner={ownerId}
          selectedSkill={selectedSkill}
          selectedSlug={skillId}
          skillSearch={skillId}
          staff
          onBanUser={noop}
          onChangeOwner={noop}
          onChangeOwnerSearch={noop}
          onChangeSelectedDuplicate={setDraft}
          onChangeSelectedOwner={noop}
          onChangeSkillSearch={noop}
          onHardDeleteSkill={noop}
          onManageSkill={noop}
          onSetBatch={noop}
          onSetDeprecatedBadge={noop}
          onSetDuplicate={onSetDuplicate}
          onSetOfficialBadge={noop}
          onToggleSkillHidden={noop}
        />
      );
    },
  });
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({ getParentRoute: () => root, path: "/management" }),
      createRoute({ getParentRoute: () => root, path: "/$owner/skills/$slug" }),
    ]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  render(<RouterProvider router={router} />);
  return onSetDuplicate;
}

it("only clears an existing duplicate target through the explicit action", async () => {
  const onSetDuplicate = renderSkill(true);
  const draft = await screen.findByRole("textbox", { name: /duplicate of|canonical skill slug/i });
  const set = screen.getByRole<HTMLButtonElement>("button", { name: "Set duplicate" });

  for (const value of ["", "   "]) {
    fireEvent.change(draft, { target: { value } });
    expect(set.disabled).toBe(true);
    fireEvent.click(set);
  }
  expect(onSetDuplicate).not.toHaveBeenCalled();
  expect(screen.getByText(`Current duplicate target: ${originalSlug}`)).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Clear duplicate" }));
  expect(onSetDuplicate.mock.calls).toEqual([[skillId, undefined]]);
});

it("sets a trimmed canonical slug and does not offer clearing without a target", async () => {
  const onSetDuplicate = renderSkill(false);
  const draft = await screen.findByRole("textbox", { name: /duplicate of|canonical skill slug/i });
  const set = screen.getByRole<HTMLButtonElement>("button", { name: "Set duplicate" });
  expect(set.disabled).toBe(true);
  expect(screen.queryByRole("button", { name: "Clear duplicate" })).toBeNull();

  fireEvent.change(draft, { target: { value: `  ${originalSlug}  ` } });
  expect(set.disabled).toBe(false);
  fireEvent.click(set);
  expect(onSetDuplicate.mock.calls).toEqual([[skillId, originalSlug]]);
});
