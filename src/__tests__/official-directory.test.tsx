import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { Route } from "../routes/official/index";

const { queryMock } = vi.hoisted(() => ({ queryMock: vi.fn() }));
vi.mock("../convex/client", () => ({ convexHttp: { query: queryMock } }));

it("shows every organization on initial load and filters the loaded directory by URL search", async () => {
  const organizations = Array.from({ length: 60 }, (_, index) => ({
    _id: `org-${index}`,
    kind: "org",
    handle: `org-${index}`,
    displayName: `Organization ${index}`,
    bio: index === 59 ? "Robotics" : undefined,
    stats: { skills: 1, packages: 0, downloads: 0 },
  }));
  queryMock.mockResolvedValueOnce({ catalogDiscovery: { officialOrganizationDirectory: true } });
  queryMock.mockImplementation((_ref, args) => {
    // The previous generic directory contract returns just the requested page.
    if (args.paginationOpts) {
      return {
        page: organizations.slice(0, args.paginationOpts.numItems),
        continueCursor: "next",
        isDone: false,
      };
    }
    return organizations;
  });
  vi.stubGlobal("scrollTo", vi.fn());
  const root = createRootRoute();
  const route = Route.update({
    id: "/official",
    path: "/official",
    getParentRoute: () => root,
  } as never);
  const router = createRouter({
    routeTree: root.addChildren([route]),
    history: createMemoryHistory({ initialEntries: ["/official"] }),
  });
  render(<RouterProvider router={router} />);

  await screen.findByRole("heading", { name: "Official" });
  expect(screen.getAllByRole("link", { name: /^Publisher:/ })).toHaveLength(60);
  expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();

  await act(async () => router.navigate({ to: "/official", search: { q: "ROBOTICS" } }));
  expect(screen.getAllByRole("link", { name: /^Publisher:/ })).toHaveLength(1);
  expect(screen.getByRole("link", { name: "Publisher: Organization 59" })).toBeTruthy();
  expect(screen.getByRole("searchbox", { name: "official organization search" })).toBeTruthy();

  await act(async () => router.navigate({ to: "/official", search: {} }));
  expect(screen.getAllByRole("link", { name: /^Publisher:/ })).toHaveLength(60);
  expect(queryMock).toHaveBeenCalledTimes(2);
});
