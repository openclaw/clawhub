/* @vitest-environment jsdom */
import { fireEvent, render, screen } from "@testing-library/react";
import type { PropsWithChildren } from "react";
import { describe, expect, it, vi } from "vitest";
import type { ReportedSkillEntry } from "./managementShared";
import { ReportsPage } from "./ReportsPage";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, "aria-label": label }: PropsWithChildren<{ "aria-label"?: string }>) => (
    <a href="/management" aria-label={label}>
      {children}
    </a>
  ),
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

  it("names actions by owner and slug even when display names match", () => {
    function withOwner(handle: string, slug: string): ReportedSkillEntry {
      const ownerId = handle as ReportedSkillEntry["skill"]["ownerUserId"];
      return {
        ...reportedSkill,
        owner: { _id: ownerId, _creationTime: 1, handle },
        skill: {
          ...reportedSkill.skill,
          _id: slug as ReportedSkillEntry["skill"]["_id"],
          ownerUserId: ownerId,
          slug,
        },
      };
    }
    const first = withOwner("alice", "example-skill");
    const second = withOwner("bob", "example-tool");
    const props = {
      reportCountLabel: "No matching reports.",
      search: "",
      summary: "Showing 2 of 2",
      onChangeSearch: vi.fn(),
      onHardDeleteSkill: vi.fn(),
      onToggleSkillHidden: vi.fn(),
    };
    const { rerender } = render(<ReportsPage {...props} admin items={[first, second]} />);

    expect(screen.getAllByRole("link", { name: "Example Skill" })).toHaveLength(2);
    for (const target of ["alice/example-skill", "bob/example-tool"]) {
      expect(screen.getByRole("link", { name: `Manage ${target}` }).textContent).toBe("Manage");
      expect(screen.getByRole("button", { name: `Hide ${target}` }).textContent).toBe("Hide");
      expect(screen.getByRole("button", { name: `Hard delete ${target}` }).textContent).toBe(
        "Hard delete",
      );
      expect(screen.getByText(target).parentElement?.textContent).toBe(`${target} · v— · 1 report`);
    }

    const hide = screen.getByRole("button", { name: "Hide alice/example-skill" });
    const hardDelete = screen.getByRole("button", { name: "Hard delete bob/example-tool" });
    fireEvent.click(hide);
    fireEvent.click(hardDelete);
    expect(props.onHardDeleteSkill).toHaveBeenCalledExactlyOnceWith(second.skill, hardDelete);

    const hidden = { ...second, skill: { ...second.skill, softDeletedAt: 2 } };
    rerender(<ReportsPage {...props} admin={false} items={[first, hidden]} />);
    const restore = screen.getByRole("button", { name: "Restore bob/example-tool" });
    expect(restore.textContent).toBe("Restore");
    fireEvent.click(restore);
    expect(props.onToggleSkillHidden.mock.calls).toEqual([
      [first.skill, hide],
      [hidden.skill, restore],
    ]);
    expect(screen.queryByRole("button", { name: /^Hard delete/ })).toBeNull();
  });
});
