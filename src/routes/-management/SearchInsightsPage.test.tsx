import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SearchInsightReport } from "../../../convex/lib/searchInsights";
import { SearchInsightsPage } from "./SearchInsightsPage";

const navigation = vi.hoisted(() => ({
  options: null as null | {
    shouldBlockFn: (args: {
      next: { pathname: string; search: Record<string, unknown> };
    }) => Promise<boolean>;
    enableBeforeUnload: boolean;
  },
}));
vi.mock("@tanstack/react-router", () => ({
  useBlocker: (options: NonNullable<typeof navigation.options>) => {
    navigation.options = options;
  },
}));

const { getReport, getRecommendations, startReport, getResult, requests, statuses } = vi.hoisted(
  () => ({
    getReport: vi.fn(),
    getRecommendations: vi.fn(),
    startReport: vi.fn(),
    getResult: vi.fn(),
    requests: new Map<string, Record<string, unknown>>(),
    statuses: new Map<string, Record<string, unknown> | null>(),
  }),
);
vi.mock("convex/react", () => ({
  useAction: () => getResult,
  useMutation: () => startReport,
  useQuery: (_ref: unknown, args: { reportId?: string; artifactKind?: string } | "skip") =>
    args === "skip"
      ? undefined
      : args.artifactKind
        ? {
            artifactKind: args.artifactKind,
            revision: 0,
            editorial: [],
            reservations: [],
            published: null,
          }
        : statuses.get(args.reportId!),
}));
beforeEach(() => {
  vi.resetAllMocks();
  requests.clear();
  statuses.clear();
  startReport.mockImplementation(async (input) => {
    const reportId = `report-${requests.size + 1}`;
    requests.set(reportId, input);
    const status = {
      reportId,
      view: input.view,
      status: "ready",
      requestedAt: report.generatedAt,
      completedAt: report.generatedAt,
      expirationTime: report.generatedAt + 86_400_000,
      previousAttempts: 0,
      failureCode: null,
      reportVersion: "search-report-v1",
    };
    statuses.set(reportId, status);
    return status;
  });
  getResult.mockImplementation(async ({ reportId }) => {
    const input = requests.get(reportId)!;
    const value = await (input.view === "recommendations" ? getRecommendations : getReport)(input);
    return { ...statuses.get(reportId), report: value };
  });
});

const report: SearchInsightReport = {
  artifactKind: "plugin",
  scope: null,
  window: { endDay: 1_789_430_400_000, start7d: 0, startPrevious7d: 0, start30d: 0, days: 7 },
  source: null,
  generatedAt: 1_789_430_400_000,
  metadataCheckedAt: null,
  currentMetadataStatus: "unavailable",
  coverage: { dataThrough: null, collectionStartedAt: null, gapStart: null, gapEnd: null },
  totalQueries: 0,
  totalSearches7d: 33,
  sources7d: { "clawhub-web": 26, "openclaw-control-ui": 7 },
  truncated: false,
  classificationStatus: "unavailable",
  classificationRun: null,
  rows: [],
};

