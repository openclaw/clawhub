import { ApiRoutes } from "clawhub-schema/routes";
import { ArrowUpRight, Gift, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { analyticsExternalLinkParameters, emitAnalytics } from "../lib/analyticsEvents";
import { publicApiUrl, resolveAbsoluteBaseUrl } from "../lib/publicApiUrl";

type PublicPromotion = {
  slug: string;
  title: string;
  blurb: string;
  endsAt: number;
  signupUrl?: string;
  docsUrl?: string;
  launchPageUrl?: string;
};

const PROMOTIONS_POLL_INTERVAL_MS = 60_000;
const PROMOTION_DISMISSED_KEY_PREFIX = "clawhub.promotion.dismissed";

function promotionDismissedKey(promotion: PublicPromotion) {
  return `${PROMOTION_DISMISSED_KEY_PREFIX}.${promotion.slug}.${promotion.endsAt}`;
}

function isPromotionDismissed(promotion: PublicPromotion, dismissedKeys: ReadonlySet<string>) {
  const key = promotionDismissedKey(promotion);
  if (dismissedKeys.has(key)) return true;

  try {
    return window.localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function nextPromotionsRefreshDelay(promotions: PublicPromotion[], now: number) {
  return promotions.reduce(
    (delay, promotion) =>
      promotion.endsAt >= now ? Math.min(delay, promotion.endsAt - now + 1) : delay,
    PROMOTIONS_POLL_INTERVAL_MS,
  );
}

function promotionCtaUrl(promotion: PublicPromotion) {
  return resolveAbsoluteBaseUrl(
    promotion.launchPageUrl ?? promotion.signupUrl ?? promotion.docsUrl,
  );
}

function PromotionBarItem({
  promotion,
  onDismiss,
}: {
  promotion: PublicPromotion;
  onDismiss: (promotion: PublicPromotion) => void;
}) {
  const ctaUrl = promotionCtaUrl(promotion);
  const shown = useRef(false);
  useEffect(() => {
    if (!shown.current)
      emitAnalytics("popup_view", { popup_id: "promotion", ui_location: "promotion" });
    shown.current = true;
  }, []);

  return (
    <article className="promotion-bar-item">
      <div className="promotion-bar-content">
        <div className="promotion-bar-copy">
          <h3 className="promotion-bar-title">
            <Gift size={14} aria-hidden="true" className="promotion-bar-icon" />
            <span className="promotion-bar-title-copy">{promotion.title}</span>
          </h3>
          <span className="promotion-bar-separator" aria-hidden="true" />
          <span className="promotion-bar-meta">{promotion.blurb}</span>
        </div>
        {ctaUrl ? (
          <a
            className="promotion-bar-link"
            data-analytics-selection-owner="promotion"
            onClick={(event) =>
              emitAnalytics("select_content", {
                content_type: "navigation",
                content_id: `promotion:${promotion.slug}`,
                ui_location: "promotion",
                ...analyticsExternalLinkParameters(event.currentTarget, window.location.origin),
              })
            }
            href={ctaUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            Try it free <ArrowUpRight size={15} aria-hidden="true" />
          </a>
        ) : null}
      </div>
      <button
        type="button"
        className="promotion-bar-dismiss"
        aria-label={`Dismiss ${promotion.title} promotion`}
        title="Dismiss promotion"
        onClick={() => {
          emitAnalytics("popup_dismiss", {
            popup_id: "promotion",
            ui_location: "promotion",
            dismiss_method: "button",
          });
          onDismiss(promotion);
        }}
      >
        <X size={14} aria-hidden="true" />
      </button>
    </article>
  );
}

export function PromotionsBar() {
  const [promotions, setPromotions] = useState<PublicPromotion[]>([]);
  const dismissedKeys = useRef(new Set<string>());

  function dismissPromotion(promotion: PublicPromotion) {
    const key = promotionDismissedKey(promotion);
    dismissedKeys.current.add(key);
    try {
      window.localStorage.setItem(key, "1");
    } catch {
      // Persistence is optional; the current banner should still close.
    }
    setPromotions((current) => current.filter((item) => promotionDismissedKey(item) !== key));
  }

  useEffect(() => {
    let cancelled = false;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;

    function scheduleRefresh(active: PublicPromotion[]) {
      if (refreshTimer) clearTimeout(refreshTimer);
      const delay = nextPromotionsRefreshDelay(active, Date.now());
      refreshTimer = setTimeout(() => {
        if (cancelled) return;
        setPromotions((current) => current.filter((promotion) => promotion.endsAt >= Date.now()));
        void loadPromotions();
      }, delay);
    }

    async function loadPromotions() {
      try {
        const response = await fetch(publicApiUrl(ApiRoutes.promotions).toString(), {
          headers: { Accept: "application/json" },
        });
        if (!response.ok) throw new Error(`Promotions request failed: ${response.status}`);
        const payload = (await response.json()) as { promotions?: PublicPromotion[] };
        if (!Array.isArray(payload.promotions)) throw new Error("Invalid promotions response");
        const active = payload.promotions.filter(
          (promotion) => !isPromotionDismissed(promotion, dismissedKeys.current),
        );
        if (cancelled) return;
        setPromotions(active);
        scheduleRefresh(active);
      } catch {
        // Promotions are optional header content; render nothing on failure.
        if (!cancelled) scheduleRefresh([]);
      }
    }

    void loadPromotions();
    return () => {
      cancelled = true;
      if (refreshTimer) clearTimeout(refreshTimer);
    };
  }, []);

  if (promotions.length === 0) return null;

  return (
    <section className="promotion-bar" aria-labelledby="active-promotions-title">
      <h2 id="active-promotions-title" className="sr-only">
        Active promotions
      </h2>
      <div className="promotion-bar-track">
        {promotions.map((promotion) => (
          <PromotionBarItem
            key={`${promotion.slug}.${promotion.endsAt}`}
            promotion={promotion}
            onDismiss={dismissPromotion}
          />
        ))}
      </div>
    </section>
  );
}
