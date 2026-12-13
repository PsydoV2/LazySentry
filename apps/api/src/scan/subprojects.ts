// Sub-projects of a repository (monorepos): every directory that holds its
// own lockfile is one sub-project — `frontend/package-lock.json` and
// `backend/package-lock.json` make two, `src-tauri/Cargo.lock` next to a
// root `package-lock.json` makes two more. osv-scanner already reports the
// lockfile each package came from; this module turns those paths into
// sub-projects and attributes findings to them.
//
// Attribution is read-side metadata only: a vulnerability stays one finding
// per (project, fingerprint) (rule 8 / docs/CONCEPT.md 4.1) no matter how
// many sub-projects share the vulnerable package — it just lists all of them.
//
// Pure functions only (no db import), so they are unit-testable in
// isolation; the queries that feed them live in the route/scan code.

import path from 'node:path';
import type { Severity, Subproject } from '@lazysentry/shared';
import { SCAN_DIR_PREFIX } from '../scanner/clone.js';

/** The repository root as a sub-project path. */
export const ROOT_SUBPROJECT = '.';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
/** Everything up to and including the temporary clone directory, e.g.
 * `C:/Users/x/AppData/Local/Temp/scan-<uuid>/` or `/tmp/scan-<uuid>/`. */
const SCAN_DIR_PATTERN = new RegExp(`^.*?/${SCAN_DIR_PREFIX}${UUID}/`, 'i');

/**
 * osv-scanner reports lockfile paths as absolute paths inside the temporary
 * clone, which differ on every scan and mean nothing to a user. Returns the
 * path relative to the repository root, with forward slashes.
 *
 * Also applied on read to rows written before paths were stored relative,
 * which is why the scan-dir prefix is recognized by pattern and `scanDir`
 * is optional.
 */
export function repoRelativePath(sourcePath: string | null, scanDir?: string): string | null {
  if (!sourcePath) return null;
  const normalized = sourcePath.replace(/\\/g, '/');

  if (scanDir) {
    const root = `${scanDir.replace(/\\/g, '/').replace(/\/+$/, '')}/`;
    if (normalized.startsWith(root)) return normalized.slice(root.length);
  }

  return normalized.replace(SCAN_DIR_PATTERN, '');
}

/** `apps/web/package-lock.json` → `apps/web`; a root lockfile → `.`. */
export function subprojectOf(sourceFile: string | null): string | null {
  const relative = repoRelativePath(sourceFile);
  if (!relative) return null;
  const dir = path.posix.dirname(relative);
  return dir === '' || dir === '.' ? ROOT_SUBPROJECT : dir;
}

/**
 * The sub-project a repository file (e.g. a secret's file path) belongs to:
 * the deepest sub-project directory containing it, or the root sub-project
 * if there is one. Null when no sub-project contains the file.
 */
export function subprojectForFile(
  filePath: string,
  subprojects: Iterable<string>,
): string | null {
  const file = filePath.replace(/\\/g, '/').replace(/^\.\//, '');
  let best: string | null = null;
  for (const candidate of subprojects) {
    if (candidate === ROOT_SUBPROJECT) {
      best ??= candidate;
      continue;
    }
    if (file !== candidate && !file.startsWith(`${candidate}/`)) continue;
    if (best === null || best === ROOT_SUBPROJECT || candidate.length > best.length) {
      best = candidate;
    }
  }
  return best;
}

/** Root first, then alphabetical — the order sub-projects are shown in. */
export function compareSubprojects(a: string, b: string): number {
  if (a === b) return 0;
  if (a === ROOT_SUBPROJECT) return -1;
  if (b === ROOT_SUBPROJECT) return 1;
  return a.localeCompare(b);
}

interface PackageLike {
  ecosystem: string;
  name: string;
  versionInstalled: string;
  sourceFile: string | null;
}

function packageKey(ecosystem: string, name: string, version: string): string {
  return `${ecosystem}\u0000${name}\u0000${version}`;
}

/**
 * Fallback attribution for vulnerabilities stored before sub-projects were
 * recorded at scan time: every sub-project of the latest inventory that has
 * the exact vulnerable package version installed.
 */
export function subprojectsByPackageVersion(rows: PackageLike[]): Map<string, string[]> {
  const sets = new Map<string, Set<string>>();
  for (const row of rows) {
    const subproject = subprojectOf(row.sourceFile);
    if (!subproject) continue;
    const key = packageKey(row.ecosystem, row.name, row.versionInstalled);
    const set = sets.get(key) ?? new Set<string>();
    set.add(subproject);
    sets.set(key, set);
  }
  const result = new Map<string, string[]>();
  for (const [key, set] of sets) result.set(key, [...set].sort(compareSubprojects));
  return result;
}

export function lookupPackageSubprojects(
  index: Map<string, string[]>,
  pkg: { ecosystem: string; name: string; versionInstalled: string } | null,
): string[] {
  if (!pkg) return [];
  return index.get(packageKey(pkg.ecosystem, pkg.name, pkg.versionInstalled)) ?? [];
}

const SEVERITIES: Severity[] = ['critical', 'high', 'medium', 'low', 'unknown'];

/**
 * One summary row per sub-project of the latest inventory: what it is
 * (ecosystems, lockfiles), how much it pulls in, and the open, unsuppressed
 * findings attributed to it — the same "open" definition the dashboard
 * counters use.
 */
export function summarizeSubprojects(input: {
  packages: (PackageLike & { updateType: string })[];
  vulnerabilities: { severity: string; open: boolean; subprojects: string[] }[];
  secrets: { open: boolean; subproject: string | null }[];
}): Subproject[] {
  const byPath = new Map<string, Subproject & { ecosystemSet: Set<string>; lockfileSet: Set<string> }>();

  for (const pkg of input.packages) {
    const subproject = subprojectOf(pkg.sourceFile);
    if (!subproject) continue;
    let entry = byPath.get(subproject);
    if (!entry) {
      entry = {
        path: subproject,
        ecosystems: [],
        lockfiles: [],
        packageCount: 0,
        outdatedCount: 0,
        openVulnerabilities: Object.fromEntries(SEVERITIES.map((s) => [s, 0])) as Record<
          Severity,
          number
        >,
        openSecrets: 0,
        ecosystemSet: new Set(),
        lockfileSet: new Set(),
      };
      byPath.set(subproject, entry);
    }
    entry.packageCount += 1;
    if (pkg.updateType !== 'none' && pkg.updateType !== 'unknown') entry.outdatedCount += 1;
    entry.ecosystemSet.add(pkg.ecosystem);
    const lockfile = repoRelativePath(pkg.sourceFile);
    if (lockfile) entry.lockfileSet.add(path.posix.basename(lockfile));
  }

  for (const vuln of input.vulnerabilities) {
    if (!vuln.open) continue;
    const severity = (SEVERITIES as string[]).includes(vuln.severity)
      ? (vuln.severity as Severity)
      : 'unknown';
    for (const subproject of vuln.subprojects) {
      const entry = byPath.get(subproject);
      if (entry) entry.openVulnerabilities[severity] += 1;
    }
  }

  for (const secret of input.secrets) {
    if (!secret.open || !secret.subproject) continue;
    const entry = byPath.get(secret.subproject);
    if (entry) entry.openSecrets += 1;
  }

  return [...byPath.values()]
    .sort((a, b) => compareSubprojects(a.path, b.path))
    .map(({ ecosystemSet, lockfileSet, ...summary }) => ({
      ...summary,
      ecosystems: [...ecosystemSet].sort(),
      lockfiles: [...lockfileSet].sort(),
    }));
}
