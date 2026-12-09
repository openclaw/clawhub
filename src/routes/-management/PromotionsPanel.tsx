import { usePaginatedQuery, type UsePaginatedQueryReturnType } from "convex/react";
import { useLayoutEffect, useState, type ComponentProps } from "react";
import { api } from "../../../convex/_generated/api";
import { ErrorBoundary } from "../../components/ErrorBoundary";
import { PromotionsPage } from "./PromotionsPage";

type PromotionQuery = Pick<
  UsePaginatedQueryReturnType<typeof api.promotions.listForStaff>,
  "results" | "status" | "loadMore"
>;
type Props = Pick<ComponentProps<typeof PromotionsPage>, "onCreate" | "onUpdate" | "onSetStatus">;

export function PromotionsPanel(props: Props) {
  const [result, setResult] = useState<PromotionQuery | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  return (
    <>
      {/* A failed subscription must not unmount the editor and discard its draft. */}
      <ErrorBoundary key={attempt} fallback={<PromotionQueryError onError={setLoadError} />}>
        <PromotionQuerySubscription onResult={setResult} />
      </ErrorBoundary>
      <PromotionsPage
        {...props}
        promotions={result?.status === "LoadingFirstPage" ? undefined : result?.results}
        pageStatus={result?.status ?? "LoadingFirstPage"}
        loadError={loadError}
        onRetry={() => {
          setLoadError(false);
          setResult(null);
          setAttempt((previous) => previous + 1);
        }}
        onLoadMore={() => result?.loadMore(25)}
      />
    </>
  );
}

function PromotionQuerySubscription({ onResult }: { onResult: (result: PromotionQuery) => void }) {
  const { results, status, loadMore } = usePaginatedQuery(
    api.promotions.listForStaff,
    {},
    { initialNumItems: 25 },
  );
  useLayoutEffect(
    () => onResult({ results, status, loadMore }),
    [onResult, results, status, loadMore],
  );
  return null;
}

function PromotionQueryError({ onError }: { onError: (failed: boolean) => void }) {
  useLayoutEffect(() => onError(true), [onError]);
  return null;
}
