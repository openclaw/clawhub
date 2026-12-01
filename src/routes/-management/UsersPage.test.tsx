import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ManagementUserSummary } from "./managementShared";
import { UsersPage } from "./UsersPage";

describe("UsersPage role controls", () => {
  it("names each combobox for its account without replacing the selected role", () => {
    const alice: ManagementUserSummary = {
      _id: "alice" as ManagementUserSummary["_id"],
      _creationTime: 1,
      handle: "alice",
      role: "user",
    };
    const bob: ManagementUserSummary = {
      _id: "bob" as ManagementUserSummary["_id"],
      _creationTime: 2,
      handle: "bob",
      role: "user",
    };
    const casey: ManagementUserSummary = {
      _id: "casey" as ManagementUserSummary["_id"],
      _creationTime: 3,
      name: "Casey",
      role: "moderator",
    };
    const retiredAccounts: ManagementUserSummary[] = ["retired-1", "retired-2"].map((id) => ({
      _id: id as ManagementUserSummary["_id"],
      _creationTime: 4,
      deactivatedAt: 5,
    }));

    render(
      <UsersPage
        currentUserId={null}
        filteredUsers={[alice, bob, casey, ...retiredAccounts]}
        search=""
        summary="5 users"
        userEmptyLabel="No users found"
        onBanUser={vi.fn()}
        onChangeSearch={vi.fn()}
        onSetRole={vi.fn()}
        onUnbanUser={vi.fn()}
      />,
    );

    expect(screen.getByRole("combobox", { name: "Role for @alice" }).textContent).toBe("User");
    expect(screen.getByRole("combobox", { name: "Role for @bob" }).textContent).toBe("User");
    expect(
      screen.getByRole("combobox", { name: "Role for @Casey (account casey)" }).textContent,
    ).toBe("Moderator");
    for (const user of retiredAccounts) {
      expect(
        screen.getByRole("combobox", { name: `Role for @user (account ${user._id})` }).textContent,
      ).toBe("User");
    }
  });
});
