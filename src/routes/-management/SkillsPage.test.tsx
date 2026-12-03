/* @vitest-environment jsdom */
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { useState } from "react";
import { toast } from "sonner";
import { afterEach, expect, it, vi } from "vitest";
import type { Id } from "../../../convex/_generated/dataModel";
import type { SkillBySlugResult } from "./managementShared";
import { SkillsPage, useSkillActionDrafts } from "./SkillsPage";

const skillId = "calendar-digest-copy" as Id<"skills">;
const originalSlug = "calendar-digest-original";
const originalId = originalSlug as Id<"skills">;
const ownerId = "calendar-tools" as Id<"users">;
const newOwnerId = "calendar-studio" as Id<"users">;
const otherSkillId = "morning-brief" as Id<"skills">;
const capMessage = "Featured is limited to 16 skills. Remove a selection before adding another.";

afterEach(() => vi.restoreAllMocks());

function renderSkill({
  auditLogs = [],
  withDuplicate = false,
  admin = false,
  ownerSummary = "Loading owners…",
  nextOwner = ownerId,
  featured = false,
  official = false,
  deprecated = false,
}: {
  auditLogs?: NonNullable<SkillBySlugResult>["auditLogs"];
  withDuplicate?: boolean;
  admin?: boolean;
  ownerSummary?: string;
  nextOwner?: Id<"users">;
  featured?: boolean;
  official?: boolean;
  deprecated?: boolean;
} = {}) {
  vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
  const toastError = vi.spyOn(toast, "error").mockReturnValue("error");
  const toastSuccess = vi.spyOn(toast, "success").mockReturnValue("success");
  const onSetDuplicate = vi.fn().mockResolvedValue(undefined);
  const onSetBatch = vi.fn().mockResolvedValue(undefined);
  const onChangeOwner = vi.fn().mockResolvedValue(undefined);
  const onSetOfficialBadge = vi.fn().mockResolvedValue(undefined);
  const onSetDeprecatedBadge = vi.fn().mockResolvedValue(undefined);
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
      badges: {
        highlighted: featured ? { byUserId: ownerId, at: 0 } : undefined,
        official: official ? { byUserId: ownerId, at: 0 } : undefined,
        deprecated: deprecated ? { byUserId: ownerId, at: 0 } : undefined,
      },
    },
    latestVersion: null,
    owner: null,
    publicationProgress: null,
    auditLogs,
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
      const [isOther, setOther] = useState(false);
      const [ownerSearch, setOwnerSearch] = useState("");
      const ownerOptions = [ownerId, newOwnerId]
        .filter((id) => id === ownerId || id.includes(ownerSearch))
        .map((userId) => ({ userId, label: `@${userId}` }));
      const selected = isOther
        ? {
            ...selectedSkill,
            requestedSlug: otherSkillId,
            resolvedSlug: otherSkillId,
            skill: {
              ...selectedSkill.skill,
              _id: otherSkillId,
              slug: otherSkillId,
              displayName: "Morning Brief",
            },
          }
        : selectedSkill;
      return (
        <>
          <button type="button" onClick={() => setOther(!isOther)}>
            Switch skill
          </button>
          <SkillsPage
            admin={admin}
            currentUserId={null}
            ownerOptions={ownerOptions}
            ownerSearch={ownerSearch}
            ownerSummary={ownerSummary}
            ownerUsers={[]}
            selectedDuplicate={draft}
            selectedOwner={nextOwner}
            selectedSkill={selected}
            selectedSlug={selected.requestedSlug}
            skillSearch={skillId}
            staff
            onBanUser={noop}
            onChangeOwner={onChangeOwner}
            onChangeOwnerSearch={setOwnerSearch}
            onChangeSelectedDuplicate={setDraft}
            onChangeSelectedOwner={noop}
            onChangeSkillSearch={noop}
            onHardDeleteSkill={noop}
            onManageSkill={noop}
            onSetBatch={onSetBatch}
            onSetDeprecatedBadge={onSetDeprecatedBadge}
            onSetDuplicate={onSetDuplicate}
            onSetOfficialBadge={onSetOfficialBadge}
            onToggleSkillHidden={noop}
          />
        </>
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
  return {
    onSetBatch,
    onSetDuplicate,
    onChangeOwner,
    onSetOfficialBadge,
    onSetDeprecatedBadge,
    toastError,
    toastSuccess,
  };
}

function pendingMutation() {
  let reject!: (reason: unknown) => void;
  const promise = new Promise<void>((_, rejectPromise) => {
    reject = rejectPromise;
  });
  return { promise, reject };
}

function button(name: string) {
  return screen.getByRole<HTMLButtonElement>("button", { name });
}

