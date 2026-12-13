// Decides whether a finished scan is worth a notification, and builds the
// message (roadmap Phase 3, docs/CONCEPT.md 2.3). Fires on newly discovered
// open findings and on a failed scan — never on an unchanged, successful
// re-scan, so an idle project does not spam every configured channel.
//
// The wording comes from the user's template for the event (Settings →
// Notifications) or the built-in default, rendered per channel by the same
// renderer the settings preview uses (@lazysentry/shared
// notification-template), so what the preview shows is what gets posted.

import { and, eq, isNull } from 'drizzle-orm';
import {
  findingValues,
  renderNotification,
  type FindingCounts,
  type NotificationEvent,
  type NotificationFinding,
  type NotificationValues,
} from '@lazysentry/shared';
import { db } from '../db/client.js';
import { packages, scans, secrets, vulnerabilities } from '../db/schema.js';
import { effectiveNotificationTemplate } from '../settings/app-settings.js';
import { getChannelUrl, listNotificationChannels, type NotificationChannel } from './channels.js';
import { getNotificationPlatform, isNotificationPlatformId } from './index.js';

/** Renders and posts one event to one channel. Never throws (send() doesn't). */
export async function sendToChannel(
  channel: NotificationChannel,
  template: string,
  values: NotificationValues,
): Promise<void> {
  if (!isNotificationPlatformId(channel.platform)) return;
  const platform = getNotificationPlatform(channel.platform);
  const { text } = renderNotification(template, values, channel.platform);
  await platform.send(getChannelUrl(channel), text);
}

/** Every configured channel gets the event, one platform's failure never
 * blocking another's. */
async function broadcast(event: NotificationEvent, values: NotificationValues): Promise<void> {
  const template = effectiveNotificationTemplate(event);
  await Promise.all(
    listNotificationChannels().map((channel) => sendToChannel(channel, template, values)),
  );
}

function projectValues(project: { fullName: string }): NotificationValues {
  return {
    project: project.fullName,
    projectName: project.fullName.split('/').pop() ?? project.fullName,
  };
}

export async function notifyScanResult(
  project: { id: number; fullName: string },
  scanId: number,
  status: string,
): Promise<void> {
  // A deliberate stop is not a failure and not news (docs/CONCEPT.md rule 2).
  if (status === 'cancelled') return;

  if (status === 'failed') {
    const scan = db
      .select({ errorMessage: scans.errorMessage })
      .from(scans)
      .where(eq(scans.id, scanId))
      .get();
    await broadcast('scan_failed', {
      ...projectValues(project),
      error: scan?.errorMessage ?? 'Unknown error',
    });
    return;
  }

  const newVulns = db
    .select({ vulnerability: vulnerabilities, package: packages })
    .from(vulnerabilities)
    .leftJoin(packages, eq(vulnerabilities.packageId, packages.id))
    .where(
      and(
        eq(vulnerabilities.projectId, project.id),
        eq(vulnerabilities.firstSeenScanId, scanId),
        eq(vulnerabilities.status, 'open'),
        isNull(vulnerabilities.suppressedAt),
      ),
    )
    .all();
  const newSecrets = db
    .select()
    .from(secrets)
    .where(
      and(
        eq(secrets.projectId, project.id),
        eq(secrets.firstSeenScanId, scanId),
        eq(secrets.status, 'open'),
        isNull(secrets.suppressedAt),
      ),
    )
    .all();

  if (newVulns.length === 0 && newSecrets.length === 0) return;

  const counts: FindingCounts = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    unknown: 0,
    verifiedSecrets: newSecrets.filter((s) => s.isVerified).length,
    unverifiedSecrets: newSecrets.filter((s) => !s.isVerified).length,
  };
  const findings: NotificationFinding[] = [];

  for (const { vulnerability, package: pkg } of newVulns) {
    const severity = (['critical', 'high', 'medium', 'low'] as const).find(
      (s) => s === vulnerability.severity,
    ) ?? 'unknown';
    counts[severity] += 1;
    findings.push({
      kind: 'vulnerability',
      severity,
      osvId: vulnerability.osvId,
      packageName: pkg?.name ?? null,
      packageVersion: pkg?.versionInstalled ?? null,
      fixedVersion: vulnerability.fixedVersion,
      subprojects: vulnerability.subprojects ?? [],
    });
  }
  for (const secret of newSecrets) {
    // Detector name, path and line only — the redacted preview stays out of
    // chat messages entirely (docs/CONCEPT.md 4.3).
    findings.push({
      kind: 'secret',
      verified: secret.isVerified,
      detector: secret.detectorType,
      filePath: secret.filePath,
      line: secret.line,
    });
  }

  await broadcast('findings', { ...projectValues(project), ...findingValues(counts, findings) });
}
