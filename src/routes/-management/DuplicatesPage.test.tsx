/* @vitest-environment jsdom */
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ConvexProvider, ConvexReactClient } from "convex/react";
import { useState, type ComponentProps } from "react";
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

function makeEntry(slug = "calendar-digest"): DuplicateCandidateEntry {
  const candidate = makeSkill(slug, "candidate-owner");
  const original = makeSkill("calendar-digest-original", "original-owner");
  const legacy = makeSkill("calendar-digest-legacy", "legacy-owner-id");
  return {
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
}

function renderQueue(
  duplicateCandidates: DuplicateCandidateEntry[] | undefined,
  onSetDuplicate: ComponentProps<typeof DuplicatesPage>["onSetDuplicate"],
) {
  vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
  let setCandidates: (entries: DuplicateCandidateEntry[] | undefined) => void = () => {
    throw new Error("Queue has not mounted");
  };
  const root = createRootRoute({ component: Outlet });
  const queue = createRoute({
    getParentRoute: () => root,
    path: "/",
    component: function ManagementTabs() {
      const [active, setActive] = useState(true);
      const [entries, setEntries] = useState(duplicateCandidates);
      setCandidates = setEntries;
      return (
        <>
          <button type="button" onClick={() => setActive(false)}>
            Open Users
          </button>
          <button type="button" onClick={() => setActive(true)}>
            Open Duplicate Candidates
          </button>
          {active ? (
            <DuplicatesPage
              staffId={"staff" as Id<"users">}
              duplicateCandidates={entries}
              onSetDuplicate={onSetDuplicate}
            />
          ) : null}
        </>
      );
    },
  });
  const router = createRouter({
    routeTree: root.addChildren([
      queue,
      createRoute({
        getParentRoute: () => root,
        path: "/$owner/skills/$slug",
        component: () => <h1>Skill detail</h1>,
      }),
    ]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  const client = new ConvexReactClient("http://127.0.0.1:3000");
  render(
    <ConvexProvider client={client}>
      <RouterProvider router={router} />
    </ConvexProvider>,
  );
  return {
    updateCandidates: (entries: DuplicateCandidateEntry[] | undefined) => setCandidates(entries),
    goBack: () => router.history.back(),
  };
}

it("renders each directed pair once while preserving both candidate directions", async () => {
  const entry = makeEntry();
  const original = entry.matches[0];
  entry.fingerprint = "shared-fingerprint";
  entry.matches = [original, original];
  const reverse = {
    ...entry,
    skill: original.skill,
    owner: original.owner,
    matches: [
      { skill: entry.skill, owner: entry.owner },
      { skill: entry.skill, owner: entry.owner },
    ],
  };
  const onSetDuplicate = vi.fn().mockResolvedValue(undefined);
  renderQueue([entry, reverse], onSetDuplicate);
  const actions = await screen.findAllByRole("button", { name: /^Mark duplicate:/ });
  expect(actions).toHaveLength(2);
  expect(screen.getAllByText("Possible original", { exact: true })).toHaveLength(2);
  expect(screen.queryByText("Possible originals", { exact: true })).toBeNull();
  for (const action of actions) await act(async () => fireEvent.click(action));
  expect(onSetDuplicate.mock.calls).toEqual([
    [entry.skill._id, original.skill._id],
    [original.skill._id, entry.skill._id],
  ]);
});

const firstActionName =
  "Mark duplicate: Calendar Digest (@candidate-owner/calendar-digest) as a duplicate of Calendar Digest (@original-owner/calendar-digest-original)";
const alternateActionName =
  "Mark duplicate: Calendar Digest (@candidate-owner/calendar-digest) as a duplicate of Calendar Digest (@legacy-owner-id/calendar-digest-legacy)";

it("identifies the saved original and only allows changing to a different match", async () => {
  const entry = makeEntry();
  const [original, alternate] = entry.matches;
  const saved = { ...entry, skill: { ...entry.skill, canonicalSkillId: original.skill._id } };
  const onSetDuplicate = vi.fn().mockResolvedValue(undefined);
  const { updateCandidates } = renderQueue([saved], onSetDuplicate);
  const current = await screen.findByRole("button", {
    name: /^Current original:.*@original-owner/,
  });
  expect(current.textContent).toBe("Current original");
  expect(current.getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(current);
  expect(onSetDuplicate).not.toHaveBeenCalled();

  const change = screen.getByRole("button", { name: alternateActionName });
  change.focus();
  await act(async () => fireEvent.click(change));
  expect(onSetDuplicate.mock.calls).toEqual([[entry.skill._id, alternate.skill._id]]);
  await act(async () =>
    updateCandidates([
      { ...entry, skill: { ...entry.skill, canonicalSkillId: alternate.skill._id } },
    ]),
  );
  expect(screen.getByRole("button", { name: /^Current original:.*@legacy-owner-id/ })).toBe(change);
  expect(document.activeElement).toBe(change);
  fireEvent.click(change);
  expect(onSetDuplicate).toHaveBeenCalledTimes(1);
  expect(
    screen.getByRole("button", { name: firstActionName }).getAttribute("aria-disabled"),
  ).toBeNull();
});

afterEach(() => vi.restoreAllMocks());

it("recognizes a legacy duplicate but does not treat an ordinary fork as a saved decision", async () => {
  const entry = makeEntry();
  const forkOf = { kind: "duplicate" as const, skillId: entry.matches[0].skill._id, at: 1 };
  const onSetDuplicate = vi.fn().mockResolvedValue(undefined);
  const { updateCandidates } = renderQueue(
    [{ ...entry, skill: { ...entry.skill, forkOf } }],
    onSetDuplicate,
  );
  expect(
    (await screen.findByRole("button", { name: /^Current original:/ })).getAttribute(
      "aria-disabled",
    ),
  ).toBe("true");
  await act(async () =>
    updateCandidates([
      {
        ...entry,
        skill: {
          ...entry.skill,
          canonicalSkillId: forkOf.skillId,
          forkOf: { ...forkOf, kind: "fork" },
        },
      },
    ]),
  );
  expect(screen.queryByRole("button", { name: /^Current original:/ })).toBeNull();
  const upstream = screen.getByRole("button", { name: firstActionName });
  expect(upstream.getAttribute("aria-disabled")).toBeNull();
  await act(async () => fireEvent.click(upstream));
  expect(onSetDuplicate.mock.calls).toEqual([[entry.skill._id, forkOf.skillId]]);
});

it("stops offering a retry when another moderator saves the failed target", async () => {
  const entry = makeEntry();
  const onSetDuplicate = vi.fn().mockRejectedValue(new Error("private diagnostic"));
  const { updateCandidates } = renderQueue([entry], onSetDuplicate);
  const action = await screen.findByRole("button", { name: firstActionName });
  await act(async () => fireEvent.click(action));
  expect(screen.getByText(/Try again\./).id).toBe(action.getAttribute("aria-describedby"));
  await act(async () =>
    updateCandidates([
      { ...entry, skill: { ...entry.skill, canonicalSkillId: entry.matches[0].skill._id } },
    ]),
  );
  expect(screen.getByRole("button", { name: /^Current original:/ })).toBe(action);
  expect(screen.queryByText(/Try again\./)).toBeNull();
  expect(action.getAttribute("aria-describedby")).toBeNull();
  fireEvent.click(action);
  expect(onSetDuplicate).toHaveBeenCalledTimes(1);
});

it.each([
  [0, "No duplicate candidates to display for this recent skill window."],
  [1, "1 duplicate candidate loaded."],
  [2, "2 duplicate candidates loaded."],
] as const)(
  "updates the same initial queue status for %i candidates without moving focus",
  async (count, message) => {
    const { updateCandidates } = renderQueue(undefined, vi.fn());
    const loading = await screen.findByText("Loading duplicate candidates…");
    const status = loading.closest('[role="status"]');
    expect(status).not.toBeNull();

    const tab = screen.getByRole("button", { name: "Open Duplicate Candidates" });
    tab.focus();
    await act(async () =>
      updateCandidates([makeEntry(), makeEntry("other-candidate")].slice(0, count)),
    );

    expect(screen.getByText(message).closest('[role="status"]')).toBe(status);
    expect(screen.queryByText("Loading duplicate candidates…")).toBeNull();
    expect(screen.queryAllByRole("button", { name: /^Mark duplicate:/ })).toHaveLength(count * 2);
    expect(document.activeElement).toBe(tab);
  },
);

it("leaves a cached empty queue and its subsequent updates silent", async () => {
  const { updateCandidates } = renderQueue([], vi.fn());
  expect(
    (
      await screen.findByText("No duplicate candidates to display for this recent skill window.")
    ).closest('[role="status"]'),
  ).toBeNull();
  await act(async () => updateCandidates([makeEntry()]));
  expect(screen.getByRole("button", { name: firstActionName })).toBeTruthy();
  expect(screen.queryByText("1 duplicate candidate loaded.")).toBeNull();
});

it("leaves later queue updates to the existing mutation feedback", async () => {
  const entry = makeEntry();
  let resolve!: () => void;
  const mutation = new Promise<void>((done) => {
    resolve = done;
  });
  const { updateCandidates } = renderQueue(undefined, vi.fn().mockReturnValue(mutation));
  const loading = await screen.findByText("Loading duplicate candidates…");
  const queueStatus = loading.closest('[role="status"]');
  expect(queueStatus).not.toBeNull();
  await act(async () => updateCandidates([entry]));
  expect(queueStatus?.textContent).toBe("1 duplicate candidate loaded.");

  fireEvent.click(screen.getByRole("button", { name: firstActionName }));
  expect(queueStatus?.textContent).toBe("");
  expect(screen.getByText(/^Marking @candidate-owner/).closest('[role="status"]')).not.toBeNull();
  await act(async () => {
    updateCandidates([]);
    resolve();
  });
  expect(
    screen
      .getByText("No duplicate candidates to display for this recent skill window.")
      .closest('[role="status"]'),
  ).toBeNull();
  expect(screen.getByText(/^Marked @candidate-owner/).closest('[role="status"]')).not.toBeNull();

  await act(async () => updateCandidates([entry]));
  expect(queueStatus?.textContent).toBe("");
});

it("identifies the candidate and original for each duplicate action without changing its target", async () => {
  const entry = makeEntry();
  const onSetDuplicate = vi.fn().mockResolvedValue(undefined);
  renderQueue([entry], onSetDuplicate);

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

  expect(screen.getByText("Candidate", { exact: true })).toBeTruthy();
  expect(screen.getByText("Possible originals", { exact: true })).toBeTruthy();
  expect(screen.getByText("@candidate-owner/calendar-digest", { exact: true })).toBeTruthy();

  const actions = screen.getAllByRole("button", { name: /^Mark duplicate:/ });
  expect(actions).toEqual([
    screen.getByRole("button", { name: firstActionName }),
    screen.getByRole("button", { name: alternateActionName }),
  ]);
  for (const action of actions) {
    expect(action.textContent).toBe("Mark duplicate");
    fireEvent.click(action);
    await waitFor(() => expect(action.getAttribute("aria-disabled")).toBeNull());
  }
  expect(onSetDuplicate.mock.calls).toEqual(
    entry.matches.map(({ skill }) => [entry.skill._id, skill._id]),
  );
});

it("locks one candidate, keeps focus, and lets staff retry after a safe failure", async () => {
  const entry = makeEntry();
  const other = makeEntry("other-candidate");
  let rejectFirst!: (error: Error) => void;
  let resolveRetry!: () => void;
  const first = new Promise<void>((_, reject) => {
    rejectFirst = reject;
  });
  const retry = new Promise<void>((resolve) => {
    resolveRetry = resolve;
  });
  const onSetDuplicate = vi.fn().mockResolvedValue(undefined).mockReturnValueOnce(first);
  renderQueue([entry, other], onSetDuplicate);

  const action = await screen.findByRole("button", { name: firstActionName });
  const alternate = screen.getByRole("button", { name: alternateActionName });
  const otherAction = screen.getByRole("button", {
    name: firstActionName.replace("/calendar-digest)", "/other-candidate)"),
  });
  const card = action.closest<HTMLElement>(".management-dupe");
  if (!card) throw new Error("Expected a duplicate candidate card");
  const scope = within(card);
  const status = scope.getByRole("status");

  action.focus();
  fireEvent.click(action);
  expect(status.textContent).toBe(
    "Marking @candidate-owner/calendar-digest as a duplicate of @original-owner/calendar-digest-original…",
  );
  expect(action.getAttribute("aria-describedby")).toBe(status.id);
  expect(document.activeElement).toBe(action);
  expect(action.getAttribute("aria-disabled")).toBe("true");
  expect(alternate.getAttribute("aria-disabled")).toBe("true");
  expect(otherAction.getAttribute("aria-disabled")).toBeNull();
  fireEvent.click(action);
  fireEvent.click(alternate);
  expect(onSetDuplicate).toHaveBeenCalledTimes(1);

  fireEvent.click(otherAction);
  await waitFor(() => expect(otherAction.getAttribute("aria-disabled")).toBeNull());
  expect(onSetDuplicate).toHaveBeenNthCalledWith(2, other.skill._id, other.matches[0].skill._id);
  expect(action.getAttribute("aria-disabled")).toBe("true");

  await act(async () => rejectFirst(new Error("internal Convex diagnostic")));
  const alert = scope.getByRole("alert");
  expect(alert.textContent).toBe(
    "Could not mark @candidate-owner/calendar-digest as a duplicate of @original-owner/calendar-digest-original. Try again.",
  );
  expect(screen.queryByText(/internal Convex diagnostic/)).toBeNull();
  expect(action.getAttribute("aria-describedby")).toBe(alert.id);
  expect(action.getAttribute("aria-disabled")).toBeNull();
  expect(alternate.getAttribute("aria-disabled")).toBeNull();
  expect(document.activeElement).toBe(action);

  onSetDuplicate.mockReturnValueOnce(retry);
  fireEvent.click(action);
  expect(scope.queryByRole("alert")).toBeNull();
  expect(status.textContent).toMatch(/^Marking /);
  expect(onSetDuplicate).toHaveBeenNthCalledWith(3, entry.skill._id, entry.matches[0].skill._id);
  await act(async () => resolveRetry());
  expect(status.textContent).toBe(
    "Marked @candidate-owner/calendar-digest as a duplicate of @original-owner/calendar-digest-original.",
  );
  expect(action.getAttribute("aria-disabled")).toBeNull();
  expect(document.activeElement).toBe(action);
});

it("keeps the candidate locked and shows the result after leaving and returning to the tab", async () => {
  const entry = makeEntry();
  let resolve!: () => void;
  const mutation = new Promise<void>((done) => {
    resolve = done;
  });
  const onSetDuplicate = vi.fn().mockReturnValue(mutation);
  renderQueue([entry], onSetDuplicate);

  const first = await screen.findByRole("button", { name: firstActionName });
  first.focus();
  fireEvent.click(first);
  const users = screen.getByRole("button", { name: "Open Users" });
  users.focus();
  fireEvent.click(users);
  expect(screen.queryByRole("heading", { name: "Duplicate candidates" })).toBeNull();
  expect(first.isConnected).toBe(false);
  expect(document.activeElement).toBe(users);

  fireEvent.click(screen.getByRole("button", { name: "Open Duplicate Candidates" }));
  const returned = screen.getByRole("button", { name: firstActionName });
  const alternate = screen.getByRole("button", { name: alternateActionName });
  expect(returned).not.toBe(first);
  for (const action of [returned, alternate]) {
    expect(action.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(action);
  }
  expect(onSetDuplicate).toHaveBeenCalledTimes(1);
  await act(async () => resolve());
  expect(returned.getAttribute("aria-disabled")).toBeNull();
  expect(screen.getByText(/^Marked @candidate-owner/)).toBeTruthy();
});

it.each(["row", "match"] as const)(
  "recovers focus and reports the result when the focused %s disappears",
  async (removed) => {
    const entry = makeEntry();
    let reject!: (error: Error) => void;
    const mutation = new Promise<void>((_, fail) => {
      reject = fail;
    });
    const onSetDuplicate = vi.fn().mockReturnValue(mutation);
    const { updateCandidates } = renderQueue([entry], onSetDuplicate);
    const action = await screen.findByRole("button", { name: firstActionName });
    action.focus();
    fireEvent.click(action);
    await act(async () =>
      updateCandidates(removed === "row" ? [] : [{ ...entry, matches: entry.matches.slice(1) }]),
    );
    const heading = screen.getByRole("heading", { name: "Duplicate candidates" });
    expect(document.activeElement).toBe(heading);

    const tabs = screen.getByRole("button", { name: "Open Users" });
    tabs.focus();
    await act(async () => reject(new Error("internal Convex diagnostic")));
    const feedback = screen.getByText(/^Could not mark @candidate-owner/);
    expect(feedback.closest("[role=alert]")).not.toBeNull();
    expect(feedback.textContent?.includes("Try again.")).toBe(false);
    if (removed === "match")
      expect(feedback.textContent).toContain("That original is no longer listed.");
    expect(screen.queryByText(/internal Convex diagnostic/)).toBeNull();
    expect(document.activeElement).toBe(tabs);
    if (removed === "row") {
      fireEvent.click(screen.getByRole("button", { name: "Dismiss duplicate results" }));
      expect(screen.queryByText(/^Could not mark @candidate-owner/)).toBeNull();
    }
  },
);

it("keeps writes locked after following a skill link and going back", async () => {
  let resolve!: () => void;
  const mutation = new Promise<void>((done) => {
    resolve = done;
  });
  const onSetDuplicate = vi.fn().mockReturnValue(mutation);
  const { goBack, updateCandidates } = renderQueue([makeEntry()], onSetDuplicate);
  const first = await screen.findByRole("button", { name: firstActionName });
  fireEvent.click(first);
  fireEvent.click(
    screen.getByRole("link", {
      name: "Calendar Digest (@original-owner/calendar-digest-original)",
    }),
  );
  await screen.findByRole("heading", { name: "Skill detail" });
  expect(first.isConnected).toBe(false);
  await act(async () => goBack());
  const alternate = await screen.findByRole("button", { name: alternateActionName });
  expect(alternate.getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(alternate);
  expect(onSetDuplicate).toHaveBeenCalledTimes(1);
  await act(async () => resolve());
  expect(screen.getByText(/^Marked @candidate-owner/)).toBeTruthy();
  await act(async () => updateCandidates([]));
  expect(screen.queryByText(/^Marked @candidate-owner/)).toBeNull();
});

it("does not lose a result when the row and pending action change in the same commit", async () => {
  let reject!: (error: Error) => void;
  const mutation = new Promise<void>((_, fail) => {
    reject = fail;
  });
  const { updateCandidates } = renderQueue([makeEntry()], vi.fn().mockReturnValue(mutation));
  fireEvent.click(await screen.findByRole("button", { name: firstActionName }));
  await act(async () => {
    reject(new Error("internal Convex diagnostic"));
    updateCandidates([]);
  });
  expect(
    screen.getByText(/^Could not mark @candidate-owner/).closest('[role="alert"]'),
  ).not.toBeNull();
  expect(screen.queryByText(/internal Convex diagnostic/)).toBeNull();
});

it("retains mixed outcomes settled away from the queue and summarizes overflow", async () => {
  const entries = Array.from({ length: 7 }, (_, i) => makeEntry("candidate-" + i));
  const settle: Array<(failed: boolean) => void> = [];
  const onSetDuplicate = vi.fn(
    () =>
      new Promise<void>((resolve, reject) => {
        settle.push((failed) => (failed ? reject(new Error("private diagnostic")) : resolve()));
      }),
  );
  const { updateCandidates } = renderQueue(entries, onSetDuplicate);
  await screen.findByRole("heading", { name: "Duplicate candidates" });
  for (const { skill } of entries) {
    const name = firstActionName.replace("/calendar-digest)", "/" + skill.slug + ")");
    fireEvent.click(screen.getByRole("button", { name }));
  }
  fireEvent.click(screen.getByRole("button", { name: "Open Users" }));
  await act(async () => {
    updateCandidates([]);
    for (const [i, finish] of settle.entries()) finish(i % 2 === 0);
  });
  fireEvent.click(screen.getByRole("button", { name: "Open Duplicate Candidates" }));
  expect(
    screen.getByText(/Could not mark @candidate-owner\/candidate-2/).closest('[role="alert"]'),
  ).not.toBeNull();
  expect(
    screen.getByText(/Marked @candidate-owner\/candidate-3/).closest('[role="status"]'),
  ).not.toBeNull();
  expect(
    screen.getByText("Earlier failed duplicate actions: 1.").closest('[role="alert"]'),
  ).not.toBeNull();
  expect(screen.getByText("Earlier successful duplicate actions: 1.")).toBeTruthy();
  expect(screen.queryByText(/private diagnostic/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Dismiss duplicate results" }));
  expect(screen.queryByText(/Earlier (failed|successful) duplicate actions/)).toBeNull();
});

it("clears a superseded off-queue failure when its returned row is retried", async () => {
  const entry = makeEntry();
  let reject!: (error: Error) => void;
  const first = new Promise<void>((_, fail) => {
    reject = fail;
  });
  const onSetDuplicate = vi.fn().mockReturnValueOnce(first).mockResolvedValue(undefined);
  const { updateCandidates } = renderQueue([entry], onSetDuplicate);
  fireEvent.click(await screen.findByRole("button", { name: firstActionName }));
  await act(async () => {
    updateCandidates([]);
    reject(new Error("private diagnostic"));
  });
  expect(screen.getByText(/^Could not mark @candidate-owner/)).toBeTruthy();
  await act(async () => updateCandidates([entry]));
  expect(screen.getByText(/^Could not mark @candidate-owner/)).toBeTruthy();
  await act(async () => fireEvent.click(screen.getByRole("button", { name: firstActionName })));
  expect(screen.getByText(/^Marked @candidate-owner/)).toBeTruthy();
  expect(screen.queryByText(/^Could not mark @candidate-owner/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Dismiss duplicate results" })).toBeNull();
  expect(onSetDuplicate.mock.calls[1]).toEqual(onSetDuplicate.mock.calls[0]);
});
