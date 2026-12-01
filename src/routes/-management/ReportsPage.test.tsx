/* @vitest-environment jsdom */
import { fireEvent, render, screen } from "@testing-library/react";
import type { PropsWithChildren } from "react";
import { describe, expect, it, vi } from "vitest";
import type { ReportedSkillEntry } from "./managementShared";
import { ReportsPage } from "./ReportsPage";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: PropsWithChildren) => <a href="/management">{children}</a>,
}));

const reportedSkill: ReportedSkillEntry = {
  skill: {
    _id: "reported-skill" as ReportedSkillEntry["skill"]["_id"],
    _creationTime: 1,
    slug: "example-skill",
    displayName: "Example Skill",
    ownerUserId: "owner" as ReportedSkillEntry["skill"]["ownerUserId"],
    createdAt: 1,
    updatedAt: 1,
    reportCount: 1,
    badges: {},
    tags: {},
    stats: { downloads: 0, stars: 0, versions: 0, comments: 0 },
  },
  latestVersion: null,
  owner: null,
  reports: [],
};

describe("ReportsPage", () => {
  it("labels the search and keeps one live count across matching and empty results", () => {
    const props = {
      admin: false,
      reportCountLabel: "No matching reports.",
      onChangeSearch: vi.fn(),
      onHardDeleteSkill: vi.fn(),
      onToggleSkillHidden: vi.fn(),
    };
    const { rerender } = render(
      <ReportsPage {...props} items={[reportedSkill]} search="example" summary="Showing 1 of 2" />,
    );

    const search = screen.getByRole("searchbox", { name: "Filter" });
    expect(screen.getByLabelText("Filter", { selector: "input" })).toBe(search);
    const status = screen.getByRole("status");
    expect(status.getAttribute("aria-atomic")).toBe("true");
    expect(status.textContent).toBe("Showing 1 of 2");
    expect(screen.getByRole("link", { name: "Example Skill" })).toBeTruthy();

    fireEvent.change(search, { target: { value: "no match" } });
    expect(props.onChangeSearch).toHaveBeenCalledExactlyOnceWith("no match");
    rerender(<ReportsPage {...props} items={[]} search="no match" summary="Showing 0 of 2" />);

    expect(screen.getByRole("status")).toBe(status);
    expect(status.textContent).toBe("Showing 0 of 2");
    expect(screen.getByText("No matching reports.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Example Skill" })).toBeNull();
  });
});
