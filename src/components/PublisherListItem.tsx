import { Link } from "@tanstack/react-router";
import { Download } from "lucide-react";
import { formatCompactStat } from "../lib/numberFormat";
import { buildPublisherProfileHref } from "../lib/ownerRoute";
import { presentationTitle } from "../lib/presentationTitle";
import type { PublicPublisherListItem, PublicPublisherPublishedItem } from "../lib/publicUser";
import { truncateText } from "../lib/truncateText";
import { MarketplaceIcon } from "./MarketplaceIcon";
import { OfficialBadge } from "./OfficialBadge";

type PublisherListItemProps = {
  publisher: Pick<
    PublicPublisherListItem,
    "kind" | "handle" | "displayName" | "image" | "bio" | "official"
  > & {
    stats: Pick<PublicPublisherListItem["stats"], "skills" | "packages" | "downloads">;
    publishedItems?: PublicPublisherPublishedItem[];
  };
  showOfficialBadge?: boolean;
  showPublishedRail?: boolean;
};

function PublishedRail({ items }: { items: PublicPublisherPublishedItem[] }) {
  if (items.length === 0) return null;
  return (
    <span className="publisher-published-rail" aria-label="Published packages">
      {items.slice(0, 3).map((item) => (
        <span className="publisher-published-rail-item" key={`${item.kind}:${item.displayName}`}>
          <MarketplaceIcon
            kind={item.kind}
            label={presentationTitle(item.displayName, item.slug ?? "")}
            size="xs"
          />
        </span>
      ))}
    </span>
  );
}

export function PublisherListItem({
  publisher,
  showOfficialBadge = true,
  showPublishedRail = true,
}: PublisherListItemProps) {
  const handle = publisher.handle.trim();
  if (!handle) return null;

  const publishedCount = publisher.stats.packages + publisher.stats.skills;
  const summary =
    publisher.bio?.trim() ||
    (publisher.kind === "org" ? "Org publisher on ClawHub." : "Publisher on ClawHub.");

  return (
    <Link
      to={buildPublisherProfileHref(handle)}
      className="publisher-card publisher-card-list"
      aria-label={`Publisher: ${publisher.displayName}`}
    >
      <div className="publisher-card-main">
        <MarketplaceIcon
          kind={publisher.kind === "org" ? "org" : "user"}
          label={publisher.displayName}
          imageUrl={publisher.image}
          size="sm"
        />
        <div className="publisher-card-copy">
          <span className="publisher-card-identity">
            <span className="publisher-card-title-row">
              <span className="publisher-card-name">{publisher.displayName}</span>
              {showOfficialBadge && publisher.official ? <OfficialBadge /> : null}
            </span>
            <span className="publisher-card-handle">@{handle}</span>
          </span>
          <p className="publisher-card-summary">{truncateText(summary, 80)}</p>
        </div>
      </div>
      <div className={`publisher-card-stats${showPublishedRail ? "" : " is-plain"}`}>
        <span className="publisher-card-stat">
          {showPublishedRail && publisher.publishedItems ? (
            <PublishedRail items={publisher.publishedItems} />
          ) : null}
          <strong>{formatCompactStat(publishedCount)}</strong>
          published
        </span>
        {showPublishedRail ? null : (
          <span className="publisher-card-stat-separator" aria-hidden="true">
            ·
          </span>
        )}
        <span className="publisher-card-stat is-primary">
          <Download size={14} aria-hidden="true" />
          <strong>{formatCompactStat(publisher.stats.downloads)}</strong>
          downloads
        </span>
      </div>
    </Link>
  );
}
