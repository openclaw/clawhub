import { getCatalogTopicSlugs, normalizeCatalogTopic } from "clawhub-schema/catalogMetadata";
import { useAction } from "convex/react";
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { api } from "../../../convex/_generated/api";
import { convexHttp } from "../../convex/client";
import { analyticsSearchFilter } from "../../lib/analyticsEvents";
import {
  ALL_CATEGORY_KEYWORDS,
  getSkillCategoryBySlug,
  getSkillCategoriesForSkill,
} from "../../lib/categories";
import {
  navigateWithManualCatalogSearch,
  type ManualCatalogSearch,
} from "../../lib/manualCatalogSearch";
import { useAnalyticsSearchResults } from "../../lib/useAnalyticsSearchResults";
import { parseDir, parseSort, toListSort, type SortDir, type SortKey } from "./-params";
import {
  isExternalSkillListEntry,
  isTrendingSkillListEntry,
  type SkillListEntry,
  type SkillSearchEntry,
} from "./-types";

export const SKILLS_PAGE_SIZE = 20;
const maxConsecutiveEmptyPagesPerFetch = 3;

function isNavigationAbortError(err: unknown) {
  if (!(err instanceof Error)) return false;
  return (
    err.name === "AbortError" || err.message === "Failed to fetch" || err.message === "Load failed"
  );
}

export type SkillsSearchState = {
  q?: string;
  sort?: SortKey;
  dir?: SortDir;
  highlighted?: boolean;
  featured?: boolean;
  category?: string;
  topic?: string;
  view?: "list" | "grid" | "cards";
  focus?: "search";
  tab?: "trending" | "new" | "featured" | "official";
};

export function buildSkillsBrowseArgs(search: SkillsSearchState) {
  const category = getSkillCategoryBySlug(search.category);
  const sort = parseSort(search.sort);
  const listSort = toListSort(sort);
  return {
    numItems: SKILLS_PAGE_SIZE,
    ...(listSort ? { sort: listSort } : {}),
    dir: parseDir(search.dir, sort),
    categorySlug: category?.slug,
    topic: search.topic ? normalizeCatalogTopic(search.topic) : undefined,
    ...(category ? { officialFirst: true } : {}),
    categoryKeywords: category && category.slug !== "other" ? category.keywords : undefined,
    excludeCategoryKeywords: category?.slug === "other" ? ALL_CATEGORY_KEYWORDS : undefined,
  };
}

export function buildSkillsBrowseKey(search: SkillsSearchState) {
  return JSON.stringify(buildSkillsBrowseArgs(search));
}

export type InitialSkillsSearchData = {
  key: string;
  limit: number;
  results: SkillSearchEntry[];
} | null;

export type InitialSkillsListData = {
  kind: "browse";
  key: string;
  results: SkillListEntry[];
  nextCursor: string | null;
};

// Browser-only snapshots let the router restore scroll after the full list is rendered.
const browseHistory = new Map<string, { data: InitialSkillsListData; savedAt: number }>();

export function restoreSkillsBrowse(historyKey: string | undefined, search: SkillsSearchState) {
  if (typeof window === "undefined" || !historyKey || search.q?.trim()) return undefined;
  const saved = browseHistory.get(historyKey);
  if (!saved) return undefined;
  if (Date.now() - saved.savedAt > 5 * 60_000) {
    browseHistory.delete(historyKey);
    return undefined;
  }
  return saved.data.key === buildSkillsBrowseKey(search) ? saved.data : undefined;
}

type SkillsNavigate = (options: {
  search: (prev: SkillsSearchState) => SkillsSearchState;
  replace?: boolean;
}) => void | Promise<void>;

type ListStatus = "loading" | "idle" | "loadingMore" | "done" | "error";

export function buildSkillsSearchKey({
  categorySlug,
  featuredOnly,
  query,
  topic,
}: {
  categorySlug?: string;
  featuredOnly: boolean;
  query: string;
  topic?: string;
}) {
  const trimmed = query.trim();
  return trimmed
    ? `${trimmed}::${featuredOnly ? "1" : "0"}::${categorySlug ?? ""}::${topic ?? ""}`
    : "";
}

