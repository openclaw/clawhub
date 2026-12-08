/* @vitest-environment jsdom */
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState, type ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import type { Id } from "../../../convex/_generated/dataModel";
import { AbusePage } from "./AbusePage";
import type { PublisherAbuseSignalEntry, PublisherAbuseTab } from "./managementShared";

vi.mock("convex/react", () => ({ useQuery: () => null }));

const props = {
  admin: true,
  autobanSetting: undefined,
  currentUserId: null,
  dashboard: undefined,
  detail: undefined,
  items: [],
  pageStatus: "LoadingFirstPage",
  notes: "",
  resolvedLoadedCount: 0,
  search: "kept search",
  selectedItem: null,
  selectedNominationId: null,
  signalItems: [],
  signalLoadedCount: 0,
  signalPageStatus: "Exhausted",
  signalScanCancelPending: false,
  onBanOwner: vi.fn(),
  onCancelSignalScan: vi.fn(),
  onChangeNotes: vi.fn(),
  onChangeSearch: vi.fn(),
  onClose: vi.fn(),
  onMarkReviewed: vi.fn(),
  onLoadMore: vi.fn(),
  onRefresh: vi.fn(),
  onSelect: vi.fn(),
  onToggleAutoban: vi.fn(),
} satisfies Omit<ComponentProps<typeof AbusePage>, "tab" | "onChangeTab">;

const emptyDashboard = {
  latestRun: null,
  latestSignalRun: null,
  latestSignalRunIsCurrentModel: false,
  pendingItems: [],
  pendingPotentialBanCandidateItems: [],
  pendingReviewItems: [],
  recentResolvedItems: [],
  pendingPotentialBanCandidateCount: 0,
  pendingReviewCount: 0,
  pendingCount: 0,
  recentResolvedCount: 0,
  pendingPotentialBanCandidateCountHasMore: false,
  pendingReviewCountHasMore: false,
  pendingCountHasMore: false,
  recentResolvedCountHasMore: false,
  signalCount: 0,
  signalCountHasMore: false,
} satisfies NonNullable<ComponentProps<typeof AbusePage>["dashboard"]>;

it("keeps tab scroll clearance local and follows the sticky header height", () => {
  let notifyResize: (() => void) | undefined;
  const disconnect = vi.fn();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        notifyResize = callback;
      }
      observe = vi.fn();
      disconnect = disconnect;
    },
  );
  const shell = document.createElement("div");
  shell.className = "app-shell";
  const header = document.createElement("header");
  header.className = "navbar";
  let height = 57;
  vi.spyOn(header, "getBoundingClientRect").mockImplementation(() => ({ height }) as DOMRect);
  const root = document.createElement("div");
  shell.append(header, root);
  document.body.append(shell);
  const scrollPadding = document.documentElement.style.scrollPaddingTop;
  const onChangeTab = vi.fn();
  const view = render(
    <AbusePage {...props} tab="potential_ban_candidate" onChangeTab={onChangeTab} />,
    { container: root },
  );
  try {
    const tabs = within(root).getAllByRole("tab");
    for (const tab of tabs) expect(tab.style.scrollMarginTop).toBe("61px");
    act(() => {
      height = 67;
      notifyResize?.();
    });
    for (const tab of tabs) expect(tab.style.scrollMarginTop).toBe("71px");
    expect(document.documentElement.style.scrollPaddingTop).toBe(scrollPadding);
    expect(onChangeTab).not.toHaveBeenCalled();
  } finally {
    view.unmount();
    expect(disconnect).toHaveBeenCalledOnce();
    shell.remove();
    vi.unstubAllGlobals();
  }
});

