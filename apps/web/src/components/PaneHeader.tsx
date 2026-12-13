// Header row at the top of a modal pane (project detail tabs): title, a
// one-line summary and the pane's own actions. Sits in the strip the
// floating close button shares, so it leaves room for it on the right.

import type { ReactNode } from 'react';

export function PaneHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="pane-head">
      <div className="pane-head-text">
        <h2>{title}</h2>
        {subtitle && <span className="pane-head-subtitle">{subtitle}</span>}
      </div>
      {actions && <div className="pane-head-actions">{actions}</div>}
    </header>
  );
}
