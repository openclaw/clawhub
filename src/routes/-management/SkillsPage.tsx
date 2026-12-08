import { Link } from "@tanstack/react-router";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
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
  formatMutationError,
  formatTimestamp,
  resolveOwnerParam,
  SKILL_AUDIT_LOG_LIMIT,
  type ManagementOwnerOption,
  type ManagementUserListResult,
  type SkillBySlugResult,
} from "./managementShared";

export function useSkillActionDrafts(
  skillId: Id<"skills"> | null,
  canonicalSlug: string,
  ownerUserId: Id<"users"> | null,
) {
  const [selectedDuplicate, setSelectedDuplicate] = useState(canonicalSlug);
  const [selectedOwner, setSelectedOwner] = useState<Id<"users"> | "">(ownerUserId ?? "");

  // Each draft follows its own persisted value, not the other action's updates.
  useEffect(() => setSelectedDuplicate(canonicalSlug), [canonicalSlug, skillId]);
  useEffect(() => setSelectedOwner(ownerUserId ?? ""), [ownerUserId, skillId]);

  return { selectedDuplicate, setSelectedDuplicate, selectedOwner, setSelectedOwner };
}

type SkillAction = "duplicate" | "owner" | "featured" | "official" | "deprecated";
type ActionFeedback = { type: "success" | "error"; message: string };

function actionFeedbackId(action: SkillAction) {
  return `management-skill-${action}-feedback`;
}

function SkillActionFeedback({
  action,
  feedback,
}: {
  action: SkillAction;
  feedback?: ActionFeedback;
}) {
  if (!feedback) return null;
  return (
    <p
      id={actionFeedbackId(action)}
      className={
        feedback.type === "error"
          ? "m-0 wrap-break-word text-sm text-[var(--status-error-fg)]"
          : "section-subtitle m-0"
      }
      role={feedback.type === "error" ? "alert" : "status"}
    >
      {feedback.message}
    </p>
  );
}

