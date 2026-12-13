// The one container for an icon that stands for a thing — a repository, a
// git account, a notification channel, a user, a sub-project. Modeled on the
// dashboard card's repo tile: a rounded square on the page background with
// a muted glyph. Every such icon uses this instead of its own ad-hoc
// circle/square, so the same GitHub mark looks the same wherever it shows up.
//
// Icons inside buttons and next to section headings are not things and stay
// bare (they inherit the text color of their control).

import type { ReactNode } from 'react';

export function IconTile({
  size = 'md',
  tone = 'neutral',
  dashed = false,
  children,
}: {
  /** sm 22px (dense lists), md 30px (rows and cards), lg 36px (modal headers). */
  size?: 'sm' | 'md' | 'lg';
  /** accent = the selected/active item; neutral everywhere else. */
  tone?: 'neutral' | 'accent';
  /** An action placeholder ("Add account") rather than an existing thing. */
  dashed?: boolean;
  children: ReactNode;
}) {
  const classes = ['icon-tile', `icon-tile-${size}`];
  if (tone === 'accent') classes.push('icon-tile-accent');
  if (dashed) classes.push('icon-tile-dashed');
  return (
    <span className={classes.join(' ')} aria-hidden="true">
      {children}
    </span>
  );
}
