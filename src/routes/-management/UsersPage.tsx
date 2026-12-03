import { useId, useRef, useState } from "react";
import type { Id } from "../../../convex/_generated/dataModel";
import { Button } from "../../components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { formatTimestamp, type ManagementUserListResult } from "./managementShared";

type ManagementRole = "admin" | "moderator" | "user";
type RoleChangeStatus = "saving" | "failed";

export function UsersPage({
  currentUserId,
  filteredUsers,
  search,
  summary,
  userEmptyLabel,
  onBanUser,
  onChangeSearch,
  onSetRole,
  onUnbanUser,
}: {
  currentUserId: Id<"users"> | null;
  filteredUsers: ManagementUserListResult["items"];
  search: string;
  summary: string;
  userEmptyLabel: string;
  onBanUser: (userId: Id<"users">, label: string) => void;
  onChangeSearch: (value: string) => void;
  onSetRole: (userId: Id<"users">, role: ManagementRole) => Promise<unknown>;
  onUnbanUser: (userId: Id<"users">, label: string) => void;
}) {
  const roleStatusPrefix = useId();
  const [roleChanges, setRoleChanges] = useState(() => new Map<Id<"users">, RoleChangeStatus>());
  // Keep the lock above the rows so filtering out a pending user cannot unlock them.
  const pendingRoleChanges = useRef(new Set<Id<"users">>());

  async function changeRole(
    userId: Id<"users">,
    currentRole: ManagementRole,
    role: ManagementRole,
  ) {
    if (currentRole === role || pendingRoleChanges.current.has(userId)) return;

    pendingRoleChanges.current.add(userId);
    setRoleChanges((changes) => new Map(changes).set(userId, "saving"));
    try {
      await onSetRole(userId, role);
      setRoleChanges((changes) => {
        const next = new Map(changes);
        next.delete(userId);
        return next;
      });
    } catch {
      setRoleChanges((changes) => new Map(changes).set(userId, "failed"));
    } finally {
      pendingRoleChanges.current.delete(userId);
    }
  }

  return (
    <div className="management-view">
      <h2 className="section-title text-[1.2rem] m-0">Users</h2>
      <p className="section-subtitle m-0 mt-1">
        Staff and member accounts. Search by handle, change a role, or ban an account.
      </p>
      <div className="management-controls">
        <div className="management-control management-search">
          <span className="mono">Filter</span>
          <input
            type="search"
            placeholder="Search users"
            value={search}
            onChange={(event) => onChangeSearch(event.target.value)}
          />
        </div>
        <div className="management-count">{summary}</div>
      </div>
      <div className="management-list">
        {filteredUsers.length === 0 ? (
          <div className="management-empty">{userEmptyLabel}</div>
        ) : (
          filteredUsers.map((user) => {
            const removed = Boolean(user.deletedAt || user.deactivatedAt);
            const removedAt = user.deactivatedAt ?? user.deletedAt ?? user._creationTime;
            const label = `@${user.handle ?? user.name ?? "user"}`;
            // Scrubbed accounts can share the same visible fallback label.
            const accountTarget = user.handle ? label : `${label} (account ${user._id})`;
            const role = user.role ?? "user";
            const roleChange = roleChanges.get(user._id);
            const roleStatusId = `${roleStatusPrefix}-role-${user._id}`;
            return (
              <div
                key={user._id}
                className={removed ? "management-item is-removed" : "management-item"}
              >
                <div className="management-item-main">
                  <span className="mono">{label}</span>
                  <div className="management-item-meta">
                    {removed
                      ? user.banReason && user.deletedAt
                        ? `Banned ${formatTimestamp(user.deletedAt)} · ${user.banReason}`
                        : `Deleted ${formatTimestamp(removedAt)}`
                      : `${user.role ?? "user"} · joined ${formatTimestamp(user._creationTime)}`}
                  </div>
                  {roleChange === "saving" ? (
                    <div id={roleStatusId} className="management-item-meta" role="status">
                      Saving role…
                    </div>
                  ) : roleChange === "failed" ? (
                    <div id={roleStatusId} className="text-sm text-status-error-fg" role="alert">
                      Could not change role. Choose a role to try again.
                    </div>
                  ) : null}
                </div>
                <div className="management-actions">
                  <UserRoleSelect
                    role={role}
                    label={`Role for ${accountTarget}`}
                    describedBy={roleChange ? roleStatusId : undefined}
                    saving={roleChange === "saving"}
                    onChange={(next) => void changeRole(user._id, role, next)}
                  />
                  <Button
                    type="button"
                    variant="destructive"
                    aria-label={`Ban user ${accountTarget}`}
                    disabled={user._id === currentUserId}
                    onClick={() => {
                      if (user._id === currentUserId) return;
                      onBanUser(user._id, label);
                    }}
                  >
                    Ban user
                  </Button>
                  {user.deletedAt && !user.deactivatedAt ? (
                    <Button
                      type="button"
                      aria-label={`Unban user ${accountTarget}`}
                      onClick={() => onUnbanUser(user._id, label)}
                    >
                      Unban user
                    </Button>
                  ) : null}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

function UserRoleSelect({
  role,
  label,
  describedBy,
  saving,
  onChange,
}: {
  role: ManagementRole;
  label: string;
  describedBy?: string;
  saving: boolean;
  onChange: (role: ManagementRole) => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <Select
      value={role}
      open={open && !saving}
      onOpenChange={(nextOpen) => setOpen(nextOpen && !saving)}
      onValueChange={(value) => {
        if (!saving && (value === "admin" || value === "moderator" || value === "user")) {
          onChange(value);
        }
      }}
    >
      {/* Native disabled prevents Radix from returning keyboard focus to the trigger. */}
      <SelectTrigger
        size="sm"
        className="w-[130px] aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
        aria-label={label}
        aria-describedby={describedBy}
        aria-disabled={saving || undefined}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="user">User</SelectItem>
        <SelectItem value="moderator">Moderator</SelectItem>
        <SelectItem value="admin">Admin</SelectItem>
      </SelectContent>
    </Select>
  );
}
