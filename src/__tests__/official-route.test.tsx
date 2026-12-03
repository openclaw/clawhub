/* @vitest-environment jsdom */

import { fireEvent, render, screen } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import type { ComponentType } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { loaderDataMock, navigateMock, publisherListItemMock, queryMock, searchMock } = vi.hoisted(
  () => ({
    loaderDataMock: vi.fn(),
    navigateMock: vi.fn(),
    publisherListItemMock: vi.fn(),
    queryMock: vi.fn(),
    searchMock: vi.fn(),
  }),
);

vi.mock("../convex/client", () => ({
  convexHttp: { query: (...args: unknown[]) => queryMock(...args) },
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute:
    () =>
    (config: {
      component?: unknown;
      head?: unknown;
      loader?: unknown;
      loaderDeps?: unknown;
      validateSearch?: unknown;
    }) => ({
      __config: config,
      useLoaderData: () => loaderDataMock(),
      useNavigate: () => navigateMock,
      useSearch: () => searchMock(),
    }),
}));

vi.mock("../components/PublisherListItem", () => ({
  PublisherListItem: (props: {
    publisher: { _id: string };
    showOfficialBadge?: boolean;
    showPublishedRail?: boolean;
  }) => {
    publisherListItemMock(props);
    return <div>{props.publisher._id}</div>;
  },
}));

vi.mock("../lib/site", () => ({
  SITE_NAME: "ClawHub",
  getClawHubSiteUrl: () => "https://clawhub.ai",
}));

async function loadRoute() {
  return (await import("../routes/official/index")).Route as unknown as {
    __config: {
      component?: ComponentType;
      head?: () => {
        links?: Array<{ rel: string; href: string }>;
        meta?: Array<Record<string, string>>;
      };
      loader?: () => Promise<unknown>;
      validateSearch?: (search: Record<string, unknown>) => Record<string, unknown>;
    };
  };
}

describe("official route", () => {
  beforeEach(() => {
    vi.resetModules();
    loaderDataMock.mockReset();
    loaderDataMock.mockReturnValue([]);
    navigateMock.mockReset();
    publisherListItemMock.mockReset();
    queryMock.mockReset();
    queryMock.mockResolvedValue([]);
    searchMock.mockReset();
    searchMock.mockReturnValue({});
  });

  it("loads the organization directory without a page limit or catalog previews", async () => {
    queryMock.mockResolvedValueOnce({ catalogDiscovery: { officialOrganizationDirectory: true } });
    const route = await loadRoute();
    expect(await route.__config.loader?.()).toEqual([]);
    const [[capabilities], [ref, args]] = queryMock.mock.calls;
    expect(getFunctionName(capabilities)).toBe("rolloutCapabilities:getPublicCapabilities");
    expect(getFunctionName(ref)).toBe("publishers:listOfficialOrganizations");
    expect(args).toEqual({});
  });

  it("loads all available legacy official pages during a frontend-first rollout", async () => {
    const a = { _id: "a", handle: "first", stats: { skills: 1, packages: 0, downloads: 3 } };
    const b = { ...a, _id: "b", handle: "last" };
    queryMock
      .mockResolvedValueOnce({ catalogDiscovery: { apiVersion: 1 } })
      .mockResolvedValueOnce({
        page: [{ ...a, publishedItems: ["unused preview"] }],
        continueCursor: "50",
        isDone: false,
      })
      .mockResolvedValueOnce({ page: [b], continueCursor: "", isDone: true });
    const route = await loadRoute();
    const rows = await route.__config.loader?.();
    expect(rows).toEqual([expect.objectContaining(a), expect.objectContaining(b)]);
    expect(rows).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ publishedItems: expect.anything() })]),
    );
    expect(
      queryMock.mock.calls.slice(1).map(([ref, args]) => [getFunctionName(ref), args]),
    ).toEqual(
      [null, "50"].map((cursor) => [
        "publishers:listPublicPage",
        { kind: "org", official: true, paginationOpts: { cursor, numItems: 50 } },
      ]),
    );
  });

  it("does not mask errors on a backend that supports the full directory", async () => {
    queryMock
      .mockResolvedValueOnce({ catalogDiscovery: { officialOrganizationDirectory: true } })
      .mockRejectedValueOnce(new Error("backend unavailable"));
    const route = await loadRoute();
    await expect(route.__config.loader?.()).rejects.toThrow("backend unavailable");
    expect(queryMock).toHaveBeenCalledTimes(2);
  });

  it("accepts URL search without exposing kind or official controls", async () => {
    const route = await loadRoute();
    expect(
      route.__config.validateSearch?.({ q: " openclaw ", kind: "user", official: false }),
    ).toEqual({ q: "openclaw" });
  });

  it("renders the official header and list-only empty state", async () => {
    const route = await loadRoute();
    const Component = route.__config.component as ComponentType;

    render(<Component />);

    expect(screen.getByRole("heading", { name: "Official" })).toBeTruthy();
    expect(
      screen.getByText("The organizations behind the top skills and plugins on ClawHub"),
    ).toBeTruthy();
    expect(screen.getByText("No official organizations found")).toBeTruthy();
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.queryByRole("button", { name: "Grid" })).toBeNull();
    expect(screen.queryByText("Popular publishers")).toBeNull();
  });

  it("renders official organizations without redundant headers or badges", async () => {
    loaderDataMock.mockReturnValue([{ _id: "publishers:openclaw" }]);
    const route = await loadRoute();
    const Component = route.__config.component as ComponentType;

    render(<Component />);

    expect(screen.queryByText("Organization", { exact: true })).toBeNull();
    expect(screen.queryByText("Activity", { exact: true })).toBeNull();
    expect(screen.getByText("publishers:openclaw")).toBeTruthy();
    expect(publisherListItemMock).toHaveBeenCalledWith(
      expect.objectContaining({
        showOfficialBadge: false,
        showPublishedRail: false,
      }),
    );
  });

  it("clears official organization search from the search field", async () => {
    searchMock.mockReturnValue({ q: "ope" });
    const route = await loadRoute();
    const Component = route.__config.component as ComponentType;

    render(<Component />);

    fireEvent.click(screen.getByRole("button", { name: "Close search" }));

    expect(navigateMock).toHaveBeenCalled();
    const lastCall = navigateMock.mock.calls.at(-1)?.[0] as {
      search: (prev: Record<string, unknown>) => Record<string, unknown>;
      replace?: boolean;
    };
    expect(lastCall.search({ q: "ope" })).toEqual({ q: undefined });
    expect(lastCall.replace).toBe(true);
  });

  it("sets official-specific sharing metadata", async () => {
    const route = await loadRoute();
    const head = route.__config.head?.();

    expect(head?.links).toContainEqual({ rel: "canonical", href: "https://clawhub.ai/official" });
    expect(head?.meta).toContainEqual({ property: "og:title", content: "Official · ClawHub" });
    expect(head?.meta).toContainEqual({
      property: "og:description",
      content: "The organizations behind the top skills and plugins on ClawHub.",
    });
  });
});
