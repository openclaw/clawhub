/* @vitest-environment jsdom */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DownloadsPage } from "./DownloadsPage";

const { query, refresh, client } = vi.hoisted(() => {
  const queryMock = vi.fn();
  return { query: queryMock, refresh: vi.fn(), client: { query: queryMock } };
});
vi.mock("convex/react", () => ({
  useConvex: () => client,
  useMutation: () => refresh,
}));

const summary = {
  scope: "templates",
  status: "ready",
  generatedAt: 1_793_930_400_000,
  windowStartAt: 1_793_844_000_000,
  windowEndAt: 1_793_930_400_000,
  downloadsLast24h: 42,
  downloadsAllTime: 12345,
  countingPaused: false,
};

beforeEach(() => {
  vi.resetAllMocks();
  query.mockResolvedValue(summary);
  refresh.mockResolvedValue({ ...summary, refreshInProgress: true });
});

describe("admin download dashboard", () => {
  it("shows rolling 24-hour and lifetime counts from the same summary", async () => {
    render(<DownloadsPage />);
    expect(await screen.findByText("12,345")).toBeTruthy();
    expect(screen.getByText("42")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Template downloads" })).toBeTruthy();
    expect(screen.getByText(/not yesterday/i)).toBeTruthy();
    expect(screen.getByText("Recorded downloads across public, undeleted Templates.")).toBeTruthy();
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("shows no fabricated zeros before the first summary exists", async () => {
    query.mockResolvedValue({
      ...summary,
      status: "pending",
      generatedAt: null,
      windowStartAt: null,
      windowEndAt: null,
      downloadsLast24h: null,
      downloadsAllTime: null,
    });
    render(<DownloadsPage />);
    expect(await screen.findByText(/first summary is not ready/i)).toBeTruthy();
    expect(screen.queryByText("0")).toBeNull();
  });

  it("distinguishes a recorded zero from unavailable data", async () => {
    query.mockResolvedValue({ ...summary, downloadsLast24h: 0, downloadsAllTime: 0 });
    render(<DownloadsPage />);
    await waitFor(() => expect(screen.getAllByText("0")).toHaveLength(2));
    expect(screen.queryByText(/first summary is not ready/i)).toBeNull();
  });

  it("preserves the last summary and explains a failed refresh", async () => {
    refresh.mockRejectedValue(new Error("Request failed"));
    render(<DownloadsPage />);
    await screen.findByText("12,345");
    fireEvent.click(screen.getByRole("button", { name: /refresh summary/i }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/could not refresh/i);
    expect(screen.getByText("12,345")).toBeTruthy();
  });

  it("reports a failed initial read without displaying zero counts", async () => {
    query.mockRejectedValue(new Error("Request failed"));
    render(<DownloadsPage />);
    expect((await screen.findByRole("alert")).textContent).toMatch(/could not load/i);
    expect(screen.queryByText("0")).toBeNull();
  });

  it("marks an old summary stale without hiding its counts", async () => {
    query.mockResolvedValue({ ...summary, staleAfterAt: Date.now() - 1 });
    render(<DownloadsPage />);
    expect(await screen.findByText(/older than 30 minutes/i)).toBeTruthy();
    expect(screen.getByText("12,345")).toBeTruthy();
  });

  it("disables refresh for a background build found on load and allows retry after failure", async () => {
    vi.useFakeTimers();
    let page: ReturnType<typeof render> | undefined;
    try {
      query.mockResolvedValueOnce({ ...summary, refreshInProgress: true });
      await act(async () => {
        page = render(<DownloadsPage />);
      });
      const busyButton = screen.getByRole<HTMLButtonElement>("button", {
        name: "Refresh in progress…",
      });
      expect(busyButton.disabled).toBe(true);
      fireEvent.click(busyButton);
      expect(refresh).not.toHaveBeenCalled();

      query.mockResolvedValueOnce({
        ...summary,
        refreshInProgress: false,
        lastError: "Report refresh failed. Retry refresh.",
      });
      await act(() => vi.advanceTimersByTimeAsync(30_000));
      expect(screen.getByRole("alert").textContent).toMatch(/Report refresh failed/);
      expect(screen.getByText("12,345")).toBeTruthy();
      const retry = screen.getByRole<HTMLButtonElement>("button", { name: "Refresh summary" });
      expect(retry.disabled).toBe(false);
      await act(async () => {
        fireEvent.click(retry);
      });
      expect(refresh).toHaveBeenCalledOnce();
    } finally {
      page?.unmount();
      vi.useRealTimers();
    }
  });

  it("stays disabled after the request resolves with background work in progress", async () => {
    const queued = { ...summary, refreshInProgress: true };
    let resolveRefresh!: (value: typeof queued) => void;
    refresh.mockReturnValueOnce(
      new Promise<typeof queued>((resolve) => {
        resolveRefresh = resolve;
      }),
    );
    render(<DownloadsPage />);
    await screen.findByText("12,345");
    const button = screen.getByRole<HTMLButtonElement>("button", { name: "Refresh summary" });
    fireEvent.click(button);
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Requesting refresh…" }).disabled,
    ).toBe(true);
    await act(async () => {
      resolveRefresh(queued);
    });
    expect(button.disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Refresh in progress…" })).toBe(button);
    expect(screen.getByText(/background processing may take a few minutes/i)).toBeTruthy();
    expect(refresh).toHaveBeenCalledWith({});
    expect(screen.getByText("12,345")).toBeTruthy();
  });

  it("allows a retry when the active build reaches its expiry deadline", async () => {
    vi.useFakeTimers();
    let page: ReturnType<typeof render> | undefined;
    try {
      query.mockResolvedValue({
        ...summary,
        refreshInProgress: true,
        refreshExpiresAt: Date.now() + 30_000,
      });
      await act(async () => {
        page = render(<DownloadsPage />);
      });
      expect(
        screen.getByRole<HTMLButtonElement>("button", { name: "Refresh in progress…" }).disabled,
      ).toBe(true);

      await act(() => vi.advanceTimersByTimeAsync(30_000));
      expect(screen.queryByText(/background processing may take a few minutes/i)).toBeNull();
      const retry = screen.getByRole<HTMLButtonElement>("button", { name: "Refresh summary" });
      expect(retry.disabled).toBe(false);
      await act(async () => {
        fireEvent.click(retry);
      });
      expect(refresh).toHaveBeenCalledOnce();
    } finally {
      page?.unmount();
      vi.useRealTimers();
    }
  });

  it("does not invent a queued refresh during the server cooldown", async () => {
    refresh.mockResolvedValue({ ...summary, refreshInProgress: false });
    render(<DownloadsPage />);
    await screen.findByText("12,345");
    fireEvent.click(screen.getByRole("button", { name: /refresh summary/i }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(screen.queryByText(/background processing may take a few minutes/i)).toBeNull();
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Refresh summary" }).disabled,
    ).toBe(false);
  });

  it("warns that paused counting can leave gaps", async () => {
    query.mockResolvedValue({ ...summary, countingPaused: true });
    render(<DownloadsPage />);
    expect(await screen.findByText(/download counting is paused/i)).toBeTruthy();
  });
});
