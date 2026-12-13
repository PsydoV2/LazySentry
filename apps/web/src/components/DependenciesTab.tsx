// Dependencies tab (docs/CONCEPT.md 8.2): package inventory with CVE status
// and update classification, filterable and sortable, direct vs transitive
// visibly separated.

import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { EmptyState } from './EmptyState';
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
  IconFilter,
  IconFilterFilled,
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
  const [moreFiltersOpen, setMoreFiltersOpen] = useState(false);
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

  if (packages.isLoading) return <p className="muted">Loading…</p>;

  if ((packages.data ?? []).length === 0) {
    // An empty inventory means different things depending on why there is
    // no finished scan to show — "no lockfiles" only when one actually ran
    // and looked (docs/CONCEPT.md 5.7: never claim a clean result for a scan
    // that never happened).
    if (project.lastScanId === null) {
      return (
        <EmptyState icon={IconFolder} message="This project has not been scanned yet." />
      );
    }
    if (project.lastScanStatus === 'failed') {
      return (
        <EmptyState
          icon={IconAlertTriangle}
          message="The last scan failed before dependencies could be scanned."
        />
      );
    }
    return (
      <EmptyState
        icon={IconPackage}
        message="No supported lockfiles found — dependency scanning skipped."
      />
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

  return (
    <div className="stack">
      {criticalPackageCount > 0 && (
        <p className="notice notice-error">
          {criticalPackageCount} package{criticalPackageCount === 1 ? '' : 's'} affected by a
          critical vulnerability{subproject ? ` in ${subprojectLabel(subproject)}` : ''}.
        </p>
      )}

      <div className="filter-bar">
        {isMonorepo && subprojects.data && (
          <Select
            value={subproject}
            ariaLabel="Filter by project"
            options={subprojectOptions(subprojects.data)}
            onChange={onSubprojectChange}
          />
        )}
        <input
          type="search"
          placeholder="Filter by package name…"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          style={{ maxWidth: 240 }}
        />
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
        <button
          type="button"
          className={`card-icon-btn filter-toggle-btn${
            directOnly || vulnerableOnly || showSuppressed ? ' has-active-filters' : ''
          }`}
          title="More filters"
          aria-label="Toggle more filters"
          aria-pressed={moreFiltersOpen}
          onClick={() => setMoreFiltersOpen((open) => !open)}
        >
          {moreFiltersOpen ? <IconFilterFilled /> : <IconFilter />}
        </button>
        {moreFiltersOpen && (
          <>
            <label className="row" style={{ gap: 6 }}>
              <input
                type="checkbox"
                checked={directOnly}
                onChange={(event) => setDirectOnly(event.target.checked)}
              />
              Direct only
            </label>
            <label className="row" style={{ gap: 6 }}>
              <input
                type="checkbox"
                checked={vulnerableOnly}
                onChange={(event) => setVulnerableOnly(event.target.checked)}
              />
              Vulnerable only
            </label>
            <label className="row" style={{ gap: 6 }}>
              <input
                type="checkbox"
                checked={showSuppressed}
                onChange={(event) => setShowSuppressed(event.target.checked)}
              />
              Show suppressed
            </label>
          </>
        )}
        {filtersActive && (
          <button
            type="button"
            className="btn-quiet"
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

      <div className="table-summary subtle">
        <span>
          {filtersActive
            ? `${rows.length} of ${packages.data?.length ?? 0} packages`
            : `${packages.data?.length ?? 0} packages`}
          {' · '}
          {directCount} direct
          {outdatedCount > 0 ? ` · ${outdatedCount} need updates` : ''}
          {vulnerablePackages.length > 0 ? ` · ${vulnerablePackages.length} vulnerable` : ''}
        </span>
      </div>

      {rows.length === 0 ? (
        <EmptyState icon={IconPackage} message="No packages match these filters." />
      ) : (
        <div className="list">
          <div className="data-table-header">
            <SortableHeader label="Package" active={sortKey === 'name'} onClick={() => setSortKey('name')} />
            <SortableHeader
              label="Ecosystem"
              active={sortKey === 'ecosystem'}
              onClick={() => setSortKey('ecosystem')}
            />
            <span>Installed</span>
            <span>Latest</span>
            <SortableHeader
              label="Update"
              active={sortKey === 'updateType'}
              onClick={() => setSortKey('updateType')}
            />
            <span>License</span>
            <SortableHeader
              label="Vulnerabilities"
              active={sortKey === 'vulnerabilities'}
              onClick={() => setSortKey('vulnerabilities')}
            />
          </div>

          {rows.map((pkg) => {
            const vulns = vulnsFor(pkg);
            const isExpanded = expanded === pkg.id;
            return (
              <div key={pkg.id}>
                <button
                  type="button"
                  className="data-table-row"
                  onClick={() => setExpanded(isExpanded ? null : pkg.id)}
                  disabled={vulns.length === 0}
                >
                  <span className="table-cell-stack">
                    <span className="table-cell-title">
                      <span title={pkg.name}>{pkg.name}</span>
                      {pkg.isDirect === false && (
                        <span className="pill pill-neutral">transitive</span>
                      )}
                    </span>
                    {pkg.sourceFile && (
                      <span className="table-cell-path subtle" title={pkg.sourceFile}>
                        {pkg.sourceFile}
                      </span>
                    )}
                  </span>
                  <span className="subtle">{pkg.ecosystem}</span>
                  <span className="mono">{pkg.versionInstalled}</span>
                  <span className="mono">{pkg.versionLatest ?? '—'}</span>
                  <span>
                    <span className={`pill ${UPDATE_PILL[pkg.updateType]}`}>
                      <IconPackage className="pill-icon" />
                      {UPDATE_LABEL[pkg.updateType]}
                    </span>
                  </span>
                  <span className="subtle mono" title={pkg.license ?? undefined}>
                    {pkg.license ?? '—'}
                  </span>
                  <span className="row" style={{ gap: 6 }}>
                    {vulns.length > 0 ? (
                      <>
                        <span className={`pill ${SEVERITY_PILL[highestSeverity(vulns)]}`}>
                          <IconBug className="pill-icon" />
                          {vulns.length} CVE{vulns.length === 1 ? '' : 's'}
                        </span>
                        <IconChevronDown
                          className={`row-chevron ${isExpanded ? 'is-expanded' : ''}`}
                        />
                      </>
                    ) : (
                      <span className="subtle">none</span>
                    )}
                  </span>
                </button>

                {isExpanded && vulns.length > 0 && (
                  <div className="vuln-details stack">
                    {vulns.map((vuln) => (
                      <div key={vuln.id} className="vuln-detail-row">
                        <span className={`pill ${SEVERITY_PILL[vuln.severity]}`}>
                          {vuln.severity}
                        </span>
                        {vuln.suppressedAt !== null && (
                          <span className="pill pill-neutral">suppressed</span>
                        )}
                        <div className="stack" style={{ gap: 2, flex: 1 }}>
                          <span>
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
                          </span>
                          {vuln.summary && <span className="muted">{vuln.summary}</span>}
                          <span className="subtle">
                            {vuln.fixedVersion
                              ? `Fixed in ${vuln.fixedVersion}`
                              : 'No fixed version published yet'}
                            {isMonorepo && vuln.subprojects.length > 1 &&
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
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" className={`sort-header ${active ? 'is-active' : ''}`} onClick={onClick}>
      {label}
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
