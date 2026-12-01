/* @vitest-environment jsdom */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useState, type ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { AbusePage } from "./AbusePage";
import type { PublisherAbuseTab } from "./managementShared";

const props = {
  admin: true,
  autobanSetting: undefined,
  currentUserId: null,
  dashboard: undefined,
  detail: undefined,
  items: [],
  pageStatus: "LoadingFirstPage",
  notes: "",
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
