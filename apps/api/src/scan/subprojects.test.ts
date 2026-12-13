import { describe, expect, it } from 'vitest';
import {
  ROOT_SUBPROJECT,
  lookupPackageSubprojects,
  repoRelativePath,
  subprojectForFile,
  subprojectOf,
  subprojectsByPackageVersion,
  summarizeSubprojects,
} from './subprojects.js';

const UUID = 'cdf6ca80-22ed-4978-a651-c26886bd6fc7';

describe('repoRelativePath', () => {
  it('strips the scan directory it is given', () => {
    expect(repoRelativePath(`/tmp/scan-${UUID}/frontend/package-lock.json`, `/tmp/scan-${UUID}`)).toBe(
      'frontend/package-lock.json',
    );
  });

  it('handles Windows paths and backslashes', () => {
    const scanDir = `C:\\Users\\me\\AppData\\Local\\Temp\\scan-${UUID}`;
    expect(repoRelativePath(`${scanDir}\\backend\\package-lock.json`, scanDir)).toBe(
      'backend/package-lock.json',
    );
  });

  it('recognizes a temporary clone path without the scan dir (rows stored before the fix)', () => {
    expect(
      repoRelativePath(`C:/Users/me/AppData/Local/Temp/scan-${UUID}/BeerHunterApp/package-lock.json`),
    ).toBe('BeerHunterApp/package-lock.json');
    expect(repoRelativePath(`/tmp/scan-${UUID}/package-lock.json`)).toBe('package-lock.json');
  });

  it('leaves already-relative paths and null alone', () => {
    expect(repoRelativePath('web/package-lock.json')).toBe('web/package-lock.json');
    expect(repoRelativePath(null)).toBeNull();
  });

  it('does not strip a directory that only looks like a scan dir', () => {
    expect(repoRelativePath('/home/me/scan-results/package-lock.json')).toBe(
      '/home/me/scan-results/package-lock.json',
    );
  });
});

describe('subprojectOf', () => {
  it('is the lockfile directory, "." for the root', () => {
    expect(subprojectOf('apps/web/package-lock.json')).toBe('apps/web');
    expect(subprojectOf('package-lock.json')).toBe(ROOT_SUBPROJECT);
    expect(subprojectOf(`/tmp/scan-${UUID}/src-tauri/Cargo.lock`)).toBe('src-tauri');
    expect(subprojectOf(null)).toBeNull();
  });
});

describe('subprojectForFile', () => {
  const subprojects = ['.', 'frontend', 'frontend/admin', 'backend'];

  it('picks the deepest sub-project containing the file', () => {
    expect(subprojectForFile('frontend/admin/.env', subprojects)).toBe('frontend/admin');
    expect(subprojectForFile('frontend/src/config.ts', subprojects)).toBe('frontend');
    expect(subprojectForFile('backend/.env', subprojects)).toBe('backend');
  });

  it('falls back to the root sub-project', () => {
    expect(subprojectForFile('docs/setup.md', subprojects)).toBe('.');
  });

  it('does not match a directory that merely shares a prefix', () => {
    expect(subprojectForFile('frontend-old/.env', ['frontend'])).toBeNull();
  });

  it('is null when no sub-project contains the file', () => {
    expect(subprojectForFile('docs/setup.md', ['frontend', 'backend'])).toBeNull();
  });
});

describe('subprojectsByPackageVersion', () => {
  it('maps an exact package version to every sub-project that has it', () => {
    const index = subprojectsByPackageVersion([
      { ecosystem: 'npm', name: 'lodash', versionInstalled: '4.17.20', sourceFile: 'web/package-lock.json' },
      { ecosystem: 'npm', name: 'lodash', versionInstalled: '4.17.20', sourceFile: 'api/package-lock.json' },
      { ecosystem: 'npm', name: 'lodash', versionInstalled: '4.17.21', sourceFile: 'admin/package-lock.json' },
    ]);
    expect(
      lookupPackageSubprojects(index, { ecosystem: 'npm', name: 'lodash', versionInstalled: '4.17.20' }),
    ).toEqual(['api', 'web']);
    expect(lookupPackageSubprojects(index, null)).toEqual([]);
  });
});

describe('summarizeSubprojects', () => {
  it('counts packages and open findings per sub-project, root first', () => {
    const summary = summarizeSubprojects({
      packages: [
        { ecosystem: 'npm', name: 'react', versionInstalled: '19.0.0', sourceFile: 'web/package-lock.json', updateType: 'none' },
        { ecosystem: 'npm', name: 'lodash', versionInstalled: '4.17.20', sourceFile: 'web/package-lock.json', updateType: 'minor' },
        { ecosystem: 'npm', name: 'lodash', versionInstalled: '4.17.20', sourceFile: 'api/package-lock.json', updateType: 'minor' },
        { ecosystem: 'crates.io', name: 'serde', versionInstalled: '1.0.0', sourceFile: 'Cargo.lock', updateType: 'unknown' },
      ],
      vulnerabilities: [
        { severity: 'critical', open: true, subprojects: ['api', 'web'] },
        { severity: 'low', open: true, subprojects: ['web'] },
        { severity: 'high', open: false, subprojects: ['web'] },
      ],
      secrets: [
        { open: true, subproject: 'api' },
        { open: true, subproject: null },
        { open: false, subproject: 'api' },
      ],
    });

    expect(summary.map((s) => s.path)).toEqual(['.', 'api', 'web']);
    const [root, api, web] = summary;
    expect(root).toMatchObject({ ecosystems: ['crates.io'], lockfiles: ['Cargo.lock'], packageCount: 1, outdatedCount: 0 });
    expect(api).toMatchObject({ packageCount: 1, outdatedCount: 1, openSecrets: 1 });
    expect(api!.openVulnerabilities).toEqual({ critical: 1, high: 0, medium: 0, low: 0, unknown: 0 });
    expect(web).toMatchObject({ packageCount: 2, outdatedCount: 1, openSecrets: 0 });
    expect(web!.openVulnerabilities).toMatchObject({ critical: 1, low: 1, high: 0 });
  });
});