it.each(["Loading owners…", "Showing 2 of 2"])(
  "keeps the owner search name separate from the %s status",
  async (ownerSummary) => {
    renderSkill({ admin: true, ownerSummary });

    expect(await screen.findByRole("searchbox", { name: "owner search" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe(ownerSummary);
  },
);

it("wraps long audit notes and keeps the expanded JSON intact", async () => {
  const metadata = {
    note: 'Reviewed "calendar sync".\n' + "reference".repeat(90),
    verdict: "clean",
  };
  renderSkill({
    auditLogs: [
      {
        _id: "audit-1" as Id<"auditLogs">,
        _creationTime: 0,
        action: "skill.manual_override.set",
        targetType: "skill",
        targetId: skillId,
        metadata,
        createdAt: 0,
        actor: null,
      },
    ],
  });

  expect(await screen.findByText("Override set to okay")).toBeTruthy();
  const note = screen.getByText((_, element) => element?.textContent === metadata.note);
  expect(note.classList.contains("wrap-anywhere")).toBe(true);
  const summary = screen.getByText("metadata");
  const details = summary.closest("details");
  expect(details?.open).toBe(false);

  fireEvent.click(summary);
  expect(details?.open).toBe(true);
  expect(details?.querySelector("pre")?.textContent).toBe(JSON.stringify(metadata, null, 2));

  fireEvent.click(summary);
  expect(details?.open).toBe(false);
});

it("only clears an existing duplicate target through the explicit action", async () => {
  const { onSetDuplicate } = renderSkill({ withDuplicate: true });
  const draft = await screen.findByRole("textbox", { name: /duplicate of|canonical skill slug/i });
  const set = screen.getByRole<HTMLButtonElement>("button", { name: "Set duplicate" });

  for (const value of ["", "   "]) {
    fireEvent.change(draft, { target: { value } });
    expect(set.disabled).toBe(true);
    fireEvent.click(set);
  }
  expect(onSetDuplicate).not.toHaveBeenCalled();
  expect(screen.getByText(`Current duplicate target: ${originalSlug}`)).toBeTruthy();

  fireEvent.change(draft, { target: { value: "  CALENDAR-DIGEST-ORIGINAL " } });
  expect(set.disabled).toBe(true);
  fireEvent.click(set);
  expect(onSetDuplicate).not.toHaveBeenCalled();

  fireEvent.click(button("Clear duplicate"));
  expect(onSetDuplicate.mock.calls).toEqual([[skillId, undefined]]);
  expect((await screen.findByRole("status")).textContent).toBe("Duplicate target cleared.");
});

it("sets a trimmed canonical slug and does not offer clearing without a target", async () => {
  const { onSetDuplicate } = renderSkill();
  const draft = await screen.findByRole("textbox", { name: /duplicate of|canonical skill slug/i });
  const set = screen.getByRole<HTMLButtonElement>("button", { name: "Set duplicate" });
  expect(set.disabled).toBe(true);
  expect(screen.queryByRole("button", { name: "Clear duplicate" })).toBeNull();

  fireEvent.change(draft, { target: { value: `  ${originalSlug}  ` } });
  expect(set.disabled).toBe(false);
  fireEvent.click(set);
  expect(onSetDuplicate.mock.calls).toEqual([[skillId, originalSlug]]);
  expect((await screen.findByRole("status")).textContent).toBe(
    `Duplicate target set to ${originalSlug}.`,
  );
});

it("replaces the previous result with guidance for the managed slug and keeps the saved target", async () => {
  const { onSetDuplicate } = renderSkill({ withDuplicate: true });
  const draft = await screen.findByRole<HTMLInputElement>("textbox", {
    name: "canonical skill slug",
  });
  const set = button("Set duplicate");
  fireEvent.change(draft, { target: { value: "other-skill" } });
  fireEvent.click(set);
  await screen.findByRole("status");

  fireEvent.change(draft, { target: { value: `  ${skillId.toUpperCase()}  ` } });
  expect(screen.queryByRole("status")).toBeNull();
  expect(
    screen.getByText("Choose a different skill. A skill cannot be its own duplicate target."),
  ).toBeTruthy();
  expect(draft.getAttribute("aria-invalid")).toBe("true");
  expect(draft.getAttribute("aria-describedby")?.split(" ")).toContain("management-duplicate-hint");
  expect(set.disabled).toBe(true);
  fireEvent.click(set);
  expect(onSetDuplicate.mock.calls).toEqual([[skillId, "other-skill"]]);
  expect(screen.getByText(`Current duplicate target: ${originalSlug}`)).toBeTruthy();
  expect(button("Clear duplicate").disabled).toBe(false);

  fireEvent.change(draft, { target: { value: "another-skill" } });
  expect(draft.hasAttribute("aria-invalid")).toBe(false);
  expect(set.disabled).toBe(false);
});

it("explains a real-shaped Featured capacity error inline and in one toast, then allows retry", async () => {
  const { onSetBatch, toastError, toastSuccess } = renderSkill();
  const attempt = pendingMutation();
  onSetBatch.mockReturnValueOnce(attempt.promise);
  const feature = await screen.findByRole("button", { name: "Feature" });

  fireEvent.click(feature);
  const busy = button("Featuring…");
  expect(busy.disabled).toBe(true);
  expect(busy.getAttribute("aria-busy")).toBe("true");
  fireEvent.click(busy);
  expect(onSetBatch.mock.calls).toEqual([[skillId, "highlighted"]]);
  expect(button("Hide").disabled).toBe(false);
  expect(toastSuccess).not.toHaveBeenCalled();

  await act(async () => {
    attempt.reject({ data: capMessage, message: "Server Error" });
  });
  const alert = screen.getByRole("alert");
  expect(alert.textContent).toBe(capMessage);
  const retry = button("Feature");
  expect(retry.getAttribute("aria-describedby")).toBe(alert.id);
  expect(retry.disabled).toBe(false);
  expect(toastError.mock.calls).toEqual([[capMessage]]);

  fireEvent.click(retry);
  expect(screen.queryByRole("alert")).toBeNull();
  expect((await screen.findByRole("status")).textContent).toBe("Skill featured.");
  expect(toastSuccess.mock.calls).toEqual([["Skill featured."]]);
  expect(onSetBatch.mock.calls).toEqual([
    [skillId, "highlighted"],
    [skillId, "highlighted"],
  ]);
});

it("leaves another selection's feedback alone when an earlier request settles", async () => {
  const { onSetBatch, toastError, toastSuccess } = renderSkill();
  const old = pendingMutation();
  onSetBatch.mockReturnValueOnce(old.promise);
  fireEvent.click(await screen.findByRole("button", { name: "Feature" }));
  fireEvent.click(button("Switch skill"));
  expect(screen.getByRole("link", { name: "Morning Brief" })).toBeTruthy();
  fireEvent.click(button("Feature"));
  expect((await screen.findByRole("status")).textContent).toBe("Skill featured.");
  await act(async () => old.reject(new Error("Old failure")));
  expect(screen.getByRole("status").textContent).toBe("Skill featured.");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(toastError).not.toHaveBeenCalled();
  expect(toastSuccess).toHaveBeenCalledTimes(1);
  expect(onSetBatch.mock.calls).toEqual([
    [skillId, "highlighted"],
    [otherSkillId, "highlighted"],
  ]);
});

it("preserves a duplicate draft on failure and serializes set and clear", async () => {
  const { onSetDuplicate, toastError } = renderSkill({ withDuplicate: true });
  const draft = await screen.findByRole<HTMLInputElement>("textbox", {
    name: "canonical skill slug",
  });
  const attempt = pendingMutation();
  onSetDuplicate.mockReturnValueOnce(attempt.promise);
  fireEvent.change(draft, { target: { value: "  missing-skill  " } });
  fireEvent.click(button("Set duplicate"));
  expect(button("Setting duplicate…").disabled).toBe(true);
  expect(button("Clear duplicate").disabled).toBe(true);
  fireEvent.click(button("Clear duplicate"));
  expect(onSetDuplicate.mock.calls).toEqual([[skillId, "missing-skill"]]);
  await act(async () => attempt.reject(new Error("Canonical skill not found")));
  expect(screen.getByRole("alert").textContent).toBe("Canonical skill not found");
  expect(toastError.mock.calls).toEqual([["Canonical skill not found"]]);
  expect(draft.value).toBe("  missing-skill  ");
  expect(button("Clear duplicate").disabled).toBe(false);

  fireEvent.change(draft, { target: { value: "replacement-skill" } });
  expect(screen.queryByRole("alert")).toBeNull();
  fireEvent.click(button("Set duplicate"));
  expect((await screen.findByRole("status")).textContent).toBe(
    "Duplicate target set to replacement-skill.",
  );
  expect(onSetDuplicate.mock.calls.at(-1)).toEqual([skillId, "replacement-skill"]);
});

it("does not offer admin actions to moderators", async () => {
  renderSkill();
  await screen.findByRole("button", { name: "Feature" });
  for (const name of ["Change owner", "Mark official", "Mark deprecated"]) {
    expect(screen.queryByRole("button", { name })).toBeNull();
  }
});

it("keeps unrelated drafts on persisted updates and resets both when switching skills", () => {
  const { result, rerender } = renderHook(
    ({ skill, canonical, owner }) => useSkillActionDrafts(skill, canonical, owner),
    { initialProps: { skill: skillId, canonical: originalSlug, owner: ownerId } },
  );
  act(() => result.current.setSelectedDuplicate("next-canonical"));
  rerender({ skill: skillId, canonical: originalSlug, owner: newOwnerId });
  expect(result.current.selectedOwner).toBe(newOwnerId);
  expect(result.current.selectedDuplicate).toBe("next-canonical");

  act(() => result.current.setSelectedOwner(ownerId));
  rerender({ skill: skillId, canonical: "saved-canonical", owner: newOwnerId });
  expect(result.current.selectedDuplicate).toBe("saved-canonical");
  expect(result.current.selectedOwner).toBe(ownerId);

  act(() => result.current.setSelectedDuplicate("unsaved-target"));
  rerender({ skill: otherSkillId, canonical: "saved-canonical", owner: newOwnerId });
  expect(result.current.selectedDuplicate).toBe("saved-canonical");
  expect(result.current.selectedOwner).toBe(newOwnerId);
});

it("disables owner changes when the draft matches the persisted owner", async () => {
  const { onChangeOwner } = renderSkill({ admin: true });
  const change = await screen.findByRole<HTMLButtonElement>("button", { name: "Change owner" });
  expect(change.disabled).toBe(true);
  fireEvent.click(change);
  expect(onChangeOwner).not.toHaveBeenCalled();
});

it("does not transfer to an owner who is no longer visible in the picker", async () => {
  const { onChangeOwner } = renderSkill({ admin: true, nextOwner: newOwnerId });
  const search = await screen.findByRole("searchbox", { name: "owner search" });
  const picker = screen.getByRole("combobox");
  expect(picker.textContent).toBe(`@${newOwnerId}`);
  expect(button("Change owner").disabled).toBe(false);

  fireEvent.change(search, { target: { value: "no-match" } });
  expect(picker.textContent).toBe("Select an owner");
  fireEvent.click(button("Change owner"));
  expect(onChangeOwner).not.toHaveBeenCalled();
  expect(button("Change owner").disabled).toBe(true);

  fireEvent.change(search, { target: { value: "studio" } });
  expect(picker.textContent).toBe(`@${newOwnerId}`);
  fireEvent.click(button("Change owner"));
  await screen.findByText("Skill owner changed.");
  expect(onChangeOwner.mock.calls).toEqual([[skillId, newOwnerId]]);
});

it("awaits owner transfer and leaves the selection available on rejection", async () => {
  const { onChangeOwner, toastError } = renderSkill({ admin: true, nextOwner: newOwnerId });
  onChangeOwner.mockRejectedValueOnce(new Error("User not found"));
  fireEvent.click(await screen.findByRole("button", { name: "Change owner" }));
  expect(button("Changing owner…").disabled).toBe(true);
  expect((await screen.findByRole("alert")).textContent).toBe("User not found");
  expect(toastError.mock.calls).toEqual([["User not found"]]);
  fireEvent.click(button("Change owner"));
  expect((await screen.findByText("Skill owner changed.")).getAttribute("role")).toBe("status");
  expect(onChangeOwner.mock.calls).toEqual([
    [skillId, newOwnerId],
    [skillId, newOwnerId],
  ]);
});

it.each([
  ["Unfeature", "Unfeaturing…", "Skill unfeatured.", "onSetBatch", undefined],
  ["Mark official", "Marking official…", "Skill marked official.", "onSetOfficialBadge", true],
  ["Remove official", "Removing official…", "Official badge removed.", "onSetOfficialBadge", false],
  [
    "Mark deprecated",
    "Marking deprecated…",
    "Skill marked deprecated.",
    "onSetDeprecatedBadge",
    true,
  ],
  [
    "Remove deprecated",
    "Removing deprecated…",
    "Deprecated badge removed.",
    "onSetDeprecatedBadge",
    false,
  ],
] as const)(
  "reports pending and success for %s",
  async (label, pending, success, action, value) => {
    const callbacks = renderSkill({
      admin: true,
      featured: label === "Unfeature",
      official: label === "Remove official",
      deprecated: label === "Remove deprecated",
    });
    const mutate = callbacks[action];
    fireEvent.click(await screen.findByRole("button", { name: label }));
    expect(button(pending).disabled).toBe(true);
    expect((await screen.findByText(success)).getAttribute("role")).toBe("status");
    expect(mutate.mock.calls).toEqual([[skillId, value]]);
    expect(callbacks.toastSuccess.mock.calls).toEqual([[success]]);
  },
);
