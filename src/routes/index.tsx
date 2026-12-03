import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback } from "react";
import { HomeAppsSection } from "../components/HomeAppsSection";
import { HomeBringSkillsSection } from "../components/HomeBringSkillsSection";
import { HomeListingSection } from "../components/HomeListingSection";
import { HomePopularPublishersSection } from "../components/HomePopularPublishersSection";
import { HomeTemplateShowcase } from "../components/HomeTemplateShowcase";
import { HomeV2FoldBottomFade } from "../components/HomeV2FoldBottomFade";
import { FeatureFlagProvider, useFeatureFlag } from "../lib/featureFlags";
import { loadInitialFeatureFlags, type InitialFeatureFlags } from "../lib/featureFlags.functions";
import {
  fetchInitialHomeListing,
  homeListingSearchFromView,
  homeListingViewFromSearch,
  parseHomeListingSearch,
  type HomeListingInitialData,
  type HomeListingView,
} from "../lib/homeListingData";
import { fetchTemplateCatalog, type PackageListItem } from "../lib/packageApi";

type HomeRouteLoaderData = {
  templates: PackageListItem<"template">[];
  initialFeatureFlags: InitialFeatureFlags;
  initialListing: HomeListingInitialData | null;
};

export const Route = createFileRoute("/")({
  validateSearch: parseHomeListingSearch,
  // The listing view is intentionally not a loader dependency: tab switches only
  // replace the URL, and HomeListingSection fetches and caches those views itself.
  // The loader reads the URL so direct links still render the requested view first.
  loader: ({ location, abortController }) =>
    loadHomeRoute(
      homeListingViewFromSearch(parseHomeListingSearch(location.search)),
      abortController.signal,
    ),
  component: SkillsHome,
});

async function loadHomeRoute(
  view: HomeListingView,
  signal: AbortSignal,
): Promise<HomeRouteLoaderData> {
  const [initialFeatureFlags, initialListing, templates] = await Promise.all([
    loadInitialFeatureFlags(),
    loadInitialHomeListing(view),
    fetchTemplateCatalog({ limit: 8, signal: AbortSignal.any([signal, AbortSignal.timeout(4000)]) })
      .then((page) => page.items)
      .catch((error) => {
        if (signal.aborted) throw error;
        return [];
      }),
  ]);
  return { initialFeatureFlags, initialListing, templates };
}

async function loadInitialHomeListing(
  view: HomeListingView,
): Promise<HomeListingInitialData | null> {
  try {
    return await fetchInitialHomeListing(view);
  } catch (error) {
    console.error("Failed to load initial home listing:", error);
    return null;
  }
}

function SkillsHome() {
  const { initialFeatureFlags, initialListing, templates } = Route.useLoaderData();

  return (
    <FeatureFlagProvider initialValues={initialFeatureFlags.values}>
      <SkillsHomeContent initialListing={initialListing} templates={templates} />
    </FeatureFlagProvider>
  );
}

function SkillsHomeContent({
  initialListing,
  templates,
}: Pick<HomeRouteLoaderData, "initialListing" | "templates">) {
  const showTestMessage = useFeatureFlag("homepageTestMessage");
  const search = Route.useSearch();
  const navigate = useNavigate({ from: "/" });
  const handleListingViewChange = useCallback(
    (view: HomeListingView) => {
      void navigate({
        search: (prev) => ({ ...prev, ...homeListingSearchFromView(view) }),
        replace: true,
        resetScroll: false,
      });
    },
    [navigate],
  );

  return (
    <main className="home-v2-main oc-app-surface">
      <HomeV2FoldBottomFade listingId="home-template-heading" />
      <HomeTemplateShowcase
        items={templates}
        lede={
          showTestMessage
            ? "Feature flag test is enabled."
            : "Ready-made Claws that get the job done"
        }
      />

      <HomeListingSection
        initialListing={initialListing}
        requestedView={homeListingViewFromSearch(search)}
        onViewChange={handleListingViewChange}
      />
      <HomePopularPublishersSection />
      <HomeAppsSection />
      <HomeBringSkillsSection />
    </main>
  );
}
