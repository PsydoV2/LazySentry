// Toggleable filter pill — replaces bare checkboxes in tab toolbars. The
// whole chip is the hit target; the check slides in when it's on.

import { IconCheck } from './icons';

export function FilterChip({
  label,
  active,
  count,
  onToggle,
}: {
  label: string;
  active: boolean;
  /** Optional number shown after the label (e.g. how many rows it would show). */
  count?: number;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className={`filter-chip ${active ? 'is-active' : ''}`}
      aria-pressed={active}
      onClick={onToggle}
    >
      <span className="filter-chip-check" aria-hidden="true">
        <IconCheck />
      </span>
      {label}
      {count !== undefined && <span className="filter-chip-count">{count}</span>}
    </button>
  );
}
