// Sub-projects of a monorepo (one per directory with its own lockfile, see
// apps/api/src/scan/subprojects.ts). Shared by the Overview, Dependencies
// and Secrets tabs so they all read the same list and label it the same way.

import { useQuery } from '@tanstack/react-query';
import { api, type PackageEntry, type Subproject, type Vulnerability } from './api';
import type { SelectOption } from '../components/Select';

export const ROOT_SUBPROJECT = '.';

/** "." reads as nothing to a user — the root shows as "Root". */
export function subprojectLabel(path: string): string {
  return path === ROOT_SUBPROJECT ? 'Root' : path;
}

export function useSubprojects(projectId: number) {
  return useQuery({
    queryKey: ['project', projectId, 'subprojects'],
    queryFn: () => api.get<Subproject[]>(`/api/projects/${projectId}/subprojects`),
  });
}

/** Options for a sub-project filter; '' means all of them. */
export function subprojectOptions(subprojects: Subproject[]): SelectOption<string>[] {
  return [
    { value: '', label: 'All projects' },
    ...subprojects.map((sp) => ({ value: sp.path, label: subprojectLabel(sp.path) })),
  ];
}

/**
 * Open vulnerabilities per package row. A finding is keyed by package +
 * sub-project, so the same package name in two sub-projects only shows the
 * CVEs actually attributed to that sub-project. Findings without any
 * attribution (should not happen after a fresh scan) fall back to matching
 * the package name in every sub-project.
 */
export function indexVulnerabilities(vulns: Vulnerability[]): (pkg: PackageEntry) => Vulnerability[] {
  const map = new Map<string, Vulnerability[]>();
  const push = (key: string, vuln: Vulnerability) => {
    const list = map.get(key) ?? [];
    list.push(vuln);
    map.set(key, list);
  };
  for (const vuln of vulns) {
    const base = `${vuln.packageEcosystem ?? ''}::${vuln.packageName ?? ''}`;
    if (vuln.subprojects.length === 0) push(`${base}::*`, vuln);
    for (const subproject of vuln.subprojects) push(`${base}::${subproject}`, vuln);
  }
  return (pkg) => {
    const base = `${pkg.ecosystem}::${pkg.name}`;
    return [...(map.get(`${base}::${pkg.subproject ?? ''}`) ?? []), ...(map.get(`${base}::*`) ?? [])];
  };
}