describe("SearchInsightsPage", () => {
  it("distinguishes older demand from new searches when the previous week is empty", async () => {
    const quiet = {
      artifactKind: "plugin",
      scope: "catalog",
      query: "archive sync",
      searchUrl: "/plugins?q=archive+sync",
      searches7d: 0,
      searchesPrevious7d: 0,
      searches30d: 5,
      change7d: 0,
      changePercent: null,
      sources7d: { "clawhub-web": 0, "openclaw-control-ui": 0 },
      officialGaps7d: 0,
      officialGaps30d: 0,
      zeroResults7d: 0,
      classification: null,
      companyOpportunity: false,
      currentResults: [],
      featuredCandidate: null,
    } satisfies SearchInsightReport["rows"][number];
    const fresh = {
      ...quiet,
      query: "atlas",
      searchUrl: "/plugins?q=atlas",
      searches7d: 4,
      searches30d: 4,
      change7d: 4,
      sources7d: { "clawhub-web": 4, "openclaw-control-ui": 0 },
    };
    getReport.mockImplementation(({ window }) => ({
      ...report,
      window: { ...report.window, days: window },
      totalQueries: window === 30 ? 2 : 1,
      totalSearches7d: 4,
      sources7d: fresh.sources7d,
      rows: window === 30 ? [quiet, fresh] : [fresh],
    }));
    render(<SearchInsightsPage />);
    await screen.findByRole("link", { name: "atlas" });
    fireEvent.change(screen.getByRole("combobox", { name: "Search evidence period" }), {
      target: { value: "30" },
    });

    const olderRow = await screen.findByRole("row", { name: /archive sync/ });
    expect(within(olderRow).getByText("No change vs previous 7d")).toBeTruthy();
    const newRow = screen.getByRole("row", { name: /atlas/ });
    expect(within(newRow).getByText("New vs previous 7d")).toBeTruthy();
  });

  it("puts the search demand table in a named keyboard scroll region", async () => {
    getReport.mockResolvedValue(report);
    render(<SearchInsightsPage />);

    const region = await screen.findByRole("region", { name: "Search demand results" });
    expect(region.tabIndex).toBe(0);
    expect(within(region).getByRole("table")).toBeTruthy();
  });

  it.each([
    { side: "left", linkLeft: -14, expectedScroll: 12 },
    { side: "right", linkLeft: 288, expectedScroll: 56 },
  ])(
    "reveals a focus-visible link at the $side edge and preserves subsequent manual scrolling",
    async ({ linkLeft, expectedScroll }) => {
      getReport.mockResolvedValue({
        ...report,
        rows: [
          {
            query: "calendar",
            scope: "catalog",
            artifactKind: "plugin",
            searchUrl: "/plugins?q=calendar",
            searches7d: 1,
            searchesPrevious7d: 1,
            searches30d: 2,
            officialGaps7d: 0,
            officialGaps30d: 0,
            zeroResults7d: 0,
            change7d: 0,
            changePercent: 0,
            sources7d: { "clawhub-web": 1, "openclaw-control-ui": 0 },
            classification: null,
            companyOpportunity: false,
            currentResults: [],
            featuredCandidate: null,
          },
        ],
      } satisfies SearchInsightReport);
      const page = render(<SearchInsightsPage />);
      const region = await screen.findByRole("region", { name: "Search demand results" });
      const link = within(region).getByRole("link", { name: "calendar" });
      const viewport = vi
        .spyOn(document.documentElement, "clientWidth", "get")
        .mockReturnValue(300);
      try {
        // jsdom has no layout or input modality. The table viewport extends 10px past the page.
        Object.defineProperty(region, "clientWidth", { value: 300 });
        vi.spyOn(region, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 0, 300, 100));
        vi.spyOn(link, "getBoundingClientRect").mockReturnValue(new DOMRect(linkLeft, 0, 24, 20));
        link.style.outlineWidth = "2px";
        link.style.outlineOffset = "2px";
        const matches = vi.spyOn(link, "matches").mockReturnValue(false);
        region.scrollLeft = 40;
        page.container.scrollLeft = 7;
        page.container.scrollTop = 31;

        link.focus();
        expect(region.scrollLeft).toBe(40);
        region.focus();
        matches.mockImplementation((selector) => selector === ":focus-visible");
        link.focus();
        expect(region.scrollLeft).toBe(expectedScroll);

        region.scrollLeft = 150;
        fireEvent.scroll(region);
        page.rerender(<SearchInsightsPage />);
        expect(region.scrollLeft).toBe(150);
        expect(document.activeElement).toBe(link);
        expect([page.container.scrollLeft, page.container.scrollTop]).toEqual([7, 31]);
      } finally {
        viewport.mockRestore();
      }
    },
  );

  it("shows adoption candidates with no search demand and clears them when a catalog load fails", async () => {
    getReport.mockResolvedValue({ ...report, totalSearches7d: 0 });
    getRecommendations
      .mockResolvedValueOnce({
        searchReport: { ...report, totalSearches7d: 0 },
        metadataCheckedAt: report.generatedAt,
        adoption: {
          status: "available",
          collectionStartedAt: report.generatedAt - 30 * 86_400_000,
          scannedRows: 1,
          generatedAt: report.generatedAt,
          periodStart: report.generatedAt - 86_400_000,
          periodEnd: report.generatedAt,
          totalItems: 1,
          inspectedItems: 1,
          truncated: false,
        },
        recommendations: {
          totalCandidates: 1,
          omittedCandidates: 0,
          excluded: [],
          candidates: [],
          lineup: {
            targetSize: 16,
            reservedSlots: 8,
            telemetryTarget: 8,
            editorialRevision: 0,
            currentEditorialRevision: 0,
            staleEditorial: false,
            pendingCount: 8,
            telemetryShortfall: 7,
            reservations: [],
            baseline: [],
            removals: [],
            shortfall: 15,
            proposed: [
              {
                id: "plugin:calendar",
                displayName: "Calendar connector",
                summary: "Keep events synchronized.",
                url: "/plugins/calendar",
                category: "productivity",
                change: "add",
                selectionBasis: "telemetry",
                slot: 8,
                reason: "Highest metered downloads among eligible remaining plugins.",
                emerging: true,
                support: "adoption-only",
                search: null,
                adoption: {
                  source: "package-daily-downloads",
                  rank: 1,
                  downloads30d: 40,
                  downloads7d: 3,
                  importedRows: 0,
                  importDatasetVersions: [],
                  periodStart7d: report.generatedAt - 7 * 86_400_000,
                  bookmarks: null,
                  snapshotId: "observed",
                  rankingVersion: "unversioned",
                  generatedAt: report.generatedAt,
                  periodStart: report.generatedAt - 86_400_000,
                  periodEnd: report.generatedAt,
                  lifetimeInstalls: null,
                  sourceObservedAt: null,
                },
              },
            ],
          },
        },
      })
      .mockRejectedValueOnce(new Error("Catalog unavailable"));
    render(<SearchInsightsPage />);
    await screen.findByRole("table");
    fireEvent.change(screen.getByRole("combobox", { name: "View" }), {
      target: { value: "featured" },
    });
    await screen.findByRole("link", { name: "Calendar connector" });
    expect(screen.getByText(/metered ClawHub downloads \/ 30 days/)).toBeTruthy();
    expect(screen.getByText(/1 ready of 16 plugins/)).toBeTruthy();
    expect(screen.getByText(/7 open telemetry places. We do not pad/)).toBeTruthy();
    expect(screen.getByText("Slot 9").closest("small")?.textContent).toBe(
      "Slot 9 · Metered ClawHub downloads",
    );
    expect(screen.getByText(/do not establish demand for an individual artifact/)).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("region", { name: "Search demand results" })).toBeNull();
    fireEvent.change(screen.getByRole("combobox", { name: "Catalog" }), {
      target: { value: "skill" },
    });
    await screen.findByRole("alert");
    expect(screen.queryByRole("link", { name: "Calendar connector" })).toBeNull();
    expect(getRecommendations.mock.lastCall?.[0].artifactKind).toBe("skill");
  });
  it("removes the previous report when a filter fails and shows the selected source after retry", async () => {
    getReport
      .mockResolvedValueOnce(report)
      .mockRejectedValueOnce(new Error("Report unavailable"))
      .mockResolvedValueOnce({
        ...report,
        source: "openclaw-control-ui",
        totalSearches7d: 7,
        sources7d: { "clawhub-web": 0, "openclaw-control-ui": 7 },
      });
    render(<SearchInsightsPage />);
    await screen.findByText("33");

    fireEvent.change(screen.getByRole("combobox", { name: "Source" }), {
      target: { value: "openclaw-control-ui" },
    });
    await screen.findByRole("alert");
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByText("33")).toBeNull();
    expect(screen.queryByText("searches in 7 days")).toBeNull();

    const retry = screen.getByRole("button", { name: "Retry loading report" });
    fireEvent.click(retry);
    await screen.findByRole("table");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText("33")).toBeNull();
    expect(screen.getAllByText("7")).toHaveLength(2);
    expect(getReport.mock.lastCall?.[0].source).toBe("openclaw-control-ui");
    expect(getResult.mock.calls.map(([args]) => args.reportId)).toEqual([
      "report-1",
      "report-2",
      "report-2",
    ]);
    expect(startReport).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(startReport.mock.lastCall?.[0].refreshOf).toBe("report-2"));
  });

  it("clears the load failure when a status update reads the same ready report again", async () => {
    const start = startReport.getMockImplementation()!;
    startReport.mockImplementationOnce(async (input) => ({
      ...(await start(input)),
      status: "running",
    }));
    getReport.mockRejectedValueOnce(new Error("Result unavailable")).mockResolvedValue(report);
    const page = render(<SearchInsightsPage />);
    await screen.findByRole("button", { name: "Retry loading report" });
    const ready = statuses.get("report-1")!;
    // A fresh status subscription can briefly fall back to the original admission status.
    statuses.delete("report-1");
    page.rerender(<SearchInsightsPage />);
    statuses.set("report-1", ready);
    page.rerender(<SearchInsightsPage />);
    await screen.findByRole("table");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(startReport).toHaveBeenCalledTimes(1);
  });

  it("keeps recovery busy after a failed second read of a displayed report", async () => {
    const start = startReport.getMockImplementation()!;
    startReport.mockImplementationOnce(async (input) => ({
      ...(await start(input)),
      status: "running",
    }));
    let finish = (_result: SearchInsightReport) => {};
    getReport
      .mockResolvedValueOnce(report)
      .mockRejectedValueOnce(new Error("Read failed"))
      .mockImplementationOnce(
        () =>
          new Promise<SearchInsightReport>((resolve) => {
            finish = resolve;
          }),
      );
    const page = render(<SearchInsightsPage />);
    await screen.findByRole("table");
    const ready = statuses.get("report-1")!;
    statuses.delete("report-1");
    page.rerender(<SearchInsightsPage />);
    statuses.set("report-1", ready);
    page.rerender(<SearchInsightsPage />);
    const retry = await screen.findByRole("button", { name: "Retry loading report" });
    retry.focus();
    fireEvent.click(retry);
    expect(retry.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(retry);
    expect(screen.queryByRole("table")).toBeNull();
    fireEvent.click(retry);
    expect(startReport).toHaveBeenCalledTimes(1);
    expect(getResult.mock.calls.map(([args]) => args.reportId)).toEqual([
      "report-1",
      "report-1",
      "report-1",
    ]);
    await act(async () => finish({ ...report, totalSearches7d: 42 }));
    expect(screen.getByText("42")).toBeTruthy();
    expect(retry.hasAttribute("aria-disabled")).toBe(false);
  });

  it("offers a new generation if the unread report expires before retry", async () => {
    getReport.mockRejectedValueOnce(new Error("Result unavailable")).mockResolvedValue(report);
    const page = render(<SearchInsightsPage />);
    await screen.findByRole("button", { name: "Retry loading report" });
    statuses.set("report-1", { ...statuses.get("report-1"), status: "expired" });
    page.rerender(<SearchInsightsPage />);
    expect(screen.getByRole("alert").textContent).toContain("expired");
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await screen.findByRole("table");
    expect(startReport.mock.lastCall?.[0].refreshOf).toBe("report-1");
  });

  it("keeps Refresh focused and inert until the new report is loaded", async () => {
    getReport.mockResolvedValue(report);
    const page = render(<SearchInsightsPage />);
    await screen.findByText("33");

    let admit = () => {};
    const admission = new Promise<void>((resolve) => {
      admit = resolve;
    });
    const start = startReport.getMockImplementation()!;
    startReport.mockImplementationOnce(async (input) => {
      await admission;
      const job = await start(input);
      const queued = { ...job, status: "pending", completedAt: null };
      statuses.set(job.reportId, queued);
      return queued;
    });
    let finish = (_value: SearchInsightReport) => {};
    getReport.mockReturnValueOnce(
      new Promise<SearchInsightReport>((resolve) => {
        finish = resolve;
      }),
    );

    const refresh = screen.getByRole("button", { name: "Refresh" });
    const progress = screen.getByRole("status", { name: "Report progress" });
    refresh.focus();
    fireEvent.click(refresh);
    expect(startReport).toHaveBeenCalledTimes(2);
    expect(startReport.mock.lastCall?.[0].refreshOf).toBe("report-1");
    const expectBusy = (message: string) => {
      expect(screen.getByRole("status", { name: "Report progress" })).toBe(progress);
      expect(progress.textContent).toBe(message);
      expect(document.activeElement).toBe(refresh);
      expect(refresh.hasAttribute("disabled")).toBe(false);
      expect(refresh.getAttribute("aria-disabled")).toBe("true");
      fireEvent.click(refresh);
      expect(startReport).toHaveBeenCalledTimes(2);
    };
    expectBusy("Waiting to generate the report…");
    await act(async () => admit());
    expectBusy("Waiting to generate the report…");

    statuses.set("report-2", { ...statuses.get("report-2"), status: "running" });
    page.rerender(<SearchInsightsPage />);
    expectBusy("Analyzing search demand…");

    statuses.set("report-2", {
      ...statuses.get("report-2"),
      status: "ready",
      completedAt: report.generatedAt,
    });
    page.rerender(<SearchInsightsPage />);
    expectBusy("Checking current eligibility…");
    await act(async () => finish({ ...report, totalSearches7d: 9 }));

    expect(screen.getByText("9")).toBeTruthy();
    expect(progress.textContent).toBe("");
    expect(refresh.hasAttribute("aria-disabled")).toBe(false);
    expect(document.activeElement).toBe(refresh);

    fireEvent.click(refresh);
    await screen.findByText("33");
    expect(startReport).toHaveBeenCalledTimes(3);
    expect(startReport.mock.lastCall?.[0].refreshOf).toBe("report-2");
  });

  it("shows queued and running analysis, then loads the completed report without mixing older filters", async () => {
    let finishOld: (value: SearchInsightReport) => void = () => {};
    getReport
      .mockImplementationOnce(
        () =>
          new Promise<SearchInsightReport>((resolve) => {
            finishOld = resolve;
          }),
      )
      .mockResolvedValueOnce({ ...report, artifactKind: "skill", totalSearches7d: 9 });
    const firstStart = startReport.getMockImplementation()!;
    startReport.mockImplementation(async (input) => {
      const value = await firstStart(input);
      const pending = { ...value, status: "pending", completedAt: null };
      statuses.set(value.reportId, pending);
      return pending;
    });
    const page = render(<SearchInsightsPage />);
    await waitFor(() => expect(startReport).toHaveBeenCalledTimes(1));
    await screen.findByText("Waiting to generate the report…");
    expect(getResult).not.toHaveBeenCalled();
    statuses.set("report-1", { ...statuses.get("report-1"), status: "running" });
    page.rerender(<SearchInsightsPage />);
    expect(screen.getByText("Analyzing search demand…")).toBeTruthy();
    statuses.set("report-1", {
      ...statuses.get("report-1"),
      status: "ready",
      completedAt: report.generatedAt,
    });
    page.rerender(<SearchInsightsPage />);
    await waitFor(() => expect(getReport).toHaveBeenCalledTimes(1));
    fireEvent.change(screen.getByRole("combobox", { name: "Catalog" }), {
      target: { value: "skill" },
    });
    await waitFor(() => expect(startReport).toHaveBeenCalledTimes(2));
    await act(async () => finishOld(report));
    expect(screen.queryByText("33")).toBeNull();
    statuses.set("report-2", {
      ...statuses.get("report-2"),
      status: "ready",
      completedAt: report.generatedAt,
    });
    page.rerender(<SearchInsightsPage />);
    await screen.findByText("9");
    expect(screen.queryByText("33")).toBeNull();
  });
  it("advances the default UTC window at midnight and refreshes that day's generation", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-15T23:59:45Z"));
    getReport.mockResolvedValue(report);
    let page: ReturnType<typeof render> | undefined;
    try {
      await act(async () => {
        page = render(<SearchInsightsPage />);
      });
      expect(screen.getByRole("table")).toBeTruthy();
      expect(startReport).toHaveBeenCalledTimes(1);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      expect(startReport).toHaveBeenCalledTimes(2);
      expect(startReport.mock.lastCall?.[0]).toMatchObject({
        endDay: Date.parse("2026-09-16T00:00:00Z"),
      });
      expect(startReport.mock.lastCall?.[0].refreshOf).toBeUndefined();
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
      });
      expect(startReport.mock.lastCall?.[0]).toMatchObject({
        endDay: Date.parse("2026-09-16T00:00:00Z"),
        refreshOf: "report-2",
      });
    } finally {
      page?.unmount();
      vi.useRealTimers();
    }
  });
  it("can start again when a refresh parent disappears during admission", async () => {
    getReport.mockResolvedValue(report);
    render(<SearchInsightsPage />);
    await screen.findByRole("table");
    const refresh = screen.getByRole("button", { name: "Refresh" });
    refresh.focus();
    startReport.mockRejectedValueOnce(new Error("report_not_found"));
    fireEvent.click(refresh);
    await screen.findByRole("alert");
    expect(startReport.mock.lastCall?.[0].refreshOf).toBe("report-1");
    expect(document.activeElement).toBe(refresh);
    expect(refresh.hasAttribute("aria-disabled")).toBe(false);
    fireEvent.click(refresh);
    await screen.findByRole("table");
    expect(startReport.mock.lastCall?.[0].refreshOf).toBeUndefined();
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("explains a scan-budget failure by its remedy instead of offering a retry", async () => {
    getReport.mockResolvedValue(report);
    const page = render(<SearchInsightsPage />);
    await screen.findByText("33");
    statuses.set("report-1", {
      ...statuses.get("report-1"),
      status: "failed",
      failureCode: "report_scan_budget_exceeded",
    });
    page.rerender(<SearchInsightsPage />);
    const alert = screen.getByRole("alert").textContent;
    expect(alert).toContain("Choose a single source");
    expect(alert).not.toContain("Refresh to retry");
  });
  it.each(["failed", "expired", "incomplete", "removed"])(
    "shows a visible %s outcome and allows a new generation",
    async (terminal) => {
      getReport.mockResolvedValue(report);
      const page = render(<SearchInsightsPage />);
      await screen.findByText("33");
      statuses.set(
        "report-1",
        terminal === "removed" ? null : { ...statuses.get("report-1"), status: terminal },
      );
      page.rerender(<SearchInsightsPage />);
      expect(screen.getByRole("alert").textContent).toContain("report");
      expect(screen.queryByRole("table")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
      await screen.findByRole("table");
      expect(startReport.mock.lastCall?.[0].refreshOf).toBe(
        terminal === "removed" ? undefined : "report-1",
      );
      expect(screen.queryByRole("alert")).toBeNull();
    },
  );
});

describe("Featured editorial draft navigation", () => {
  async function editDraft() {
    getReport.mockResolvedValue(report);
    render(<SearchInsightsPage />);
    fireEvent.change(screen.getByRole("combobox", { name: "View" }), {
      target: { value: "featured" },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Edit editorial choices" }));
    fireEvent.click(screen.getByRole("button", { name: "Add editorial choice" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Plugin name" }), {
      target: { value: "draft-plugin" },
    });
  }

  it.each([
    ["View", "all"],
    ["Catalog", "skill"],
  ])("asks before %s discards a changed draft", async (label, value) => {
    await editDraft();
    expect(navigation.options?.enableBeforeUnload).toBe(true);
    const control = screen.getByRole("combobox", { name: label });
    control.focus();
    fireEvent.change(control, { target: { value } });
    expect(
      await screen.findByRole("dialog", { name: "Discard unsaved editorial changes?" }),
    ).toBeTruthy();
    const keep = screen.getByRole("button", { name: "Keep editing" });
    expect(document.activeElement).toBe(keep);
    fireEvent.click(keep);
    await waitFor(() => expect(document.activeElement).toBe(control));
    fireEvent.change(control, { target: { value } });
    await screen.findByRole("dialog", { name: "Discard unsaved editorial changes?" });
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(document.activeElement).toBe(control));
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Plugin name" }).value).toBe(
      "draft-plugin",
    );
    fireEvent.change(control, { target: { value } });
    const discard = await screen.findByRole("button", { name: "Discard changes" });
    // Discard resolves navigation asynchronously; include its unmount cleanup in act.
    await act(async () => {
      fireEvent.click(discard);
    });
    await waitFor(() => expect((control as HTMLSelectElement).value).toBe(value));
    expect(screen.queryByRole("textbox", { name: "Plugin name" })).toBeNull();
    expect(navigation.options?.enableBeforeUnload).toBe(false);
  });

  it("protects route exits but not report URL changes that keep the editor mounted", async () => {
    await editDraft();
    await act(async () => {
      await expect(
        navigation.options!.shouldBlockFn({
          next: {
            pathname: "/management",
            search: { view: "search-insights", endDay: 123, skill: " ", plugin: "" },
          },
        }),
      ).resolves.toBe(false);
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    let decision!: Promise<boolean>;
    act(() => {
      decision = navigation.options!.shouldBlockFn({
        next: { pathname: "/management", search: { view: "reports" } },
      });
    });
    const keep = await screen.findByRole("button", { name: "Keep editing" });
    await act(async () => {
      fireEvent.click(keep);
      await expect(decision).resolves.toBe(true);
    });
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Plugin name" }).value).toBe(
      "draft-plugin",
    );
    act(() => {
      decision = navigation.options!.shouldBlockFn({ next: { pathname: "/", search: {} } });
    });
    const discard = await screen.findByRole("button", { name: "Discard changes" });
    await act(async () => {
      fireEvent.click(discard);
      await expect(decision).resolves.toBe(false);
    });
  });

  it.each(["skill", "plugin"])(
    "protects exits where %s overrides the intelligence view",
    async (parameter) => {
      await editDraft();
      let decision!: Promise<boolean>;
      act(() => {
        decision = navigation.options!.shouldBlockFn({
          next: {
            pathname: "/management",
            search: { view: "search-insights", [parameter]: "local-artifact" },
          },
        });
      });
      const keep = await screen.findByRole("button", { name: "Keep editing" });
      await act(async () => {
        fireEvent.click(keep);
        await expect(decision).resolves.toBe(true);
      });
      expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Plugin name" }).value).toBe(
        "draft-plugin",
      );
    },
  );

  it("cancels an older exit when a newer navigation preserves the draft", async () => {
    await editDraft();
    let olderExit!: Promise<boolean>;
    act(() => {
      olderExit = navigation.options!.shouldBlockFn({
        next: { pathname: "/management", search: { view: "reports" } },
      });
    });
    await screen.findByRole("dialog", { name: "Discard unsaved editorial changes?" });
    await act(async () => {
      await expect(
        navigation.options!.shouldBlockFn({
          next: { pathname: "/management", search: { view: "search-insights", endDay: 123 } },
        }),
      ).resolves.toBe(false);
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    await expect(olderExit).resolves.toBe(true);
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Plugin name" }).value).toBe(
      "draft-plugin",
    );
  });

  it.each(["revert", "cancel"])("does not warn after deliberate %s", async (action) => {
    await editDraft();
    fireEvent.click(
      screen.getByRole("button", { name: action === "revert" ? "Clear slot 1" : "Cancel" }),
    );
    expect(navigation.options?.enableBeforeUnload).toBe(false);
    fireEvent.change(screen.getByRole("combobox", { name: "View" }), { target: { value: "all" } });
    await waitFor(() =>
      expect(screen.getByRole<HTMLSelectElement>("combobox", { name: "View" }).value).toBe("all"),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not offer to discard a pending save and continues the requested exit after success", async () => {
    await editDraft();
    fireEvent.change(screen.getByRole("textbox", { name: "Display name" }), {
      target: { value: "Draft plugin" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Editorial reason" }), {
      target: { value: "Keep this reason" },
    });
    let resolve!: (value: { revision: number }) => void;
    startReport.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save editorial choices" }));
    fireEvent.change(screen.getByRole("combobox", { name: "View" }), { target: { value: "all" } });
    expect(await screen.findByRole("dialog", { name: "Saving editorial choices…" })).toBeTruthy();
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Discard changes" }).disabled,
    ).toBe(true);
    await act(async () => resolve({ revision: 1 }));
    await waitFor(() =>
      expect(screen.getByRole<HTMLSelectElement>("combobox", { name: "View" }).value).toBe("all"),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