export function useSkillsBrowseModel({
  initialList,
  initialSearch,
  historyKey,
  search,
  navigate,
  searchInputRef,
}: {
  initialList?: InitialSkillsListData;
  initialSearch?: InitialSkillsSearchData;
  historyKey?: string;
  search: SkillsSearchState;
  navigate: SkillsNavigate;
  searchInputRef: RefObject<HTMLInputElement | null>;
}) {
  const [query, setQuery] = useState(search.q ?? "");
  const searchRequest = useRef(0);
  const loadMoreInFlightRef = useRef(false);
  const retryInFlightRef = useRef(false);
  const navigateTimer = useRef<number>(0);
  const manualSearch = useRef<ManualCatalogSearch | null>(null);

  const featuredOnly = false;
  const searchSkills = useAction(api.search.searchSkills);

  const trimmedQuery = useMemo(() => query.trim(), [query]);
  const urlCategory = useMemo(() => getSkillCategoryBySlug(search.category), [search.category]);
  const activeCategory = urlCategory;
  const activeTopic = search.topic ? normalizeCatalogTopic(search.topic) : undefined;
  const hasQuery = trimmedQuery.length > 0;
  const requestedSort = search.sort === "default" ? "recommended" : search.sort;
  const browseArgs = useMemo(
    () => buildSkillsBrowseArgs(search),
    [search.category, search.topic, search.sort, search.dir],
  );
  const sort: SortKey =
    requestedSort === "relevance" && !hasQuery
      ? "recommended"
      : requestedSort === "recommended" && hasQuery
        ? "relevance"
        : (requestedSort ?? (hasQuery ? "relevance" : "recommended"));
  const dir = sort === "relevance" ? "desc" : parseDir(search.dir, sort);
  const searchKey = buildSkillsSearchKey({
    query: trimmedQuery,
    featuredOnly,
    categorySlug: activeCategory?.slug,
    topic: activeTopic,
  });
  const matchedInitialSearch = initialSearch?.key === searchKey ? initialSearch : null;
  const initialSearchMatches = matchedInitialSearch !== null;
  const [searchResults, setSearchResults] = useState<Array<SkillSearchEntry>>(() =>
    matchedInitialSearch ? matchedInitialSearch.results : [],
  );
  const [searchLimit, setSearchLimit] = useState(() =>
    matchedInitialSearch ? matchedInitialSearch.limit : SKILLS_PAGE_SIZE,
  );
  const [searchError, setSearchError] = useState(false);
  const [isSearching, setIsSearching] = useState(() => hasQuery && !initialSearchMatches);
  const appliedInitialSearchKey = useRef(matchedInitialSearch ? matchedInitialSearch.key : null);

  // One-shot paginated fetches (no reactive subscription)
  const matchedInitialList =
    !hasQuery && initialList?.key === JSON.stringify(browseArgs) ? initialList : null;
  const [listResults, setListResults] = useState<SkillListEntry[]>(
    () => matchedInitialList?.results ?? [],
  );
  const [listCursor, setListCursor] = useState<string | null>(
    () => matchedInitialList?.nextCursor ?? null,
  );
  const [listStatus, setListStatus] = useState<ListStatus>(() =>
    matchedInitialList?.nextCursor ? "idle" : matchedInitialList ? "done" : "loading",
  );
  const browseKey = JSON.stringify(browseArgs);
  const [listKey, setListKey] = useState(browseKey);
  const fetchGeneration = useRef(0);
  const appliedInitialList = useRef(matchedInitialList);

  const fetchPage = useCallback(
    async (cursor: string | null, generation: number) => {
      let pageCursor = cursor;
      let consecutiveEmptyPages = 0;
      try {
        while (true) {
          const result = await convexHttp.query(api.skills.listPublicPageV4, {
            cursor: pageCursor ?? undefined,
            ...browseArgs,
          });
          if (generation !== fetchGeneration.current) return;
          const visiblePage = result.page;
          const nextCursor =
            result.hasMore && result.nextCursor != null && result.nextCursor !== pageCursor
              ? result.nextCursor
              : null;

          // Filtered scans can yield empty transport pages before reaching visible results.
          if (visiblePage.length === 0 && nextCursor) {
            consecutiveEmptyPages += 1;
            if (consecutiveEmptyPages < maxConsecutiveEmptyPagesPerFetch) {
              pageCursor = nextCursor;
              continue;
            }
          }

          setListResults((prev) => (cursor ? [...prev, ...visiblePage] : visiblePage));
          setListCursor(nextCursor);
          setListStatus(nextCursor ? "idle" : "done");
          return;
        }
      } catch (err) {
        if (generation !== fetchGeneration.current) return;
        if (!isNavigationAbortError(err)) {
          console.error("Failed to fetch skills page:", err);
        }
        // A failed first page gets its own error state; later pages remain retryable.
        setListCursor(pageCursor);
        setListStatus(pageCursor ? "idle" : "error");
      }
    },
    [browseArgs],
  );

  // Reset and fetch first page when sort/dir/filters change
  useEffect(() => {
    if (hasQuery) {
      return () => {};
    }
    fetchGeneration.current += 1;
    const generation = fetchGeneration.current;
    setListKey(browseKey);
    if (matchedInitialList) {
      if (appliedInitialList.current !== matchedInitialList) {
        setListResults(matchedInitialList.results);
        setListCursor(matchedInitialList.nextCursor);
        setListStatus(matchedInitialList.nextCursor ? "idle" : "done");
        appliedInitialList.current = matchedInitialList;
      }
      return () => {
        fetchGeneration.current += 1;
      };
    }
    appliedInitialList.current = null;
    setListResults([]);
    setListCursor(null);
    setListStatus("loading");
    void fetchPage(null, generation);
    return () => {
      fetchGeneration.current += 1;
    };
  }, [hasQuery, fetchPage, matchedInitialList, browseKey]);

  useEffect(() => {
    if (
      !historyKey ||
      hasQuery ||
      listKey !== browseKey ||
      (listStatus !== "idle" && listStatus !== "done")
    )
      return;
    browseHistory.delete(historyKey);
    browseHistory.set(historyKey, {
      data: { kind: "browse", key: browseKey, results: listResults, nextCursor: listCursor },
      savedAt: Date.now(),
    });
    // Bound retained history without persisting catalog payloads to browser storage.
    if (browseHistory.size > 10) {
      const oldest = browseHistory.keys().next().value;
      if (oldest) browseHistory.delete(oldest);
    }
  }, [browseKey, hasQuery, historyKey, listCursor, listKey, listResults, listStatus]);

  const isLoadingList = listStatus === "loading";
  const canLoadMoreList = listStatus === "idle";
  const isLoadingMoreList = listStatus === "loadingMore";
  const listFailedList = listStatus === "error";

  useEffect(() => {
    window.clearTimeout(navigateTimer.current);
    setQuery(search.q ?? "");
  }, [search.q]);

  useEffect(() => {
    if (search.focus === "search" && searchInputRef.current) {
      searchInputRef.current.focus();
      void navigate({ search: (prev) => ({ ...prev, focus: undefined }), replace: true });
    }
  }, [navigate, search.focus, searchInputRef]);

  useEffect(() => {
    setSearchError(false);
    if (!searchKey) {
      setSearchResults([]);
      setIsSearching(false);
      appliedInitialSearchKey.current = null;
      return;
    }
    if (matchedInitialSearch && appliedInitialSearchKey.current !== matchedInitialSearch.key) {
      setSearchResults(matchedInitialSearch.results);
      setSearchLimit(matchedInitialSearch.limit);
      setIsSearching(false);
      appliedInitialSearchKey.current = matchedInitialSearch.key;
    }
    if (matchedInitialSearch) return;
    setSearchResults([]);
    setSearchLimit(SKILLS_PAGE_SIZE);
    setIsSearching(true);
    appliedInitialSearchKey.current = null;
  }, [matchedInitialSearch, searchKey]);

  useEffect(() => {
    searchRequest.current += 1;
    if (!hasQuery || trimmedQuery !== search.q?.trim()) return () => {};
    if (matchedInitialSearch && searchLimit === matchedInitialSearch.limit) {
      searchRequest.current += 1;
      setIsSearching(false);
      return () => {};
    }

    searchRequest.current += 1;
    const requestId = searchRequest.current;
    setIsSearching(true);
    setSearchError(false);
    void (async () => {
      try {
        const data = (await searchSkills({
          query: trimmedQuery,
          highlightedOnly: featuredOnly,
          categorySlug: activeCategory?.slug,
          topic: activeTopic,
          limit: searchLimit,
        })) as Array<SkillSearchEntry>;
        if (requestId === searchRequest.current) {
          setSearchResults(data);
        }
      } catch {
        if (requestId === searchRequest.current) setSearchError(true);
      } finally {
        if (requestId === searchRequest.current) {
          setIsSearching(false);
        }
      }
    })();
    return () => {
      searchRequest.current += 1;
    };
  }, [
    activeCategory?.slug,
    activeTopic,
    hasQuery,
    featuredOnly,
    matchedInitialSearch,
    searchLimit,
    searchSkills,
    search.q,
    trimmedQuery,
  ]);

  const baseItems = useMemo(() => {
    if (hasQuery) {
      return searchResults.map((entry): SkillListEntry =>
        entry.native
          ? {
              skill: entry.native.skill,
              latestVersion: entry.native.version,
              ownerHandle: entry.native.ownerHandle,
              owner: entry.native.owner,
              searchScore: entry.score,
            }
          : { external: entry, searchScore: entry.score },
      );
    }
    return listResults;
  }, [hasQuery, listResults, searchResults]);

  const sorted = useMemo(() => {
    const topicItems = activeTopic
      ? baseItems.filter(
          (entry) =>
            isExternalSkillListEntry(entry) ||
            isTrendingSkillListEntry(entry) ||
            getCatalogTopicSlugs(entry.skill.topics).includes(activeTopic),
        )
      : baseItems;
    const categoryItems = activeCategory
      ? topicItems.filter(
          (entry) =>
            isExternalSkillListEntry(entry) ||
            isTrendingSkillListEntry(entry) ||
            getSkillCategoriesForSkill(entry.skill).some(
              (category) => category.slug === activeCategory.slug,
            ),
        )
      : topicItems;
    if (!hasQuery || sort === "relevance") {
      // The canonical search action already ordered mixed results. Preserve
      // that order exactly for web/API/CLI parity.
      return categoryItems;
    }
    const multiplier = dir === "asc" ? 1 : -1;
    const results = [...categoryItems];
    results.sort((a, b) => {
      if (isTrendingSkillListEntry(a) || isTrendingSkillListEntry(b)) return 0;
      const aSkill = isExternalSkillListEntry(a) ? a.external : a.skill;
      const bSkill = isExternalSkillListEntry(b) ? b.external : b.skill;
      const aDownloads = isExternalSkillListEntry(a) ? 0 : a.skill.stats.downloads;
      const bDownloads = isExternalSkillListEntry(b) ? 0 : b.skill.stats.downloads;
      const aStars = isExternalSkillListEntry(a) ? 0 : a.skill.stats.stars;
      const bStars = isExternalSkillListEntry(b) ? 0 : b.skill.stats.stars;
      const tieBreak = () => {
        const updated = (aSkill.updatedAt - bSkill.updatedAt) * multiplier;
        if (updated !== 0) return updated;
        return aSkill.slug.localeCompare(bSkill.slug);
      };
      switch (sort) {
        case "downloads":
          return (aDownloads - bDownloads) * multiplier || tieBreak();
        case "stars":
          return (aStars - bStars) * multiplier || tieBreak();
        case "updated":
          return (
            (aSkill.updatedAt - bSkill.updatedAt) * multiplier ||
            aSkill.slug.localeCompare(bSkill.slug)
          );
        case "name":
          return (
            (aSkill.displayName.localeCompare(bSkill.displayName) ||
              aSkill.slug.localeCompare(bSkill.slug)) * multiplier
          );
        default:
          return (
            (("createdAt" in aSkill ? aSkill.createdAt : aSkill.updatedAt) -
              ("createdAt" in bSkill ? bSkill.createdAt : bSkill.updatedAt)) *
              multiplier || aSkill.slug.localeCompare(bSkill.slug)
          );
      }
    });
    return results;
  }, [activeCategory, activeTopic, baseItems, dir, hasQuery, sort]);

  useAnalyticsSearchResults({
    filter: analyticsSearchFilter(search),
    query: search.q,
    count: sorted.length,
    loading: isSearching,
    failed: searchError,
    context: "skills",
    complete: searchResults.length < searchLimit,
  });
  const isLoadingSkills = hasQuery ? isSearching && searchResults.length === 0 : isLoadingList;
  const canLoadMore = hasQuery
    ? !isSearching && searchResults.length === searchLimit && searchResults.length > 0
    : canLoadMoreList;
  const isLoadingMore = hasQuery ? isSearching && searchResults.length > 0 : isLoadingMoreList;
  const listFailed = !hasQuery && listFailedList;

  const loadMore = useCallback(() => {
    if (loadMoreInFlightRef.current || isLoadingMore || !canLoadMore) return;
    loadMoreInFlightRef.current = true;
    if (hasQuery) {
      setSearchLimit((value) => value + SKILLS_PAGE_SIZE);
    } else {
      setListStatus("loadingMore");
      void fetchPage(listCursor, fetchGeneration.current);
    }
  }, [canLoadMore, fetchPage, hasQuery, isLoadingMore, listCursor]);

  // The failed first page never advanced a cursor, so a retry just replays it. Two activations
  // can reach this callback before a rerender clears the failure, and both would replay the
  // first page under the same generation, so an older reply could overwrite the newer one.
  const retryLoad = useCallback(() => {
    if (retryInFlightRef.current || !listFailed) return;
    retryInFlightRef.current = true;
    setListStatus("loading");
    void fetchPage(null, fetchGeneration.current);
  }, [fetchPage, listFailed]);

  useEffect(() => {
    if (!isLoadingMore) {
      loadMoreInFlightRef.current = false;
    }
  }, [isLoadingMore]);

  useEffect(() => {
    if (!isLoadingSkills) {
      retryInFlightRef.current = false;
    }
  }, [isLoadingSkills]);

  useEffect(() => {
    return () => window.clearTimeout(navigateTimer.current);
  }, []);

  const onQueryChange = useCallback(
    (next: string) => {
      setQuery(next);
      window.clearTimeout(navigateTimer.current);
      const trimmed = next.trim();
      if (trimmed !== query.trim())
        manualSearch.current = { query: trimmed, consumed: {}, kinds: ["skill"] };
      navigateTimer.current = window.setTimeout(() => {
        void navigateWithManualCatalogSearch(manualSearch.current, () =>
          navigate({
            search: (prev) => {
              const hadQuery = typeof prev.q === "string" && prev.q.trim().length > 0;
              const enteringSearch = Boolean(trimmed) && !hadQuery;
              return {
                ...prev,
                q: trimmed ? next : undefined,
                ...(enteringSearch && parseSort(prev.sort) === "recommended"
                  ? { sort: undefined, dir: undefined }
                  : null),
              };
            },
            replace: true,
          }),
        );
      }, 250);
    },
    [navigate, query],
  );

  const onClearFilters = useCallback(() => {
    window.clearTimeout(navigateTimer.current);
    setQuery("");
    void navigate({
      search: (prev) => ({
        ...prev,
        q: undefined,
        category: undefined,
        topic: undefined,
        featured: undefined,
        highlighted: undefined,
      }),
      replace: true,
    });
  }, [navigate]);

  const onClearQuery = useCallback(() => {
    window.clearTimeout(navigateTimer.current);
    setQuery("");
    searchInputRef.current?.focus();
    void navigate({
      search: (prev) => {
        const clearsSearchOnlySort = parseSort(prev.sort) === "relevance";
        return {
          ...prev,
          q: undefined,
          sort: clearsSearchOnlySort ? undefined : prev.sort,
          dir: clearsSearchOnlySort ? undefined : prev.dir,
        };
      },
      replace: true,
    });
  }, [navigate, searchInputRef]);

  const onSortChange = useCallback(
    (value: string) => {
      const nextSort = parseSort(value);
      void navigate({
        search: (prev) => {
          const clearsDefaultSearchSort = hasQuery && nextSort === "recommended";
          const reusePreviousDir =
            prev.sort !== undefined &&
            prev.sort !== "recommended" &&
            prev.sort !== "default" &&
            prev.sort !== "relevance";
          return {
            ...prev,
            sort: clearsDefaultSearchSort ? undefined : nextSort,
            dir:
              clearsDefaultSearchSort || nextSort === "recommended" || nextSort === "default"
                ? undefined
                : parseDir(reusePreviousDir ? prev.dir : undefined, nextSort),
          };
        },
        replace: true,
      });
    },
    [hasQuery, navigate],
  );

  const onToggleDir = useCallback(() => {
    void navigate({
      search: (prev) => ({
        ...prev,
        dir: parseDir(prev.dir, sort) === "asc" ? "desc" : "asc",
      }),
      replace: true,
    });
  }, [navigate, sort]);

  return {
    activeCategory: activeCategory?.slug,
    activeTopic,
    canLoadMore,
    dir,
    hasQuery,
    featuredOnly,
    isLoadingMore,
    isLoadingSkills,
    listFailed,
    searchError,
    loadMore,
    onClearFilters,
    onClearQuery,
    onQueryChange,
    onSortChange,
    onToggleDir,
    query,
    retryLoad,
    sort,
    sorted,
  };
}
