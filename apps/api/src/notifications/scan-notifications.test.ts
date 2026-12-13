import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const testDir = mkdtempSync(path.join(tmpdir(), 'lazysentry-test-'));
process.env.DATABASE_PATH = path.join(testDir, 'test.db');
// config.ts refuses to load without a master key (docs/CONCEPT.md 4.2).
process.env.APP_ENCRYPTION_KEY ??= 'a'.repeat(64);

const { closeDb, db, runMigrations } = await import('../db/client.js');
const { notificationChannels, projects, vulnerabilities } = await import('../db/schema.js');
const { createNotificationChannel } = await import('./channels.js');
const { notifyScanResult } = await import('./scan-notifications.js');
const { setNotificationTemplate } = await import('../settings/app-settings.js');
const { scans, settings } = await import('../db/schema.js');

beforeAll(() => {
  runMigrations();
});

beforeEach(() => {
  db.delete(settings).run();
  db.delete(vulnerabilities).run();
  db.delete(scans).run();
  db.delete(projects).run();
  db.delete(notificationChannels).run();
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(() => {
  closeDb();
  rmSync(testDir, { recursive: true, force: true });
});

function createProject(): number {
  return db
    .insert(projects)
    .values({
      name: 'demo',
      fullName: 'octocat/demo',
      cloneUrl: 'https://github.com/octocat/demo.git',
      addedAt: new Date(),
    })
    .returning({ id: projects.id })
    .get().id;
}

describe('notifyScanResult', () => {
  it('does nothing when no channel is configured', async () => {
    const fetchSpy = vi.spyOn(global, 'fetch');
    const projectId = createProject();

    await notifyScanResult({ id: projectId, fullName: 'octocat/demo' }, 1, 'failed');

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('broadcasts a scan failure to every configured channel', async () => {
    const fetchSpy = vi
      .spyOn(global, 'fetch')
      .mockResolvedValue(new Response(null, { status: 200 }));
    const projectId = createProject();
    createNotificationChannel({
      platform: 'discord',
      label: null,
      url: 'https://discord.com/api/webhooks/1/x',
    });
    createNotificationChannel({
      platform: 'slack',
      label: null,
      url: 'https://hooks.slack.com/services/1/2/3',
    });

    await notifyScanResult({ id: projectId, fullName: 'octocat/demo' }, 1, 'failed');

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const urls = fetchSpy.mock.calls.map(([url]) => url);
    expect(urls).toContain('https://discord.com/api/webhooks/1/x');
    expect(urls).toContain('https://hooks.slack.com/services/1/2/3');
  });

  it('never notifies about a cancelled scan', async () => {
    const fetchSpy = vi.spyOn(global, 'fetch');
    const projectId = createProject();
    createNotificationChannel({ platform: 'webhook', label: null, url: 'https://example.test/hook' });

    await notifyScanResult({ id: projectId, fullName: 'octocat/demo' }, 1, 'cancelled');

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('reports newly discovered open findings but not pre-existing ones', async () => {
    const fetchSpy = vi
      .spyOn(global, 'fetch')
      .mockResolvedValue(new Response(null, { status: 200 }));
    const projectId = createProject();
    createNotificationChannel({ platform: 'webhook', label: null, url: 'https://example.test/hook' });

    db.insert(vulnerabilities)
      .values({
        projectId,
        osvId: 'GHSA-old',
        severity: 'critical',
        fingerprint: 'old',
        status: 'open',
        firstSeenScanId: 1, // seen in an earlier scan, not this one
        lastSeenScanId: 2,
      })
      .run();
    db.insert(vulnerabilities)
      .values({
        projectId,
        osvId: 'GHSA-new',
        severity: 'critical',
        fingerprint: 'new',
        status: 'open',
        firstSeenScanId: 2,
        lastSeenScanId: 2,
      })
      .run();

    await notifyScanResult({ id: projectId, fullName: 'octocat/demo' }, 2, 'completed');

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [, init] = fetchSpy.mock.calls[0]!;
    const body = JSON.parse(init!.body as string);
    expect(body.text).toContain('1 critical vulnerability');
  });

  it('uses the saved template, rendered for each channel\'s platform', async () => {
    const fetchSpy = vi
      .spyOn(global, 'fetch')
      .mockResolvedValue(new Response(null, { status: 200 }));
    const projectId = createProject();
    createNotificationChannel({ platform: 'slack', label: null, url: 'https://hooks.slack.com/services/1/2/3' });
    createNotificationChannel({ platform: 'discord', label: null, url: 'https://discord.com/api/webhooks/1/x' });
    setNotificationTemplate('findings', '**{{projectName}}**: {{critical}} critical\n{{findings}}');
    db.insert(vulnerabilities)
      .values({
        projectId,
        osvId: 'GHSA-new',
        severity: 'critical',
        fingerprint: 'new',
        status: 'open',
        firstSeenScanId: 2,
        lastSeenScanId: 2,
      })
      .run();

    await notifyScanResult({ id: projectId, fullName: 'octocat/demo' }, 2, 'completed');

    const bodies = fetchSpy.mock.calls.map(([url, init]) => ({
      url: String(url),
      body: JSON.parse(init!.body as string),
    }));
    const slack = bodies.find((b) => b.url.includes('slack'))!.body;
    const discord = bodies.find((b) => b.url.includes('discord'))!.body;
    expect(slack.text).toBe('*demo*: 1 critical\n🟠 critical · unknown package · GHSA-new');
    expect(discord.content).toBe('**demo**: 1 critical\n🟠 critical · unknown package · GHSA-new');
  });

  it('puts the scan error into a failure message', async () => {
    const fetchSpy = vi
      .spyOn(global, 'fetch')
      .mockResolvedValue(new Response(null, { status: 200 }));
    const projectId = createProject();
    const scanId = db
      .insert(scans)
      .values({ projectId, status: 'failed', trigger: 'manual', errorMessage: 'Clone failed: 404' })
      .returning({ id: scans.id })
      .get().id;
    createNotificationChannel({ platform: 'webhook', label: null, url: 'https://example.test/hook' });
    setNotificationTemplate('scan_failed', '{{project}} broke: {{error}}');

    await notifyScanResult({ id: projectId, fullName: 'octocat/demo' }, scanId, 'failed');

    const body = JSON.parse(fetchSpy.mock.calls[0]![1]!.body as string);
    expect(body.text).toBe('octocat/demo broke: Clone failed: 404');
  });

  it('sends nothing when a re-scan finds no new open findings', async () => {
    const fetchSpy = vi.spyOn(global, 'fetch');
    const projectId = createProject();
    createNotificationChannel({ platform: 'webhook', label: null, url: 'https://example.test/hook' });

    await notifyScanResult({ id: projectId, fullName: 'octocat/demo' }, 2, 'completed');

    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
