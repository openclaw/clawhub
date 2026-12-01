import { createFileRoute } from "@tanstack/react-router";
import type { FunctionReturnType } from "convex/server";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../../convex/_generated/api";
import {
  BrowseActions,
  BrowseControls,
  BrowseControlsRow,
  BrowseSearchInput,
  BrowseSearchPanel,
  BrowseSearchTrigger,
  useBrowseSearchDisclosure,
} from "../../components/BrowseControls";
import { PublisherListItem } from "../../components/PublisherListItem";
import { convexHttp } from "../../convex/client";
import { getClawHubSiteUrl, SITE_NAME } from "../../lib/site";

type OfficialSearchState = {
  q?: string;
};

async function loadOfficialOrganizations() {
  const capabilities = await convexHttp.query(api.rolloutCapabilities.getPublicCapabilities, {});
  if (capabilities.catalogDiscovery?.officialOrganizationDirectory === true) {
    return convexHttp.query(api.publishers.listOfficialOrganizations, {});
  }

  // During a frontend-first deploy only the paged API is available. Keep its
  // Official-org filter, finish its cursor before rendering and omit previews.
  const rows: FunctionReturnType<typeof api.publishers.listOfficialOrganizations> = [];
  let cursor: string | null = null;
  const seen = new Set<string>();
  for (;;) {
    const result: FunctionReturnType<typeof api.publishers.listPublicPage> = await convexHttp.query(
      api.publishers.listPublicPage,
      {
        kind: "org",
        official: true,
        paginationOpts: { cursor, numItems: 50 },
      },
    );
    for (const { _id, kind, handle, displayName, image, bio, stats } of result.page) {
      rows.push({
        _id,
        kind,
        handle,
        displayName,
        image,
        bio,
        stats: { skills: stats.skills, packages: stats.packages, downloads: stats.downloads },
      });
    }
    if (result.isDone) return rows;
    cursor = result.continueCursor;
    if (!cursor || seen.has(cursor)) throw new Error("Official directory cursor did not advance");
    seen.add(cursor);
  }
}

export const Route = createFileRoute("/official/")({
  validateSearch: (search): OfficialSearchState => ({
    q: typeof search.q === "string" && search.q.trim() ? search.q.trim() : undefined,
  }),
  head: () => {
    const siteUrl = getClawHubSiteUrl();
    const title = `Official · ${SITE_NAME}`;
    const description = "The organizations behind the top skills and plugins on ClawHub.";

    return {
      links: [
        {
          rel: "canonical",
          href: `${siteUrl}/official`,
        },
      ],
      meta: [
        { title },
        { name: "description", content: description },
        { property: "og:title", content: title },
        { property: "og:description", content: description },
        { property: "og:type", content: "website" },
        { property: "og:url", content: `${siteUrl}/official` },
        { name: "twitter:title", content: title },
        { name: "twitter:description", content: description },
      ],
    };
  },
  loader: loadOfficialOrganizations,
  component: OfficialIndex,
});

function OfficialIndex() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const organizations = Route.useLoaderData();
  const [query, setQuery] = useState(search.q ?? "");
  const needle = search.q?.toLowerCase();
  const publishers = needle
    ? organizations.filter(({ displayName, handle, bio }) =>
        `${displayName} ${handle} ${bio ?? ""}`.toLowerCase().includes(needle),
      )
    : organizations;
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchNavigateTimer = useRef<number>(0);

  useEffect(() => {
    window.clearTimeout(searchNavigateTimer.current);
    setQuery(search.q ?? "");
  }, [search.q]);

  useEffect(() => {
    return () => window.clearTimeout(searchNavigateTimer.current);
  }, []);

  const navigateToPublisherSearch = useCallback(
    (next: string, replace: boolean) => {
      const trimmed = next.trim();
      void navigate({
        search: (prev: OfficialSearchState) => ({
          ...prev,
          q: trimmed ? next : undefined,
        }),
        replace,
      });
    },
    [navigate],
  );

  const handleQueryChange = useCallback(
    (next: string) => {
      setQuery(next);
      window.clearTimeout(searchNavigateTimer.current);
      searchNavigateTimer.current = window.setTimeout(() => {
        navigateToPublisherSearch(next, true);
      }, 250);
    },
    [navigateToPublisherSearch],
  );

  const handleClearQuery = useCallback(() => {
    window.clearTimeout(searchNavigateTimer.current);
    setQuery("");
    searchInputRef.current?.focus();
    void navigate({
      search: (prev: OfficialSearchState) => ({
        ...prev,
        q: undefined,
      }),
      replace: true,
    });
  }, [navigate]);

  const handleSearchSubmit = useCallback(() => {
    window.clearTimeout(searchNavigateTimer.current);
    navigateToPublisherSearch(query, false);
  }, [navigateToPublisherSearch, query]);
  const browseSearch = useBrowseSearchDisclosure({
    value: query,
    onClear: handleClearQuery,
    inputRef: searchInputRef,
  });

  return (
    <main className="browse-page browse-page-borderless-header official-browse-page">
      <div className="browse-page-header official-page-header">
        <div className="browse-page-header-main">
          <h1 className="browse-title">Official</h1>
          <p className="official-page-description">
            The organizations behind the top skills and plugins on ClawHub
          </p>
        </div>
      </div>

      <BrowseControls>
        <BrowseControlsRow>
          <BrowseActions>
            <BrowseSearchTrigger
              open={browseSearch.open}
              onOpen={browseSearch.openSearch}
              label="Search official organizations"
            />
          </BrowseActions>
        </BrowseControlsRow>
        <BrowseSearchPanel open={browseSearch.open}>
          <BrowseSearchInput
            inputRef={searchInputRef}
            label="official organization search"
            placeholder="Search official organizations..."
            value={query}
            onChange={handleQueryChange}
            onClear={browseSearch.closeSearch}
            onSubmit={handleSearchSubmit}
            closeLabel="Close search"
          />
        </BrowseSearchPanel>
      </BrowseControls>

      <div className="browse-layout">
        <div className="browse-results">
          {publishers.length === 0 ? (
            <div className="empty-state">
              <p className="empty-state-title">No official organizations found</p>
            </div>
          ) : (
            <div className="browse-list-stack">
              <div className="publisher-directory-list">
                {publishers.map((publisher) => (
                  <PublisherListItem
                    key={publisher._id}
                    publisher={publisher}
                    showOfficialBadge={false}
                    showPublishedRail={false}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
