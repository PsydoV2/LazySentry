import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

// Runs the real persist step and the real queries against a migrated
// database: a monorepo with two lockfiles that share one vulnerable package.

const testDir = mkdtempSync(path.join(tmpdir(), 'lazysentry-test-'));
process.env.DATABASE_PATH = path.join(testDir, 'test.db');
process.env.APP_ENCRYPTION_KEY ??= 'a'.repeat(64);

const { closeDb, db, runMigrations } = await import('../db/client.js');
const { packages, projects, scans, secrets, vulnerabilities } = await import('../db/schema.js');
const { persistDependencyResults } = await import('./run-scan.js');
const { projectSubprojects, subprojectAttribution, subprojectCountsByProject } = await import(
  './subproject-queries.js'
);
const { eq } = await import('drizzle-orm');

const SCAN_DIR = '/tmp/scan-0b6f4c2e-9a51-4d3c-8e7f-2a1b3c4d5e6f';

function createProject(name: string): number {
  return db
    .insert(projects)
    .values({ name, fullName: `acme/${name}`, cloneUrl: `https://example.test/${name}`, addedAt: new Date() })
    .returning({ id: projects.id })
    .get().id;
}

function createScan(projectId: number): number {
  return db
    .insert(scans)
    .values({ projectId, status: 'completed', trigger: 'manual' })
    .returning({ id: scans.id })
    .get().id;
}

const lodashVuln = { id: 'GHSA-35jh-r3h4-6jhm', summary: 'Command injection in lodash' };

function monorepoOutput(webLodashVulnerable: boolean) {
  return {
    results: [
      {
        source: { path: `${SCAN_DIR}/web/package-lock.json`, type: 'lockfile' },
        packages: [
          {
            package: { name: 'lodash', version: '4.17.20', ecosystem: 'npm' },
            vulnerabilities: webLodashVulnerable ? [lodashVuln] : [],
          },
          { package: { name: 'react', version: '19.0.0', ecosystem: 'npm' } },
        ],
      },
      {
        source: { path: `${SCAN_DIR}/api/package-lock.json`, type: 'lockfile' },
        packages: [
          {
            package: { name: 'lodash', version: '4.17.20', ecosystem: 'npm' },
            vulnerabilities: [lodashVuln],
          },
        ],
      },
    ],
  };
}

beforeAll(() => {
  runMigrations();
});

beforeEach(() => {
  db.delete(vulnerabilities).run();
  db.delete(secrets).run();
  db.delete(packages).run();
  db.delete(scans).run();
  db.delete(projects).run();
});

afterAll(() => {
  closeDb();
  rmSync(testDir, { recursive: true, force: true });
});

describe('sub-project attribution', () => {
  it('stores lockfile paths relative to the repository root', () => {
    const projectId = createProject('mono');
    const scanId = createScan(projectId);
    persistDependencyResults(projectId, scanId, monorepoOutput(true), new Map(), new Map(), SCAN_DIR);

    const files = db
      .selectDistinct({ sourceFile: packages.sourceFile })
      .from(packages)
      .all()
      .map((row) => row.sourceFile)
      .sort();
    expect(files).toEqual(['api/package-lock.json', 'web/package-lock.json']);
  });

  it('keeps a vulnerability shared by two sub-projects as one finding listing both', () => {
    const projectId = createProject('mono');
    const scanId = createScan(projectId);
    persistDependencyResults(projectId, scanId, monorepoOutput(true), new Map(), new Map(), SCAN_DIR);

    const rows = db.select().from(vulnerabilities).where(eq(vulnerabilities.projectId, projectId)).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.subprojects).toEqual(['api', 'web']);
  });

  it('updates the sub-project list when the next scan finds the package in fewer places', () => {
    const projectId = createProject('mono');
    persistDependencyResults(projectId, createScan(projectId), monorepoOutput(true), new Map(), new Map(), SCAN_DIR);
    persistDependencyResults(projectId, createScan(projectId), monorepoOutput(false), new Map(), new Map(), SCAN_DIR);

    const row = db.select().from(vulnerabilities).where(eq(vulnerabilities.projectId, projectId)).get();
    expect(row?.status).toBe('open');
    expect(row?.subprojects).toEqual(['api']);
  });

  it('derives sub-projects for findings stored before the column existed', () => {
    const projectId = createProject('mono');
    persistDependencyResults(projectId, createScan(projectId), monorepoOutput(true), new Map(), new Map(), SCAN_DIR);
    db.update(vulnerabilities).set({ subprojects: null }).run();

    const row = db
      .select({ vulnerability: vulnerabilities, package: packages })
      .from(vulnerabilities)
      .leftJoin(packages, eq(vulnerabilities.packageId, packages.id))
      .get()!;
    // Exact version match against the latest inventory: lodash 4.17.20 is in both.
    expect(subprojectAttribution(projectId).forVulnerability(row.vulnerability, row.package)).toEqual([
      'api',
      'web',
    ]);
  });

  it('summarizes each sub-project with its open findings and counts them per project', () => {
    const projectId = createProject('mono');
    const scanId = createScan(projectId);
    persistDependencyResults(projectId, scanId, monorepoOutput(true), new Map(), new Map(), SCAN_DIR);
    db.insert(secrets)
      .values({
        projectId,
        detectorType: 'AWS',
        filePath: 'api/.env',
        commitSha: 'abc123',
        isVerified: false,
        redacted: 'AKIA…IFXG',
        fingerprint: 'fp-1',
        firstSeenScanId: scanId,
        lastSeenScanId: scanId,
      })
      .run();

    const summary = projectSubprojects(projectId);
    expect(summary.map((s) => s.path)).toEqual(['api', 'web']);
    expect(summary[0]).toMatchObject({ packageCount: 1, openSecrets: 1 });
    // The fixture vuln carries no CVSS score, so whatever bucket it lands in,
    // each sub-project counts exactly this one shared finding.
    const total = (counts: Record<string, number>) => Object.values(counts).reduce((a, b) => a + b, 0);
    expect(total(summary[0]!.openVulnerabilities)).toBe(1);
    expect(total(summary[1]!.openVulnerabilities)).toBe(1);
    expect(summary[1]).toMatchObject({ packageCount: 2, openSecrets: 0 });

    const otherProject = createProject('single');
    expect(subprojectCountsByProject().get(projectId)).toBe(2);
    expect(subprojectCountsByProject().get(otherProject)).toBeUndefined();
  });
});