describe("displayed signal scan actions", () => {
  it.each([
    ["signals", "running", true, 0, true],
    ["signals", "running", true, 2, true],
    ["signals", "running", false, 0, false],
    ["signals", "completed", true, 0, false],
    ["review", "running", true, 0, false],
  ] as const)(
    "marks %s / %s (current: %s, retries: %i) as running: %s",
    (tab, status, current, retries, marked) => {
      const run = {
        _id: "publisherAbuseScoreRuns:fixture" as Id<"publisherAbuseScoreRuns">,
        _creationTime: 1,
        modelVersion: "fixture",
        trigger: "cron" as const,
        phase: status === "running" ? ("collecting" as const) : ("completed" as const),
        status,
        startedAt: 1,
        updatedAt: 1,
        scannedPublishers: 0,
        scoredPublishers: 0,
        finalizedScores: 0,
        nominatedPublishers: 0,
        passCount: 0,
        reviewCount: 0,
        potentialBanCandidateCount: 0,
        transientErrorCount: retries,
      };
      const { container } = render(
        <AbusePage
          {...props}
          tab={tab}
          onChangeTab={vi.fn()}
          dashboard={{
            ...emptyDashboard,
            latestRun: run,
            latestSignalRun: run,
            latestSignalRunIsCurrentModel: current,
          }}
        />,
      );
      expect(
        container.querySelector(".pa-rescan")?.classList.contains("pa-rescan--signal-running"),
      ).toBe(marked);
      expect(screen.queryByRole("button", { name: "Cancel scan" }) !== null).toBe(marked);
    },
  );
});

describe("publisher abuse nomination empty states", () => {
  it.each(["CanLoadMore", "LoadingMore", "Exhausted"] as const)(
    "distinguishes a nomination search miss from a clear queue (%s)",
    (pageStatus) => {
      const onLoadMore = vi.fn();
      render(
        <AbusePage
          {...props}
          dashboard={{
            ...emptyDashboard,
            pendingPotentialBanCandidateCount: 1,
            pendingCount: 1,
          }}
          pageStatus={pageStatus}
          search="  missing-publisher  "
          tab="potential_ban_candidate"
          onChangeTab={vi.fn()}
          onLoadMore={onLoadMore}
        />,
      );

      const queue = within(screen.getByRole("tabpanel", { name: /^Potential ban/ }));
      expect(queue.getByText("No matching nominations")).toBeTruthy();
      expect(queue.queryByText("Queue clear")).toBeNull();
      if (pageStatus === "CanLoadMore") {
        expect(queue.getByText("Load more to search additional nominations.")).toBeTruthy();
        fireEvent.click(queue.getByRole("button", { name: "Load more" }));
        expect(onLoadMore).toHaveBeenCalledTimes(1);
      } else if (pageStatus === "LoadingMore") {
        expect(queue.getByText("Loading more nominations…")).toBeTruthy();
        expect(queue.getByRole<HTMLButtonElement>("button", { name: "Loading..." }).disabled).toBe(
          true,
        );
      } else {
        expect(queue.getByText("Try a different search or clear the filter.")).toBeTruthy();
        expect(queue.queryByRole("button", { name: "Load more" })).toBeNull();
      }
    },
  );

  it("keeps the clear-queue message for an exhausted queue with only whitespace in the filter", () => {
    render(
      <AbusePage
        {...props}
        dashboard={emptyDashboard}
        pageStatus="Exhausted"
        search="  "
        tab="resolved"
        onChangeTab={vi.fn()}
      />,
    );

    const queue = within(screen.getByRole("tabpanel", { name: /^Resolved/ }));
    expect(queue.getByText("Queue clear")).toBeTruthy();
    expect(queue.queryByText("No matching nominations")).toBeNull();
  });

  it("does not call an unfiltered empty page clear while more rows can be loaded", () => {
    render(
      <AbusePage
        {...props}
        dashboard={emptyDashboard}
        pageStatus="CanLoadMore"
        search=""
        tab="all_pending"
        onChangeTab={vi.fn()}
      />,
    );

    const queue = within(screen.getByRole("tabpanel", { name: /^All flagged/ }));
    expect(queue.getByText("No nominations loaded yet")).toBeTruthy();
    expect(queue.queryByText("Queue clear")).toBeNull();
    expect(queue.getByRole("button", { name: "Load more" })).toBeTruthy();
  });
});

