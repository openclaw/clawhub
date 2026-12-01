import { Link } from "@tanstack/react-router";
import type { Doc, Id } from "../../../convex/_generated/dataModel";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import {
  getSkillBadges,
  isSkillDeprecated,
  isSkillHighlighted,
  isSkillOfficial,
} from "../../lib/badges";
import {
  formatAuditActionLabel,
  formatAuditMetadataSummary,
  formatManagementUserLabel,
  formatTimestamp,
  resolveOwnerParam,
  SKILL_AUDIT_LOG_LIMIT,
  type ManagementOwnerOption,
  type ManagementUserListResult,
  type SkillBySlugResult,
} from "./managementShared";

export function SkillsPage({
  admin,
  currentUserId,
  ownerOptions,
  ownerSearch,
  ownerSummary,
  ownerUsers,
  selectedDuplicate,
  selectedOwner,
  selectedSkill,
  selectedSlug,
  skillSearch,
  staff,
  onBanUser,
  onChangeOwner,
  onChangeOwnerSearch,
  onChangeSelectedDuplicate,
  onChangeSelectedOwner,
  onChangeSkillSearch,
  onHardDeleteSkill,
  onManageSkill,
  onSetBatch,
  onSetDeprecatedBadge,
  onSetDuplicate,
  onSetOfficialBadge,
  onToggleSkillHidden,
}: {
  admin: boolean;
  currentUserId: Id<"users"> | null;
  ownerOptions: ManagementOwnerOption[];
  ownerSearch: string;
  ownerSummary: string;
  ownerUsers: ManagementUserListResult["items"];
  selectedDuplicate: string;
  selectedOwner: Id<"users"> | "";
  selectedSkill: SkillBySlugResult | undefined;
  selectedSlug: string | undefined;
  skillSearch: string;
  staff: boolean;
  onBanUser: (userId: Id<"users">, label: string) => void;
  onChangeOwner: (skillId: Id<"skills">, ownerUserId: Id<"users">) => void;
  onChangeOwnerSearch: (value: string) => void;
  onChangeSelectedDuplicate: (value: string) => void;
  onChangeSelectedOwner: (value: Id<"users"> | "") => void;
  onChangeSkillSearch: (value: string) => void;
  onHardDeleteSkill: (skill: Doc<"skills">) => void;
  onManageSkill: () => void;
  onSetBatch: (skillId: Id<"skills">, batch: "highlighted" | undefined) => void;
  onSetDeprecatedBadge: (skillId: Id<"skills">, deprecated: boolean) => void;
  onSetDuplicate: (skillId: Id<"skills">, canonicalSlug: string | undefined) => void;
  onSetOfficialBadge: (skillId: Id<"skills">, official: boolean) => void;
  onToggleSkillHidden: (skill: Doc<"skills">) => void;
}) {
  return (
    <div className="management-view">
      <h2 className="section-title text-[1.2rem] m-0">Skill tools</h2>
      <p className="section-subtitle m-0 mt-1">
        Look up a skill by slug to manage it and view its audit history.
      </p>
      <form
        className="management-controls"
        onSubmit={(event) => {
          event.preventDefault();
          if (skillSearch.trim()) onManageSkill();
        }}
      >
        <label className="management-control management-search">
          <span className="mono">Skill</span>
          <input
            type="search"
            placeholder="skill-slug"
            value={skillSearch}
            onChange={(event) => onChangeSkillSearch(event.target.value)}
          />
        </label>
        <Button type="submit" disabled={!skillSearch.trim()}>
          Manage
        </Button>
      </form>
      {selectedSlug ? (
        <div className="section-subtitle mt-2">
          Managing "{selectedSlug}" ·{" "}
          <Link
            to="/management"
            search={{
              view: "skills",
              skill: undefined,
              plugin: undefined,
            }}
          >
            Clear selection
          </Link>
        </div>
      ) : null}
      <div className="management-list">
        {!selectedSlug ? (
          <div className="management-empty">
            Enter a skill slug above, or use the Manage button on a skill in another view.
          </div>
        ) : selectedSkill === undefined ? (
          <div className="management-empty">Loading skill…</div>
        ) : !selectedSkill?.skill ? (
          <div className="management-empty">No skill found for "{selectedSlug}".</div>
        ) : (
          (() => {
            const { skill, latestVersion, owner, canonical, forkOf, auditLogs } = selectedSkill;
            const canonicalSlug = selectedDuplicate.trim();
            const hasDuplicate = Boolean(
              skill.canonicalSkillId || skill.forkOf?.kind === "duplicate",
            );
            const currentDuplicateSlug =
              canonical?.skill.slug ??
              (forkOf?.kind === "duplicate" ? forkOf.skill.slug : undefined);
            const ownerParam = resolveOwnerParam(
              owner?.handle ?? null,
              owner?._id ?? skill.ownerUserId,
            );
            const moderationStatus =
              skill.moderationStatus ?? (skill.softDeletedAt ? "hidden" : "active");
            const isHighlighted = isSkillHighlighted(skill);
            const isOfficial = isSkillOfficial(skill);
            const isDeprecated = isSkillDeprecated(skill);
            const badges = getSkillBadges(skill);
            const ownerUserId = skill.ownerUserId ?? null;
            const ownerHandle = owner?.handle ?? owner?.displayName ?? "user";
            const ownerRecord = ownerUsers.find((user) => user._id === ownerUserId);
            const isOwnerAdmin = ownerRecord?.role === "admin";
            const canBanOwner =
              staff && ownerUserId && ownerUserId !== currentUserId && (admin || !isOwnerAdmin);

            return (
              <div key={skill._id} className="management-item management-item-detail">
                <div className="management-item-main">
                  <Link to="/$owner/skills/$slug" params={{ owner: ownerParam, slug: skill.slug }}>
                    {skill.displayName}
                  </Link>
                  <div className="section-subtitle m-0">
                    @{owner?.handle ?? owner?.displayName ?? "user"} · v
                    {latestVersion?.version ?? "—"} · updated {formatTimestamp(skill.updatedAt)} ·{" "}
                    {moderationStatus}
                    {badges.length ? ` · ${badges.join(", ").toLowerCase()}` : ""}
                  </div>
                  {skill.moderationFlags?.length ? (
                    <div className="management-tags">
                      {skill.moderationFlags.map((flag: string) => (
                        <Badge key={flag}>{flag}</Badge>
                      ))}
                    </div>
                  ) : null}
                  <div className="management-sublist">
                    <div className="section-subtitle m-0">Recent audit activity</div>
                    <section className="management-override-panel management-audit-panel">
                      <div className="management-report-item">
                        <span className="management-report-meta">Window</span>
                        <span>Last {SKILL_AUDIT_LOG_LIMIT} entries for this skill.</span>
                      </div>
                      {auditLogs.length === 0 ? (
                        <div className="section-subtitle m-0">No audit activity yet.</div>
                      ) : (
                        <div className="management-audit-list">
                          {auditLogs.map((entry) => {
                            const auditSummary = formatAuditMetadataSummary(
                              entry.action,
                              entry.metadata,
                            );
                            return (
                              <div key={entry._id} className="management-audit-item">
                                <div className="management-report-item">
                                  <span className="management-report-meta">
                                    {formatTimestamp(entry.createdAt)} ·{" "}
                                    {formatManagementUserLabel(entry.actor)}
                                  </span>
                                  <span>
                                    {formatAuditActionLabel(entry.action, entry.metadata)}
                                  </span>
                                </div>
                                {auditSummary ? (
                                  <div className="section-subtitle management-audit-summary">
                                    {auditSummary}
                                  </div>
                                ) : null}
                                {entry.metadata ? (
                                  <details className="management-audit-details">
                                    <summary>metadata</summary>
                                    <pre className="management-audit-json">
                                      {JSON.stringify(entry.metadata, null, 2)}
                                    </pre>
                                  </details>
                                ) : null}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </section>
                  </div>
                  <div className="management-tool-grid">
                    <div className="col-span-full flex flex-wrap items-end gap-3">
                      <p id="management-duplicate-target" className="section-subtitle m-0 w-full">
                        {currentDuplicateSlug
                          ? `Current duplicate target: ${currentDuplicateSlug}`
                          : hasDuplicate
                            ? "Current duplicate target unavailable."
                            : "No duplicate target set."}
                      </p>
                      <label className="management-control management-control-stack flex-1 basis-48">
                        <span className="mono">canonical skill slug</span>
                        <input
                          aria-describedby="management-duplicate-target"
                          className="management-field"
                          value={selectedDuplicate}
                          onChange={(event) => onChangeSelectedDuplicate(event.target.value)}
                          placeholder="canonical-slug"
                        />
                      </label>
                      <Button
                        type="button"
                        disabled={!canonicalSlug}
                        onClick={() => {
                          // The mutation treats an omitted slug as a clear, not a no-op.
                          if (canonicalSlug) onSetDuplicate(skill._id, canonicalSlug);
                        }}
                      >
                        Set duplicate
                      </Button>
                      {hasDuplicate ? (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => onSetDuplicate(skill._id, undefined)}
                        >
                          Clear duplicate
                        </Button>
                      ) : null}
                    </div>
                    {admin ? (
                      <>
                        <label className="management-control management-control-stack">
                          <span className="mono">owner search</span>
                          <input
                            className="management-field"
                            type="search"
                            placeholder="Search users by handle"
                            value={ownerSearch}
                            onChange={(event) => onChangeOwnerSearch(event.target.value)}
                          />
                          <span className="management-count">{ownerSummary}</span>
                        </label>
                        <label className="management-control management-control-stack">
                          <span className="mono">owner</span>
                          <Select
                            value={selectedOwner}
                            onValueChange={(value) => {
                              const option = ownerOptions.find(
                                (ownerOption) => ownerOption.userId === value,
                              );
                              if (option) onChangeSelectedOwner(option.userId);
                            }}
                          >
                            <SelectTrigger className="management-field">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {ownerOptions.map((user) => (
                                <SelectItem key={user.userId} value={user.userId}>
                                  {user.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </label>
                        <div className="management-control management-control-stack">
                          <span className="mono">owner action</span>
                          <Button
                            className="management-action-btn"
                            type="button"
                            onClick={() => {
                              if (!selectedOwner) return;
                              onChangeOwner(skill._id, selectedOwner);
                            }}
                          >
                            Change owner
                          </Button>
                        </div>
                      </>
                    ) : null}
                  </div>
                </div>
                <div className="management-actions management-action-grid">
                  <Button asChild className="management-action-btn">
                    <Link
                      to="/$owner/skills/$slug"
                      params={{ owner: ownerParam, slug: skill.slug }}
                    >
                      View
                    </Link>
                  </Button>
                  <Button
                    className="management-action-btn"
                    type="button"
                    onClick={() => onToggleSkillHidden(skill)}
                  >
                    {skill.softDeletedAt ? "Restore" : "Hide"}
                  </Button>
                  <Button
                    className="management-action-btn"
                    type="button"
                    onClick={() => onSetBatch(skill._id, isHighlighted ? undefined : "highlighted")}
                  >
                    {isHighlighted ? "Unhighlight" : "Highlight"}
                  </Button>
                  {admin ? (
                    <Button
                      className="management-action-btn"
                      type="button"
                      variant="destructive"
                      onClick={() => onHardDeleteSkill(skill)}
                    >
                      Hard delete
                    </Button>
                  ) : null}
                  {staff ? (
                    <Button
                      className="management-action-btn"
                      type="button"
                      variant="destructive"
                      disabled={!canBanOwner}
                      onClick={() => {
                        if (!ownerUserId || ownerUserId === currentUserId) return;
                        onBanUser(ownerUserId, `@${ownerHandle}`);
                      }}
                    >
                      Ban user
                    </Button>
                  ) : null}
                  {admin ? (
                    <>
                      <Button
                        className="management-action-btn"
                        type="button"
                        onClick={() => onSetOfficialBadge(skill._id, !isOfficial)}
                      >
                        {isOfficial ? "Remove official" : "Mark official"}
                      </Button>
                      <Button
                        className="management-action-btn"
                        type="button"
                        onClick={() => onSetDeprecatedBadge(skill._id, !isDeprecated)}
                      >
                        {isDeprecated ? "Remove deprecated" : "Mark deprecated"}
                      </Button>
                    </>
                  ) : null}
                </div>
              </div>
            );
          })()
        )}
      </div>
    </div>
  );
}
