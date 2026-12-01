import { Link } from "@tanstack/react-router";
import { Download } from "lucide-react";
import { hasOfficialBadge, isSkillOfficial } from "../lib/badges";
import type { HomeSkillListingEntry } from "../lib/homeListingData";
import { formatCompactStat } from "../lib/numberFormat";
import { presentationTitle } from "../lib/presentationTitle";
import { PUBLIC_CATALOG_NAME_PREVIEW_LENGTH, truncateText } from "../lib/truncateText";
import { OfficialBadge } from "./OfficialBadge";
import { Badge } from "./ui/badge";
import { Skeleton } from "./ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

export function SkillListingSkeleton({
  count = 6,
  showDownloads = true,
}: {
  count?: number;
  showDownloads?: boolean;
}) {
  return (
    <div role="status" aria-label="Loading results">
      {Array.from({ length: count }, (_, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: static skeleton placeholder count
        <div key={index} className="home-v2-listing-row skill-listing-row">
          <Skeleton className="h-5 w-56 max-w-full" />
          {showDownloads ? <Skeleton className="h-4 w-12" /> : null}
        </div>
      ))}
    </div>
  );
}

export function SkillListingRow({
  entry,
  showDownloads = true,
}: {
  entry: HomeSkillListingEntry;
  showDownloads?: boolean;
}) {
  const item = "external" in entry ? entry.external : "trending" in entry ? entry.trending : null;
  const isSkillsSh = item?.source === "skills-sh";
  const native = "skill" in entry ? entry : null;
  const owner = native
    ? native.ownerHandle?.trim() || native.owner?.handle?.trim()
    : isSkillsSh
      ? (item?.sourceIdentity?.owner ?? item?.sourceIdentity?.host)
      : item?.publisher?.handle;
  const official = native
    ? hasOfficialBadge(
        isSkillOfficial(native.skill),
        native.owner && "official" in native.owner ? native.owner.official : undefined,
      )
    : !isSkillsSh && hasOfficialBadge(item?.official, item?.publisher?.official);
  const name = native
    ? presentationTitle(native.skill.displayName, native.skill.slug)
    : item!.displayName;
  const href = native
    ? `/${encodeURIComponent(owner || String(native.skill.ownerPublisherId ?? native.skill.ownerUserId))}/${encodeURIComponent(native.skill.slug)}`
    : item!.canonicalUrl;
  const downloads = native
    ? (native.skill.stats?.downloads ?? 0)
    : isSkillsSh
      ? (item?.sourceIdentity?.lifetimeInstalls ??
        (item && "lifetimeInstalls" in item.metrics ? item.metrics.lifetimeInstalls : null))
      : item && "trending24hDownloads" in item.metrics
        ? item.metrics.trending24hDownloads
        : null;
  const metricLabel = isSkillsSh
    ? "skills.sh lifetime installs"
    : "trending" in entry
      ? "24-hour downloads"
      : "Downloads";

  return (
    <Link to={href} className="home-v2-listing-row skill-listing-row">
      <div className="home-v2-listing-row-body">
        <div className="home-v2-listing-row-title">
          <span className="home-v2-listing-row-name" title={name}>
            {truncateText(name, PUBLIC_CATALOG_NAME_PREVIEW_LENGTH)}
          </span>
          {owner ? <span className="home-v2-listing-row-by">@{owner}</span> : null}
          {official ? <OfficialBadge /> : null}
        </div>
      </div>
      {showDownloads || isSkillsSh ? (
        <div className="home-v2-listing-row-stats">
          {isSkillsSh ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Badge variant="compact" size="sm">
                  skills.sh
                </Badge>
              </TooltipTrigger>
              <TooltipContent>Synced from skills.sh</TooltipContent>
            </Tooltip>
          ) : null}
          {showDownloads ? (
            <span title={metricLabel}>
              <Download size={14} aria-hidden="true" />
              <span className="sr-only">{metricLabel}: </span>
              {typeof downloads === "number" ? formatCompactStat(downloads) : "—"}
            </span>
          ) : null}
        </div>
      ) : null}
    </Link>
  );
}