function signalFixture(slug: string, name: string): PublisherAbuseSignalEntry {
  return {
    signal: {
      _id: ("publisherAbuseSignals:" + slug) as Id<"publisherAbuseSignals">,
      _creationTime: 0,
      signalType: "high_install_download_ratio",
      ownerKey: "user:test-publisher",
      ownerPublisherId: null,
      ownerUserId: null,
      handleSnapshot: "test-publisher",
      skillId: ("skills:" + slug) as Id<"skills">,
      skillSlug: slug,
      skillDisplayName: name,
      firstSeenAt: 0,
      lastSeenAt: 0,
      seenCount: 1,
      recent7Downloads: 50,
      recent7Installs: 48,
      recent7InstallDownloadRatio: 0.96,
      recent30Downloads: 100,
      recent30Installs: 94,
      recent30InstallDownloadRatio: 0.94,
      allTimeDownloads: 120,
      allTimeInstalls: 108,
      allTimeInstallDownloadRatio: 0.9,
    },
    publisher: null,
    ownerUser: null,
  };
}

describe("publisher abuse signal inspector", () => {
  it.each(["Escape", "Close", "row click then Close"])(
    "returns focus to the matching signal details button after %s",
    async (interaction) => {
      const signalItems = [
        signalFixture("calendar", "Calendar Tool"),
        signalFixture("mail", "Mail Tool"),
      ];
      render(
        <AbusePage {...props} signalItems={signalItems} tab="signals" onChangeTab={vi.fn()} />,
      );

      const calendar = screen.getByRole("button", { name: "Open details for Calendar Tool" });
      const mail = screen.getByRole("button", { name: "Open details for Mail Tool" });
      if (interaction === "row click then Close") {
        act(() => calendar.focus());
        fireEvent.click(screen.getByText("Mail Tool"));
      } else {
        act(() => mail.focus());
        fireEvent.click(mail);
      }

      const dialog = screen.getByRole("dialog", { name: "Mail Tool" });
      const close = within(dialog).getByRole("button", { name: "Close" });
      expect(document.activeElement).toBe(close);
      if (interaction === "Escape") {
        fireEvent.keyDown(close, { key: "Escape" });
      } else {
        fireEvent.click(close);
      }

      expect(screen.queryByRole("dialog")).toBeNull();
      await waitFor(() => expect(document.activeElement).toBe(mail));
    },
  );

  it("keeps the second launcher when the inspector reopens before the first focus return", async () => {
    vi.useFakeTimers();
    try {
      const signalItems = [
        signalFixture("calendar", "Calendar Tool"),
        signalFixture("mail", "Mail Tool"),
      ];
      render(
        <AbusePage {...props} signalItems={signalItems} tab="signals" onChangeTab={vi.fn()} />,
      );

      const calendar = screen.getByRole("button", { name: "Open details for Calendar Tool" });
      const mail = screen.getByRole("button", { name: "Open details for Mail Tool" });
      fireEvent.click(calendar);
      fireEvent.keyDown(screen.getByRole("dialog", { name: "Calendar Tool" }), { key: "Escape" });
      expect(screen.queryByRole("dialog")).toBeNull();

      fireEvent.click(mail);
      const nextDialog = screen.getByRole("dialog", { name: "Mail Tool" });
      const close = within(nextDialog).getByRole("button", { name: "Close" });
      await act(async () => vi.runOnlyPendingTimersAsync());
      expect(document.activeElement).toBe(close);

      fireEvent.click(close);
      await act(async () => vi.runOnlyPendingTimersAsync());
      expect(document.activeElement).toBe(mail);
    } finally {
      vi.useRealTimers();
    }
  });
});

function queueTabs() {
  return within(screen.getByRole("tablist", { name: "Publisher abuse queue" }));
}

function expectTabStop(tab: HTMLElement) {
  expect(
    queueTabs()
      .getAllByRole("tab")
      .filter((button) => button.tabIndex === 0),
  ).toEqual([tab]);
}

