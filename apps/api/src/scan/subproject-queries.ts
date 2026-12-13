// Database side of sub-project attribution (scan/subprojects.ts holds the
// pure logic). Everything here reads the latest package inventory — the
// newest scan of a project that produced package rows, which is not
// necessarily its newest scan (that one may have failed or found no
// lockfiles at all), same rule as GET /api/projects/:id/packages.

import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Subproject } from '@lazysentry/shared';
import { db } from '../db/client.js';
import { packages, scans, secrets, vulnerabilities } from '../db/schema.js';
import {
  lookupPackageSubprojects,
  subprojectForFile,
  subprojectOf,
  subprojectsByPackageVersion,
  summarizeSubprojects,
} from './subprojects.js';

type PackageRow = typeof packages.$inferSelect;
type VulnerabilityRow = typeof vulnerabilities.$inferSelect;

/** Package rows of the project's latest inventory, or [] if there is none. */
export function latestInventory(projectId: number): PackageRow[] {
  const latest = db
    .select({ scanId: sql<number | null>`max(${packages.scanId})` })
    .from(packages)
    .innerJoin(scans, eq(packages.scanId, scans.id))
    .where(eq(scans.projectId, projectId))
    .get();
  if (!latest?.scanId) return [];
  return db
    .select()
    .from(packages)
    .where(eq(packages.scanId, latest.scanId))
    .orderBy(packages.ecosystem, packages.name)
    .all();
}

/**
 * Sub-project count per project for the dashboard cards, in one query over
 * every project's latest inventory (distinct lockfiles, folded into
 * directories here).
 */
export function subprojectCountsByProject(): Map<number, number> {
  const latestScanIds = db
    .select({ scanId: sql<number>`max(${packages.scanId})` })
    .from(packages)
    .innerJoin(scans, eq(packages.scanId, scans.id))
    .groupBy(scans.projectId);

  const rows = db
    .select({ projectId: scans.projectId, sourceFile: packages.sourceFile })
    .from(packages)
    .innerJoin(scans, eq(packages.scanId, scans.id))
    .where(inArray(packages.scanId, latestScanIds))
    .groupBy(scans.projectId, packages.sourceFile)
    .all();

  const dirs = new Map<number, Set<string>>();
  for (const row of rows) {
    const subproject = subprojectOf(row.sourceFile);
    if (!subproject) continue;
    const set = dirs.get(row.projectId) ?? new Set<string>();
    set.add(subproject);
    dirs.set(row.projectId, set);
  }
  return new Map([...dirs].map(([projectId, set]) => [projectId, set.size]));
}

/**
 * Attribution helpers bound to one project's latest inventory, so a route
 * that maps many findings loads that inventory once.
 */
export function subprojectAttribution(projectId: number, inventory = latestInventory(projectId)) {
  const paths = new Set<string>();
  for (const row of inventory) {
    const subproject = subprojectOf(row.sourceFile);
    if (subproject) paths.add(subproject);
  }
  let fallbackIndex: Map<string, string[]> | null = null;

  return {
    paths,
    forVulnerability(
      row: VulnerabilityRow,
      pkg: Pick<PackageRow, 'ecosystem' | 'name' | 'versionInstalled'> | null,
    ): string[] {
      if (row.subprojects) return row.subprojects;
      // Stored before sub-projects were recorded at scan time.
      fallbackIndex ??= subprojectsByPackageVersion(inventory);
      return lookupPackageSubprojects(fallbackIndex, pkg);
    },
    forFile(filePath: string): string | null {
      return subprojectForFile(filePath, paths);
    },
  };
}

/** GET /api/projects/:id/subprojects */
export function projectSubprojects(projectId: number): Subproject[] {
  const inventory = latestInventory(projectId);
  if (inventory.length === 0) return [];
  const attribution = subprojectAttribution(projectId, inventory);

  const openVulns = db
    .select({ vulnerability: vulnerabilities, package: packages })
    .from(vulnerabilities)
    .leftJoin(packages, eq(vulnerabilities.packageId, packages.id))
    .where(
      and(
        eq(vulnerabilities.projectId, projectId),
        eq(vulnerabilities.status, 'open'),
        isNull(vulnerabilities.suppressedAt),
      ),
    )
    .all();

  const openSecrets = db
    .select({ filePath: secrets.filePath })
    .from(secrets)
    .where(
      and(
        eq(secrets.projectId, projectId),
        eq(secrets.status, 'open'),
        isNull(secrets.suppressedAt),
      ),
    )
    .all();

  return summarizeSubprojects({
    packages: inventory,
    vulnerabilities: openVulns.map((row) => ({
      severity: row.vulnerability.severity,
      open: true,
      subprojects: attribution.forVulnerability(row.vulnerability, row.package),
    })),
    secrets: openSecrets.map((row) => ({
      open: true,
      subproject: attribution.forFile(row.filePath),
    })),
  });
}
