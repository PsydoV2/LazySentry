// Fleet-wide trend charts (docs/CONCEPT.md 2.2): deliberately two charts,
// not a general analytics page — severity burndown and sustainability-status
// distribution, both fleet-wide and both sourced from the daily snapshots
// scan/fleet-snapshot.ts captures. Opens as a modal over the dashboard, the
// same pattern as Settings and the audit log, reached from the dashboard's
// fleet pulse strip rather than any permanent nav item. Same split layout as
// those: the sidebar picks the chart, the pane header holds the time range.

import { useState, type ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { FleetTrendPoint, FleetTrendPoints, FleetTrendsRange } from '@lazysentry/shared';
import { EmptyState } from '../components/EmptyState';
import { IconTile } from '../components/IconTile';
import { Modal } from '../components/Modal';
import { PaneHeader } from '../components/PaneHeader';
import { formatTrendDate, TrendChart, type TrendSeries } from '../components/TrendChart';
import { IconBug, IconClock, IconTrendingUp } from '../components/icons';
import { api, ApiError } from '../lib/api';

type ChartView = 'vulnerabilities' | 'maintenance';

const RANGES: { value: FleetTrendsRange; label: string; long: string }[] = [
  { value: '30d', label: '30d', long: 'last 30 days' },
  { value: '90d', label: '90d', long: 'last 90 days' },
  { value: '1y', label: '1y', long: 'last year' },
];

// Severity is ordered, so the chart uses one warm ramp — darkest/strongest
// for critical — rather than the pills' red/orange/yellow, whose orange and
// yellow are indistinguishable as stacked areas. Values live in styles.css
// (--trend-sev-*) with a separate dark-mode set.
const SEVERITY_SERIES: { key: keyof FleetTrendPoint; label: string; color: string }[] = [
  { key: 'countVulnLow', label: 'Low', color: 'var(--trend-sev-low)' },
  { key: 'countVulnMedium', label: 'Medium', color: 'var(--trend-sev-medium)' },
  { key: 'countVulnHigh', label: 'High', color: 'var(--trend-sev-high)' },
  { key: 'countVulnCritical', label: 'Critical', color: 'var(--trend-sev-critical)' },
];

// Sustainability is a status, so it keeps the status colors (each named in
// the legend and tooltip). Healthy at the bottom, problems stacked on top.
const SUSTAINABILITY_SERIES: { key: keyof FleetTrendPoint; label: string; color: string }[] = [
  { key: 'countSustainActive', label: 'Active', color: 'var(--signal-ok)' },
  { key: 'countSustainAging', label: 'Aging', color: 'var(--signal-medium)' },
  { key: 'countSustainStale', label: 'Stale', color: 'var(--text-subtle)' },
  { key: 'countSustainDead', label: 'Dead', color: 'var(--signal-critical)' },
  { key: 'countSustainUnknown', label: 'Unknown', color: 'var(--border-strong)' },
];

function toSeries(
  points: FleetTrendPoint[],
  defs: { key: keyof FleetTrendPoint; label: string; color: string }[],
): TrendSeries[] {
  // A series that is 0 for the whole range (e.g. "Unknown") only adds
  // noise to the legend, tooltip and table.
  return defs
    .map(({ key, label, color }) => ({
      key,
      label,
      color,
      values: points.map((p) => Number(p[key]) || 0),
    }))
    .filter((s) => s.values.some((value) => value > 0));
}

/** +3 / −3 / 0, with a real minus sign. */
function signed(value: number): string {
  return value > 0 ? `+${value}` : value < 0 ? `−${Math.abs(value)}` : '0';
}

function sum(point: FleetTrendPoint, keys: (keyof FleetTrendPoint)[]): number {
  return keys.reduce((total, key) => total + (Number(point[key]) || 0), 0);
}

export function FleetTrends({ onClose }: { onClose: () => void }) {
  const [range, setRange] = useState<FleetTrendsRange>('90d');
  const [view, setView] = useState<ChartView>('vulnerabilities');

  const trends = useQuery({
    queryKey: ['fleet-trends', range],
    queryFn: () => api.get<FleetTrendPoints>(`/api/fleet/trends?range=${range}`),
    // Switching ranges keeps the current chart (dimmed) instead of flashing
    // a loading state.
    placeholderData: keepPreviousData,
  });

  const points = trends.data?.points ?? [];
  const hasHistory = points.length >= 2;
  const latest = points[points.length - 1];
  const first = points[0];
  const rangeLong = RANGES.find((r) => r.value === range)!.long;

  const vulnKeys = SEVERITY_SERIES.map((s) => s.key);
  const vulnNow = latest ? sum(latest, vulnKeys) : 0;

  const rangePicker = (
    <div className="segmented" role="group" aria-label="Time range">
      {RANGES.map(({ value, label }) => (
        <button
          key={value}
          type="button"
          className={`segmented-btn ${range === value ? 'is-active' : ''}`}
          aria-pressed={range === value}
          onClick={() => setRange(value)}
        >
          {label}
        </button>
      ))}
    </div>
  );

  let body: ReactNode = null;
  if (trends.isLoading) {
    body = <div className="skeleton trend-skeleton" />;
  } else if (trends.isError) {
    body = (
      <p className="notice notice-error">
        {trends.error instanceof ApiError ? trends.error.message : 'Could not load fleet trends.'}
      </p>
    );
  } else if (!hasHistory) {
    body = (
      <EmptyState
        icon={IconClock}
        message="Not enough history yet — a snapshot is taken once a day. Check back tomorrow."
      />
    );
  } else if (view === 'vulnerabilities') {
    const vulnFirst = sum(first!, vulnKeys);
    const totals = points.map((p) => sum(p, vulnKeys));
    const peak = Math.max(...totals);
    const peakIndex = totals.lastIndexOf(peak);
    const change = vulnNow - vulnFirst;
    body = (
      <>
        <div className="trend-stats">
          <TrendStat label="Open now" value={vulnNow} detail={`${latest!.countVulnCritical} critical · ${latest!.countVulnHigh} high`} />
          <TrendStat
            label={`Change, ${rangeLong}`}
            value={signed(change)}
            tone={change < 0 ? 'ok' : change > 0 ? 'critical' : 'neutral'}
            detail={change < 0 ? 'Burning down' : change > 0 ? 'Growing' : 'Unchanged'}
          />
          <TrendStat label="Peak" value={peak} detail={`on ${formatTrendDate(points[peakIndex]!.date, range === '1y')}`} />
        </div>
        <section className="trend-card">
          <div className="trend-card-head">
            <h3>Severity burndown</h3>
            <span className="subtle">Open vulnerabilities across all projects, by severity</span>
          </div>
          <TrendChart
            dates={points.map((p) => p.date)}
            series={toSeries(points, SEVERITY_SERIES)}
            unit="open vulnerabilities"
            ariaLabel={`Open vulnerabilities over the ${rangeLong}: ${vulnNow} today, ${change >= 0 ? 'up' : 'down'} ${Math.abs(change)}.`}
          />
        </section>
      </>
    );
  } else {
    const healthy = latest!.countSustainActive;
    const projects = sum(latest!, SUSTAINABILITY_SERIES.map((s) => s.key));
    const atRisk = latest!.countSustainStale + latest!.countSustainDead;
    const atRiskFirst = first!.countSustainStale + first!.countSustainDead;
    const change = atRisk - atRiskFirst;
    body = (
      <>
        <div className="trend-stats">
          <TrendStat label="Actively maintained" value={`${healthy} / ${projects}`} tone="ok" detail="Commit in the last 6 months" />
          <TrendStat
            label="Stale or dead"
            value={atRisk}
            tone={atRisk > 0 ? 'critical' : 'neutral'}
            detail={`${signed(change)} over the ${rangeLong}`}
          />
          <TrendStat label="Aging" value={latest!.countSustainAging} tone={latest!.countSustainAging > 0 ? 'medium' : 'neutral'} detail="Last commit 6–12 months ago" />
        </div>
        <section className="trend-card">
          <div className="trend-card-head">
            <h3>Sustainability distribution</h3>
            <span className="subtle">Projects by how recently their repository saw a commit</span>
          </div>
          <TrendChart
            dates={points.map((p) => p.date)}
            series={toSeries(points, SUSTAINABILITY_SERIES)}
            unit="projects"
            ariaLabel={`Project activity over the ${rangeLong}: ${healthy} of ${projects} active today, ${atRisk} stale or dead.`}
          />
        </section>
      </>
    );
  }

  return (
    <Modal
      title="Fleet trends"
      onClose={onClose}
      wide
      paneKey={view}
      sidebar={
        <>
          <div className="modal-sidebar-head">
            <IconTile size="lg" tone="accent">
              <IconTrendingUp />
            </IconTile>
            <div className="stack" style={{ gap: 2 }}>
              <h2>Fleet trends</h2>
              <span className="subtle">All projects, sampled daily</span>
            </div>
          </div>
          <nav className="modal-nav">
            <button
              type="button"
              className={`modal-nav-item ${view === 'vulnerabilities' ? 'is-active' : ''}`}
              onClick={() => setView('vulnerabilities')}
            >
              <IconBug className="modal-nav-icon" />
              Vulnerabilities
              {latest && <span className="modal-nav-badge">{vulnNow}</span>}
            </button>
            <button
              type="button"
              className={`modal-nav-item ${view === 'maintenance' ? 'is-active' : ''}`}
              onClick={() => setView('maintenance')}
            >
              <IconClock className="modal-nav-icon" />
              Maintenance
            </button>
          </nav>
        </>
      }
    >
      <div className="stack">
        <PaneHeader
          title={view === 'vulnerabilities' ? 'Vulnerabilities' : 'Maintenance'}
          subtitle={
            latest
              ? `${points.length} daily snapshots · latest ${formatTrendDate(latest.date, true)}`
              : 'Daily snapshots of the whole fleet'
          }
          actions={rangePicker}
        />
        <div className={`stack trend-body ${trends.isPlaceholderData ? 'is-refreshing' : ''}`}>{body}</div>
      </div>
    </Modal>
  );
}

function TrendStat({
  label,
  value,
  detail,
  tone = 'neutral',
}: {
  label: string;
  value: number | string;
  detail: string;
  tone?: 'ok' | 'medium' | 'critical' | 'neutral';
}) {
  return (
    <div className={`trend-stat pd-tone-${tone}`}>
      <span className="trend-stat-label">{label}</span>
      <span className="trend-stat-value">{value}</span>
      <span className="trend-stat-detail">{detail}</span>
    </div>
  );
}
