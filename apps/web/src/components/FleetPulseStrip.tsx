// Fleet pulse (docs/CONCEPT.md 2.2): a single narrow strip on the dashboard
// instead of a dedicated trends page — deliberately no permanent nav item.
// Three small stats in the same language as the project overview's tiles:
// vulnerabilities (with a 30-day sparkline), secrets, maintenance. The
// counts are live (computed from the `projects` list the dashboard grid
// already fetched); only the sparkline's shape needs history, from the
// lightweight daily fleet snapshot. The whole strip opens the fuller
// two-chart trends view.

import { useQuery } from '@tanstack/react-query';
import type { FleetTrendPoints, Project } from '@lazysentry/shared';
import { sustainabilityStatusFor } from '@lazysentry/shared';
import { api } from '../lib/api';
import { sparklineAreaPath, sparklinePath } from '../lib/stacked-area';
import type { Route } from '../lib/router';
import { IconBug, IconChevronRight, IconClock, IconKey } from './icons';

const SPARKLINE_WIDTH = 120;
const SPARKLINE_HEIGHT = 32;

const SUSTAIN_ORDER = ['active', 'aging', 'stale', 'dead', 'unknown'] as const;

const SUSTAIN_COLOR: Record<string, string> = {
  active: 'var(--signal-ok)',
  aging: 'var(--signal-medium)',
  stale: 'var(--text-subtle)',
  dead: 'var(--signal-critical)',
  unknown: 'var(--border-strong)',
};

export function FleetPulseStrip({
  projects,
  navigate,
}: {
  projects: Project[];
  navigate: (route: Route) => void;
}) {
  const trends = useQuery({
    queryKey: ['fleet-trends', '30d'],
    queryFn: () => api.get<FleetTrendPoints>('/api/fleet/trends?range=30d'),
    staleTime: 60_000,
  });

  // --- vulnerabilities ---
  const vulnCritical = projects.reduce((sum, p) => sum + p.countVulnCritical, 0);
  const vulnOpen = projects.reduce(
    (sum, p) => sum + p.countVulnCritical + p.countVulnHigh + p.countVulnMedium + p.countVulnLow,
    0,
  );
  const points = trends.data?.points ?? [];
  const hasHistory = points.length >= 2;
  const sparkline = points.map(
    (p) => p.countVulnCritical + p.countVulnHigh + p.countVulnMedium + p.countVulnLow,
  );
  const delta = hasHistory ? vulnOpen - sparkline[0]! : null;
  const vulnTone = vulnCritical > 0 ? 'critical' : vulnOpen > 0 ? 'high' : 'ok';

  // --- secrets ---
  const secretsVerified = projects.reduce((sum, p) => sum + p.countSecretsVerified, 0);
  const secretsOpen = projects.reduce(
    (sum, p) => sum + p.countSecretsVerified + p.countSecretsUnknown,
    0,
  );
  const secretsTone = secretsVerified > 0 ? 'critical' : secretsOpen > 0 ? 'medium' : 'ok';

  // --- maintenance ---
  const sustainCounts: Record<string, number> = { active: 0, aging: 0, stale: 0, dead: 0, unknown: 0 };
  for (const project of projects) {
    sustainCounts[sustainabilityStatusFor(project.lastCommitAt)]! += 1;
  }
  const sustainTotal = projects.length || 1;
  const sustainSummary = SUSTAIN_ORDER.filter((status) => sustainCounts[status]! > 0)
    .map((status) => `${sustainCounts[status]} ${status}`)
    .join(' · ');
  const atRisk = sustainCounts.stale! + sustainCounts.dead!;

  return (
    <button
      type="button"
      className="fleet-pulse spotlight"
      onClick={() => navigate({ name: 'trends' })}
      aria-label="Open fleet trends"
    >
      <span className={`fleet-stat pd-tone-${vulnTone}`}>
        <span className="fleet-stat-label">
          <span className="fleet-stat-icon">
            <IconBug />
          </span>
          Vulnerabilities
        </span>
        <span className="fleet-stat-row">
          <span className="fleet-stat-value">{vulnOpen}</span>
          {delta !== null && (
            <span
              className={`fleet-stat-delta ${delta < 0 ? 'is-down' : delta > 0 ? 'is-up' : ''}`}
              title="Change over the last 30 days"
            >
              {delta > 0 ? '↑' : delta < 0 ? '↓' : '±'}
              {Math.abs(delta)} in 30d
            </span>
          )}
          {hasHistory && (
            <svg
              className="fleet-sparkline"
              width={SPARKLINE_WIDTH}
              height={SPARKLINE_HEIGHT}
              viewBox={`0 0 ${SPARKLINE_WIDTH} ${SPARKLINE_HEIGHT}`}
              aria-hidden="true"
            >
              <path className="fleet-sparkline-area" d={sparklineAreaPath(sparkline, SPARKLINE_WIDTH, SPARKLINE_HEIGHT)} />
              <path
                className="fleet-sparkline-line"
                pathLength={1}
                d={sparklinePath(sparkline, SPARKLINE_WIDTH, SPARKLINE_HEIGHT)}
              />
            </svg>
          )}
        </span>
        <span className="fleet-stat-detail">
          {vulnOpen === 0
            ? 'None open'
            : vulnCritical > 0
              ? `${vulnCritical} critical`
              : 'No critical'}
          {!hasHistory && ' · collecting trend data'}
        </span>
      </span>

      <span className="fleet-pulse-divider" aria-hidden="true" />

      <span className={`fleet-stat pd-tone-${secretsTone}`}>
        <span className="fleet-stat-label">
          <span className="fleet-stat-icon">
            <IconKey />
          </span>
          Secrets
        </span>
        <span className="fleet-stat-row">
          <span className="fleet-stat-value">{secretsOpen}</span>
        </span>
        <span className="fleet-stat-detail">
          {secretsOpen === 0 ? 'None open' : `${secretsVerified} verified active`}
        </span>
      </span>

      <span className="fleet-pulse-divider" aria-hidden="true" />

      <span className={`fleet-stat fleet-stat-wide pd-tone-${atRisk > 0 ? 'medium' : 'ok'}`}>
        <span className="fleet-stat-label">
          <span className="fleet-stat-icon">
            <IconClock />
          </span>
          Maintenance
        </span>
        <span className="fleet-sustain-bar" aria-hidden="true">
          {SUSTAIN_ORDER.filter((status) => sustainCounts[status]! > 0).map((status) => (
            <span
              key={status}
              style={{ flexGrow: sustainCounts[status]! / sustainTotal, background: SUSTAIN_COLOR[status] }}
            />
          ))}
        </span>
        <span className="fleet-stat-detail">{sustainSummary || 'No projects'}</span>
      </span>

      <span className="fleet-pulse-open" aria-hidden="true">
        Trends
        <IconChevronRight />
      </span>
    </button>
  );
}
