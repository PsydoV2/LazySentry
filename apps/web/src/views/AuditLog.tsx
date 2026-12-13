// Standalone audit log modal (docs/CONCEPT.md 2.2, 6.2): security-relevant,
// state-changing actions only — not a general activity feed. Sidebar groups
// entries by category (same modal-sidebar/modal-nav language as
// ProjectDetail's tabs), main pane is a date-grouped timeline. Newest first,
// loaded a page at a time by growing the requested limit rather than
// tracking a cursor, which keeps this simple and avoids any StrictMode
// double-fetch bookkeeping for a view an admin opens only occasionally.
//
// Category and search filtering happen client-side over whatever page is
// currently loaded — there is no server-side filter endpoint, so sidebar
// badge counts reflect the loaded page, not the full history; "Load older"
// grows both.

import { useMemo, useState, type CSSProperties } from 'react';
import { useQuery } from '@tanstack/react-query';
import { EmptyState } from '../components/EmptyState';
import { Modal } from '../components/Modal';
import { PaneHeader } from '../components/PaneHeader';
import { SearchField } from '../components/SearchField';
import { api, ApiError, type AuditLogEntry, type AuditLogList } from '../lib/api';
import {
  auditLogActionLabel,
  auditLogCategory,
  auditLogDayLabel,
  auditLogDetail,
  AUDIT_LOG_CATEGORY_LABEL,
  type AuditLogCategory,
} from '../lib/audit-log';
import { formatDateTime, relativeTime } from '../lib/format';
import { IconTile } from '../components/IconTile';
import {
  IconBell,
  IconFolder,
  IconHistory,
  IconKey,
  IconLock,
  IconPlay,
  IconSettings,
  IconShieldAlert,
  IconUser,
} from '../components/icons';

type CategoryFilter = AuditLogCategory | 'all';

const CATEGORY_ICON: Record<AuditLogCategory, typeof IconLock> = {
  auth: IconLock,
  user: IconUser,
  git_account: IconKey,
  project: IconFolder,
  scan: IconPlay,
  settings: IconSettings,
  notification_channel: IconBell,
};

const CATEGORIES: { key: CategoryFilter; label: string }[] = [
  { key: 'all', label: 'All activity' },
  ...(Object.keys(AUDIT_LOG_CATEGORY_LABEL) as AuditLogCategory[]).map((key) => ({
    key,
    label: AUDIT_LOG_CATEGORY_LABEL[key],
  })),
];

