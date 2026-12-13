import { IconDiscord, IconSlack, IconWebhook } from './icons';

/** Glyph for a notification platform — channel rows, add buttons and the
 * message preview all use this one mapping. */
export function NotificationPlatformIcon({ platform }: { platform: string }) {
  if (platform === 'discord') return <IconDiscord />;
  if (platform === 'slack') return <IconSlack />;
  return <IconWebhook />;
}
