// Repository picker (docs/CONCEPT.md 8.1): paginated, searchable, multi
// select, already-imported repositories excluded entirely rather than shown.
// Repositories come from one connected account at a time — the account rail
// on the left switches between them.
//
// Rows are toggle buttons (aria-pressed) rather than native checkboxes, so
// the whole row is the hit target and the selected state can be drawn as a
// tinted card with an animated check. Selection survives paging and
// searching; switching accounts clears it, since an import is per account.

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { EmptyState } from './EmptyState';
import { IconTile } from './IconTile';
import { PROVIDER_LABEL, ProviderIcon } from './ProviderIcon';
import {
  IconCheck,
  IconChevronLeft,
  IconChevronRight,
  IconFolder,
  IconGithub,
  IconLock,
  IconPlus,
  IconSearch,
  IconX,
} from './icons';
import { api, ApiError, type GitAccountsList, type RepositoryPage } from '../lib/api';
import { relativeTime } from '../lib/format';
import type { Route } from '../lib/router';
import { useDismiss } from '../lib/use-dismiss';

// GitHub's usual per-language marker colors — decorative only, so a
// language is recognizable at a glance instead of just named.
const LANGUAGE_COLORS: Record<string, string> = {
  TypeScript: '#3178c6',
  JavaScript: '#f1e05a',
  Python: '#3572a5',
  Go: '#00add8',
  Rust: '#dea584',
  Java: '#b07219',
  Ruby: '#701516',
  'C#': '#178600',
  PHP: '#4f5d95',
  Swift: '#f05138',
  Kotlin: '#a97bff',
  Dart: '#00b4ab',
  Vue: '#41b883',
  HTML: '#e34c26',
  CSS: '#663399',
  Shell: '#89e051',
};

type RepositoryItem = RepositoryPage['repositories'][number];

