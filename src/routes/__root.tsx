import {
  createRootRoute,
  HeadContent,
  redirect,
  Scripts,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";
import { useEffect } from "react";
import { Toaster } from "sonner";
import { AppProviders } from "../components/AppProviders";
import { ClientOnly } from "../components/ClientOnly";
import { DeploymentDriftBanner } from "../components/DeploymentDriftBanner";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { Footer } from "../components/Footer";
import { GenericNotFoundPage } from "../components/GenericNotFoundPage";
import { GoogleAnalytics } from "../components/GoogleAnalytics";
import Header from "../components/Header";
import { PromotionsBar } from "../components/PromotionsBar";
import {
  BANNED_ACCOUNT_PATH,
  isBannedAccountAuthError,
  normalizeAuthErrorMessage,
} from "../lib/authErrorMessage";
import { getClawHubSiteUrl, SITE_DESCRIPTION, SITE_NAME, SITE_TAGLINE } from "../lib/site";
import { getThemeModeFromCookieHeader, normalizeThemeMode } from "../lib/themeCookie";
import designSystemCss from "../design-system.css?url";
import appCss from "../styles.css?url";

const OG_IMAGE_VERSION = "20261111-1";
export const Route = createRootRoute({
  beforeLoad: ({ location }) => {
    if (location.pathname === BANNED_ACCOUNT_PATH) return;
    const authError = getAuthErrorDescription(location);
    if (!authError) return;
    const message = normalizeAuthErrorMessage(authError, "");
    if (!isBannedAccountAuthError(message)) return;

    throw redirect({
      to: BANNED_ACCOUNT_PATH,
      replace: true,
    });
  },
  head: () => {
    const siteName = SITE_NAME;
    const siteDescription = SITE_DESCRIPTION;
    const socialTitle = SITE_TAGLINE;
    const imageAlt = `${socialTitle}. ${siteDescription}`;
    const siteUrl = getClawHubSiteUrl();
    const ogImage = `${siteUrl}/og.png?v=${OG_IMAGE_VERSION}`;

    return {
      meta: [
        {
          charSet: "utf-8",
        },
        {
          name: "viewport",
          content: "width=device-width, initial-scale=1",
        },
        {
          title: siteName,
        },
        {
          name: "description",
          content: siteDescription,
        },
        {
          property: "og:site_name",
          content: siteName,
        },
        {
          property: "og:type",
          content: "website",
        },
        {
          property: "og:title",
          content: socialTitle,
        },
        {
          property: "og:description",
          content: siteDescription,
        },
        {
          property: "og:image",
          content: ogImage,
        },
        {
          property: "og:image:width",
          content: "1200",
        },
        {
          property: "og:image:height",
          content: "630",
        },
        {
          property: "og:image:alt",
          content: imageAlt,
        },
        {
          name: "twitter:card",
          content: "summary_large_image",
        },
        {
          name: "twitter:title",
          content: socialTitle,
        },
        {
          name: "twitter:description",
          content: siteDescription,
        },
        {
          name: "twitter:image",
          content: ogImage,
        },
        {
          name: "twitter:image:alt",
          content: imageAlt,
        },
      ],
      links: [
        {
          rel: "stylesheet",
          href: appCss,
        },
        {
          rel: "stylesheet",
          href: designSystemCss,
        },
        {
          rel: "icon",
          href: "/favicon.ico",
          type: "image/x-icon",
        },
        {
          rel: "apple-touch-icon",
          href: "/logo192.png",
        },
        {
          rel: "manifest",
          href: "/manifest.json",
        },
      ],
    };
  },

  shellComponent: RootDocument,
  notFoundComponent: GenericNotFoundPage,
});

function getAuthErrorDescription(location: { search?: unknown; searchStr?: string }) {
  const fromSearch =
    getSearchStringValue(location.search, "error_description") ??
    getSearchStringValue(location.search, "error");
  if (fromSearch) return fromSearch;
  if (!location.searchStr) return null;
  const params = new URLSearchParams(location.searchStr);
  return params.get("error_description")?.trim() || params.get("error")?.trim() || null;
}

function getSearchStringValue(search: unknown, key: string) {
  if (!search || typeof search !== "object") return null;
  const value = (search as Record<string, unknown>)[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function RootDocument({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const initialThemeMode = normalizeThemeMode(
    (router.options.context as { initialThemeMode?: unknown } | undefined)?.initialThemeMode ??
      (typeof document === "undefined" ? undefined : getThemeModeFromCookieHeader(document.cookie)),
  );
  const initialResolvedTheme = initialThemeMode === "system" ? undefined : initialThemeMode;

  useEffect(() => {
    document.documentElement.dataset.clawhubHydrated = "true";
  }, []);

  return (
    <html
      className={initialThemeMode === "dark" ? "dark" : undefined}
      data-theme={initialResolvedTheme}
      data-theme-family="claw"
      data-theme-mode={initialThemeMode}
      data-theme-resolved={initialResolvedTheme}
      lang="en"
      suppressHydrationWarning
    >
      <head>
        <HeadContent />
      </head>
      <body>
        <AppProviders>
          <div className="app-shell">
            <PromotionsBar />
            <Header />
            <ClientOnly>
              <DeploymentDriftBanner />
            </ClientOnly>
            <RouteErrorBoundary>{children}</RouteErrorBoundary>
            <Footer />
          </div>
          <Toaster
            closeButton
            position="bottom-right"
            toastOptions={{
              classNames: {
                closeButton: "clawhub-toast-close",
              },
              style: {
                background: "var(--oc-bg-elevated)",
                color: "var(--oc-text-primary)",
                border: "1px solid var(--oc-border-subtle)",
                borderRadius: "var(--oc-radius-control)",
                fontFamily: "var(--oc-font-body)",
                paddingRight: "48px",
              },
            }}
          />
          <ClientOnly>
            <GoogleAnalytics />
          </ClientOnly>
        </AppProviders>
        <Scripts />
      </body>
    </html>
  );
}

/** Wait for the new route to commit so a reset cannot recatch the old route's error. */
function RouteErrorBoundary({ children }: { children: React.ReactNode }) {
  const pathname = useRouterState({
    select: (state) => state.resolvedLocation?.pathname ?? state.location.pathname,
  });
  const router = useRouter();
  return (
    <ErrorBoundary resetKey={pathname} onRetry={() => router.invalidate()}>
      {children}
    </ErrorBoundary>
  );
}
