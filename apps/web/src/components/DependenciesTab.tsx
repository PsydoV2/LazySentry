// Dependencies tab (docs/CONCEPT.md 8.2): package inventory with CVE status
// and update classification, filterable and sortable, direct vs transitive
// visibly separated.

import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { EmptyState } from './EmptyState';
import { FilterChip } from './FilterChip';
import { PaneHeader } from './PaneHeader';
import { SearchField } from './SearchField';
import { Select } from './Select';
import { api, type PackageEntry, type Project, type Vulnerability } from '../lib/api';
import {
  indexVulnerabilities,
  subprojectLabel,
  subprojectOptions,
  useSubprojects,
} from '../lib/subprojects';
import {
  IconAlertTriangle,
  IconBug,
  IconChevronDown,
  IconFolder,
  IconPackage,
} from './icons';

type SortKey = 'name' | 'ecosystem' | 'versionInstalled' | 'updateType' | 'vulnerabilities';

const UPDATE_LABEL: Record<PackageEntry['updateType'], string> = {
  none: 'up to date',
  patch: 'patch',
  minor: 'minor',
  major: 'major',
  unknown: 'unknown',
};

const UPDATE_PILL: Record<PackageEntry['updateType'], string> = {
  none: 'pill-ok',
  patch: 'pill-ok',
  minor: 'pill-info',
  major: 'pill-high',
  unknown: 'pill-neutral',
};

const SEVERITY_PILL: Record<Vulnerability['severity'], string> = {
  critical: 'pill-critical',
  high: 'pill-high',
  medium: 'pill-medium',
  low: 'pill-info',
  unknown: 'pill-neutral',
};

