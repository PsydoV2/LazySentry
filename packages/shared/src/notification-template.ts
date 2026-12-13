// Notification message templates (roadmap Phase 3, docs/CONCEPT.md 2.3).
//
// One renderer for both sides: the worker uses it to build what is actually
// posted, the settings UI uses it for the live preview — so the preview can
// never drift from the real message. Rendering is per platform because the
// platforms disagree on markup and on what has to be escaped.
//
// Template syntax is deliberately tiny: `{{variable}}` placeholders plus
// `**bold**`, which is translated to each platform's own bold syntax. No
// conditionals or loops — `{{summary}}` and `{{findings}}` are prebuilt
// multi-line blocks that are simply empty when there is nothing to list.

export type NotificationPlatformKind = 'discord' | 'slack' | 'webhook';

export type NotificationEvent = 'findings' | 'scan_failed';

export const NOTIFICATION_EVENTS: { id: NotificationEvent; label: string; description: string }[] = [
  {
    id: 'findings',
    label: 'New findings',
    description: 'A scan found vulnerabilities or secrets that were not there before.',
  },
  {
    id: 'scan_failed',
    label: 'Scan failed',
    description: 'A scan could not finish (clone failed, scanner crashed, …).',
  },
];

/** What a channel receives when no custom template is saved — the messages
 * LazySentry has always sent. */
export const DEFAULT_NOTIFICATION_TEMPLATES: Record<NotificationEvent, string> = {
  findings: '🔍 New findings in {{project}}\n{{summary}}',
  scan_failed: '⚠️ Scan failed for {{project}} — check the dashboard for details.',
};

/** Longest template that can be saved — well above any useful message, far
 * below anything that could bloat the settings table. */
export const NOTIFICATION_TEMPLATE_MAX_LENGTH = 2000;

/** Hard message-length limits of each platform; longer messages are cut
 * with an ellipsis before sending. */
export const NOTIFICATION_LIMITS: Record<NotificationPlatformKind, number> = {
  discord: 2000,
  slack: 3000,
  webhook: 3000,
};

export type NotificationVariable =
  | 'project'
  | 'projectName'
  | 'summary'
  | 'findings'
  | 'newVulnerabilities'
  | 'critical'
  | 'high'
  | 'medium'
  | 'low'
  | 'newSecrets'
  | 'verifiedSecrets'
  | 'unverifiedSecrets'
  | 'error';

export type NotificationVariableGroup = 'Project' | 'Findings' | 'Counts' | 'Failure';

export const NOTIFICATION_VARIABLES: {
  name: NotificationVariable;
  label: string;
  group: NotificationVariableGroup;
  description: string;
  events: NotificationEvent[];
}[] = [
  { name: 'project', label: 'Repository', group: 'Project', description: 'Full name incl. owner', events: ['findings', 'scan_failed'] },
  { name: 'projectName', label: 'Repository name', group: 'Project', description: 'Without the owner', events: ['findings', 'scan_failed'] },
  { name: 'summary', label: 'Summary', group: 'Findings', description: 'One line per kind of finding, with counts', events: ['findings'] },
  { name: 'findings', label: 'Finding list', group: 'Findings', description: 'Every new finding on its own line (max. 10)', events: ['findings'] },
  { name: 'newVulnerabilities', label: 'Vulnerabilities', group: 'Counts', description: 'New vulnerabilities, all severities', events: ['findings'] },
  { name: 'critical', label: 'Critical', group: 'Counts', description: 'New critical vulnerabilities', events: ['findings'] },
  { name: 'high', label: 'High', group: 'Counts', description: 'New high vulnerabilities', events: ['findings'] },
  { name: 'medium', label: 'Medium', group: 'Counts', description: 'New medium vulnerabilities', events: ['findings'] },
  { name: 'low', label: 'Low', group: 'Counts', description: 'New low vulnerabilities', events: ['findings'] },
  { name: 'newSecrets', label: 'Secrets', group: 'Counts', description: 'New secrets, verified or not', events: ['findings'] },
  { name: 'verifiedSecrets', label: 'Verified secrets', group: 'Counts', description: 'Confirmed to be active', events: ['findings'] },
  { name: 'unverifiedSecrets', label: 'Unverified secrets', group: 'Counts', description: 'Could not be verified', events: ['findings'] },
  { name: 'error', label: 'Error', group: 'Failure', description: 'Why the scan failed', events: ['scan_failed'] },
];

export type NotificationValues = Partial<Record<NotificationVariable, string | number>>;

// ---- building the prebuilt blocks -----------------------------------------

