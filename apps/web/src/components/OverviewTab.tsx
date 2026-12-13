// Overview tab (docs/CONCEPT.md 8.2): the project at a glance — four stat
// tiles that jump to the tab with the detail, the monorepo breakdown, and
// the scan history with a manual trigger.

import type { ComponentType, CSSProperties, ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Project } from '@lazysentry/shared';
import { api, ApiError, type Scan } from '../lib/api';
import { formatDateTime, formatDuration, relativeTime, shortSha } from '../lib/format';
import { scanNotes } from '../lib/scan-messages';
import { useSubprojects } from '../lib/subprojects';
import {
  IconAlertTriangle,
  IconBug,
  IconChevronRight,
  IconClock,
  IconKey,
  IconPackage,
  IconPlay,
} from './icons';
import { PaneHeader } from './PaneHeader';
import { SubprojectsCard } from './SubprojectsCard';

type JumpTarget = 'dependencies' | 'secrets';

export function OverviewTab({
  project,
  onOpenSubproject,
}: {
  project: Project;
  /** Opens a tab, filtered to a sub-project ('' = whole repository). */
  onOpenSubproject: (path: string, tab: JumpTarget) => void;
}) {
  const queryClient = useQueryClient();
  const subprojects = useSubprojects(project.id);

  const scans = useQuery({
    queryKey: ['project', project.id, 'scans'],
    queryFn: () => api.get<Scan[]>(`/api/projects/${project.id}/scans`),
  });

  const triggerScan = useMutation({
    mutationFn: () => api.post(`/api/projects/${project.id}/scans`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['project', project.id] });
      queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
  });

  const latest = scans.data?.[0];
  const busy = project.scanState !== 'idle';
  const scanned = project.lastScanId !== null;

  const vulnTotal =
    project.countVulnCritical + project.countVulnHigh + project.countVulnMedium + project.countVulnLow;
  const secretTotal = project.countSecretsVerified + project.countSecretsUnknown;
  const outdatedTotal =
    project.countOutdatedMajor + project.countOutdatedMinor + project.countOutdatedPatch;

  return (
    <div className="stack">
      <PaneHeader
        title="Overview"
        subtitle={
          latest
            ? `Last scan ${relativeTime(latest.startedAt)} · commit ${shortSha(latest.commitSha)}`
            : 'Not scanned yet'
        }
        actions={
          <button
            type="button"
            className="btn-primary pd-scan-btn"
            disabled={triggerScan.isPending || busy}
            onClick={() => triggerScan.mutate()}
          >
            {busy ? <span className="pd-btn-spinner" aria-hidden="true" /> : <IconPlay />}
            {busy ? (project.scanState === 'queued' ? 'Queued…' : 'Scanning…') : 'Run scan'}
          </button>
        }
      />

      {triggerScan.isError && (
        <p className="notice notice-error">
          {triggerScan.error instanceof ApiError
            ? triggerScan.error.message
            : 'Could not queue a scan'}
        </p>
      )}

      <div className="pd-stats">
        <StatTile
          icon={IconBug}
          label="Vulnerabilities"
          value={scanned ? vulnTotal : '—'}
          tone={
            project.countVulnCritical > 0
              ? 'critical'
              : project.countVulnHigh > 0
                ? 'high'
                : vulnTotal > 0
                  ? 'medium'
                  : scanned
                    ? 'ok'
                    : 'neutral'
          }
          detail={
            vulnTotal > 0 ? (
              <SeverityBar
                parts={[
                  ['critical', project.countVulnCritical],
                  ['high', project.countVulnHigh],
                  ['medium', project.countVulnMedium],
                  ['low', project.countVulnLow],
                ]}
              />
            ) : scanned ? (
              'None open'
            ) : null
          }
          onClick={() => onOpenSubproject('', 'dependencies')}
        />
        <StatTile
          icon={IconKey}
          label="Secrets"
          value={scanned ? secretTotal : '—'}
          tone={
            project.countSecretsVerified > 0
              ? 'critical'
              : secretTotal > 0
                ? 'medium'
                : scanned
                  ? 'ok'
                  : 'neutral'
          }
          detail={
            secretTotal > 0
              ? joinParts([
                  [project.countSecretsVerified, 'verified'],
                  [project.countSecretsUnknown, 'unverified'],
                ])
              : !project.scanSecretsEnabled
                ? 'Scanning off'
                : scanned
                  ? 'None found'
                  : null
          }
          onClick={() => onOpenSubproject('', 'secrets')}
        />
        <StatTile
          icon={IconPackage}
          label="Updates"
          value={scanned ? outdatedTotal : '—'}
          tone={project.countOutdatedMajor > 0 ? 'info' : scanned ? 'ok' : 'neutral'}
          detail={
            outdatedTotal > 0
              ? joinParts([
                  [project.countOutdatedMajor, 'major'],
                  [project.countOutdatedMinor, 'minor'],
                  [project.countOutdatedPatch, 'patch'],
                ])
              : scanned
                ? 'All up to date'
                : null
          }
          onClick={() => onOpenSubproject('', 'dependencies')}
        />
        <StatTile
          icon={IconClock}
          label="Last commit"
          value={project.lastCommitAt ? relativeTime(project.lastCommitAt) : 'unknown'}
          valueSmall
          tone={ACTIVITY[project.sustainabilityStatus].tone}
          detail={ACTIVITY[project.sustainabilityStatus].label}
        />
      </div>

      {latest &&
        scanNotes(latest).map((note) => (
          <p
            key={note}
            className={`pd-callout ${latest.status === 'failed' ? 'pd-callout-critical' : 'pd-callout-warning'}`}
          >
            <IconAlertTriangle />
            {note}
          </p>
        ))}

      {/* Only for monorepos — a single lockfile directory is just "the
          project", a list of one would add nothing. */}
      {subprojects.data && subprojects.data.length > 1 && (
        <SubprojectsCard subprojects={subprojects.data} onOpen={onOpenSubproject} />
      )}

      <section className="stack" style={{ gap: 'var(--space-2)' }}>
        <div className="pd-section-head">
          <h3>Scan history</h3>
          {scans.data && scans.data.length > 0 && (
            <span className="subtle">
              {scans.data.length} scan{scans.data.length === 1 ? '' : 's'}
            </span>
          )}
        </div>
        {scans.isLoading && <p className="muted">Loading…</p>}
        {scans.data?.length === 0 && <p className="muted">No scans yet.</p>}
        {scans.data && scans.data.length > 0 && (
          <ol className="pd-timeline">
            {scans.data.map((scan, index) => (
              <ScanRow key={scan.id} scan={scan} index={index} />
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

type Tone = 'critical' | 'high' | 'medium' | 'info' | 'ok' | 'neutral';

/** Same thresholds as SustainabilityBadge (docs/CONCEPT.md 2.2), spelled
 * out for every state — the tile always has a line to fill. */
const ACTIVITY: Record<Project['sustainabilityStatus'], { label: string; tone: Tone }> = {
  active: { label: 'Actively maintained', tone: 'ok' },
  aging: { label: 'Activity slowing down', tone: 'neutral' },
  stale: { label: 'Inactive for 1 year+', tone: 'medium' },
  dead: { label: 'Inactive for 2 years+', tone: 'high' },
  unknown: { label: 'No commit data', tone: 'neutral' },
};

function StatTile({
  icon: Icon,
  label,
  value,
  valueSmall,
  tone,
  detail,
  onClick,
}: {
  icon: ComponentType<{ className?: string }>;
  label: string;
  value: ReactNode;
  valueSmall?: boolean;
  tone: Tone;
  detail?: ReactNode;
  onClick?: () => void;
}) {
  const body = (
    <>
      <span className="pd-stat-top">
        <span className="pd-stat-icon">
          <Icon />
        </span>
        <span className="pd-stat-label">{label}</span>
        {onClick && <IconChevronRight className="pd-stat-chevron" />}
      </span>
      <span className={`pd-stat-value ${valueSmall ? 'is-small' : ''}`}>{value}</span>
      <span className="pd-stat-detail">{detail}</span>
    </>
  );
  return onClick ? (
    <button type="button" className={`pd-stat pd-tone-${tone}`} onClick={onClick}>
      {body}
    </button>
  ) : (
    <div className={`pd-stat pd-tone-${tone}`}>{body}</div>
  );
}

/** Proportional severity strip + "1 critical · 2 high". */
function SeverityBar({ parts }: { parts: [string, number][] }) {
  const total = parts.reduce((sum, [, n]) => sum + n, 0);
  return (
    <span className="pd-sevbar-wrap">
      <span className="pd-sevbar" aria-hidden="true">
        {parts
          .filter(([, n]) => n > 0)
          .map(([severity, n]) => (
            <span
              key={severity}
              className={`pd-sevbar-part pd-sev-${severity}`}
              style={{ flexGrow: n / total } as CSSProperties}
            />
          ))}
      </span>
      <span>{joinParts(parts.map(([s, n]) => [n, s]))}</span>
    </span>
  );
}

function joinParts(parts: [number, string][]): string {
  return parts
    .filter(([n]) => n > 0)
    .map(([n, label]) => `${n} ${label}`)
    .join(' · ');
}

const SCAN_STATUS: Record<Scan['status'], { label: string; tone: Tone }> = {
  running: { label: 'Running', tone: 'info' },
  completed: { label: 'Completed', tone: 'ok' },
  completed_with_warnings: { label: 'With warnings', tone: 'medium' },
  failed: { label: 'Failed', tone: 'critical' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

function ScanRow({ scan, index }: { scan: Scan; index: number }) {
  const status = SCAN_STATUS[scan.status];
  const notes = scanNotes(scan);
  const versions = scan.scannerVersions
    ? Object.entries(scan.scannerVersions)
        .map(([tool, version]) => `${tool} ${version}`)
        .join(' · ')
    : null;
  return (
    <li className={`pd-scan pd-tone-${status.tone}`} style={{ '--i': index } as CSSProperties}>
      <span className="pd-scan-dot" aria-hidden="true" />
      <div className="pd-scan-main">
        <div className="pd-scan-line">
          <strong>{status.label}</strong>
          <span className="pd-sha">{shortSha(scan.commitSha)}</span>
          <span className="pd-scan-trigger">{scan.trigger}</span>
        </div>
        {notes.map((note) => (
          <span key={note} className="pd-scan-note">
            {note}
          </span>
        ))}
      </div>
      <div className="pd-scan-meta" title={versions ?? undefined}>
        <span title={formatDateTime(scan.startedAt)}>{relativeTime(scan.startedAt)}</span>
        <span className="subtle">{formatDuration(scan.durationMs)}</span>
      </div>
    </li>
  );
}