export function AuditLog({ onClose }: { onClose: () => void }) {
  const [limit, setLimit] = useState(50);
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [search, setSearch] = useState('');

  const auditLog = useQuery({
    queryKey: ['audit-log', limit],
    queryFn: () => api.get<AuditLogList>(`/api/audit-log?limit=${limit}`),
  });

  const entries = auditLog.data?.entries ?? [];

  const categoryCounts = useMemo(() => {
    const counts: Partial<Record<AuditLogCategory, number>> = {};
    for (const entry of entries) {
      const key = auditLogCategory(entry.action);
      counts[key] = (counts[key] ?? 0) + 1;
    }
    return counts;
  }, [entries]);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return entries.filter((entry) => {
      if (category !== 'all' && auditLogCategory(entry.action) !== category) return false;
      if (!query) return true;
      const haystack = [
        auditLogActionLabel(entry.action),
        entry.username ?? '',
        entry.ip ?? '',
        auditLogDetail(entry) ?? '',
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [entries, category, search]);

  const groups = useMemo(() => {
    const result: { label: string; entries: AuditLogEntry[] }[] = [];
    for (const entry of filtered) {
      const label = auditLogDayLabel(entry.createdAt);
      const last = result[result.length - 1];
      if (last && last.label === label) {
        last.entries.push(entry);
      } else {
        result.push({ label, entries: [entry] });
      }
    }
    return result;
  }, [filtered]);

  return (
    <Modal
      title="Audit log"
      onClose={onClose}
      wide
      paneKey={category}
      sidebar={
        <>
          <div className="modal-sidebar-head">
            <IconTile size="lg" tone="accent">
              <IconHistory />
            </IconTile>
            <div className="stack" style={{ gap: 2 }}>
              <h2>Audit log</h2>
              <span className="subtle">Security-relevant actions</span>
            </div>
          </div>

          <nav className="modal-nav">
            {CATEGORIES.map(({ key, label }) => {
              const Icon = key === 'all' ? IconHistory : CATEGORY_ICON[key];
              const count = key === 'all' ? entries.length : categoryCounts[key] ?? 0;
              return (
                <button
                  key={key}
                  type="button"
                  className={`modal-nav-item ${category === key ? 'is-active' : ''}`}
                  onClick={() => setCategory(key)}
                >
                  <Icon className="modal-nav-icon" />
                  {label}
                  {count > 0 && <span className="modal-nav-badge">{count}</span>}
                </button>
              );
            })}
          </nav>
        </>
      }
    >
      <div className="stack">
        <PaneHeader
          title={category === 'all' ? 'All activity' : AUDIT_LOG_CATEGORY_LABEL[category]}
          subtitle={
            auditLog.data
              ? `${filtered.length} of ${entries.length} loaded events${auditLog.data.hasMore ? ' · older ones available' : ''}`
              : 'Loading…'
          }
        />

        <SearchField
          value={search}
          onChange={setSearch}
          placeholder="Search actions, users, IPs…"
          ariaLabel="Search the audit log"
        />

        {auditLog.isLoading && (
          <div className="audit-days">
            <div className="skeleton" style={{ height: 180 }} />
          </div>
        )}
        {auditLog.isError && (
          <p className="notice notice-error">
            {auditLog.error instanceof ApiError
              ? auditLog.error.message
              : 'Could not load the audit log.'}
          </p>
        )}
        {auditLog.data && entries.length === 0 && (
          <EmptyState icon={IconHistory} message="Nothing logged yet." />
        )}
        {auditLog.data && entries.length > 0 && filtered.length === 0 && (
          <EmptyState icon={IconHistory} message="No events match this filter." />
        )}

        {groups.length > 0 && (
          <div className="audit-days">
            {groups.map((group) => (
              <section key={group.label} className="audit-day">
                <div className="pd-section-head">
                  <h3>{group.label}</h3>
                  <span className="subtle">
                    {group.entries.length} {group.entries.length === 1 ? 'event' : 'events'}
                  </span>
                </div>
                <ol className="audit-list">
                  {group.entries.map((entry, index) => {
                    const isFailedLogin = entry.action === 'auth.login_failed';
                    const entryCategory = auditLogCategory(entry.action);
                    const Icon = isFailedLogin ? IconShieldAlert : CATEGORY_ICON[entryCategory];
                    const detail = auditLogDetail(entry);
                    return (
                      <li
                        key={entry.id}
                        className={`audit-entry ${isFailedLogin ? 'is-warning' : ''}`}
                        style={{ '--i': index } as CSSProperties}
                      >
                        <span className="audit-entry-icon" aria-hidden="true">
                          <Icon />
                        </span>
                        <div className="audit-entry-main">
                          <span className="audit-entry-title">
                            <strong>{auditLogActionLabel(entry.action)}</strong>
                            {isFailedLogin && <span className="pill pill-high">failed</span>}
                          </span>
                          <span className="audit-entry-meta">
                            {entry.username ? (
                              <span className="audit-user">
                                <span className="audit-avatar" aria-hidden="true">
                                  {entry.username.slice(0, 1).toUpperCase()}
                                </span>
                                {entry.username}
                              </span>
                            ) : (
                              <span>Unknown user</span>
                            )}
                            {detail && <span className="audit-detail">{detail}</span>}
                          </span>
                        </div>
                        <div className="audit-entry-side">
                          <span className="subtle" title={formatDateTime(entry.createdAt)}>
                            {relativeTime(entry.createdAt)}
                          </span>
                          {entry.ip && <span className="pd-sha">{entry.ip}</span>}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </section>
            ))}
          </div>
        )}

        {auditLog.data?.hasMore && (
          <button
            type="button"
            className="btn-secondary audit-more"
            disabled={auditLog.isFetching}
            onClick={() => setLimit((current) => current + 50)}
          >
            {auditLog.isFetching ? 'Loading…' : 'Load older events'}
          </button>
        )}
      </div>
    </Modal>
  );
}