export interface FindingCounts {
  critical: number;
  high: number;
  medium: number;
  low: number;
  unknown: number;
  verifiedSecrets: number;
  unverifiedSecrets: number;
}

export type NotificationFinding =
  | {
      kind: 'secret';
      verified: boolean;
      detector: string;
      filePath: string;
      line: number | null;
    }
  | {
      kind: 'vulnerability';
      severity: 'critical' | 'high' | 'medium' | 'low' | 'unknown';
      osvId: string;
      packageName: string | null;
      packageVersion: string | null;
      fixedVersion: string | null;
      /** Monorepo sub-projects ("." = root) — shown when not just the root. */
      subprojects: string[];
    };

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** The `{{summary}}` block — the same lines the default message has always had. */
export function formatFindingSummary(counts: FindingCounts): string {
  const lines: string[] = [];
  if (counts.verifiedSecrets > 0) {
    lines.push(`🔴 ${plural(counts.verifiedSecrets, 'verified secret', 'verified secrets')}`);
  }
  if (counts.unverifiedSecrets > 0) {
    lines.push(`🟡 ${plural(counts.unverifiedSecrets, 'unverified secret', 'unverified secrets')}`);
  }
  if (counts.critical > 0) {
    lines.push(`🟠 ${plural(counts.critical, 'critical vulnerability', 'critical vulnerabilities')}`);
  }
  const other = counts.high + counts.medium + counts.low + counts.unknown;
  if (other > 0) {
    lines.push(`🔵 ${plural(other, 'other vulnerability', 'other vulnerabilities')}`);
  }
  return lines.join('\n');
}

const SEVERITY_ORDER = ['critical', 'high', 'medium', 'low', 'unknown'] as const;
const SEVERITY_EMOJI: Record<(typeof SEVERITY_ORDER)[number], string> = {
  critical: '🟠',
  high: '🟡',
  medium: '🔵',
  low: '⚪',
  unknown: '⚪',
};

function findingRank(finding: NotificationFinding): number {
  if (finding.kind === 'secret') return finding.verified ? 0 : 1;
  return 2 + SEVERITY_ORDER.indexOf(finding.severity);
}

/** The `{{findings}}` block: worst first, at most `max` lines plus an
 * "…and N more" line. Values here come from scanned repository content and
 * are escaped per platform by renderNotification, not here. */
export function formatFindingList(findings: NotificationFinding[], max = 10): string {
  const sorted = [...findings].sort((a, b) => findingRank(a) - findingRank(b));
  const lines = sorted.slice(0, max).map((finding) => {
    if (finding.kind === 'secret') {
      const where = `${finding.filePath}${finding.line !== null ? `:${finding.line}` : ''}`;
      return finding.verified
        ? `🔴 Active ${finding.detector} secret in ${where}`
        : `🟡 Possible ${finding.detector} secret in ${where}`;
    }
    const pkg = finding.packageName
      ? `${finding.packageName}${finding.packageVersion ? ` ${finding.packageVersion}` : ''}`
      : 'unknown package';
    const fix = finding.fixedVersion ? ` (fixed in ${finding.fixedVersion})` : '';
    const where = finding.subprojects.filter((path) => path !== '.');
    const inWhere = where.length > 0 ? ` · ${where.join(', ')}` : '';
    return `${SEVERITY_EMOJI[finding.severity]} ${finding.severity} · ${pkg} · ${finding.osvId}${fix}${inWhere}`;
  });
  if (sorted.length > max) lines.push(`…and ${sorted.length - max} more`);
  return lines.join('\n');
}

// ---- rendering -------------------------------------------------------------

const PLACEHOLDER = /\{\{\s*([A-Za-z]+)\s*\}\}/g;
const KNOWN = new Set<string>(NOTIFICATION_VARIABLES.map((v) => v.name));

export type TemplateSegment =
  | { kind: 'text'; text: string }
  | { kind: 'variable'; text: string; name: string; known: boolean };

/** Splits a template into plain text and `{{placeholder}}` runs — the
 * editor uses it to highlight placeholders inside the textarea. */
export function tokenizeTemplate(template: string): TemplateSegment[] {
  const segments: TemplateSegment[] = [];
  let last = 0;
  for (const match of template.matchAll(PLACEHOLDER)) {
    const index = match.index ?? 0;
    if (index > last) segments.push({ kind: 'text', text: template.slice(last, index) });
    segments.push({ kind: 'variable', text: match[0], name: match[1]!, known: KNOWN.has(match[1]!) });
    last = index + match[0].length;
  }
  if (last < template.length) segments.push({ kind: 'text', text: template.slice(last) });
  return segments;
}

