import { useBlocker } from "@tanstack/react-router";
import { useAction, useMutation, useQuery } from "convex/react";
import { useCallback, useEffect, useMemo, useRef, useState, type FocusEvent } from "react";
import { api } from "../../../convex/_generated/api";
import type { SearchInsightArgs, SearchInsightReport } from "../../../convex/lib/searchInsights";
import { REPORT_SCAN_BUDGET_EXCEEDED } from "../../../convex/lib/searchReportContract";
import type { FeaturedIntelligenceReportSchema } from "../../../packages/clawhub/src/schema/searchInsights";
import type {
  SearchReportRequest,
  SearchReportStatus,
} from "../../../packages/clawhub/src/schema/searchReports";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";
import { FeaturedEditorial } from "./FeaturedEditorial";
import { FeaturedRecommendations } from "./FeaturedRecommendations";
import { insightTime as date } from "./insightTime";

type FeaturedIntelligenceReport = typeof FeaturedIntelligenceReportSchema.infer;

function revealFocusedTableLink(event: FocusEvent<HTMLElement>) {
  const region = event.currentTarget;
  const link = event.target;
  if (!(link instanceof HTMLAnchorElement) || !link.matches(":focus-visible")) return;

  const innerLeft = region.getBoundingClientRect().left + region.clientLeft;
  const left = Math.max(0, innerLeft);
  const right = Math.min(
    region.ownerDocument.documentElement.clientWidth,
    innerLeft + region.clientWidth,
  );
  if (right <= left) return;

  const style = getComputedStyle(link);
  const pad = Math.max(
    0,
    (parseFloat(style.outlineWidth) || 0) + (parseFloat(style.outlineOffset) || 0),
  );
  const bounds = link.getBoundingClientRect();
  const start = bounds.left - pad;
  const end = bounds.right + pad;
  // If the link cannot fit, leave its already-visible portion where the reader put it.
  if (end - start > right - left && end > left && start < right) return;

  // Reveal only on focus, and only within the table. Subsequent manual scroll must stick.
  if (start < left) region.scrollLeft += Math.floor(start - left);
  else if (end > right) region.scrollLeft += Math.ceil(end - right);
}