export function DependenciesTab({
  project,
  subproject,
  onSubprojectChange,
}: {
  project: Project;
  /** Sub-project filter, '' for all — owned by ProjectDetail so it carries
   * across tabs and the Overview's sub-project list can set it. */
  subproject: string;
  onSubprojectChange: (path: string) => void;
}) {
  const projectId = project.id;
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [ecosystem, setEcosystem] = useState('');
  const [directOnly, setDirectOnly] = useState(false);
  const [vulnerableOnly, setVulnerableOnly] = useState(false);
  const [showSuppressed, setShowSuppressed] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>('name');
  const [expanded, setExpanded] = useState<number | null>(null);

  const suppress = useMutation({
    mutationFn: ({ vulnId, suppressed }: { vulnId: number; suppressed: boolean }) =>
      api.patch(`/api/projects/${projectId}/vulnerabilities/${vulnId}`, { suppressed }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['project', projectId, 'vulnerabilities'] });
      queryClient.invalidateQueries({ queryKey: ['project', projectId] });
      queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
  });

  const packages = useQuery({
    queryKey: ['project', projectId, 'packages'],
    queryFn: () => api.get<PackageEntry[]>(`/api/projects/${projectId}/packages`),
  });

  const vulnerabilities = useQuery({
    queryKey: ['project', projectId, 'vulnerabilities'],
    queryFn: () =>
      api.get<Vulnerability[]>(`/api/projects/${projectId}/vulnerabilities`),
  });

  const subprojects = useSubprojects(projectId);
  const isMonorepo = (subprojects.data?.length ?? 0) > 1;

  const vulnsFor = useMemo(
    () =>
      indexVulnerabilities(
        (vulnerabilities.data ?? []).filter(
          (vuln) =>
            vuln.status === 'open' && (showSuppressed || vuln.suppressedAt === null),
        ),
      ),
    [vulnerabilities.data, showSuppressed],
  );

  /** The inventory narrowed to the selected sub-project — the summary line
   * and the critical notice describe what is on screen, not the whole repo. */
  const scopedPackages = useMemo(
    () =>
      (packages.data ?? []).filter((pkg) => !subproject || pkg.subproject === subproject),
    [packages.data, subproject],
  );

  const ecosystems = useMemo(
    () => [...new Set((packages.data ?? []).map((pkg) => pkg.ecosystem))].sort(),
    [packages.data],
  );

  const rows = useMemo(() => {
    const filtered = scopedPackages.filter((pkg) => {
      if (directOnly && !pkg.isDirect) return false;
      if (ecosystem && pkg.ecosystem !== ecosystem) return false;
      if (search && !pkg.name.toLowerCase().includes(search.toLowerCase())) {
        return false;
      }
      if (vulnerableOnly && vulnsFor(pkg).length === 0) {
        return false;
      }
      return true;
    });
    return [...filtered].sort((a, b) => {
      if (sortKey === 'updateType') {
        return updateRank(b.updateType) - updateRank(a.updateType);
      }
      if (sortKey === 'vulnerabilities') {
        return vulnRank(vulnsFor(b)) - vulnRank(vulnsFor(a));
      }
      return String(a[sortKey]).localeCompare(String(b[sortKey]));
    });
  }, [scopedPackages, directOnly, ecosystem, search, vulnerableOnly, vulnsFor, sortKey]);

  // Early states keep the pane header, so the tab never looks headless.
  const bare = (content: ReactNode) => (
    <div className="stack">
      <PaneHeader title="Dependencies" />
      {content}
    </div>
  );

  if (packages.isLoading) return bare(<p className="muted">Loading…</p>);

  if ((packages.data ?? []).length === 0) {
    // An empty inventory means different things depending on why there is
    // no finished scan to show — "no lockfiles" only when one actually ran
    // and looked (docs/CONCEPT.md 5.7: never claim a clean result for a scan
    // that never happened).
    if (project.lastScanId === null) {
      return bare(
        <EmptyState icon={IconFolder} message="This project has not been scanned yet." />,
      );
    }
    if (project.lastScanStatus === 'failed') {
      return bare(
        <EmptyState
          icon={IconAlertTriangle}
          message="The last scan failed before dependencies could be scanned."
        />,
      );
    }
    return bare(
      <EmptyState
        icon={IconPackage}
        message="No supported lockfiles found — dependency scanning skipped."
      />,
    );
  }

  const filtersActive =
    search !== '' || ecosystem !== '' || subproject !== '' || directOnly || vulnerableOnly;
  const directCount = scopedPackages.filter((pkg) => pkg.isDirect).length;
  const outdatedCount = scopedPackages.filter(
    (pkg) => pkg.updateType !== 'none' && pkg.updateType !== 'unknown',
  ).length;
  const vulnerablePackages = scopedPackages.filter((pkg) => vulnsFor(pkg).length > 0);
  const criticalPackageCount = vulnerablePackages.filter(
    (pkg) => highestSeverity(vulnsFor(pkg)) === 'critical',
  ).length;

  const summary = (
    <>
      {filtersActive
        ? `${rows.length} of ${scopedPackages.length} packages`
        : `${scopedPackages.length} packages`}
      {' · '}
      {directCount} direct
      {outdatedCount > 0 ? ` · ${outdatedCount} need updates` : ''}
      {vulnerablePackages.length > 0 ? ` · ${vulnerablePackages.length} vulnerable` : ''}
    </>
  );

  return (
    <div className="stack">
      <PaneHeader title="Dependencies" subtitle={summary} />

      {criticalPackageCount > 0 && (
        <p className="pd-callout pd-callout-critical">
          <IconAlertTriangle />
          {criticalPackageCount} package{criticalPackageCount === 1 ? ' is' : 's are'} affected by a
          critical vulnerability{subproject ? ` in ${subprojectLabel(subproject)}` : ''}.
        </p>
      )}

      <div className="pd-toolbar">
        <div className="pd-toolbar-row">
          <SearchField
            value={search}
            onChange={setSearch}
            placeholder="Search packages…"
          />
          {isMonorepo && subprojects.data && (
            <Select
              value={subproject}
              ariaLabel="Filter by project"
              options={subprojectOptions(subprojects.data)}
              onChange={onSubprojectChange}
            />
          )}
          {ecosystems.length > 1 && (
            <Select
              value={ecosystem}
              ariaLabel="Filter by ecosystem"
              options={[
                { value: '', label: 'All ecosystems' },
                ...ecosystems.map((eco) => ({ value: eco, label: eco })),
              ]}
              onChange={setEcosystem}
            />
          )}
        </div>
        <div className="pd-toolbar-row">
          <FilterChip
            label="Vulnerable"
            active={vulnerableOnly}
            count={vulnerablePackages.length}
            onToggle={() => setVulnerableOnly((v) => !v)}
          />
          <FilterChip
            label="Direct"
            active={directOnly}
            count={directCount}
            onToggle={() => setDirectOnly((v) => !v)}
          />
          <FilterChip
            label="Show suppressed"
            active={showSuppressed}
            onToggle={() => setShowSuppressed((v) => !v)}
          />
          {filtersActive && (
            <button
              type="button"
              className="pd-link"
              onClick={() => {
                setSearch('');
                setEcosystem('');
                onSubprojectChange('');
                setDirectOnly(false);
                setVulnerableOnly(false);
              }}
            >
              Clear filters
            </button>
          )}
        </div>
      </div>

      {rows.length === 0 ? (
        <EmptyState icon={IconPackage} message="No packages match these filters." />
      ) : (
        <div className="pd-table" role="table" aria-label="Packages">
          <div className="pd-table-head" role="row">
            <SortableHeader label="Package" active={sortKey === 'name'} onClick={() => setSortKey('name')} />
            <SortableHeader
              label="Version"
              active={sortKey === 'updateType'}
              onClick={() => setSortKey('updateType')}
            />
            <span role="columnheader">License</span>
            <SortableHeader
              label="Vulnerabilities"
              active={sortKey === 'vulnerabilities'}
              onClick={() => setSortKey('vulnerabilities')}
              alignEnd
            />
          </div>

          {rows.map((pkg, index) => {
            const vulns = vulnsFor(pkg);
            const isExpanded = expanded === pkg.id;
            const severity = vulns.length > 0 ? highestSeverity(vulns) : null;
            const cells = (
              <>
                <span className="pd-cell-package" role="cell">
                  <span className="pd-package-name">
                    <span title={pkg.name}>{pkg.name}</span>
                    {pkg.isDirect === false && <span className="pd-tag">transitive</span>}
                  </span>
                  <span className="pd-package-path" title={pkg.sourceFile ?? undefined}>
                    {pkg.ecosystem}
                    {pkg.sourceFile ? ` · ${pkg.sourceFile}` : ''}
                  </span>
                </span>
                <span className="pd-cell-version" role="cell">
                  <span className="pd-version">{pkg.versionInstalled}</span>
                  {pkg.versionLatest && pkg.updateType !== 'none' && (
                    <>
                      <span className="pd-version-arrow" aria-hidden="true">→</span>
                      <span className={`pd-version pd-update-${pkg.updateType}`} title={`${UPDATE_LABEL[pkg.updateType]} update`}>
                        {pkg.versionLatest}
                      </span>
                    </>
                  )}
                  {pkg.updateType === 'none' && <span className="pd-uptodate">latest</span>}
                </span>
                <span className="pd-cell-license" role="cell" title={pkg.license ?? undefined}>
                  {pkg.license ?? '—'}
                </span>
                <span className="pd-cell-vulns" role="cell">
                  {severity ? (
                    <>
                      <span className={`pill ${SEVERITY_PILL[severity]}`}>
                        <IconBug className="pill-icon" />
                        {vulns.length} {vulns.length === 1 ? 'CVE' : 'CVEs'}
                      </span>
                      <IconChevronDown className={`row-chevron ${isExpanded ? 'is-expanded' : ''}`} />
                    </>
                  ) : (
                    <span className="pd-none">—</span>
                  )}
                </span>
              </>
            );
            return (
              <div
                key={pkg.id}
                className={`pd-row-group ${isExpanded ? 'is-expanded' : ''}`}
                style={{ '--i': Math.min(index, 20) } as CSSProperties}
              >
                {severity ? (
                  <button
                    type="button"
                    className={`pd-table-row is-clickable pd-row-${severity}`}
                    aria-expanded={isExpanded}
                    onClick={() => setExpanded(isExpanded ? null : pkg.id)}
                  >
                    {cells}
                  </button>
                ) : (
                  <div className="pd-table-row" role="row">
                    {cells}
                  </div>
                )}

                {isExpanded && vulns.length > 0 && (
                  <div className="pd-vulns">
                    {vulns.map((vuln) => (
                      <div key={vuln.id} className={`pd-vuln ${vuln.suppressedAt !== null ? 'is-suppressed' : ''}`}>
                        <span className={`pill ${SEVERITY_PILL[vuln.severity]}`}>{vuln.severity}</span>
                        <div className="pd-vuln-main">
                          <span className="pd-vuln-title">
                            <a
                              href={`https://osv.dev/vulnerability/${encodeURIComponent(vuln.osvId)}`}
                              target="_blank"
                              rel="noreferrer noopener"
                            >
                              {vuln.osvId}
                            </a>
                            {vuln.aliases.length > 0 && (
                              <span className="subtle"> · {vuln.aliases.join(', ')}</span>
                            )}
                            {vuln.suppressedAt !== null && <span className="pd-tag">suppressed</span>}
                          </span>
                          {vuln.summary && <span className="pd-vuln-summary">{vuln.summary}</span>}
                          <span className="pd-vuln-meta">
                            {vuln.fixedVersion ? (
                              <span className="pd-fix">Fixed in {vuln.fixedVersion}</span>
                            ) : (
                              'No fixed version published yet'
                            )}
                            {isMonorepo &&
                              vuln.subprojects.length > 1 &&
                              ` · also in ${vuln.subprojects
                                .filter((path) => path !== pkg.subproject)
                                .map(subprojectLabel)
                                .join(', ')}`}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="btn-suppress"
                          disabled={suppress.isPending}
                          onClick={() =>
                            suppress.mutate({
                              vulnId: vuln.id,
                              suppressed: vuln.suppressedAt === null,
                            })
                          }
                        >
                          {vuln.suppressedAt !== null ? 'Unsuppress' : 'Suppress'}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function SortableHeader({
  label,
  active,
  onClick,
  alignEnd,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
  alignEnd?: boolean;
}) {
  return (
    <button
      type="button"
      role="columnheader"
      aria-sort={active ? 'descending' : 'none'}
      className={`sort-header ${active ? 'is-active' : ''} ${alignEnd ? 'is-end' : ''}`}
      onClick={onClick}
    >
      {label}
      <IconChevronDown className="sort-header-icon" />
    </button>
  );
}

function updateRank(type: PackageEntry['updateType']): number {
  return { major: 3, minor: 2, patch: 1, unknown: 0, none: -1 }[type];
}

function highestSeverity(vulns: Vulnerability[]): Vulnerability['severity'] {
  const order: Vulnerability['severity'][] = ['critical', 'high', 'medium', 'low', 'unknown'];
  for (const severity of order) {
    if (vulns.some((vuln) => vuln.severity === severity)) return severity;
  }
  return 'unknown';
}

const SEVERITY_WEIGHT: Record<Vulnerability['severity'], number> = {
  critical: 5,
  high: 4,
  medium: 3,
  low: 2,
  unknown: 1,
};

/** Worst severity first, then vulnerability count — so sorting the column
 * surfaces the packages that most need attention. */
function vulnRank(vulns: Vulnerability[]): number {
  if (vulns.length === 0) return 0;
  return SEVERITY_WEIGHT[highestSeverity(vulns)] * 1000 + vulns.length;
}