/** Placeholders in a template that are not variables — shown as a warning
 * in the editor; they are sent literally. */
export function findUnknownPlaceholders(template: string): string[] {
  const unknown = new Set<string>();
  for (const match of template.matchAll(PLACEHOLDER)) {
    if (!KNOWN.has(match[1]!)) unknown.add(match[1]!);
  }
  return [...unknown];
}

/**
 * Substituted values (project names, file paths, package names, error
 * messages) are untrusted repository/provider content (docs/CONCEPT.md 6.1)
 * and must not be able to inject markup: no Slack <!channel> mention, no
 * Discord masked link or formatting. The template text itself is the
 * user's own and is left as written.
 */
function escapeValue(value: string, platform: NotificationPlatformKind): string {
  if (platform === 'slack') {
    return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  if (platform === 'discord') {
    return value.replace(/([\\*_~`|>[\]])/g, '\\$1');
  }
  return value;
}

/** `**bold**` in the template → the platform's own bold syntax. */
function translateMarkup(template: string, platform: NotificationPlatformKind): string {
  if (platform === 'slack') return template.replace(/\*\*(.+?)\*\*/g, '*$1*');
  return template;
}

export interface RenderedNotification {
  /** Exactly what is posted (already cut to the platform limit). */
  text: string;
  /** Length before cutting. */
  length: number;
  limit: number;
  truncated: boolean;
}

export function renderNotification(
  template: string,
  values: NotificationValues,
  platform: NotificationPlatformKind,
): RenderedNotification {
  const substituted = translateMarkup(template, platform).replace(PLACEHOLDER, (whole, name: string) => {
    if (!KNOWN.has(name)) return whole;
    const value = values[name as NotificationVariable];
    return value === undefined ? '' : escapeValue(String(value), platform);
  });

  // An empty block (e.g. no secrets → nothing in a line of its own) must not
  // leave a hole in the message.
  const text = substituted
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const limit = NOTIFICATION_LIMITS[platform];
  const truncated = text.length > limit;
  return {
    text: truncated ? `${text.slice(0, limit - 1)}…` : text,
    length: text.length,
    limit,
    truncated,
  };
}

// ---- sample data for previews and test messages ---------------------------

const SAMPLE_FINDINGS: NotificationFinding[] = [
  { kind: 'secret', verified: true, detector: 'AWS', filePath: 'api/.env', line: 3 },
  {
    kind: 'vulnerability',
    severity: 'critical',
    osvId: 'GHSA-35jh-r3h4-6jhm',
    packageName: 'lodash',
    packageVersion: '4.17.20',
    fixedVersion: '4.17.21',
    subprojects: ['web', 'api'],
  },
  {
    kind: 'vulnerability',
    severity: 'high',
    osvId: 'GHSA-9wv6-86v2-598j',
    packageName: 'path-to-regexp',
    packageVersion: '0.1.7',
    fixedVersion: '0.1.10',
    subprojects: ['api'],
  },
  {
    kind: 'vulnerability',
    severity: 'medium',
    osvId: 'GHSA-grv7-fg5c-xmjg',
    packageName: 'braces',
    packageVersion: '3.0.2',
    fixedVersion: '3.0.3',
    subprojects: ['web'],
  },
];

const SAMPLE_COUNTS: FindingCounts = {
  critical: 1,
  high: 1,
  medium: 1,
  low: 0,
  unknown: 0,
  verifiedSecrets: 1,
  unverifiedSecrets: 0,
};

/** Realistic values for the editor preview and "send test message". */
export function sampleNotificationValues(event: NotificationEvent): NotificationValues {
  const base = { project: 'acme/storefront', projectName: 'storefront' };
  if (event === 'scan_failed') {
    return { ...base, error: 'Clone failed: repository not found or access revoked (HTTP 404)' };
  }
  return { ...base, ...findingValues(SAMPLE_COUNTS, SAMPLE_FINDINGS) };
}

/** Every findings-event variable from counts + the findings themselves. */
export function findingValues(counts: FindingCounts, findings: NotificationFinding[]): NotificationValues {
  const vulnerabilities = counts.critical + counts.high + counts.medium + counts.low + counts.unknown;
  return {
    summary: formatFindingSummary(counts),
    findings: formatFindingList(findings),
    newVulnerabilities: vulnerabilities,
    critical: counts.critical,
    high: counts.high,
    medium: counts.medium,
    low: counts.low,
    newSecrets: counts.verifiedSecrets + counts.unverifiedSecrets,
    verifiedSecrets: counts.verifiedSecrets,
    unverifiedSecrets: counts.unverifiedSecrets,
  };
}
