import { Link } from "@tanstack/react-router";
import { Button } from "../../components/ui/button";
import { resolveOwnerParam, type RecentVersionEntry } from "./managementShared";

// Use one clock so a timestamp can be shared across moderator time zones.
const pushTimestampFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZoneName: "short",
});

function PushTimestamp({ value }: { value: number }) {
  const date = new Date(value);
  return <time dateTime={date.toISOString()}>{pushTimestampFormat.format(date)}</time>;
}

function pushPublisherLabel({ owner, version }: RecentVersionEntry) {
  // The feed resolves the skill's current owner, not the account that pushed this version.
  if (!owner || owner._id !== version.createdBy) return "Publisher unavailable";
  const handle = owner.handle?.trim();
  return handle ? `@${handle}` : owner.displayName?.trim() || "Publisher unavailable";
}

export function RecentPushesPage({
  recentVersions,
}: {
  recentVersions: RecentVersionEntry[] | undefined;
}) {
  const hasResults = Boolean(recentVersions?.length);
  const status = !recentVersions
    ? "Loading recent pushes…"
    : hasResults
      ? "Recent pushes loaded."
      : "No recent versions.";

  return (
    <div className="management-view">
      <h2 className="section-title text-[1.2rem] m-0">Recent pushes</h2>
      <p className="section-subtitle m-0 mt-1">
        The latest skill versions published across ClawHub.
      </p>
      <div className="management-list">
        {/* Keep the live region mounted across query states, with rows outside it. */}
        <div role="status" className={hasResults ? "sr-only" : "management-empty"}>
          {status}
        </div>
        {recentVersions?.map((entry) => (
          <div key={entry.version._id} className="management-item">
            <div className="management-item-main wrap-anywhere">
              <strong>{entry.skill?.displayName ?? "Unknown skill"}</strong>
              <div className="section-subtitle m-0">
                v{entry.version.version} · {pushPublisherLabel(entry)} ·{" "}
                <PushTimestamp value={entry.version._creationTime} />
              </div>
            </div>
            <div className="management-actions">
              {entry.skill ? (
                <Button asChild>
                  <Link
                    to="/management"
                    aria-label={`Manage skill: ${entry.skill.displayName} (${entry.skill.slug}), v${entry.version.version} push`}
                    search={{
                      view: "skills",
                      skill: entry.skill.slug,
                      plugin: undefined,
                    }}
                  >
                    Manage skill
                  </Link>
                </Button>
              ) : null}
              {entry.skill ? (
                <Button asChild>
                  <Link
                    to="/$owner/skills/$slug"
                    aria-label={`View public page: ${entry.skill.displayName} (${entry.skill.slug}), v${entry.version.version} push`}
                    params={{
                      owner: resolveOwnerParam(
                        entry.owner?.handle ?? null,
                        entry.owner?._id ?? entry.skill.ownerUserId,
                      ),
                      slug: entry.skill.slug,
                    }}
                  >
                    View public page
                  </Link>
                </Button>
              ) : null}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
