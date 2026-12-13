import { describe, expect, it } from 'vitest';
import {
  DEFAULT_NOTIFICATION_TEMPLATES,
  findUnknownPlaceholders,
  formatFindingList,
  renderNotification,
  sampleNotificationValues,
  type NotificationFinding,
} from './notification-template.js';

describe('renderNotification', () => {
  it('reproduces the historic default messages', () => {
    const findings = renderNotification(
      DEFAULT_NOTIFICATION_TEMPLATES.findings,
      { project: 'octocat/demo', summary: '🟠 1 critical vulnerability' },
      'webhook',
    );
    expect(findings.text).toBe('🔍 New findings in octocat/demo\n🟠 1 critical vulnerability');

    const failed = renderNotification(
      DEFAULT_NOTIFICATION_TEMPLATES.scan_failed,
      { project: 'octocat/demo' },
      'discord',
    );
    expect(failed.text).toBe('⚠️ Scan failed for octocat/demo — check the dashboard for details.');
  });

  it('keeps unknown placeholders literally and reports them', () => {
    const template = 'Hi {{project}} {{nope}}';
    expect(renderNotification(template, { project: 'a/b' }, 'webhook').text).toBe('Hi a/b {{nope}}');
    expect(findUnknownPlaceholders(template)).toEqual(['nope']);
    expect(findUnknownPlaceholders('{{ project }} {{summary}}')).toEqual([]);
  });

  it('translates **bold** to Slack syntax and leaves it for Discord', () => {
    expect(renderNotification('**{{project}}**', { project: 'a/b' }, 'slack').text).toBe('*a/b*');
    expect(renderNotification('**{{project}}**', { project: 'a/b' }, 'discord').text).toBe('**a/b**');
  });

  it('escapes untrusted values so they cannot inject mentions or markup', () => {
    const evil = { project: '<!channel> [click](https://evil.test) *x*' };
    expect(renderNotification('{{project}}', evil, 'slack').text).toBe(
      '&lt;!channel&gt; [click](https://evil.test) *x*',
    );
    expect(renderNotification('{{project}}', evil, 'discord').text).toBe(
      '<!channel\\> \\[click\\](https://evil.test) \\*x\\*',
    );
    // The user's own template markup is not escaped.
    expect(renderNotification('**hi** {{project}}', { project: 'a_b' }, 'discord').text).toBe(
      '**hi** a\\_b',
    );
  });

  it('does not leave holes for empty blocks', () => {
    const text = renderNotification('Title\n\n{{summary}}\n\n\n{{findings}}\nEnd', {}, 'webhook').text;
    expect(text).toBe('Title\n\nEnd');
  });

  it('cuts to the platform limit and says so', () => {
    const rendered = renderNotification('{{project}}', { project: 'x'.repeat(2500) }, 'discord');
    expect(rendered.truncated).toBe(true);
    expect(rendered.text).toHaveLength(2000);
    expect(rendered.text.endsWith('…')).toBe(true);
    expect(rendered.length).toBe(2500);
  });
});

describe('formatFindingList', () => {
  it('lists the worst findings first and caps the list', () => {
    const findings: NotificationFinding[] = [
      ...Array.from({ length: 11 }, (_, i): NotificationFinding => ({
        kind: 'vulnerability',
        severity: 'low',
        osvId: `GHSA-low-${i}`,
        packageName: 'pkg',
        packageVersion: '1.0.0',
        fixedVersion: null,
        subprojects: ['.'],
      })),
      { kind: 'secret', verified: true, detector: 'AWS', filePath: 'api/.env', line: 3 },
    ];
    const lines = formatFindingList(findings).split('\n');
    expect(lines[0]).toBe('🔴 Active AWS secret in api/.env:3');
    expect(lines).toHaveLength(11);
    expect(lines[10]).toBe('…and 2 more');
  });

  it('names sub-projects but not the repository root', () => {
    const line = formatFindingList([
      {
        kind: 'vulnerability',
        severity: 'critical',
        osvId: 'GHSA-1',
        packageName: 'lodash',
        packageVersion: '4.17.20',
        fixedVersion: '4.17.21',
        subprojects: ['.', 'web'],
      },
    ]);
    expect(line).toBe('🟠 critical · lodash 4.17.20 · GHSA-1 (fixed in 4.17.21) · web');
  });
});

describe('sampleNotificationValues', () => {
  it('fills every variable the default templates use', () => {
    for (const event of ['findings', 'scan_failed'] as const) {
      const text = renderNotification(
        DEFAULT_NOTIFICATION_TEMPLATES[event],
        sampleNotificationValues(event),
        'webhook',
      ).text;
      expect(text).not.toMatch(/\{\{/);
      expect(text).toContain('acme/storefront');
    }
  });
});

describe('tokenizeTemplate', () => {
  it('splits text and placeholders, marking unknown ones', async () => {
    const { tokenizeTemplate } = await import('./notification-template.js');
    expect(tokenizeTemplate('Hi {{project}}, {{x}}!')).toEqual([
      { kind: 'text', text: 'Hi ' },
      { kind: 'variable', text: '{{project}}', name: 'project', known: true },
      { kind: 'text', text: ', ' },
      { kind: 'variable', text: '{{x}}', name: 'x', known: false },
      { kind: 'text', text: '!' },
    ]);
  });
});