export function SearchInsightsPage({ endDay }: { endDay?: number }) {
  const startReport = useMutation(api.searchReports.start);
  const getReport = useAction(api.searchReports.get);
  const [intelligence, setIntelligence] = useState<FeaturedIntelligenceReport | null>(null);
  const [artifactKind, setArtifactKind] = useState<"plugin" | "skill">("plugin");
  const [scope, setScope] = useState<SearchInsightArgs["scope"]>();
  const [source, setSource] = useState<SearchInsightArgs["source"]>();
  const [window, setWindow] = useState<7 | 30>(7);
  const [view, setView] = useState("all");
  const [editorialState, setEditorialState] = useState({ dirty: false, saving: false });
  const editorialStateRef = useRef(editorialState);
  editorialStateRef.current = editorialState;
  const [leavePending, setLeavePending] = useState(false);
  const leaveDecision = useRef<((leave: boolean) => void) | null>(null);
  const keepEditingRef = useRef<HTMLButtonElement>(null);
  const leaveOpener = useRef<HTMLElement | null>(null);
  const finishLeave = useCallback((leave: boolean) => {
    const resolve = leaveDecision.current;
    leaveDecision.current = null;
    if (leave) leaveOpener.current = null;
    setLeavePending(false);
    resolve?.(leave);
  }, []);
  const requestLeave = useCallback(() => {
    const { dirty, saving } = editorialStateRef.current;
    if (!dirty && !saving) return Promise.resolve(true);
    // A second navigation must not replace the destination awaiting a decision.
    if (leaveDecision.current) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      leaveOpener.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      leaveDecision.current = resolve;
      setLeavePending(true);
    });
  }, []);
  useEffect(() => {
    if (leavePending && !editorialState.dirty && !editorialState.saving) finishLeave(true);
  }, [leavePending, editorialState.dirty, editorialState.saving, finishLeave]);
  useEffect(() => () => leaveDecision.current?.(false), []);
  useBlocker({
    shouldBlockFn: async ({ next }) => {
      const { search } = next;
      const selectsSkill =
        "skill" in search && typeof search.skill === "string" && search.skill.trim().length > 0;
      const selectsPlugin =
        "plugin" in search && typeof search.plugin === "string" && search.plugin.trim().length > 0;
      // Management gives selected artifacts precedence over the requested view.
      if (
        !selectsSkill &&
        !selectsPlugin &&
        next.pathname === "/management" &&
        "view" in next.search &&
        next.search.view === "search-insights"
      ) {
        finishLeave(false);
        return false;
      }
      return !(await requestLeave());
    },
    enableBeforeUnload: editorialState.dirty || editorialState.saving,
  });
  const [refresh, setRefresh] = useState(0);
  const [readAttempt, setReadAttempt] = useState(0);
  const [failedReadId, setFailedReadId] = useState<string | null>(null);
  const [loadedReport, setReport] = useState<SearchInsightReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [job, setJob] = useState<(SearchReportStatus & { requestKey: string }) | null>(null);
  const [now, setNow] = useState(Date.now);
  const windowEnd = endDay ?? new Date(now).setUTCHours(0, 0, 0, 0);
  const lastRequest = useRef<{ requestKey: string; reportId: string } | null>(null);
  const scopeSelectRef = useRef<HTMLSelectElement>(null);
  const input = useMemo<SearchReportRequest>(
    () => ({
      view: view === "featured" ? "recommendations" : "demand",
      endDay: windowEnd,
      artifactKind,
      scope,
      source,
      window: view === "featured" ? 30 : window,
      ...(view === "featured"
        ? {}
        : {
            officialGap: view === "gaps" || view === "company",
            ...(view === "company" ? { intentKind: "company_product" as const } : {}),
          }),
    }),
    [windowEnd, artifactKind, scope, source, window, view],
  );
  const requestKey = JSON.stringify(input);
  const currentJob = job?.requestKey === requestKey ? job : null;
  const report = currentJob ? loadedReport : null;
  const status = useQuery(
    api.searchReports.status,
    currentJob
      ? {
          reportId: currentJob.reportId,
          now,
        }
      : "skip",
  );
  useEffect(() => {
    // Time alone does not invalidate a Convex query. Refresh expiry checks even
    // when an open report receives no further lifecycle updates.
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    let active = true;
    setReport(null);
    setIntelligence(null);
    setError(null);
    setFailedReadId(null);
    setJob(null);
    setNow(Date.now());
    const previous = lastRequest.current;
    void startReport({
      ...input,
      ...(refresh > 0 && previous?.requestKey === requestKey
        ? { refreshOf: previous.reportId }
        : {}),
    })
      .then((value) => {
        if (!active) return;
        lastRequest.current = { requestKey, reportId: value.reportId };
        setJob({ ...value, requestKey });
      })
      .catch(() => {
        if (active) {
          // A refresh parent may expire during admission. The next explicit
          // attempt can use normal request deduplication after any lost response.
          lastRequest.current = null;
          setError("The report could not be started. Refresh to retry.");
        }
      });
    return () => {
      active = false;
    };
  }, [startReport, input, requestKey, refresh]);
  const reportId = currentJob?.reportId;
  const phase = status === null ? undefined : (status?.status ?? currentJob?.status);
  useEffect(() => {
    if (!reportId || phase !== "ready") return undefined;
    let active = true;
    void getReport({ reportId })
      .then((value) => {
        if (!active) return;
        setFailedReadId(null);
        if (value.status !== "ready") {
          setError(reportFailure(value.status, value.failureCode, source));
          return;
        }
        if (value.view === "recommendations") {
          setIntelligence(value.report);
          setReport(value.report.searchReport);
        } else setReport(value.report);
      })
      .catch(() => {
        if (!active) return;
        // A status update can re-read a displayed result. Don't restore stale data during retry.
        setReport(null);
        setIntelligence(null);
        setFailedReadId(reportId);
      });
    return () => {
      // Changing filters stops this view from consuming a shared generation;
      // it does not cancel work another staff member may be waiting for.
      active = false;
    };
  }, [getReport, reportId, phase, source, readAttempt]);
  const retryRead = phase === "ready" && failedReadId === reportId;
  const failure =
    error ??
    (retryRead ? "The report is ready, but it could not be loaded." : null) ??
    (currentJob && status === null
      ? "This report is no longer available. Refresh to generate a new report."
      : null) ??
    (phase === "failed" || phase === "expired" || phase === "incomplete"
      ? reportFailure(phase, status?.failureCode ?? currentJob?.failureCode ?? null, source)
      : null);
  const loading = !failure && !report;
  const loadingMessage = !loading
    ? null
    : phase === "ready"
      ? "Checking current eligibility…"
      : phase === "running"
        ? view === "featured"
          ? "Analyzing ranking metrics and search context…"
          : "Analyzing search demand…"
        : "Waiting to generate the report…";
  const rows = report?.rows;
  const hasDemandFilters = scope !== undefined || source !== undefined || view !== "all";
  return (
    <div className="search-insights">
      <header className="search-insights-header">
        <div>
          <h1>ClawHub intelligence</h1>
          <p className="text-muted-foreground">
            Search demand, adoption trends and Featured recommendations for plugins and skills.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          className="aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
          aria-disabled={loading || undefined}
          onClick={() => {
            // Keep the button focusable, but don't admit another refresh while loading.
            if (loading) return;
            if (retryRead) {
              setFailedReadId(null);
              setReadAttempt((attempt) => attempt + 1);
              return;
            }
            if (status === null) lastRequest.current = null;
            setRefresh(refresh + 1);
          }}
        >
          {retryRead ? "Retry loading report" : "Refresh"}
        </Button>
      </header>
      <div className="search-insights-controls">
        <label>
          Catalog
          <select
            aria-label="Catalog"
            value={artifactKind}
            onChange={(event) => {
              const next = event.target.value as "plugin" | "skill";
              void requestLeave().then((leave) => {
                if (leave) setArtifactKind(next);
              });
            }}
          >
            <option value="plugin">Plugins</option>
            <option value="skill">Skills</option>
          </select>
        </label>
        <label>
          Search scope
          <select
            ref={scopeSelectRef}
            aria-label="Search scope"
            value={scope ?? "all"}
            onChange={(event) =>
              setScope(
                event.target.value === "all"
                  ? undefined
                  : (event.target.value as SearchInsightArgs["scope"]),
              )
            }
          >
            <option value="all">All scopes</option>
            <option value="catalog">Whole catalog</option>
            <option value="shelf">Filtered shelf</option>
            <option value="legacy">Scope unknown</option>
          </select>
        </label>
        <label>
          Source
          <select
            aria-label="Source"
            value={source ?? "all"}
            onChange={(event) =>
              setSource(
                event.target.value === "all"
                  ? undefined
                  : (event.target.value as SearchInsightArgs["source"]),
              )
            }
          >
            <option value="all">Both sources</option>
            <option value="clawhub-web">ClawHub web</option>
            <option value="openclaw-control-ui">OpenClaw Control UI</option>
          </select>
        </label>
        <label>
          Search evidence period
          <select
            aria-label="Search evidence period"
            value={view === "featured" ? 30 : window}
            disabled={view === "featured"}
            onChange={(event) => setWindow(Number(event.target.value) as 7 | 30)}
          >
            <option value={7}>Last 7 complete days</option>
            <option value={30}>Last 30 complete days</option>
          </select>
        </label>
        <label>
          View
          <select
            aria-label="View"
            value={view}
            onChange={(event) => {
              const next = event.target.value;
              void requestLeave().then((leave) => {
                if (leave) setView(next);
              });
            }}
          >
            <option value="all">All demand</option>
            <option value="gaps">Official gaps</option>
            <option value="company">Company opportunities</option>
            <option value="featured">Featured selection</option>
          </select>
        </label>
      </div>
      {view === "featured" ? (
        <FeaturedEditorial
          key={artifactKind}
          artifactKind={artifactKind}
          onNavigationStateChange={setEditorialState}
          reportRevision={intelligence?.recommendations.lineup.editorialRevision}
        />
      ) : null}
      <Dialog
        open={leavePending}
        onOpenChange={(open) => {
          if (!open) finishLeave(false);
        }}
      >
        <DialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const opener = leaveOpener.current;
            leaveOpener.current = null;
            if (opener?.isConnected && !opener.matches(":disabled")) {
              opener.focus({ preventScroll: true });
            }
          }}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            keepEditingRef.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {editorialState.saving
                ? "Saving editorial choices…"
                : "Discard unsaved editorial changes?"}
            </DialogTitle>
            <DialogDescription>
              {editorialState.saving
                ? "Wait for saving to finish before leaving."
                : "Leaving this view will discard your changes. Your saved Featured choices will not change."}
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2">
            <Button ref={keepEditingRef} variant="outline" onClick={() => finishLeave(false)}>
              Keep editing
            </Button>
            <Button
              variant="destructive"
              disabled={editorialState.saving}
              onClick={() => finishLeave(true)}
            >
              Discard changes
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      {failure ? <p role="alert">{failure}</p> : null}
      <div className={loading ? undefined : "sr-only"}>
        <p role="status" aria-label="Report progress" aria-live="polite">
          {loadingMessage}
        </p>
        {loading ? (
          <p className="text-muted-foreground">
            Analysis runs in the background. You can change filters or leave this page while it
            finishes.
          </p>
        ) : null}
      </div>
      {!failure && report ? (
        <>
          <p className="text-muted-foreground">
            Report generated {date(status?.completedAt ?? currentJob?.completedAt ?? null)}. Refresh
            to collect a new set of search-result associations.
          </p>
          <div className="search-insights-summary">
            <div>
              <strong>{report.totalSearches7d.toLocaleString()}</strong>
              <span>searches in 7 days</span>
            </div>
            <div>
              <strong>{report.sources7d["clawhub-web"].toLocaleString()}</strong>
              <span>ClawHub web</span>
            </div>
            <div>
              <strong>{report.sources7d["openclaw-control-ui"].toLocaleString()}</strong>
              <span>Control UI</span>
            </div>
            <div>
              <strong>{report.totalQueries.toLocaleString()}</strong>
              <span>matching queries</span>
            </div>
          </div>
          <p className="text-muted-foreground">
            Completed UTC days before {date(report.window.endDay)}. Aggregated through{" "}
            {date(report.coverage.dataThrough)}.
          </p>
          <p className="text-muted-foreground">
            Collection started: {date(report.coverage.collectionStartedAt)}. Earlier days have no
            collected history.
          </p>
          {report.coverage.gapStart !== null ? (
            <p role="status">
              Incomplete coverage: {date(report.coverage.gapStart)} to{" "}
              {date(report.coverage.gapEnd)}. Expired raw searches cannot be recovered.
            </p>
          ) : null}
          <p className="text-muted-foreground">
            Company classification: <strong>{report.classificationStatus}</strong>
            {report.classificationRun
              ? ` · ${report.classificationRun.model}/${report.classificationRun.modelVersion} · processed ${date(report.classificationRun.processedAt)}`
              : ". Available after a weekly rollup."}
            {report.classificationRun?.truncated
              ? " · capped shortlist; additional queries were not classified"
              : null}
          </p>
          <p className="text-muted-foreground">
            Official gaps count searches with no returned official result within the recorded scope.
            Only whole-catalog searches can identify company opportunities. Company intent is
            advisory (confidence ≥80%, at least 3 gap searches). Featured candidates require staff
            quality and security review. Trending is unchanged.
          </p>
          {artifactKind === "skill" ? (
            <p className="text-muted-foreground">
              Skill collection covers manual global, Skills catalog, and homepage Featured,
              Official, and New searches on ClawHub web. Homepage Trending filters and OpenClaw
              skill search are not collected.
            </p>
          ) : null}
          {view === "featured" && intelligence ? (
            <FeaturedRecommendations report={intelligence} />
          ) : (
            <>
              <section
                className="search-insights-table-wrap"
                aria-label="Search demand results"
                onFocusCapture={revealFocusedTableLink}
                tabIndex={0}
              >
                <table className="search-insights-table">
                  <thead>
                    <tr>
                      <th>Query</th>
                      <th>7 days</th>
                      <th>Change</th>
                      <th>30 days</th>
                      <th>Official gaps · 7d</th>
                      <th>Company intent</th>
                      <th>Featured consideration</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows?.map((row) => (
                      <tr key={`${row.artifactKind}:${row.scope}:${row.query}`}>
                        <td>
                          <a href={row.searchUrl}>{row.query}</a>
                          <small>
                            {row.scope === "legacy"
                              ? "Scope unknown"
                              : row.scope === "catalog"
                                ? "Whole catalog"
                                : "Filtered shelf"}
                          </small>
                        </td>
                        <td>{row.searches7d}</td>
                        <td>
                          {row.change7d >= 0 ? "+" : ""}
                          {row.change7d}
                          <small>
                            {row.changePercent !== null
                              ? `${row.changePercent.toFixed(0)}%`
                              : row.searches7d > 0
                                ? "New"
                                : "No change"}{" "}
                            vs previous 7d
                          </small>
                        </td>
                        <td>{row.searches30d}</td>
                        <td>{row.officialGaps7d}</td>
                        <td>
                          {row.classification ? (
                            <>
                              {row.classification.companyProductName ??
                                row.classification.intentKind.replaceAll("_", " ")}
                              <small>
                                {(row.classification.confidence * 100).toFixed(0)}% confidence
                                {row.companyOpportunity ? " · opportunity" : ""}
                              </small>
                            </>
                          ) : (
                            "Unavailable"
                          )}
                        </td>
                        <td>
                          {row.featuredCandidate ? (
                            <a href={row.featuredCandidate.url}>
                              {row.featuredCandidate.displayName}
                              <small>{row.featuredCandidate.version}</small>
                            </a>
                          ) : (
                            "—"
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
              {!rows?.length ? (
                <div className="flex flex-col items-start gap-3">
                  <p role="status">
                    {hasDemandFilters
                      ? "No search demand matches these filters. Clear demand filters to check this catalog and period."
                      : "No search demand recorded for this catalog and period. Collection starts with manually entered searches; there is no historical log backfill."}
                  </p>
                  {hasDemandFilters ? (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setScope(undefined);
                        setSource(undefined);
                        setView("all");
                        scopeSelectRef.current?.focus();
                      }}
                    >
                      Clear demand filters
                    </Button>
                  ) : null}
                </div>
              ) : null}
              {report.truncated ? (
                <p>
                  Showing the top {report.rows.length} of {report.totalQueries} queries. Narrow the
                  filters to inspect more.
                </p>
              ) : null}
            </>
          )}
          <p className="text-muted-foreground">
            Search-result associations checked: {date(report.metadataCheckedAt)}. These are current
            catalog results, not historical result snapshots. Raw searches expire after 30 days;
            daily totals after 13 months.
          </p>
        </>
      ) : null}
    </div>
  );
}

function reportFailure(
  status: SearchReportStatus["status"],
  failureCode: string | null,
  source: SearchInsightArgs["source"],
) {
  if (status === "expired") return "This report has expired. Refresh to generate a new report.";
  if (status === "incomplete")
    return "Analysis ended without a usable report. Refresh to generate a new report.";
  // Refreshing reads the same rows and fails the same way. Source is the only
  // filter that narrows the scan; scope and view are applied after it.
  if (failureCode === REPORT_SCAN_BUDGET_EXCEEDED)
    return source
      ? "This source has more search data than one report can analyze. Refreshing will not help until the report limit is raised."
      : "This selection has more search data than one report can analyze. Choose a single source, then try again.";
  return "The report could not be completed. Refresh to retry.";
}