describe("publisher abuse queue tabs", () => {
  it("moves focus without activating a queue and returns the tab stop to the selection on exit", () => {
    const onChangeTab = vi.fn();
    const { rerender } = render(<AbusePage {...props} tab="review" onChangeTab={onChangeTab} />);
    const potential = queueTabs().getByRole("tab", { name: /^Potential ban/ });
    const review = queueTabs().getByRole("tab", { name: /^On the brink/ });
    const allFlagged = queueTabs().getByRole("tab", { name: /^All flagged/ });
    const signals = queueTabs().getByRole("tab", { name: /^Signals/ });

    const reveal = vi.fn();
    for (const tab of queueTabs().getAllByRole("tab")) tab.scrollIntoView = reveal;
    expectTabStop(review);
    act(() => review.focus());
    fireEvent.keyDown(review, { key: "ArrowRight" });
    expect(document.activeElement).toBe(allFlagged);
    expectTabStop(allFlagged);
    fireEvent.keyDown(allFlagged, { key: "Home" });
    expect(document.activeElement).toBe(potential);
    fireEvent.keyDown(potential, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(signals);
    fireEvent.keyDown(signals, { key: "ArrowRight" });
    expect(document.activeElement).toBe(potential);
    fireEvent.keyDown(potential, { key: "End" });
    expect(document.activeElement).toBe(signals);
    expectTabStop(signals);
    expect(review.getAttribute("aria-selected")).toBe("true");
    expect(onChangeTab).not.toHaveBeenCalled();
    expect(reveal.mock.contexts).toEqual([allFlagged, potential, signals, potential, signals]);
    expect(reveal).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });

    act(() => screen.getByRole("searchbox").focus());
    expectTabStop(review);
    rerender(<AbusePage {...props} tab="resolved" onChangeTab={onChangeTab} />);
    expectTabStop(queueTabs().getByRole("tab", { name: /^Resolved/ }));
  });

  it("associates each tab with its panel and keeps search intact on activation", () => {
    const onChangeTab = vi.fn();
    const onChangeSearch = vi.fn();
    function ControlledQueue() {
      const [tab, setTab] = useState<PublisherAbuseTab>("potential_ban_candidate");
      const [search, setSearch] = useState("");
      return (
        <AbusePage
          {...props}
          search={search}
          tab={tab}
          onChangeSearch={(value) => {
            onChangeSearch(value);
            setSearch(value);
          }}
          onChangeTab={(next) => {
            onChangeTab(next);
            setTab(next);
          }}
        />
      );
    }
    render(<ControlledQueue />);
    const tabs = queueTabs().getAllByRole("tab");
    const panelIds = tabs.map((button) => button.getAttribute("aria-controls"));
    expect(new Set(panelIds).size).toBe(tabs.length);
    for (const button of tabs) {
      const panel = document.getElementById(button.getAttribute("aria-controls") ?? "");
      expect(panel?.getAttribute("role")).toBe("tabpanel");
      expect(panel?.getAttribute("aria-labelledby")).toBe(button.id);
      expect(panel?.hidden).toBe(button.getAttribute("aria-selected") === "false");
    }
    const search = screen.getByRole<HTMLInputElement>("searchbox", { name: "Filter nominations" });
    fireEvent.change(search, { target: { value: "kept search" } });
    expect(onChangeSearch).toHaveBeenCalledExactlyOnceWith("kept search");
    expect(search.labels?.[0]?.textContent).toBe("Filter nominations");
    expect(screen.getByRole("tabpanel", { name: /^Potential ban/ }).contains(search)).toBe(true);
    const signals = queueTabs().getByRole("tab", { name: /^Signals/ });
    fireEvent.click(signals);
    expect(onChangeTab).toHaveBeenCalledExactlyOnceWith("signals");
    expectTabStop(signals);
    expect(screen.getByRole("tabpanel", { name: /^Signals/ }).contains(search)).toBe(true);
    expect(screen.getAllByRole("tabpanel")).toHaveLength(1);
    expect(screen.getByRole("searchbox", { name: "Filter signals" })).toBe(search);
    expect(search.labels?.[0]?.textContent).toBe("Filter signals");
    expect(search.getAttribute("placeholder")).toBe("Search signal, skill, publisher, or user");
    expect(search.value).toBe("kept search");
  });
});
