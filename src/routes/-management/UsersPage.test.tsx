import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ManagementUserSummary } from "./managementShared";
import { UsersPage } from "./UsersPage";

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

function userPageProps() {
  return {
    currentUserId: null,
    filteredUsers: [alice, bob],
    resultsPending: false,
    search: "",
    summary: "2 users",
    userEmptyLabel: "No users found",
    onBanUser: vi.fn(),
    onChangeSearch: vi.fn(),
    onSetRole: vi.fn().mockResolvedValue(undefined),
    onUnbanUser: vi.fn(),
  };
}

async function chooseRole(trigger: HTMLElement, name: string) {
  trigger.focus();
  fireEvent.keyDown(trigger, { key: "Enter" });
  fireEvent.keyDown(await screen.findByRole("option", { name }), { key: "Enter" });
  await waitFor(() => expect(document.activeElement).toBe(trigger));
}

it("mounts the status empty even when the first result count is already available", () => {
  vi.useFakeTimers();
  try {
    render(<UsersPage {...userPageProps()} />);
    const status = screen.getByRole("status");
    expect(status.textContent).toBe("");
    expect(screen.getByText("2 users")).toBeTruthy();
    act(() => {
      vi.runOnlyPendingTimers();
    });
    expect(screen.getByRole("status")).toBe(status);
    expect(status.textContent).toBe("2 users");
  } finally {
    vi.useRealTimers();
  }
});

describe("UsersPage ban actions", () => {
  it("identifies handleless accounts in the row and in ban and unban confirmations", () => {
    const props = userPageProps();
    const accounts = [alice, bob].map((user) => ({ ...user, handle: undefined, deletedAt: 4 }));
    render(<UsersPage {...props} filteredUsers={accounts} />);

    for (const user of accounts) {
      const target = `@user (account ${user._id})`;
      const ban = screen.getByRole("button", { name: `Ban user ${target}` });
      const unban = screen.getByRole("button", { name: `Unban user ${target}` });
      fireEvent.click(ban);
      expect(props.onBanUser).toHaveBeenLastCalledWith(user._id, target, ban);
      fireEvent.click(unban);
      expect(props.onUnbanUser).toHaveBeenLastCalledWith(user._id, target, unban);
      expect(screen.getByText(target)).toBeTruthy();
    }
  });

  it("includes the affected account in each button name without changing the visible labels", () => {
    const bannedAccounts: ManagementUserSummary[] = ["banned-1", "banned-2"].map((id) => ({
      _id: id as ManagementUserSummary["_id"],
      _creationTime: 3,
      deletedAt: 4,
    }));
    render(
      <UsersPage
        {...userPageProps()}
        filteredUsers={[alice, { ...bob, deletedAt: 4 }, ...bannedAccounts]}
        summary="4 users"
      />,
    );

    const bannedTargets = ["@bob", ...bannedAccounts.map((user) => `@user (account ${user._id})`)];
    for (const target of ["@alice", ...bannedTargets]) {
      expect(screen.getByRole("button", { name: `Ban user ${target}` }).textContent).toBe(
        "Ban user",
      );
    }
    for (const target of bannedTargets) {
      expect(screen.getByRole("button", { name: `Unban user ${target}` }).textContent).toBe(
        "Unban user",
      );
    }
    expect(screen.queryByRole("button", { name: "Unban user @alice" })).toBeNull();
  });
});

describe("UsersPage role controls", () => {
  const originalScrollIntoView = Object.getOwnPropertyDescriptor(
    Element.prototype,
    "scrollIntoView",
  );

  beforeEach(() => {
    Object.defineProperty(Element.prototype, "scrollIntoView", {
      configurable: true,
      value: vi.fn(),
    });
  });

  afterEach(() => {
    if (originalScrollIntoView) {
      Object.defineProperty(Element.prototype, "scrollIntoView", originalScrollIntoView);
    } else {
      Reflect.deleteProperty(Element.prototype, "scrollIntoView");
    }
  });

  it("names each combobox for its account without replacing the selected role", () => {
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
        {...userPageProps()}
        filteredUsers={[alice, bob, casey, ...retiredAccounts]}
        summary="5 users"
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

  it("keeps the confirmed role and keyboard focus after a rejection and lets the admin retry", async () => {
    const props = userPageProps();
    let rejectChange: (reason: Error) => void = () => undefined;
    props.onSetRole.mockReturnValueOnce(
      new Promise((_, reject) => {
        rejectChange = reject;
      }),
    );
    const { rerender } = render(<UsersPage {...props} />);
    const trigger = screen.getByRole("combobox", { name: "Role for @alice" });
    const other = screen.getByRole("combobox", { name: "Role for @bob" });

    await chooseRole(trigger, "Moderator");
    expect(props.onSetRole).toHaveBeenCalledExactlyOnceWith(alice._id, "moderator");
    expect(trigger.getAttribute("aria-disabled")).toBe("true");
    const saving = screen.getByText("Saving role…");
    expect(saving.getAttribute("role")).toBe("status");
    expect(trigger.getAttribute("aria-describedby")).toBe(saving.id);
    expect(trigger.textContent).toBe("User");
    expect(other.hasAttribute("aria-disabled")).toBe(false);

    await act(async () => rejectChange(new Error("private server detail")));
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toBe("Could not change role. Choose a role to try again.");
    expect(trigger.getAttribute("aria-describedby")).toBe(alert.id);
    expect(other.hasAttribute("aria-describedby")).toBe(false);
    expect(trigger.hasAttribute("aria-disabled")).toBe(false);
    expect(document.activeElement).toBe(trigger);
    expect(trigger.textContent).toBe("User");

    await chooseRole(trigger, "Moderator");
    expect(props.onSetRole).toHaveBeenNthCalledWith(2, alice._id, "moderator");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(trigger.textContent).toBe("User");
    rerender(<UsersPage {...props} filteredUsers={[{ ...alice, role: "moderator" }, bob]} />);
    expect(trigger.textContent).toBe("Moderator");
    expect(other.textContent).toBe("User");
  });

  it("blocks repeated attempts for a pending account even if it is filtered out and back", async () => {
    const props = userPageProps();
    let finishChange: () => void = () => undefined;
    props.onSetRole.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finishChange = resolve;
      }),
    );
    const { rerender } = render(<UsersPage {...props} />);

    await chooseRole(screen.getByRole("combobox", { name: "Role for @alice" }), "Moderator");
    rerender(<UsersPage {...props} filteredUsers={[bob]} />);
    expect(screen.queryByRole("combobox", { name: "Role for @alice" })).toBeNull();
    rerender(<UsersPage {...props} />);
    const trigger = screen.getByRole("combobox", { name: "Role for @alice" });
    trigger.focus();
    fireEvent.keyDown(trigger, { key: "Enter" });
    fireEvent.keyDown(trigger, { key: "a" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(props.onSetRole).toHaveBeenCalledExactlyOnceWith(alice._id, "moderator");
    expect(document.activeElement).toBe(trigger);

    const other = screen.getByRole("combobox", { name: "Role for @bob" });
    await chooseRole(other, "Admin");
    expect(props.onSetRole).toHaveBeenNthCalledWith(2, bob._id, "admin");
    expect(trigger.getAttribute("aria-disabled")).toBe("true");
    await act(async () => finishChange());
    expect(trigger.hasAttribute("aria-disabled")).toBe(false);
    expect(screen.queryByText("Saving role…")).toBeNull();
    expect(document.activeElement).toBe(other);
  });
});