export function ImportDialog({
  onClose,
  navigate,
}: {
  onClose: () => void;
  navigate: (route: Route) => void;
}) {
  const queryClient = useQueryClient();
  const { closing, requestClose } = useDismiss(onClose);
  const searchRef = useRef<HTMLInputElement>(null);
  const [accountId, setAccountId] = useState<number | null>(null);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  // id → repository, so the footer can name what's selected on other pages.
  const [selected, setSelected] = useState<Map<string, RepositoryItem>>(new Map());

  // Escape closes it like every other dialog in the app.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') requestClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [requestClose]);

  useEffect(() => {
    searchRef.current?.focus();
  }, []);

  // One request per pause in typing, not per keystroke.
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [search]);

  const accounts = useQuery({
    queryKey: ['git-accounts'],
    queryFn: () => api.get<GitAccountsList>('/api/git-accounts'),
  });

  // Default to the (first) connected account once the list arrives.
  useEffect(() => {
    if (accountId === null && accounts.data && accounts.data.accounts.length > 0) {
      setAccountId(accounts.data.accounts[0]!.id);
    }
  }, [accountId, accounts.data]);

  const repositories = useQuery({
    queryKey: ['repositories', accountId, page, debouncedSearch],
    enabled: accountId !== null,
    placeholderData: (previous) => previous,
    queryFn: () =>
      api.get<RepositoryPage>(
        `/api/git-accounts/${accountId}/repositories?page=${page}` +
          (debouncedSearch ? `&search=${encodeURIComponent(debouncedSearch)}` : ''),
      ),
  });

  const importRepositories = useMutation({
    mutationFn: () =>
      api.post<{ imported: unknown[]; skipped: string[] }>('/api/projects/import', {
        gitAccountId: accountId,
        repositoryIds: [...selected.keys()],
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['projects'] });
      onClose();
    },
  });

  const repos = repositories.data?.repositories ?? [];
  const allOnPageSelected = repos.length > 0 && repos.every((r) => selected.has(r.providerRepoId));
  const activeAccount = accounts.data?.accounts.find((a) => a.id === accountId) ?? null;
  const noAccounts = accounts.data && accounts.data.accounts.length === 0;
  const firstLoad = accounts.isLoading || (repositories.isLoading && !repositories.data);
  const totalPages = repositories.data?.totalPages;

  function toggle(repo: RepositoryItem) {
    setSelected((current) => {
      const next = new Map(current);
      if (next.has(repo.providerRepoId)) next.delete(repo.providerRepoId);
      else next.set(repo.providerRepoId, repo);
      return next;
    });
  }

  function togglePage() {
    setSelected((current) => {
      const next = new Map(current);
      if (allOnPageSelected) repos.forEach((r) => next.delete(r.providerRepoId));
      else repos.forEach((r) => next.set(r.providerRepoId, r));
      return next;
    });
  }

  function switchAccount(id: number) {
    if (id === accountId) return;
    setAccountId(id);
    setPage(1);
    setSelected(new Map());
  }

  return (
    <div
      className={`dialog-backdrop ${closing ? 'is-closing' : ''}`}
      onClick={(event) => {
        if (event.target === event.currentTarget) requestClose();
      }}
    >
      <div className="dialog imp-dialog" role="dialog" aria-modal="true" aria-label="Import repositories">
        <header className="imp-header">
          <div className="stack" style={{ gap: 2 }}>
            <h2>Import repositories</h2>
            <span className="subtle">Pick what LazySentry should scan — you can add more any time.</span>
          </div>
          <button type="button" className="icon-btn" aria-label="Close" onClick={requestClose}>
            <IconX />
          </button>
        </header>

        <div className="imp-split">
          {/* ---- account rail ---- */}
          <nav className="imp-accounts" aria-label="Accounts">
            <span className="imp-rail-label">Accounts</span>
            {accounts.data?.accounts.map((account) => {
              const active = account.id === accountId;
              return (
                <button
                  key={account.id}
                  type="button"
                  className={`imp-account ${active ? 'is-active' : ''}`}
                  aria-current={active ? 'true' : undefined}
                  onClick={() => switchAccount(account.id)}
                >
                  <IconTile tone={active ? 'accent' : 'neutral'}>
                    <ProviderIcon provider={account.provider} />
                  </IconTile>
                  <span className="imp-account-text">
                    <span className="imp-account-name">{account.label ?? account.username}</span>
                    <span className="imp-account-meta">
                      {PROVIDER_LABEL[account.provider] ?? account.provider}
                      {account.label ? ` · ${account.username}` : ''}
                    </span>
                  </span>
                </button>
              );
            })}
            <button
              type="button"
              className="imp-account imp-account-add"
              onClick={() => {
                onClose();
                navigate({ name: 'settings' });
              }}
            >
              <IconTile dashed>
                <IconPlus />
              </IconTile>
              <span className="imp-account-name">Add account</span>
            </button>
          </nav>

          {/* ---- repositories ---- */}
          <section className="imp-main" aria-label="Repositories">
            <div className="imp-toolbar">
              <label className="imp-search">
                <IconSearch className="imp-search-icon" />
                <input
                  ref={searchRef}
                  type="search"
                  value={search}
                  placeholder={
                    activeAccount ? `Search ${activeAccount.username}'s repositories…` : 'Search…'
                  }
                  aria-label="Search repositories"
                  onChange={(event) => setSearch(event.target.value)}
                />
                {repositories.isFetching && repositories.data && (
                  <span className="imp-search-spinner" aria-hidden="true" />
                )}
                {search && !repositories.isFetching && (
                  <button
                    type="button"
                    className="imp-search-clear"
                    aria-label="Clear search"
                    onClick={() => {
                      setSearch('');
                      searchRef.current?.focus();
                    }}
                  >
                    <IconX />
                  </button>
                )}
              </label>
              <button
                type="button"
                className="imp-select-page"
                disabled={repos.length === 0}
                onClick={togglePage}
              >
                <span className={`imp-check ${allOnPageSelected ? 'is-on' : ''}`} aria-hidden="true">
                  <IconCheck />
                </span>
                {allOnPageSelected ? 'Deselect page' : 'Select page'}
              </button>
            </div>

            <div className={`imp-list ${repositories.isFetching && repositories.data ? 'is-refreshing' : ''}`}>
              {firstLoad && !noAccounts && <SkeletonRows />}

              {noAccounts && (
                <EmptyState icon={IconGithub} message="Connect a GitHub, GitLab or Gitea account to import from." />
              )}

              {repositories.isError && (
                <p className="notice notice-error">
                  {repositories.error instanceof ApiError
                    ? repositories.error.message
                    : 'Could not load repositories'}
                </p>
              )}

              {repositories.data && repos.length === 0 && (
                <EmptyState
                  icon={IconSearch}
                  message={
                    debouncedSearch
                      ? `Nothing matches “${debouncedSearch}”.`
                      : 'Every repository of this account is already imported.'
                  }
                />
              )}

              {repos.map((repo, index) => (
                <RepositoryRow
                  key={repo.providerRepoId}
                  repo={repo}
                  index={index}
                  selected={selected.has(repo.providerRepoId)}
                  onToggle={() => toggle(repo)}
                />
              ))}
            </div>

            <footer className="imp-footer">
              <div className="imp-pager">
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Previous page"
                  disabled={page === 1}
                  onClick={() => setPage((current) => current - 1)}
                >
                  <IconChevronLeft />
                </button>
                <span className="imp-pager-text">
                  {page}
                  {totalPages ? <span className="subtle"> / {totalPages}</span> : null}
                </span>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Next page"
                  disabled={!repositories.data?.hasMore}
                  onClick={() => setPage((current) => current + 1)}
                >
                  <IconChevronRight />
                </button>
              </div>

              <div className="imp-footer-actions">
                {selected.size > 0 && (
                  <span className="imp-selection" key={selected.size}>
                    <strong>{selected.size}</strong> selected
                    <button type="button" className="imp-link" onClick={() => setSelected(new Map())}>
                      Clear
                    </button>
                  </span>
                )}
                {importRepositories.isError && (
                  <span className="imp-error">
                    {importRepositories.error instanceof ApiError
                      ? importRepositories.error.message
                      : 'Import failed'}
                  </span>
                )}
                <button
                  type="button"
                  className="btn-primary imp-import-btn"
                  disabled={selected.size === 0 || importRepositories.isPending}
                  onClick={() => importRepositories.mutate()}
                >
                  {importRepositories.isPending
                    ? 'Importing…'
                    : selected.size > 0
                      ? `Import ${selected.size} ${selected.size === 1 ? 'repository' : 'repositories'}`
                      : 'Select repositories'}
                </button>
              </div>
            </footer>
          </section>
        </div>
      </div>
    </div>
  );
}

