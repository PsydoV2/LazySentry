// Instance settings (docs/CONCEPT.md 6.2 reconnect flow): connected
// accounts — several at once, across GitHub, GitLab and Gitea.

import { useState, type CSSProperties, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { scanScheduleHoursOfDay } from '@lazysentry/shared';
import {
  ConnectGitAccount,
  ReconnectAccount,
  TokenScopeWarning,
} from '../components/ConnectGitAccount';
import {
  IconBell,
  IconClock,
  IconFilter,
  IconGithub,
  IconKey,
  IconLock,
  IconPlus,
  IconTrash,
  IconUser,
  IconUsers,
} from '../components/icons';
import { IconTile } from '../components/IconTile';
import { EmptyState } from '../components/EmptyState';
import { Modal } from '../components/Modal';
import { PaneHeader } from '../components/PaneHeader';
import { NotificationTemplateEditor } from '../components/NotificationTemplateEditor';
import { NotificationPlatformIcon } from '../components/NotificationPlatformIcon';
import { ProviderIcon } from '../components/ProviderIcon';
import { Popup } from '../components/Popup';
import { Select, type SelectOption } from '../components/Select';
import {
  api,
  ApiError,
  type AppSettings,
  type AppSettingsUpdate,
  type AppUser,
  type ConnectResult,
  type CurrentUser,
  type GitAccount,
  type GitAccountsList,
  type GitProviderId,
  type NotificationChannel,
  type NotificationChannelsList,
  type NotificationPlatformId,
  type NotificationPlatformsList,
  type ProvidersList,
  type UserRole,
  type UsersList,
} from '../lib/api';
import { relativeTime } from '../lib/format';

const SCHEDULE_PRESETS: { hours: number; label: string }[] = [
  { hours: 0, label: 'Off' },
  { hours: 6, label: 'Every 6 hours' },
  { hours: 12, label: 'Every 12 hours' },
  { hours: 24, label: 'Daily' },
  { hours: 24 * 7, label: 'Weekly' },
];

function formatHour(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`;
}

const HOUR_OPTIONS: SelectOption<number>[] = Array.from({ length: 24 }, (_, hour) => ({
  value: hour,
  label: formatHour(hour),
}));

// Value is JS Date#getDay() (0=Sunday..6=Saturday); listed Monday-first to
// match how a week reads, not how getDay() numbers it.
const WEEKDAY_OPTIONS: SelectOption<number>[] = [
  { value: 1, label: 'Monday' },
  { value: 2, label: 'Tuesday' },
  { value: 3, label: 'Wednesday' },
  { value: 4, label: 'Thursday' },
  { value: 5, label: 'Friday' },
  { value: 6, label: 'Saturday' },
  { value: 0, label: 'Sunday' },
];

const ROLE_OPTIONS: SelectOption<UserRole>[] = [
  { value: 'member', label: 'Member' },
  { value: 'admin', label: 'Admin' },
];

const CHANNEL_URL_PLACEHOLDER: Record<NotificationPlatformId, string> = {
  discord: 'https://discord.com/api/webhooks/…',
  slack: 'https://hooks.slack.com/services/…',
  webhook: 'https://example.com/webhook',
};

type SettingsSection = 'accounts' | 'notifications' | 'schedule' | 'users' | 'api-keys';

const SECTION_LABEL: Record<SettingsSection, string> = {
  accounts: 'Accounts',
  notifications: 'Notifications',
  schedule: 'Scan schedule',
  users: 'Users',
  'api-keys': 'API keys',
};

const SECTION_ICON: Record<SettingsSection, typeof IconUser> = {
  accounts: IconUser,
  notifications: IconBell,
  schedule: IconClock,
  users: IconUsers,
  'api-keys': IconKey,
};

export function Settings({
  onClose,
  currentUser,
}: {
  onClose: () => void;
  currentUser: CurrentUser;
}) {
  const isAdmin = currentUser.role === 'admin';
  const queryClient = useQueryClient();
  const [addingProvider, setAddingProvider] = useState<GitProviderId | null>(null);
  const [section, setSection] = useState<SettingsSection>('accounts');

  const accounts = useQuery({
    queryKey: ['git-accounts'],
    queryFn: () => api.get<GitAccountsList>('/api/git-accounts'),
  });

  const providers = useQuery({
    queryKey: ['providers'],
    queryFn: () => api.get<ProvidersList>('/api/providers'),
  });

  function invalidateAccounts(): void {
    queryClient.invalidateQueries({ queryKey: ['git-accounts'] });
    queryClient.invalidateQueries({ queryKey: ['setup-status'] });
  }

  function toggleAddProvider(id: GitProviderId): void {
    setAddingProvider((current) => (current === id ? null : id));
  }

  const sections: SettingsSection[] = [
    'accounts',
    'notifications',
    'schedule',
    ...(isAdmin ? (['users'] as const) : []),
    'api-keys',
  ];

  return (
    <Modal
      title="Settings"
      onClose={onClose}
      wide
      paneKey={section}
      sidebar={
        <>
          <div className="modal-sidebar-head">
            <IconTile size="lg">
              <IconUser />
            </IconTile>
            <div className="stack" style={{ gap: 2 }}>
              <h2 title={currentUser.username}>{currentUser.username}</h2>
              <span className="subtle">This instance</span>
            </div>
            <span className={`pill ${isAdmin ? 'pill-info' : 'pill-neutral'}`}>
              {isAdmin ? 'Admin' : 'Member'}
            </span>
          </div>
          <nav className="modal-nav">
            {sections.map((value) => {
              const Icon = SECTION_ICON[value];
              return (
                <button
                  key={value}
                  type="button"
                  className={`modal-nav-item ${section === value ? 'is-active' : ''}`}
                  onClick={() => setSection(value)}
                >
                  <Icon className="modal-nav-icon" />
                  {SECTION_LABEL[value]}
                </button>
              );
            })}
          </nav>
        </>
      }
    >
      {section === 'accounts' && (
        <div className="stack">
          <PaneHeader
            title="Accounts"
            subtitle="Git hosts LazySentry imports and scans repositories from."
          />

          {isAdmin ? (
            <div className="set-connect">
              <span className="set-connect-label">Connect</span>
              {providers.data?.providers.map((provider) => (
                <button
                  key={provider.id}
                  type="button"
                  className={`provider-add-btn ${addingProvider === provider.id ? 'is-active' : ''}`}
                  onClick={() => toggleAddProvider(provider.id)}
                >
                  <ProviderIcon provider={provider.id} />
                  {provider.label}
                  <IconPlus />
                </button>
              ))}
            </div>
          ) : (
            <p className="pd-callout pd-callout-info">
              <IconLock />
              Only admins can connect, reconnect or remove accounts.
            </p>
          )}

          {accounts.isLoading && <p className="muted">Loading…</p>}
          {accounts.isError && (
            <p className="notice notice-error">
              {accounts.error instanceof ApiError
                ? accounts.error.message
                : 'Could not load connected accounts.'}
            </p>
          )}

          {accounts.data && accounts.data.accounts.length === 0 && (
            <EmptyState icon={IconGithub} message="No accounts connected yet." />
          )}

          {accounts.data && accounts.data.accounts.length > 0 && (
            <div className="set-list">
              {accounts.data.accounts.map((account, index) => (
                <AccountRow
                  key={account.id}
                  account={account}
                  index={index}
                  canManage={isAdmin}
                  onChanged={invalidateAccounts}
                />
              ))}
            </div>
          )}

          {isAdmin && addingProvider && (
            <AddAccountPopup
              provider={addingProvider}
              label={
                providers.data?.providers.find((p) => p.id === addingProvider)?.label ??
                addingProvider
              }
              onClose={() => setAddingProvider(null)}
              onConnected={invalidateAccounts}
            />
          )}
        </div>
      )}

      {section === 'notifications' && (
        <div className="stack">
          <PaneHeader
            title="Notifications"
            subtitle="A message when a scan finds new vulnerabilities or secrets, or fails."
          />
          <NotificationsCard />
          <NotificationTemplateEditor />
        </div>
      )}
      {section === 'schedule' && <ScanScheduleCard />}
      {section === 'users' && isAdmin && <UsersCard currentUserId={currentUser.id} />}

      {section === 'api-keys' && (
        <div className="stack">
          <PaneHeader title="API keys" subtitle="Programmatic access to this instance." />
          <EmptyState icon={IconKey} message="API keys are planned but not available yet." />
        </div>
      )}
    </Modal>
  );
}

/** Popup for connecting a new account (docs/CONCEPT.md 6.2). */
function AddAccountPopup({
  provider,
  label,
  onClose,
  onConnected,
}: {
  provider: GitProviderId;
  label: string;
  onClose: () => void;
  onConnected: () => void;
}) {
  const [justConnected, setJustConnected] = useState<ConnectResult | null>(null);

  return (
    <Popup
      title={`Connect ${label}`}
      onClose={onClose}
      footer={
        <button type="button" className="btn-quiet" onClick={onClose}>
          {justConnected ? 'Done' : 'Cancel'}
        </button>
      }
    >
      {justConnected ? (
        <>
          <p className="notice notice-info">Connected as {justConnected.account.username}.</p>
          <TokenScopeWarning result={justConnected} />
        </>
      ) : (
        <ConnectGitAccount
          fixedProvider={provider}
          onConnected={(result) => {
            setJustConnected(result);
            onConnected();
          }}
        />
      )}
    </Popup>
  );
}

/**
 * Notification channels (roadmap Phase 3, docs/CONCEPT.md 2.3) — several at
 * once, including several of the same platform (e.g. two Slack channels);
 * every one receives every scan notification. Managing these is a
 * member-level action, not admin-only (docs/CONCEPT.md 2.6), unlike git
 * accounts and users below.
 */
function NotificationsCard() {
  const queryClient = useQueryClient();
  const [addingPlatform, setAddingPlatform] = useState<NotificationPlatformId | null>(null);

  const channels = useQuery({
    queryKey: ['notification-channels'],
    queryFn: () => api.get<NotificationChannelsList>('/api/notification-channels'),
  });

  const platforms = useQuery({
    queryKey: ['notification-platforms'],
    queryFn: () => api.get<NotificationPlatformsList>('/api/notification-platforms'),
  });

  function invalidateChannels(): void {
    queryClient.invalidateQueries({ queryKey: ['notification-channels'] });
  }

  function toggleAddPlatform(id: NotificationPlatformId): void {
    setAddingPlatform((current) => (current === id ? null : id));
  }

  const remove = useMutation({
    mutationFn: (id: number) => api.delete<void>(`/api/notification-channels/${id}`),
    onSuccess: invalidateChannels,
  });

  const platformLabel = (id: string) =>
    platforms.data?.platforms.find((p) => p.id === id)?.label ?? id;

  return (
    <section className="set-group">
      <div className="set-group-head">
        <h3 className="pd-settings-title">Channels</h3>
        <div className="set-connect">
          {platforms.data?.platforms.map((platform) => (
            <button
              key={platform.id}
              type="button"
              className={`provider-add-btn ${addingPlatform === platform.id ? 'is-active' : ''}`}
              onClick={() => toggleAddPlatform(platform.id)}
            >
              <NotificationPlatformIcon platform={platform.id} />
              {platform.label}
              <IconPlus />
            </button>
          ))}
        </div>
      </div>

      {channels.isLoading && <p className="muted">Loading…</p>}
      {channels.isError && (
        <p className="notice notice-error">
          {channels.error instanceof ApiError
            ? channels.error.message
            : 'Could not load notification channels.'}
        </p>
      )}

      {channels.data && (
        <div className="set-list">
          {channels.data.channels.length === 0 && (
            <p className="set-empty">
              No channels yet — add Discord, Slack or a webhook above.
            </p>
          )}
          {channels.data.channels.map((channel, index) => (
            <div key={channel.id} className="set-item" style={{ '--i': index } as CSSProperties}>
              <IconTile>
                <NotificationPlatformIcon platform={channel.platform} />
              </IconTile>
              <span className="set-item-text">
                <strong>{channel.label ?? platformLabel(channel.platform)}</strong>
                <span className="set-item-meta">
                  {platformLabel(channel.platform)} · added {relativeTime(channel.createdAt)}
                </span>
              </span>
              <span className="set-item-actions">
                <button
                  type="button"
                  className="icon-btn icon-btn-danger"
                  title="Remove channel"
                  aria-label={`Remove ${channel.label ?? platformLabel(channel.platform)}`}
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(channel.id)}
                >
                  <IconTrash />
                </button>
              </span>
            </div>
          ))}
        </div>
      )}

      {addingPlatform && (
        <AddChannelPopup
          platform={addingPlatform}
          label={platformLabel(addingPlatform)}
          onClose={() => setAddingPlatform(null)}
          onCreated={invalidateChannels}
        />
      )}
    </section>
  );
}

/** Popup for adding a notification channel. */
function AddChannelPopup({
  platform,
  label,
  onClose,
  onCreated,
}: {
  platform: NotificationPlatformId;
  label: string;
  onClose: () => void;
  onCreated: () => void;
}) {
  const [url, setUrl] = useState('');
  const [channelLabel, setChannelLabel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await api.post<{ channel: NotificationChannel }>('/api/notification-channels', {
        platform,
        url: url.trim(),
        ...(channelLabel.trim() ? { label: channelLabel.trim() } : {}),
      });
      onCreated();
      onClose();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not add channel');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Popup title={`Add ${label} channel`} onClose={onClose}>
      <form className="stack" onSubmit={handleSubmit}>
        <div>
          <label htmlFor="channel-url">Webhook URL</label>
          <input
            id="channel-url"
            type="password"
            value={url}
            autoComplete="off"
            placeholder={CHANNEL_URL_PLACEHOLDER[platform]}
            onChange={(event) => setUrl(event.target.value)}
          />
          <p className="field-hint">
            The URL is encrypted before it is stored and never shown again.
          </p>
        </div>
        <div>
          <label htmlFor="channel-label">Name (optional)</label>
          <input
            id="channel-label"
            type="text"
            value={channelLabel}
            autoComplete="off"
            placeholder={label}
            onChange={(event) => setChannelLabel(event.target.value)}
          />
          <p className="field-hint">Helps tell two {label} channels apart.</p>
        </div>
        {error && <p className="notice notice-error">{error}</p>}
        <div className="row">
          <button type="submit" className="btn-primary" disabled={busy || url.trim() === ''}>
            {busy ? 'Adding…' : 'Add channel'}
          </button>
          <button type="button" className="btn-quiet" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </Popup>
  );
}

/** Describes when a schedule actually fires, in the same terms the user
 * picked it in — reads the fire hours from the same helper the backend
 * scheduler uses, so this text can never drift from what actually runs. */
function describeSchedule(intervalHours: number, anchorHour: number, weekday: number): string {
  if (intervalHours >= 24 * 7) {
    const day = WEEKDAY_OPTIONS.find((option) => option.value === weekday)?.label ?? '';
    return `Runs every ${day} at ${formatHour(anchorHour)}.`;
  }
  if (intervalHours >= 24) {
    return `Runs daily at ${formatHour(anchorHour)}.`;
  }
  const hours = scanScheduleHoursOfDay(intervalHours, anchorHour).map(formatHour).join(', ');
  return `Runs at ${hours}.`;
}

/** Global scan-schedule (roadmap Phase 3, docs/CONCEPT.md 2.3) — one
 * schedule for every project, matching the "five-minute setup" philosophy.
 * Anchored to a fixed server-local hour (and weekday, for the weekly
 * preset) rather than "N hours since each project's last scan", so "daily"
 * or "every 6 hours" has a concrete, admin-chosen answer to "starting when". */
function ScanScheduleCard() {
  const queryClient = useQueryClient();

  const appSettings = useQuery({
    queryKey: ['app-settings'],
    queryFn: () => api.get<AppSettings>('/api/settings'),
  });

  const save = useMutation({
    mutationFn: (patch: AppSettingsUpdate) => api.patch<AppSettings>('/api/settings', patch),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['app-settings'] }),
  });

  const data = appSettings.data;

  return (
    <div className="stack">
      <PaneHeader
        title="Scan schedule"
        subtitle="Re-scan every project automatically, on top of manual scans."
      />

      {appSettings.isLoading && <p className="muted">Loading…</p>}

      {data && (
        <div className="pd-settings-card">
          <div className="pd-setting">
            <span className="pd-setting-text">
              <strong>Frequency</strong>
              <span className="subtle">One schedule for every project.</span>
            </span>
            <Select
              value={data.scanScheduleIntervalHours}
              disabled={save.isPending}
              ariaLabel="Scan schedule"
              options={SCHEDULE_PRESETS.map((preset) => ({ value: preset.hours, label: preset.label }))}
              onChange={(scanScheduleIntervalHours) => save.mutate({ scanScheduleIntervalHours })}
            />
          </div>
          {data.scanScheduleIntervalHours >= 24 * 7 && (
            <div className="pd-setting">
              <span className="pd-setting-text">
                <strong>Day</strong>
                <span className="subtle">Which day of the week the scan runs.</span>
              </span>
              <Select
                value={data.scanScheduleWeekday}
                disabled={save.isPending}
                ariaLabel="Weekday"
                options={WEEKDAY_OPTIONS}
                onChange={(scanScheduleWeekday) => save.mutate({ scanScheduleWeekday })}
              />
            </div>
          )}
          {data.scanScheduleIntervalHours > 0 && (
            <div className="pd-setting">
              <span className="pd-setting-text">
                <strong>{data.scanScheduleIntervalHours >= 24 ? 'Time' : 'Starting at'}</strong>
                <span className="subtle">Server time.</span>
              </span>
              <Select
                value={data.scanScheduleAnchorHour}
                disabled={save.isPending}
                ariaLabel="Anchor hour"
                options={HOUR_OPTIONS}
                onChange={(scanScheduleAnchorHour) => save.mutate({ scanScheduleAnchorHour })}
              />
            </div>
          )}
          <div className={`set-schedule-summary ${data.scanScheduleIntervalHours > 0 ? 'is-on' : ''}`}>
            <IconClock />
            {data.scanScheduleIntervalHours > 0
              ? describeSchedule(
                  data.scanScheduleIntervalHours,
                  data.scanScheduleAnchorHour,
                  data.scanScheduleWeekday,
                )
              : 'Automatic scans are off — projects are only scanned when you start a scan.'}
          </div>
        </div>
      )}

      {save.isError && (
        <p className="notice notice-error">
          {save.error instanceof ApiError ? save.error.message : 'Could not save.'}
        </p>
      )}
    </div>
  );
}

function AccountRow({
  account,
  index,
  canManage,
  onChanged,
}: {
  account: GitAccount;
  index: number;
  canManage: boolean;
  onChanged: () => void;
}) {
  const [reconnecting, setReconnecting] = useState(false);
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const [justReconnected, setJustReconnected] = useState<ConnectResult | null>(null);
  const [editing, setEditing] = useState(false);
  const [editLabel, setEditLabel] = useState(account.label ?? '');
  const [editRepoOwner, setEditRepoOwner] = useState(account.repoOwner ?? '');

  const remove = useMutation({
    mutationFn: () => api.delete<void>(`/api/git-accounts/${account.id}`),
    onSuccess: () => {
      setConfirmingRemove(false);
      onChanged();
    },
  });

  const update = useMutation({
    mutationFn: () =>
      api.patch<{ account: GitAccount }>(`/api/git-accounts/${account.id}`, {
        label: editLabel.trim(),
        repoOwner: editRepoOwner.trim(),
      }),
    onSuccess: () => {
      setEditing(false);
      onChanged();
    },
  });

  return (
    <div
      className={`set-item-wrap ${editing || reconnecting || confirmingRemove ? 'is-open' : ''}`}
      style={{ '--i': index } as CSSProperties}
    >
      <div className="set-item">
        <IconTile>
          <ProviderIcon provider={account.provider} />
        </IconTile>
        <span className="set-item-text">
          <strong>
            {account.label ?? account.username}
            {account.label && <span className="set-item-sub"> {account.username}</span>}
          </strong>
          <span className="set-item-meta">
            {account.baseUrl ? `${account.baseUrl} · ` : ''}
            {account.repoOwner ? `only ${account.repoOwner} · ` : ''}
            connected {relativeTime(account.connectedAt)}
          </span>
          {account.scopes.length > 0 && (
            <span className="set-scopes">
              {account.scopes.map((scope) => (
                <span key={scope} className="set-scope">
                  {scope}
                </span>
              ))}
            </span>
          )}
        </span>
        <span className="set-item-actions">
          <span className={`set-status ${account.status === 'valid' ? 'is-ok' : 'is-bad'}`}>
            <span className="set-status-dot" />
            {account.status === 'valid' ? 'Connected' : 'Reconnect needed'}
          </span>
          {canManage && (
            <button
              type="button"
              className={`icon-btn ${editing ? 'is-active' : ''}`}
              title="Edit label / owner filter"
              aria-label="Edit label / owner filter"
              aria-pressed={editing}
              onClick={() => {
                setEditLabel(account.label ?? '');
                setEditRepoOwner(account.repoOwner ?? '');
                setEditing((current) => !current);
                setReconnecting(false);
              }}
            >
              <IconFilter />
            </button>
          )}
          {canManage && (
            <button
              type="button"
              className={`icon-btn ${reconnecting ? 'is-active' : ''}`}
              title={account.status === 'valid' ? 'Replace token' : 'Reconnect'}
              aria-label={account.status === 'valid' ? 'Replace token' : 'Reconnect'}
              aria-pressed={reconnecting}
              onClick={() => {
                setReconnecting((current) => !current);
                setJustReconnected(null);
                setEditing(false);
              }}
            >
              <IconKey />
            </button>
          )}
          {canManage && (
            <button
              type="button"
              className="icon-btn icon-btn-danger"
              title="Remove account"
              aria-label="Remove account"
              onClick={() => setConfirmingRemove(true)}
            >
              <IconTrash />
            </button>
          )}
        </span>
      </div>

      {confirmingRemove && (
        <div className="pd-confirm">
          <span>
            Remove <strong>{account.label ?? account.username}</strong>? Its projects stay, but
            can't be scanned until another account has access.
          </span>
          <span className="row" style={{ gap: 'var(--space-2)' }}>
            <button type="button" className="btn-quiet" onClick={() => setConfirmingRemove(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn-danger"
              disabled={remove.isPending}
              onClick={() => remove.mutate()}
            >
              {remove.isPending ? 'Removing…' : 'Yes, remove'}
            </button>
          </span>
        </div>
      )}

      {remove.isError && (
        <p className="notice notice-error">
          {remove.error instanceof ApiError
            ? remove.error.message
            : 'Could not remove this account.'}
        </p>
      )}

      {editing && (
        <div className="set-item-panel stack">
          <div>
            <label htmlFor={`edit-label-${account.id}`}>Label</label>
            <input
              id={`edit-label-${account.id}`}
              type="text"
              value={editLabel}
              placeholder="e.g. Org: Soft IT UG"
              onChange={(event) => setEditLabel(event.target.value)}
            />
          </div>
          {account.provider === 'github' && (
            <div>
              <label htmlFor={`edit-owner-${account.id}`}>Only show repos owned by</label>
              <input
                id={`edit-owner-${account.id}`}
                type="text"
                value={editRepoOwner}
                placeholder="e.g. your-org-slug"
                onChange={(event) => setEditRepoOwner(event.target.value)}
              />
              <p className="field-hint">
                Filters the import list to repos owned by this login — set this
                for a token scoped to an organization, since GitHub's
                repository list can still include your own public repos.
              </p>
            </div>
          )}
          {update.isError && (
            <p className="notice notice-error">
              {update.error instanceof ApiError ? update.error.message : 'Could not save.'}
            </p>
          )}
          <div className="row">
            <button
              type="button"
              className="btn-primary"
              disabled={update.isPending}
              onClick={() => update.mutate()}
            >
              {update.isPending ? 'Saving…' : 'Save'}
            </button>
            <button type="button" className="btn-quiet" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {reconnecting && (
        <div className="set-item-panel stack">
          {justReconnected ? (
            <>
              <p className="notice notice-info">
                Connected as {justReconnected.account.username}.
              </p>
              <TokenScopeWarning result={justReconnected} />
            </>
          ) : (
            <ReconnectAccount
              accountId={account.id}
              onConnected={(result) => {
                setJustReconnected(result);
                onChanged();
              }}
            />
          )}
          <div>
            <button
              type="button"
              className="btn-quiet"
              onClick={() => {
                setReconnecting(false);
                setJustReconnected(null);
              }}
            >
              {justReconnected ? 'Done' : 'Cancel'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Admin-only user management (docs/CONCEPT.md 2.6). New accounts are created
 * here directly — no invite email, no self-signup.
 */
function UsersCard({ currentUserId }: { currentUserId: number }) {
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);

  const users = useQuery({
    queryKey: ['users'],
    queryFn: () => api.get<UsersList>('/api/users'),
  });

  function invalidateUsers(): void {
    queryClient.invalidateQueries({ queryKey: ['users'] });
  }

  return (
    <div className="stack">
      <PaneHeader
        title="Users"
        subtitle="Everyone shares the same projects; admins also manage accounts and users."
        actions={
          <button type="button" className="btn-secondary set-add-btn" onClick={() => setAdding(true)}>
            <IconPlus />
            Add user
          </button>
        }
      />

      {users.isLoading && <p className="muted">Loading…</p>}
      {users.isError && (
        <p className="notice notice-error">
          {users.error instanceof ApiError ? users.error.message : 'Could not load users.'}
        </p>
      )}

      {users.data && (
        <div className="set-list">
          {users.data.users.map((user, index) => (
            <UserRow
              key={user.id}
              user={user}
              index={index}
              isSelf={user.id === currentUserId}
              onChanged={invalidateUsers}
            />
          ))}
        </div>
      )}

      {adding && (
        <AddUserPopup onClose={() => setAdding(false)} onCreated={invalidateUsers} />
      )}
    </div>
  );
}

/** Popup for creating a new user (docs/CONCEPT.md 2.6). */
function AddUserPopup({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<UserRole>('member');

  const create = useMutation({
    mutationFn: () => api.post<AppUser>('/api/users', { username, password, role }),
    onSuccess: () => {
      onCreated();
      onClose();
    },
  });

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    create.mutate();
  }

  return (
    <Popup title="Add user" onClose={onClose}>
      <form className="stack" onSubmit={handleSubmit}>
        <div>
          <label htmlFor="new-user-username">Username</label>
          <input
            id="new-user-username"
            type="text"
            value={username}
            autoComplete="off"
            onChange={(event) => setUsername(event.target.value)}
          />
        </div>
        <div>
          <label htmlFor="new-user-password">Initial password</label>
          <input
            id="new-user-password"
            type="password"
            value={password}
            autoComplete="new-password"
            onChange={(event) => setPassword(event.target.value)}
          />
          <p className="field-hint">At least 12 characters. The user can change it later.</p>
        </div>
        <div>
          <label htmlFor="new-user-role">Role</label>
          <Select id="new-user-role" value={role} options={ROLE_OPTIONS} onChange={setRole} />
        </div>
        {create.isError && (
          <p className="notice notice-error">
            {create.error instanceof ApiError ? create.error.message : 'Could not create user.'}
          </p>
        )}
        <div className="row">
          <button
            type="submit"
            className="btn-primary"
            disabled={create.isPending || username.trim() === '' || password.trim() === ''}
          >
            {create.isPending ? 'Creating…' : 'Create user'}
          </button>
          <button type="button" className="btn-quiet" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </Popup>
  );
}

function UserRow({
  user,
  index,
  isSelf,
  onChanged,
}: {
  user: AppUser;
  index: number;
  isSelf: boolean;
  onChanged: () => void;
}) {
  const [confirmingRemove, setConfirmingRemove] = useState(false);

  const changeRole = useMutation({
    mutationFn: (role: UserRole) =>
      api.patch<AppUser>(`/api/users/${user.id}`, { role }),
    onSuccess: onChanged,
  });

  const remove = useMutation({
    mutationFn: () => api.delete<void>(`/api/users/${user.id}`),
    onSuccess: () => {
      setConfirmingRemove(false);
      onChanged();
    },
  });

  return (
    <div className={`set-item-wrap ${confirmingRemove ? 'is-open' : ''}`} style={{ '--i': index } as CSSProperties}>
      <div className="set-item">
        <span className={`set-avatar ${user.role === 'admin' ? 'is-admin' : ''}`} aria-hidden="true">
          {user.username.slice(0, 1).toUpperCase()}
        </span>
        <span className="set-item-text">
          <strong>
            {user.username}
            {isSelf && <span className="pd-tag set-you">you</span>}
          </strong>
          <span className="set-item-meta">
            {user.lastLoginAt
              ? `Last signed in ${relativeTime(user.lastLoginAt)}`
              : 'Never signed in'}
          </span>
        </span>
        <span className="set-item-actions">
          <Select
            value={user.role}
            disabled={isSelf || changeRole.isPending}
            ariaLabel={`Role for ${user.username}`}
            options={ROLE_OPTIONS}
            onChange={(role) => changeRole.mutate(role)}
          />
          {isSelf && <span className="set-action-spacer" aria-hidden="true" />}
          {!isSelf && (
            <button
              type="button"
              className="icon-btn icon-btn-danger"
              title="Remove user"
              aria-label="Remove user"
              onClick={() => setConfirmingRemove(true)}
            >
              <IconTrash />
            </button>
          )}
        </span>
      </div>

      {confirmingRemove && (
        <div className="pd-confirm">
          <span>
            Remove <strong>{user.username}</strong>? They can no longer sign in.
          </span>
          <span className="row" style={{ gap: 'var(--space-2)' }}>
            <button type="button" className="btn-quiet" onClick={() => setConfirmingRemove(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn-danger"
              disabled={remove.isPending}
              onClick={() => remove.mutate()}
            >
              {remove.isPending ? 'Removing…' : 'Yes, remove'}
            </button>
          </span>
        </div>
      )}

      {changeRole.isError && (
        <p className="notice notice-error">
          {changeRole.error instanceof ApiError
            ? changeRole.error.message
            : 'Could not change role.'}
        </p>
      )}
      {remove.isError && (
        <p className="notice notice-error">
          {remove.error instanceof ApiError ? remove.error.message : 'Could not remove this user.'}
        </p>
      )}
    </div>
  );
}
