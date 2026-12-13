// "Projects in this repository" (Overview tab): for a monorepo, one row per
// directory with its own lockfile, so it is obvious at a glance which part
// of the repo the findings are in. Clicking a row opens the Dependencies
// tab filtered to it; the secrets pill opens the Secrets tab the same way.
// Paths come from scanned repository content — rendered as plain text only
// (rule 7).

import type { CSSProperties } from 'react';
import type { Severity, Subproject } from '../lib/api';
import { subprojectLabel } from '../lib/subprojects';
import { IconTile } from './IconTile';
import { IconBug, IconChevronRight, IconFolder, IconKey, IconShieldCheck } from './icons';

const SEVERITY_PILL: Record<Severity, string> = {
  critical: 'pill-critical',
  high: 'pill-high',
  medium: 'pill-medium',
  low: 'pill-info',
  unknown: 'pill-neutral',
};

const SEVERITY_ORDER: Severity[] = ['critical', 'high', 'medium', 'low', 'unknown'];

export function SubprojectsCard({
  subprojects,
  onOpen,
}: {
  subprojects: Subproject[];
  onOpen: (path: string, tab: 'dependencies' | 'secrets') => void;
}) {
  return (
    <section className="stack" style={{ gap: 'var(--space-2)' }}>
      <div className="pd-section-head">
        <h3>Projects in this repository</h3>
        <span className="subtle">{subprojects.length} lockfile directories</span>
      </div>
      <div className="pd-subprojects">
        {subprojects.map((sp, index) => {
          const vulnTotal = SEVERITY_ORDER.reduce((sum, s) => sum + sp.openVulnerabilities[s], 0);
          const clean = vulnTotal === 0 && sp.openSecrets === 0;
          return (
            <div
              key={sp.path}
              className="subproject-row"
              style={{ '--i': index } as CSSProperties}
            >
              <button
                type="button"
                className="subproject-main"
                onClick={() => onOpen(sp.path, 'dependencies')}
                title={`Show dependencies of ${subprojectLabel(sp.path)}`}
              >
                <IconTile>
                  <IconFolder />
                </IconTile>
                <span className="table-cell-stack">
                  <strong className="subproject-name">{subprojectLabel(sp.path)}</strong>
                  <span className="subtle">
                    {sp.lockfiles.join(', ')} · {sp.packageCount} package
                    {sp.packageCount === 1 ? '' : 's'}
                    {sp.outdatedCount > 0 ? ` · ${sp.outdatedCount} need updates` : ''}
                  </span>
                </span>
              </button>

              <span className="subproject-pills">
                {SEVERITY_ORDER.filter((s) => sp.openVulnerabilities[s] > 0).map((s) => (
                  <span key={s} className={`pill ${SEVERITY_PILL[s]}`} title={`${sp.openVulnerabilities[s]} ${s}`}>
                    <IconBug className="pill-icon" />
                    {sp.openVulnerabilities[s]} {s}
                  </span>
                ))}
                {sp.openSecrets > 0 && (
                  <button
                    type="button"
                    className="pill pill-critical subproject-secrets-btn"
                    onClick={() => onOpen(sp.path, 'secrets')}
                    title={`Show secrets in ${subprojectLabel(sp.path)}`}
                  >
                    <IconKey className="pill-icon" />
                    {sp.openSecrets} secret{sp.openSecrets === 1 ? '' : 's'}
                  </button>
                )}
                {clean && (
                  <span className="pill pill-ok">
                    <IconShieldCheck className="pill-icon" />
                    clean
                  </span>
                )}
              </span>

              <IconChevronRight className="subproject-chevron" aria-hidden="true" />
            </div>
          );
        })}
      </div>
    </section>
  );
}
