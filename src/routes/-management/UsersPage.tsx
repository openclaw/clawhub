import { useEffect, useId, useRef, useState } from "react";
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
  resultsPending,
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
  resultsPending: boolean;
  search: string;
  summary: string;
  userEmptyLabel: string | null;
  onBanUser: (userId: Id<"users">, label: string, opener: HTMLButtonElement) => void;
  onChangeSearch: (value: string) => void;
  onSetRole: (userId: Id<"users">, role: ManagementRole) => Promise<unknown>;
  onUnbanUser: (userId: Id<"users">, label: string, opener: HTMLButtonElement) => void;
}) {
  const filterId = useId();
  const filterHintId = `${filterId}-hint`;
  const resultsStatusRef = useRef<HTMLSpanElement>(null);
  const roleStatusPrefix = useId();
  const [roleChanges, setRoleChanges] = useState(() => new Map<Id<"users">, RoleChangeStatus>());
  // Keep the lock above the rows so filtering out a pending user cannot unlock them.
  const pendingRoleChanges = useRef(new Set<Id<"users">>());

  useEffect(() => {
    const status = resultsStatusRef.current;
    if (!status) return undefined;
    status.textContent = "";
    if (resultsPending) return undefined;

    // Give assistive technology time to register the empty region, including on cached entry.
    const timer = setTimeout(() => {
      status.textContent = summary;
    }, 100);
    return () => clearTimeout(timer);
  }, [resultsPending, summary]);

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
      <p className="section-subtitle m-0 mt-1" id={filterHintId}>
        Search recent staff and member accounts by handle, or enter an exact handle for older
        accounts.
      </p>
      <div className="management-controls">
        <div className="management-control management-search">
          <label className="mono" htmlFor={filterId}>
            Filter users
          </label>
          <input
            id={filterId}
            aria-describedby={filterHintId}
            type="search"
            placeholder="Search users"
            value={search}
            onChange={(event) => onChangeSearch(event.target.value)}
          />
        </div>
        <div className="management-count">
          <span aria-hidden={!resultsPending}>{summary}</span>
          <span ref={resultsStatusRef} className="sr-only" role="status" aria-atomic="true" />
        </div>
      </div>
      <div className="management-list">
        {filteredUsers.length === 0 ? (
          userEmptyLabel ? (
            <div className="management-empty">{userEmptyLabel}</div>
          ) : null
        ) : (
          filteredUsers.map((user) => {
            const removed = Boolean(user.deletedAt || user.deactivatedAt);
            const removedAt = user.deactivatedAt ?? user.deletedAt ?? user._creationTime;
            const removalLabel = user.deactivatedAt ? "Deleted" : "Removed";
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
                  <span className="mono break-all">{accountTarget}</span>
                  <div className="management-item-meta">
                    {removed
                      ? user.banReason && user.deletedAt
                        ? `Banned ${formatTimestamp(user.deletedAt)} · ${user.banReason}`
                        : `${removalLabel} ${formatTimestamp(removedAt)}`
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
                    onClick={(event) => {
                      if (user._id === currentUserId) return;
                      onBanUser(user._id, accountTarget, event.currentTarget);
                    }}
                  >
                    Ban user
                  </Button>
                  {user.deletedAt && !user.deactivatedAt ? (
                    <Button
                      type="button"
                      aria-label={`Unban user ${accountTarget}`}
                      onClick={(event) => onUnbanUser(user._id, accountTarget, event.currentTarget)}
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
