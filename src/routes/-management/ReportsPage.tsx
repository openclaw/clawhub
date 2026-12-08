import { Link } from "@tanstack/react-router";
import { useId, useLayoutEffect, useRef } from "react";
import type { Doc } from "../../../convex/_generated/dataModel";
import { Button } from "../../components/ui/button";
import { resolveOwnerParam, type ReportedSkillEntry } from "./managementShared";

const reportTime = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  dateStyle: "medium",
  timeStyle: "long",
  hourCycle: "h23",
});

function ReportTimestamp({ value }: { value: number }) {
  const date = new Date(value);
  return <time dateTime={date.toISOString()}>{reportTime.format(date)}</time>;
}

export function ReportsPage({
  admin,
  items,
  reportCountLabel,
  search,
  summary,
  onChangeSearch,
  onHardDeleteSkill,
  onToggleSkillHidden,
}: {
  admin: boolean;
  items: ReportedSkillEntry[] | undefined;
  reportCountLabel: string;
  search: string;
  summary: string;
  onChangeSearch: (value: string) => void;
  onHardDeleteSkill: (skill: Doc<"skills">, opener: HTMLButtonElement) => void;
  onToggleSkillHidden: (skill: Doc<"skills">, opener: HTMLButtonElement) => void;
}) {
  const searchId = useId();
  const filterRef = useRef<HTMLInputElement>(null);
  const removedFocusRef = useRef<Element | null>(null);

  useLayoutEffect(() => {
    const removed = removedFocusRef.current;
    removedFocusRef.current = null;
    if (
      items?.length === 0 &&
      removed &&
      !removed.isConnected &&
      removed.ownerDocument.activeElement === removed.ownerDocument.body
    ) {
      filterRef.current?.focus({ preventScroll: true });
    }
  }, [items]);

  return (
    <div className="management-view">
      <h2 className="section-title text-[1.2rem] m-0">Reported skills</h2>
      <p className="section-subtitle m-0 mt-1">
        Skills the community has flagged. Review each report and take action.
      </p>
      <div className="management-controls">
        <div className="management-control management-search">
          <label className="mono" htmlFor={searchId}>
            Filter
          </label>
          <input
            ref={filterRef}
            id={searchId}
            type="search"
            placeholder="Search reported skills"
            value={search}
            onChange={(event) => onChangeSearch(event.target.value)}
          />
        </div>
        <div className="management-count" role="status" aria-atomic="true">
          {summary}
        </div>
      </div>
      <div className="management-list">
        {!items ? (
          <div className="management-empty">Loading reports…</div>
        ) : items.length === 0 ? (
          <div className="management-empty">{reportCountLabel}</div>
        ) : (
          items.map((entry) => {
            const { skill, latestVersion, owner, reports } = entry;
            const ownerParam = resolveOwnerParam(
              owner?.handle ?? null,
              owner?._id ?? skill.ownerUserId,
            );
            const skillTarget = `${ownerParam}/${skill.slug}`;
            const visibilityAction = skill.softDeletedAt ? "Restore" : "Hide";
            const reportEntries = reports ?? [];
            return (
              <div
                key={skill._id}
                className="management-item"
                ref={(row) => {
                  if (!row) return undefined;
                  // Capture focus before React removes the row, not after it falls to body.
                  return () => {
                    const active = row.ownerDocument.activeElement;
                    if (active && row.contains(active)) removedFocusRef.current = active;
                  };
                }}
              >
                <div className="management-item-main">
                  <Link to="/$owner/skills/$slug" params={{ owner: ownerParam, slug: skill.slug }}>
                    {skill.displayName}
                  </Link>
                  <div className="section-subtitle m-0">
                    <span className="wrap-anywhere">{skillTarget}</span> · v
                    {latestVersion?.version ?? "—"}
                    {" · "}
                    {skill.reportCount ?? 0} report
                    {(skill.reportCount ?? 0) === 1 ? "" : "s"}
                    {skill.lastReportedAt != null && (
                      <>
                        {" · last "}
                        <ReportTimestamp value={skill.lastReportedAt} />
                      </>
                    )}
                  </div>
                  {reportEntries.length > 0 ? (
                    <div className="management-sublist">
                      {reportEntries.map((report) => (
                        <div
                          key={`${report.reporterId}-${report.createdAt}`}
                          className="management-report-item"
                        >
                          <span className="management-report-meta">
                            <ReportTimestamp value={report.createdAt} />
                            {report.reporterHandle ? ` · @${report.reporterHandle}` : ""}
                          </span>
                          <span className="whitespace-pre-line wrap-anywhere">{report.reason}</span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="section-subtitle m-0">No report reasons yet.</div>
                  )}
                </div>
                <div className="management-actions">
                  {!skill.softDeletedAt ? (
                    <Button asChild>
                      <Link
                        to="/management"
                        aria-label={`Manage ${skillTarget}`}
                        state={{ reportedSkillId: skill._id }}
                        search={{ view: "skills", from: "reports" }}
                      >
                        Manage
                      </Link>
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    aria-label={`${visibilityAction} ${skillTarget}`}
                    onClick={(event) => onToggleSkillHidden(skill, event.currentTarget)}
                  >
                    {visibilityAction}
                  </Button>
                  {admin ? (
                    <Button
                      type="button"
                      variant="destructive"
                      aria-label={`Hard delete ${skillTarget}`}
                      onClick={(event) => onHardDeleteSkill(skill, event.currentTarget)}
                    >
                      Hard delete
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