function SkillToggleAction({
  action,
  busy,
  feedback,
  label,
  onClick,
}: {
  action: "featured" | "official" | "deprecated";
  busy?: string;
  feedback?: ActionFeedback;
  label: string;
  onClick: () => void;
}) {
  return (
    <div className="grid content-start gap-2">
      <Button
        className="management-action-btn"
        type="button"
        disabled={Boolean(busy)}
        aria-busy={Boolean(busy)}
        aria-describedby={feedback ? actionFeedbackId(action) : undefined}
        onClick={onClick}
      >
        {busy ?? label}
      </Button>
      <SkillActionFeedback action={action} feedback={feedback} />
    </div>
  );
}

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
  onBanUser: (userId: Id<"users">, label: string, opener: HTMLButtonElement) => void;
  onChangeOwner: (skillId: Id<"skills">, ownerUserId: Id<"users">) => Promise<unknown>;
  onChangeOwnerSearch: (value: string) => void;
  onChangeSelectedDuplicate: (value: string) => void;
  onChangeSelectedOwner: (value: Id<"users"> | "") => void;
  onChangeSkillSearch: (value: string) => void;
  onHardDeleteSkill: (skill: Doc<"skills">, opener: HTMLButtonElement) => void;
  onManageSkill: () => void;
  onSetBatch: (skillId: Id<"skills">, batch: "highlighted" | undefined) => Promise<unknown>;
  onSetDeprecatedBadge: (skillId: Id<"skills">, deprecated: boolean) => Promise<unknown>;
  onSetDuplicate: (skillId: Id<"skills">, canonicalSlug: string | undefined) => Promise<unknown>;
  onSetOfficialBadge: (skillId: Id<"skills">, official: boolean) => Promise<unknown>;
  onToggleSkillHidden: (skill: Doc<"skills">, opener: HTMLButtonElement) => void;
}) {
  const ownerSearchId = useId();
  const skillId = selectedSkill?.skill?._id;
  const selection = useMemo(() => ({ slug: selectedSlug, skillId }), [selectedSlug, skillId]);
  const activeSelection = useRef<typeof selection | null>(null);
  const inFlight = useRef(new Map<string, string>());
  const [pending, setPending] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [results, setResults] = useState<{
    selection: typeof selection;
    actions: Partial<Record<SkillAction, ActionFeedback>>;
  }>();

  useLayoutEffect(() => {
    activeSelection.current = selection;
    return () => {
      activeSelection.current = null;
    };
  }, [selection]);

  const feedback = results?.selection === selection ? results.actions : {};
  const pendingLabel = (action: SkillAction) => pending.get(`${skillId}:${action}`);
  const describedBy = (action: SkillAction) => feedback[action] && actionFeedbackId(action);

  function setFeedback(action: SkillAction, result: ActionFeedback | undefined) {
    setResults((current) => ({
      selection,
      actions: { ...(current?.selection === selection ? current.actions : {}), [action]: result },
    }));
  }

  async function runAction(
    action: SkillAction,
    workingLabel: string,
    success: string,
    mutate: () => Promise<unknown>,
  ) {
    if (!skillId) return;
    const key = `${skillId}:${action}`;
    // Keep the synchronous lock even if staff switch away and back while it runs.
    if (inFlight.current.has(key)) return;
    inFlight.current.set(key, workingLabel);
    setPending(new Map(inFlight.current));

    setFeedback(action, undefined);
    try {
      await mutate();
      if (activeSelection.current !== selection) return;
      setFeedback(action, { type: "success", message: success });
      toast.success(success);
    } catch (error) {
      if (activeSelection.current !== selection) return;
      const message = formatMutationError(error);
      setFeedback(action, { type: "error", message });
      toast.error(message);
    } finally {
      inFlight.current.delete(key);
      if (activeSelection.current) setPending(new Map(inFlight.current));
    }
  }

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
            const isFeatured = isSkillHighlighted(skill);
            const isOfficial = isSkillOfficial(skill);
            const isDeprecated = isSkillDeprecated(skill);
            const badges = getSkillBadges(skill);
            const setDuplicateBusy = pendingLabel("duplicate");
            const changeOwnerBusy = pendingLabel("owner");
            const featuredBusy = pendingLabel("featured");
            const officialBusy = pendingLabel("official");
            const deprecatedBusy = pendingLabel("deprecated");
            // Only the slug used for this lookup is known to resolve to this skill; other aliases
            // and same-name skills across publishers still need the server's identity check.
            const isSelfTarget =
              canonicalSlug !== "" && canonicalSlug.toLowerCase() === selectedSkill.requestedSlug;
            const canSetDuplicate =
              !isSelfTarget &&
              canonicalSlug !== "" &&
              canonicalSlug.toLowerCase() !== currentDuplicateSlug?.toLowerCase();
            const ownerUserId = skill.ownerUserId ?? null;
            // A new search can remove the draft recipient from the picker.
            const visibleOwnerId = ownerOptions.find(
              (option) => option.userId === selectedOwner,
            )?.userId;
            const transferTarget = visibleOwnerId !== ownerUserId ? visibleOwnerId : undefined;
            const ownerRecord = ownerUsers.find((user) => user._id === ownerUserId);
            const ownerActionLabel = ownerRecord
              ? formatManagementUserLabel(ownerRecord, ownerUserId ?? undefined)
              : owner?.kind === "user" && owner.linkedUserId === ownerUserId && owner.handle?.trim()
                ? `@${owner.handle.trim()}`
                : formatManagementUserLabel(null, ownerUserId ?? undefined);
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
                                  <div className="section-subtitle management-audit-summary wrap-anywhere">
                                    {auditSummary}
                                  </div>
                                ) : null}
                                {entry.metadata ? (
                                  <details className="management-audit-details">
                                    <summary>metadata</summary>
                                    <pre className="management-audit-json whitespace-pre-wrap wrap-anywhere">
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
                          aria-invalid={isSelfTarget || undefined}
                          aria-describedby={
                            isSelfTarget
                              ? "management-duplicate-target management-duplicate-hint"
                              : "management-duplicate-target"
                          }
                          className="management-field"
                          disabled={Boolean(setDuplicateBusy)}
                          value={selectedDuplicate}
                          onChange={(event) => {
                            if (feedback.duplicate) setFeedback("duplicate", undefined);
                            onChangeSelectedDuplicate(event.target.value);
                          }}
                          placeholder="canonical-slug"
                        />
                      </label>
                      <Button
                        type="button"
                        disabled={!canSetDuplicate || Boolean(setDuplicateBusy)}
                        aria-busy={setDuplicateBusy === "Setting duplicate…"}
                        aria-describedby={describedBy("duplicate")}
                        onClick={() => {
                          // The mutation treats an omitted slug as an explicit clear.
                          if (!canSetDuplicate) return;
                          void runAction(
                            "duplicate",
                            "Setting duplicate…",
                            `Duplicate target set to ${canonicalSlug.toLowerCase()}.`,
                            () => onSetDuplicate(skill._id, canonicalSlug),
                          );
                        }}
                      >
                        {setDuplicateBusy === "Setting duplicate…"
                          ? setDuplicateBusy
                          : "Set duplicate"}
                      </Button>
                      {hasDuplicate ? (
                        <Button
                          type="button"
                          variant="outline"
                          disabled={Boolean(setDuplicateBusy)}
                          aria-busy={setDuplicateBusy === "Clearing duplicate…"}
                          aria-describedby={describedBy("duplicate")}
                          onClick={() =>
                            void runAction(
                              "duplicate",
                              "Clearing duplicate…",
                              "Duplicate target cleared.",
                              () => onSetDuplicate(skill._id, undefined),
                            )
                          }
                        >
                          {setDuplicateBusy === "Clearing duplicate…"
                            ? setDuplicateBusy
                            : "Clear duplicate"}
                        </Button>
                      ) : null}
                      {isSelfTarget ? (
                        <p id="management-duplicate-hint" className="section-subtitle m-0 w-full">
                          Choose a different skill. A skill cannot be its own duplicate target.
                        </p>
                      ) : null}
                      {feedback.duplicate ? (
                        <div className="w-full">
                          <SkillActionFeedback action="duplicate" feedback={feedback.duplicate} />
                        </div>
                      ) : null}
                    </div>
                    {admin ? (
                      <>
                        <div className="management-control management-control-stack">
                          <label className="mono" htmlFor={ownerSearchId}>
                            owner search
                          </label>
                          <input
                            id={ownerSearchId}
                            className="management-field"
                            type="search"
                            placeholder="Search users by handle"
                            value={ownerSearch}
                            onChange={(event) => onChangeOwnerSearch(event.target.value)}
                          />
                          <span className="management-count" role="status">
                            {ownerSummary}
                          </span>
                        </div>
                        <label className="management-control management-control-stack">
                          <span className="mono">owner</span>
                          <Select
                            value={visibleOwnerId ?? ""}
                            disabled={Boolean(changeOwnerBusy)}
                            onValueChange={(value) => {
                              const option = ownerOptions.find(
                                (ownerOption) => ownerOption.userId === value,
                              );
                              if (option) onChangeSelectedOwner(option.userId);
                            }}
                          >
                            <SelectTrigger className="management-field">
                              <SelectValue placeholder="Select an owner" />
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
                            disabled={!transferTarget || Boolean(changeOwnerBusy)}
                            aria-busy={Boolean(changeOwnerBusy)}
                            aria-describedby={describedBy("owner")}
                            onClick={() => {
                              if (!transferTarget) return;
                              void runAction(
                                "owner",
                                "Changing owner…",
                                "Skill owner changed.",
                                () => onChangeOwner(skill._id, transferTarget),
                              );
                            }}
                          >
                            {changeOwnerBusy ?? "Change owner"}
                          </Button>
                          <SkillActionFeedback action="owner" feedback={feedback.owner} />
                        </div>
                      </>
                    ) : null}
                  </div>
                </div>
                <div className="management-actions management-action-grid items-start">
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
                    onClick={(event) => onToggleSkillHidden(skill, event.currentTarget)}
                  >
                    {skill.softDeletedAt ? "Restore" : "Hide"}
                  </Button>
                  <SkillToggleAction
                    action="featured"
                    busy={featuredBusy}
                    feedback={feedback.featured}
                    label={isFeatured ? "Unfeature" : "Feature"}
                    onClick={() =>
                      void runAction(
                        "featured",
                        isFeatured ? "Unfeaturing…" : "Featuring…",
                        isFeatured ? "Skill unfeatured." : "Skill featured.",
                        () => onSetBatch(skill._id, isFeatured ? undefined : "highlighted"),
                      )
                    }
                  />
                  {admin ? (
                    <Button
                      className="management-action-btn"
                      type="button"
                      variant="destructive"
                      onClick={(event) => onHardDeleteSkill(skill, event.currentTarget)}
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
                      onClick={(event) => {
                        if (!ownerUserId || ownerUserId === currentUserId) return;
                        onBanUser(ownerUserId, ownerActionLabel, event.currentTarget);
                      }}
                    >
                      Ban user
                    </Button>
                  ) : null}
                  {admin ? (
                    <>
                      <SkillToggleAction
                        action="official"
                        busy={officialBusy}
                        feedback={feedback.official}
                        label={isOfficial ? "Remove official" : "Mark official"}
                        onClick={() =>
                          void runAction(
                            "official",
                            isOfficial ? "Removing official…" : "Marking official…",
                            isOfficial ? "Official badge removed." : "Skill marked official.",
                            () => onSetOfficialBadge(skill._id, !isOfficial),
                          )
                        }
                      />
                      <SkillToggleAction
                        action="deprecated"
                        busy={deprecatedBusy}
                        feedback={feedback.deprecated}
                        label={isDeprecated ? "Remove deprecated" : "Mark deprecated"}
                        onClick={() =>
                          void runAction(
                            "deprecated",
                            isDeprecated ? "Removing deprecated…" : "Marking deprecated…",
                            isDeprecated ? "Deprecated badge removed." : "Skill marked deprecated.",
                            () => onSetDeprecatedBadge(skill._id, !isDeprecated),
                          )
                        }
                      />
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
