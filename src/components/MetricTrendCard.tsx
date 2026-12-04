import { useId, useMemo, useState, type MouseEvent, type PointerEvent } from "react";
import type { MetricTrend, MetricTrendPoint } from "../lib/activityTrend";
import { formatCompactStat } from "../lib/numberFormat";

function clampPointValue(value: number) {
  if (!Number.isFinite(value) || value < 0) return 0;
  return value;
}

function formatActivityDate(day: number) {
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(day * 86_400_000));
}

function formatActivityValue(value: number, unitLabel: string) {
  const rounded = Math.max(0, Math.floor(value));
  return `${formatCompactStat(rounded)} ${unitLabel}${rounded === 1 ? "" : "s"}`;
}

function formatPointLabel(point: MetricTrendPoint, unitLabel: string) {
  return `${formatActivityDate(point.day)} · ${formatActivityValue(point.value, unitLabel)}`;
}

function buildSparkline(points: MetricTrendPoint[]) {
  const values = points.map((point) => clampPointValue(point.value));
  const max = Math.max(1, ...values);
  const width = 100;
  const height = 34;
  const topPad = 3;
  const bottomPad = 5;
  const chartHeight = height - topPad - bottomPad;
  const divisor = Math.max(1, values.length - 1);
  const coords = values.map((value, index) => {
    const x = (index / divisor) * width;
    const y = topPad + chartHeight - (value / max) * chartHeight;
    return { x, y };
  });
  const line = coords.map(({ x, y }) => `${x.toFixed(2)},${y.toFixed(2)}`).join(" ");
  const area =
    coords.length > 0
      ? `M 0 ${height} L ${coords
          .map(({ x, y }) => `${x.toFixed(2)} ${y.toFixed(2)}`)
          .join(" L ")} L ${width} ${height} Z`
      : "";
  return { line, area, coords };
}

function getNearestPointIndex(params: {
  clientX: number;
  left: number;
  width: number;
  pointCount: number;
}) {
  if (params.pointCount <= 1 || params.width <= 0) return 0;
  const ratio = Math.min(1, Math.max(0, (params.clientX - params.left) / params.width));
  return Math.round(ratio * (params.pointCount - 1));
}

export function MetricTrendCard({
  trend,
  ariaLabel,
  periodLabel,
  unitLabel,
  hideIdlePeriodLabel = false,
}: {
  trend: MetricTrend;
  ariaLabel: string;
  periodLabel?: string;
  unitLabel: "download" | "install";
  hideIdlePeriodLabel?: boolean;
}) {
  const descriptionId = useId();
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [focusIndex, setFocusIndex] = useState<number | null>(null);
  const lastIndex = trend.points.length - 1;
  const pickerIndex = Math.min(focusIndex ?? lastIndex, lastIndex);
  const pickerPoint = trend.points[pickerIndex];
  const activeIndex = hoverIndex ?? (focusIndex === null ? null : pickerIndex);
  const chart = useMemo(() => buildSparkline(trend.points), [trend.points]);
  const activePoint =
    activeIndex !== null && activeIndex >= 0 && activeIndex < trend.points.length
      ? trend.points[activeIndex]
      : null;
  const activeCoord =
    activeIndex !== null && activeIndex >= 0 && activeIndex < chart.coords.length
      ? chart.coords[activeIndex]
      : null;
  const activeLabel = activePoint
    ? formatPointLabel(activePoint, unitLabel)
    : (periodLabel ?? `${trend.days} days`);
  const showPointLabel = Boolean(activePoint) || !hideIdlePeriodLabel;

  function showNearestPoint(event: PointerEvent<SVGSVGElement> | MouseEvent<SVGSVGElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    setHoverIndex(
      getNearestPointIndex({
        clientX: event.clientX,
        left: rect.left,
        width: rect.width,
        pointCount: trend.points.length,
      }),
    );
  }

  return (
    <div className="metric-trend-card">
      <div className="metric-trend-value-row">
        <strong>{formatCompactStat(trend.total)}</strong>
        {showPointLabel ? (
          <span className="metric-trend-point-label" id={descriptionId}>
            {activeLabel}
          </span>
        ) : (
          <span className="sr-only" id={descriptionId}>
            {activeLabel}
          </span>
        )}
      </div>
      <div className="relative has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-3 has-[:focus-visible]:outline-[var(--input-focus-border)]">
        {pickerPoint && (
          <input
            className="pointer-events-none absolute inset-0 h-full w-full opacity-0"
            type="range"
            min={0}
            max={lastIndex}
            value={pickerIndex}
            aria-label={ariaLabel}
            aria-valuetext={formatPointLabel(pickerPoint, unitLabel)}
            onFocus={() => {
              setHoverIndex(null);
              setFocusIndex(lastIndex);
            }}
            onKeyDown={(event) => {
              // A range key at an endpoint does not emit a change event.
              if (
                [
                  "ArrowLeft",
                  "ArrowRight",
                  "ArrowUp",
                  "ArrowDown",
                  "Home",
                  "End",
                  "PageUp",
                  "PageDown",
                ].includes(event.key)
              ) {
                setHoverIndex(null);
              }
            }}
            onChange={(event) => {
              setHoverIndex(null);
              setFocusIndex(event.currentTarget.valueAsNumber);
            }}
            onBlur={() => setFocusIndex(null)}
          />
        )}
        <svg
          className="metric-trend-chart"
          viewBox="0 0 100 34"
          role="img"
          aria-label={ariaLabel}
          aria-describedby={descriptionId}
          preserveAspectRatio="none"
          onMouseEnter={showNearestPoint}
          onMouseMove={showNearestPoint}
          onPointerEnter={showNearestPoint}
          onPointerMove={showNearestPoint}
          onPointerLeave={() => setHoverIndex(null)}
        >
          <path className="metric-trend-area" d={chart.area} aria-hidden="true" />
          <polyline
            className="metric-trend-line"
            points={chart.line}
            vectorEffect="non-scaling-stroke"
            aria-hidden="true"
          />
          {/* Removing a node during blur can make the dialog's focus trap interrupt Tab. */}
          <line
            className="metric-trend-marker-line"
            visibility={activeCoord ? "visible" : "hidden"}
            x1={activeCoord?.x ?? 0}
            x2={activeCoord?.x ?? 0}
            y1="2"
            y2="32"
            vectorEffect="non-scaling-stroke"
            aria-hidden="true"
          />
        </svg>
      </div>
    </div>
  );
}

export function MetricTrendCardSkeleton() {
  return (
    <div className="metric-trend-card metric-trend-card-skeleton" aria-hidden="true">
      <div className="metric-trend-value-row">
        <span className="metric-trend-skeleton-total" />
        <span className="metric-trend-skeleton-label" />
      </div>
      <div className="metric-trend-skeleton-chart" />
    </div>
  );
}