function RepositoryRow({
  repo,
  index,
  selected,
  onToggle,
}: {
  repo: RepositoryItem;
  index: number;
  selected: boolean;
  onToggle: () => void;
}) {
  const [owner, ...rest] = repo.fullName.split('/');
  const name = rest.join('/') || repo.name;
  const updated = repo.updatedAt ? Date.parse(repo.updatedAt) : NaN;

  return (
    <button
      type="button"
      className={`imp-repo ${selected ? 'is-selected' : ''}`}
      aria-pressed={selected}
      style={{ '--i': index } as CSSProperties}
      onClick={onToggle}
    >
      <span className="imp-repo-icon" aria-hidden="true">
        {repo.isPrivate ? <IconLock /> : <IconFolder />}
      </span>
      <span className="imp-repo-text">
        <span className="imp-repo-name">
          <span className="imp-repo-owner">{owner}/</span>
          {name}
        </span>
        <span className="imp-repo-meta">
          {repo.language && (
            <span className="imp-repo-lang">
              <span
                className="imp-lang-dot"
                style={{ background: LANGUAGE_COLORS[repo.language] ?? 'var(--text-subtle)' }}
              />
              {repo.language}
            </span>
          )}
          {!Number.isNaN(updated) && <span>Updated {relativeTime(updated)}</span>}
          {repo.isPrivate && <span className="imp-repo-private">Private</span>}
        </span>
      </span>
      <span className={`imp-check ${selected ? 'is-on' : ''}`} aria-hidden="true">
        <IconCheck />
      </span>
    </button>
  );
}

function SkeletonRows() {
  return (
    <>
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="imp-repo imp-repo-skeleton" aria-hidden="true">
          <span className="imp-repo-icon skeleton" />
          <span className="imp-repo-text">
            <span className="skeleton" style={{ width: `${46 + ((i * 17) % 30)}%`, height: 12 }} />
            <span className="skeleton" style={{ width: `${22 + ((i * 11) % 16)}%`, height: 10 }} />
          </span>
        </div>
      ))}
    </>
  );
}
