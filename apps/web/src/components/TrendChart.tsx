// Stacked-area trend chart for the fleet trends modal. Plain SVG for the
// areas (stretched to the card's width), HTML for everything with text —
// axis labels, crosshair, tooltip — so type never distorts with the plot.
//
// Hover / keyboard: a vertical crosshair snaps to the nearest day and one
// tooltip lists every series at that day (values first). Arrow keys move it
// when the plot has focus. A "Table" toggle shows the same numbers without
// hovering at all.

import { useMemo, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { niceTicks, stackedAreaPaths } from '../lib/stacked-area';

export interface TrendSeries {
  key: string;
  label: string;
  /** CSS color for the area (a custom property is fine). */
  color: string;
  values: number[];
}

const PLOT_WIDTH = 1000;
const PLOT_HEIGHT = 220;

export function formatTrendDate(date: string, withYear = false): string {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(year ?? 2000, (month ?? 1) - 1, day ?? 1).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(withYear ? { year: 'numeric' } : {}),
  });
}

export function TrendChart({
  dates,
  series,
  unit,
  ariaLabel,
}: {
  dates: string[];
  /** Bottom-to-top stacking order. */
  series: TrendSeries[];
  /** Noun for the total, e.g. "vulnerabilities". */
  unit: string;
  ariaLabel: string;
}) {
  const [active, setActive] = useState<number | null>(null);
  const [showTable, setShowTable] = useState(false);
  const n = dates.length;

  const totals = useMemo(
    () => dates.map((_, i) => series.reduce((sum, s) => sum + (s.values[i] ?? 0), 0)),
    [dates, series],
  );
  const ticks = niceTicks(Math.max(0, ...totals));
  const axisMax = ticks[ticks.length - 1]!;
  const paths = stackedAreaPaths(
    series.map((s) => s.values),
    PLOT_WIDTH,
    PLOT_HEIGHT,
    axisMax,
  );

  // A handful of evenly spaced date labels along the bottom.
  const labelCount = Math.min(n, 5);
  const xLabels = Array.from({ length: labelCount }, (_, i) =>
    Math.round((i * (n - 1)) / Math.max(1, labelCount - 1)),
  );

  function pick(event: PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    setActive(Math.round(ratio * (n - 1)));
  }

  function step(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault();
    setActive((current) => {
      const from = current ?? n - 1;
      if (event.key === 'Home') return 0;
      if (event.key === 'End') return n - 1;
      return Math.min(n - 1, Math.max(0, from + (event.key === 'ArrowRight' ? 1 : -1)));
    });
  }

  const activeRatio = active === null ? 0 : n > 1 ? active / (n - 1) : 0;

  return (
    <div className="trend-chart">
      <div className="trend-chart-frame">
        <div className="trend-chart-yaxis" aria-hidden="true">
          {ticks
            .slice()
            .reverse()
            .map((tick) => (
              <span key={tick}>{tick}</span>
            ))}
        </div>

        <div
          className="trend-chart-plot"
          tabIndex={0}
          role="img"
          aria-label={ariaLabel}
          onPointerMove={pick}
          onPointerDown={pick}
          onPointerLeave={() => setActive(null)}
          onFocus={() => setActive((current) => current ?? n - 1)}
          onBlur={() => setActive(null)}
          onKeyDown={step}
        >
          <div className="trend-chart-grid" aria-hidden="true">
            {ticks.map((tick) => (
              <span key={tick} />
            ))}
          </div>

          <svg
            viewBox={`0 0 ${PLOT_WIDTH} ${PLOT_HEIGHT}`}
            preserveAspectRatio="none"
            className="trend-chart-svg"
            aria-hidden="true"
          >
            {paths.map((d, i) => (
              <path
                key={series[i]!.key}
                d={d}
                fill={series[i]!.color}
                stroke="var(--surface)"
                strokeWidth={2}
                vectorEffect="non-scaling-stroke"
                strokeLinejoin="round"
              />
            ))}
          </svg>

          {active !== null && (
            <>
              <span
                className="trend-chart-crosshair"
                style={{ left: `${activeRatio * 100}%` }}
                aria-hidden="true"
              />
              <div
                className={`trend-chart-tooltip ${activeRatio > 0.6 ? 'is-left' : ''}`}
                style={{ '--x': `${activeRatio * 100}%` } as CSSProperties}
                role="status"
              >
                <span className="trend-chart-tooltip-date">{formatTrendDate(dates[active]!, true)}</span>
                <span className="trend-chart-tooltip-total">
                  <strong>{totals[active]}</strong> {unit}
                </span>
                {series
                  .slice()
                  .reverse()
                  .map((s) => (
                    <span key={s.key} className="trend-chart-tooltip-row">
                      <span className="trend-chart-key" style={{ background: s.color }} />
                      <strong>{s.values[active] ?? 0}</strong>
                      <span>{s.label}</span>
                    </span>
                  ))}
              </div>
            </>
          )}
        </div>
      </div>

      <div className="trend-chart-xaxis" aria-hidden="true">
        {xLabels.map((index, i) => (
          <span
            key={`${index}-${i}`}
            style={{ left: `${n > 1 ? (index / (n - 1)) * 100 : 0}%` }}
            className={i === 0 ? 'is-first' : i === xLabels.length - 1 ? 'is-last' : ''}
          >
            {formatTrendDate(dates[index]!)}
          </span>
        ))}
      </div>

      <div className="trend-chart-foot">
        <div className="trend-chart-legend">
          {series
            .slice()
            .reverse()
            .map((s) => (
              <span key={s.key} className="trend-chart-legend-item">
                <span className="trend-chart-swatch" style={{ background: s.color }} />
                {s.label}
                <strong>{s.values[n - 1] ?? 0}</strong>
              </span>
            ))}
        </div>
        <button
          type="button"
          className="pd-link"
          aria-expanded={showTable}
          onClick={() => setShowTable((current) => !current)}
        >
          {showTable ? 'Hide table' : 'Show as table'}
        </button>
      </div>

      {showTable && (
        <div className="trend-chart-table-wrap">
          <table className="trend-chart-table">
            <thead>
              <tr>
                <th scope="col">Date</th>
                {series
                  .slice()
                  .reverse()
                  .map((s) => (
                    <th key={s.key} scope="col">
                      {s.label}
                    </th>
                  ))}
                <th scope="col">Total</th>
              </tr>
            </thead>
            <tbody>
              {dates
                .map((date, i) => ({ date, i }))
                .reverse()
                .map(({ date, i }) => (
                  <tr key={date}>
                    <th scope="row">{formatTrendDate(date, true)}</th>
                    {series
                      .slice()
                      .reverse()
                      .map((s) => (
                        <td key={s.key}>{s.values[i] ?? 0}</td>
                      ))}
                    <td>
                      <strong>{totals[i]}</strong>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
