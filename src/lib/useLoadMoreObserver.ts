import { useEffect, useRef } from "react";

export function useLoadMoreObserver(enabled: boolean, loadMore: () => void | Promise<void>) {
  const targetRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!enabled || typeof IntersectionObserver === "undefined") return undefined;
    const target = targetRef.current;
    if (!target) return undefined;
    // Disconnecting does not discard intersection entries already queued for delivery.
    let active = true;
    const observer = new IntersectionObserver(
      (entries) => {
        if (active && entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect();
          void loadMore();
        }
      },
      { rootMargin: "200px" },
    );
    observer.observe(target);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [enabled, loadMore]);

  return targetRef;
}
