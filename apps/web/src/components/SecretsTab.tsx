// Secrets tab (docs/CONCEPT.md 8.2). File paths, commit messages and author
// names below come straight from scanned repository content and are never
// trustworthy — this renders them as plain text only, never
// dangerouslySetInnerHTML (docs/CONCEPT.md rule 7 / 6.2).

import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { EmptyState } from './EmptyState';
import { FilterChip } from './FilterChip';
import { PaneHeader } from './PaneHeader';
import { api, type Project, type Secret } from '../lib/api';
import { formatDateTime, shortSha } from '../lib/format';
import { subprojectLabel, subprojectOptions, useSubprojects } from '../lib/subprojects';
import { Select } from './Select';
import {
  IconCheck,
  IconFolder,
  IconKey,
  IconShieldAlert,
  IconShieldCheck,
} from './icons';

export function SecretsTab({
  project,
  subproject,
  onSubprojectChange,
}: {
  project: Project;
  /** Sub-project filter, '' for all (owned by ProjectDetail). */
  subproject: string;
  onSubprojectChange: (path: string) => void;
}) {
  const projectId = project.id;
  const queryClient = useQueryClient();
  const [showResolved, setShowResolved] = useState(false);
  const [showSuppressed, setShowSuppressed] = useState(false);

  const secrets = useQuery({
    queryKey: ['project', projectId, 'secrets'],
    queryFn: () => api.get<Secret[]>(`/api/projects/${projectId}/secrets`),
  });

  const suppress = useMutation({
    mutationFn: ({ secretId, suppressed }: { secretId: number; suppressed: boolean }) =>
      api.patch(`/api/projects/${projectId}/secrets/${secretId}`, { suppressed }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['project', projectId, 'secrets'] });
      queryClient.invalidateQueries({ queryKey: ['project', projectId] });
      queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
  });

  const subprojects = useSubprojects(projectId);
  const isMonorepo = (subprojects.data?.length ?? 0) > 1;

  // Counts below describe the selected sub-project, like the list does.
  const scoped = useMemo(
    () => (secrets.data ?? []).filter((s) => !subproject || s.subproject === subproject),
    [secrets.data, subproject],
  );

  const rows = useMemo(
    () =>
      scoped.filter(
        (s) =>
          (showResolved || s.status === 'open') &&
          (showSuppressed || s.suppressedAt === null),
      ),
    [scoped, showResolved, showSuppressed],
  );

  const openCount = scoped.filter((s) => s.status === 'open').length;
  // Suppressed secrets are excluded from the "rotate immediately" warning —
  // the user already acknowledged this one (Phase 3 suppression workflow).
  const verifiedOpenCount = scoped.filter(
    (s) => s.status === 'open' && s.isVerified && s.suppressedAt === null,
  ).length;
  const resolvedCount = scoped.filter((s) => s.status === 'resolved').length;

  // Early states keep the pane header, so the tab never looks headless.
  const bare = (content: ReactNode) => (
    <div className="stack">
      <PaneHeader title="Secrets" />
      {content}
    </div>
  );

  if (secrets.isLoading) return bare(<p className="muted">Loading…</p>);

  if ((secrets.data ?? []).length === 0) {
    if (project.lastScanId === null) {
      return bare(
        <EmptyState icon={IconFolder} message="This project has not been scanned yet." />,
      );
    }
    if (!project.scanSecretsEnabled) {
      return bare(
        <EmptyState
          icon={IconKey}
          message="Secret scanning is turned off for this project (see Settings)."
        />,
      );
    }
    return bare(<EmptyState icon={IconShieldCheck} message="No secrets found." />);
  }

  return (
    <div className="stack">
      <PaneHeader
        title="Secrets"
        subtitle={
          <>
            {openCount} open
            {verifiedOpenCount > 0 ? ` · ${verifiedOpenCount} verified` : ''}
            {resolvedCount > 0 ? ` · ${resolvedCount} resolved` : ''}
          </>
        }
      />

      {verifiedOpenCount > 0 && (
        <p className="pd-callout pd-callout-critical">
          <IconShieldAlert />
          <span>
            <strong>
              {verifiedOpenCount} credential{verifiedOpenCount === 1 ? ' is' : 's are'} active.
            </strong>{' '}
            Rotate {verifiedOpenCount === 1 ? 'it' : 'them'} now — removing{' '}
            {verifiedOpenCount === 1 ? 'it' : 'them'} from the code is not enough.
          </span>
        </p>
      )}

      <div className="pd-toolbar">
        <div className="pd-toolbar-row">
          {isMonorepo && subprojects.data && (
            <Select
              value={subproject}
              ariaLabel="Filter by project"
              options={subprojectOptions(subprojects.data)}
              onChange={onSubprojectChange}
            />
          )}
          <FilterChip
            label="Show resolved"
            active={showResolved}
            count={resolvedCount}
            onToggle={() => setShowResolved((v) => !v)}
          />
          <FilterChip
            label="Show suppressed"
            active={showSuppressed}
            onToggle={() => setShowSuppressed((v) => !v)}
          />
        </div>
      </div>

      {rows.length === 0 && (
        <EmptyState
          icon={IconShieldCheck}
          message={
            showResolved || resolvedCount === 0
              ? 'Nothing to show.'
              : `No open secrets. ${resolvedCount} resolved finding${resolvedCount === 1 ? '' : 's'} hidden — turn on “Show resolved”.`
          }
        />
      )}

      {rows.length > 0 && (
        <div className="pd-findings">
          {rows.map((secret, index) => {
            const status =
              secret.status === 'resolved'
                ? {
                    tone: 'neutral',
                    icon: IconCheck,
                    label: 'Resolved',
                    hint: 'No longer detected in the latest scan.',
                  }
                : secret.isVerified
                  ? {
                      tone: 'critical',
                      icon: IconShieldAlert,
                      label: 'Verified',
                      hint: 'This credential is currently active. Rotate it immediately — removing it from the code is not enough.',
                    }
                  : {
                      tone: 'medium',
                      icon: IconKey,
                      label: 'Unverified',
                      hint: 'No verifier available, or verification failed — review this one manually.',
                    };
            const StatusIcon = status.icon;
            return (
              <div
                key={secret.id}
                className={`pd-finding pd-tone-${status.tone} ${secret.suppressedAt !== null ? 'is-suppressed' : ''}`}
                style={{ '--i': Math.min(index, 20) } as CSSProperties}
              >
                <span className="pd-finding-icon" title={status.hint}>
                  <StatusIcon />
                </span>

                <div className="pd-finding-main">
                  <span className="pd-finding-title">
                    <strong>{secret.detectorType}</strong>
                    <span className="pd-finding-status" title={status.hint}>
                      {status.label}
                    </span>
                    {secret.suppressedAt !== null && <span className="pd-tag">suppressed</span>}
                    {isMonorepo && secret.subproject && (
                      <span className="subproject-chip" title={`Found in ${subprojectLabel(secret.subproject)}`}>
                        <IconFolder aria-hidden="true" />
                        {subprojectLabel(secret.subproject)}
                      </span>
                    )}
                  </span>
                  <span className="pd-finding-path" title={secret.filePath}>
                    {secret.filePath}
                    {secret.line !== null && <span className="subtle">:{secret.line}</span>}
                  </span>
                  <span className="pd-finding-meta">
                    <span className="pd-sha">{shortSha(secret.commitSha)}</span>
                    {secret.commitAuthor && <span>{secret.commitAuthor}</span>}
                    {secret.commitDate && <span>{formatDateTime(secret.commitDate)}</span>}
                    {secret.status === 'resolved' && secret.resolvedAt && (
                      <span>resolved {formatDateTime(secret.resolvedAt)}</span>
                    )}
                  </span>
                </div>

                <div className="pd-finding-side">
                  <code className="pd-redacted" title="Redacted — the full value is never stored">
                    {secret.redacted}
                  </code>
                  <button
                    type="button"
                    className="btn-suppress"
                    disabled={suppress.isPending}
                    onClick={() =>
                      suppress.mutate({
                        secretId: secret.id,
                        suppressed: secret.suppressedAt === null,
                      })
                    }
                  >
                    {secret.suppressedAt !== null ? 'Unsuppress' : 'Suppress'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
