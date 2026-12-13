// Settings → Notifications → Messages: edit what a notification says, per
// event, and see exactly what will be posted. The preview runs the same
// renderer the worker uses (@lazysentry/shared notification-template), fed
// with sample data, so it shows the real per-platform output — Slack's
// escaping and *bold*, Discord's **bold**, the generic webhook's raw JSON,
// and where a too-long message gets cut.
//
// Everything here renders through React text nodes, never injected HTML
// (rule 7): message text can contain repository content.

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  DEFAULT_NOTIFICATION_TEMPLATES,
  NOTIFICATION_EVENTS,
  NOTIFICATION_TEMPLATE_MAX_LENGTH,
  NOTIFICATION_VARIABLES,
  findUnknownPlaceholders,
  renderNotification,
  sampleNotificationValues,
  tokenizeTemplate,
  type NotificationEvent,
  type NotificationPlatformKind,
  type NotificationValues,
  type NotificationVariableGroup,
} from '@lazysentry/shared';
import {
  api,
  ApiError,
  type AppSettings,
  type AppSettingsUpdate,
  type NotificationChannelsList,
} from '../lib/api';
import {
  IconAlertTriangle,
  IconBold,
  IconBraces,
  IconCheck,
  IconMessage,
  IconSearch,
  IconSend,
  IconUndo,
} from './icons';
import { NotificationPlatformIcon } from './NotificationPlatformIcon';
import { Select } from './Select';

const PLATFORM_LABEL: Record<NotificationPlatformKind, string> = {
  discord: 'Discord',
  slack: 'Slack',
  webhook: 'Webhook',
};

const PLATFORMS: NotificationPlatformKind[] = ['discord', 'slack', 'webhook'];

const EVENT_ICON: Record<NotificationEvent, typeof IconSearch> = {
  findings: IconSearch,
  scan_failed: IconAlertTriangle,
};

/** Multi-line blocks: inserted on a line of their own. */
const BLOCK_VARIABLES = new Set(['summary', 'findings']);

const GROUP_ORDER: NotificationVariableGroup[] = ['Project', 'Findings', 'Counts', 'Failure'];

function isPlatformKind(value: string): value is NotificationPlatformKind {
  return (PLATFORMS as string[]).includes(value);
}

export function NotificationTemplateEditor() {
  const queryClient = useQueryClient();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  // Where the cursor was last — toolbar clicks take focus away, and a
  // variable picked before the field was ever focused belongs at the end.
  const lastSelection = useRef<[number, number] | null>(null);

  const appSettings = useQuery({
    queryKey: ['app-settings'],
    queryFn: () => api.get<AppSettings>('/api/settings'),
  });
  const channelsQuery = useQuery({
    queryKey: ['notification-channels'],
    queryFn: () => api.get<NotificationChannelsList>('/api/notification-channels'),
  });
  const channels = channelsQuery.data?.channels ?? [];

  const [event, setEvent] = useState<NotificationEvent>('findings');
  // Unsaved edits per event, so switching events does not throw work away.
  const [drafts, setDrafts] = useState<Partial<Record<NotificationEvent, string>>>({});
  const [platform, setPlatform] = useState<NotificationPlatformKind | null>(null);
  const [menu, setMenu] = useState<null | 'button' | 'typed'>(null);
  const [savedFlash, setSavedFlash] = useState(false);

  // Preview the platform people actually use, once channels have loaded.
  const firstChannelPlatform = channels.map((c) => c.platform).find(isPlatformKind);
  const previewPlatform = platform ?? firstChannelPlatform ?? 'discord';

  const savedTemplates = appSettings.data?.notificationTemplates;
  const savedFor = (id: NotificationEvent) =>
    savedTemplates?.[id] ?? DEFAULT_NOTIFICATION_TEMPLATES[id];
  const draft = drafts[event] ?? savedFor(event);
  const dirtyEvents = NOTIFICATION_EVENTS.filter(
    (e) => drafts[e.id] !== undefined && drafts[e.id] !== savedFor(e.id),
  );
  const isDefault = draft === DEFAULT_NOTIFICATION_TEMPLATES[event];

  const sample = useMemo(() => sampleNotificationValues(event), [event]);
  const rendered = useMemo(
    () => renderNotification(draft, sample, previewPlatform),
    [draft, sample, previewPlatform],
  );
  const unknown = useMemo(() => findUnknownPlaceholders(draft), [draft]);

  const save = useMutation({
    mutationFn: (patch: AppSettingsUpdate) => api.patch<AppSettings>('/api/settings', patch),
    onSuccess: (data) => {
      queryClient.setQueryData(['app-settings'], data);
      setDrafts({});
      setSavedFlash(true);
    },
  });

  useEffect(() => {
    if (!savedFlash) return;
    const timer = window.setTimeout(() => setSavedFlash(false), 2400);
    return () => window.clearTimeout(timer);
  }, [savedFlash]);

  const closeMenu = useCallback(() => setMenu(null), []);

  function setDraft(value: string): void {
    setDrafts((current) => ({ ...current, [event]: value }));
    save.reset();
  }

  /** Replaces [start, end) with `text`, then restores focus with the cursor
   * after it — or, with `selectInner`, a selection inside it. */
  function replaceRange(
    start: number,
    end: number,
    text: string,
    selectInner?: [number, number],
  ): void {
    setDraft(draft.slice(0, start) + text + draft.slice(end));
    const caret = selectInner ? start + selectInner[1] : start + text.length;
    lastSelection.current = [caret, caret];
    const el = textareaRef.current;
    requestAnimationFrame(() => {
      if (!el) return;
      el.focus();
      if (selectInner) el.setSelectionRange(start + selectInner[0], start + selectInner[1]);
      else el.setSelectionRange(start + text.length, start + text.length);
    });
  }

  function selection(): [number, number] {
    const el = textareaRef.current;
    if (el && document.activeElement === el) return [el.selectionStart, el.selectionEnd];
    const [start, end] = lastSelection.current ?? [draft.length, draft.length];
    return [Math.min(start, draft.length), Math.min(end, draft.length)];
  }

  function insertVariable(name: string): void {
    const [start, end] = selection();
    // Opened by typing "{{" — those two braces become part of the token.
    const from = menu === 'typed' && draft.slice(start - 2, start) === '{{' ? start - 2 : start;
    let token = `{{${name}}}`;
    if (BLOCK_VARIABLES.has(name)) {
      if (from > 0 && draft[from - 1] !== '\n') token = `\n${token}`;
      if (end < draft.length && draft[end] !== '\n') token = `${token}\n`;
    }
    replaceRange(from, end, token);
    setMenu(null);
  }

  function toggleBold(): void {
    const [start, end] = selection();
    const selected = draft.slice(start, end);
    if (selected.length >= 4 && selected.startsWith('**') && selected.endsWith('**')) {
      replaceRange(start, end, selected.slice(2, -2));
    } else if (selected) {
      replaceRange(start, end, `**${selected}**`);
    } else {
      replaceRange(start, end, '**bold**', [2, 6]);
    }
  }

  function saveAll(): void {
    const notificationTemplates: NonNullable<AppSettingsUpdate['notificationTemplates']> = {};
    for (const { id } of dirtyEvents) {
      const value = drafts[id]!;
      notificationTemplates[id] = value === DEFAULT_NOTIFICATION_TEMPLATES[id] ? null : value;
    }
    save.mutate({ notificationTemplates });
  }

  const eventLabel = NOTIFICATION_EVENTS.find((e) => e.id === event)?.label ?? '';

  return (
    <div className="card stack tpl-card">
      <div className="stack" style={{ gap: 4 }}>
        <div className="row">
          <IconMessage />
          <h2>Messages</h2>
        </div>
        <p className="subtle">
          What your channels receive. Edit the template — the preview shows exactly what gets
          posted.
        </p>
      </div>

      <div className="tpl-events" role="radiogroup" aria-label="Message to edit">
        {NOTIFICATION_EVENTS.map((option) => {
          const Icon = EVENT_ICON[option.id];
          const custom = savedTemplates?.[option.id] != null;
          const unsaved = dirtyEvents.some((e) => e.id === option.id);
          return (
            <button
              key={option.id}
              type="button"
              role="radio"
              aria-checked={event === option.id}
              className={`tpl-event ${event === option.id ? 'is-active' : ''}`}
              onClick={() => {
                setEvent(option.id);
                setMenu(null);
                lastSelection.current = null;
              }}
            >
              <span className={`tpl-event-icon tpl-event-icon-${option.id}`}>
                <Icon />
              </span>
              <span className="tpl-event-text">
                <span className="tpl-event-title">
                  {option.label}
                  {unsaved ? (
                    <span className="tpl-badge tpl-badge-unsaved">Unsaved</span>
                  ) : (
                    <span className={`tpl-badge ${custom ? 'tpl-badge-custom' : ''}`}>
                      {custom ? 'Custom' : 'Default'}
                    </span>
                  )}
                </span>
                <span className="tpl-event-desc">{option.description}</span>
              </span>
            </button>
          );
        })}
      </div>

      {appSettings.isLoading ? (
        <p className="muted">Loading…</p>
      ) : (
        <div className="tpl-workbench">
          {/* ---- editor ---- */}
          <section className="tpl-panel" aria-label="Template">
            <header className="tpl-panel-head">
              <span className="tpl-panel-title">Template</span>
              <div className="tpl-toolbar">
                <button
                  type="button"
                  className="tpl-tool"
                  title="Bold (Ctrl+B)"
                  aria-label="Bold"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={toggleBold}
                >
                  <IconBold />
                </button>
                <div className="tpl-menu-anchor">
                  <button
                    type="button"
                    className={`tpl-tool tpl-tool-wide ${menu ? 'is-active' : ''}`}
                    aria-haspopup="menu"
                    aria-expanded={menu !== null}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setMenu((m) => (m ? null : 'button'))}
                  >
                    <IconBraces />
                    Variable
                  </button>
                  {menu && (
                    <VariableMenu
                      event={event}
                      sample={sample}
                      onPick={insertVariable}
                      onClose={closeMenu}
                    />
                  )}
                </div>
              </div>
            </header>

            <div className="tpl-field">
              <div className="tpl-text tpl-highlight" aria-hidden="true">
                {tokenizeTemplate(draft).map((segment, i) =>
                  segment.kind === 'text' ? (
                    segment.text
                  ) : (
                    <mark key={i} className={`tpl-token ${segment.known ? '' : 'is-unknown'}`}>
                      {segment.text}
                    </mark>
                  ),
                )}
                {/* keeps a trailing newline from collapsing the last line */}
                {'​'}
              </div>
              <textarea
                ref={textareaRef}
                className="tpl-text tpl-input"
                value={draft}
                maxLength={NOTIFICATION_TEMPLATE_MAX_LENGTH}
                spellCheck={false}
                aria-label={`Template for “${eventLabel}”`}
                placeholder="Write your message…"
                onSelect={(e) => {
                  lastSelection.current = [e.currentTarget.selectionStart, e.currentTarget.selectionEnd];
                }}
                onChange={(e) => {
                  const value = e.target.value;
                  const caret = e.target.selectionStart;
                  setDraft(value);
                  if (value.length > draft.length && value.slice(caret - 2, caret) === '{{') {
                    setMenu('typed');
                  } else if (menu === 'typed') {
                    setMenu(null);
                  }
                }}
                onKeyDown={(e) => {
                  const mod = e.ctrlKey || e.metaKey;
                  if (mod && e.key.toLowerCase() === 'b') {
                    e.preventDefault();
                    toggleBold();
                  } else if (mod && e.key.toLowerCase() === 's') {
                    e.preventDefault();
                    if (dirtyEvents.length > 0 && !save.isPending) saveAll();
                  }
                }}
              />
            </div>

            <footer className="tpl-panel-foot">
              {unknown.length > 0 ? (
                <span className="tpl-hint tpl-hint-warn">
                  <IconAlertTriangle />
                  Unknown {unknown.map((name) => `{{${name}}}`).join(', ')} — sent as written
                </span>
              ) : (
                <span className="tpl-hint">
                  Type <kbd>{'{{'}</kbd> for a variable
                </span>
              )}
              {!isDefault && (
                <button
                  type="button"
                  className="tpl-link"
                  onClick={() => setDraft(DEFAULT_NOTIFICATION_TEMPLATES[event])}
                >
                  <IconUndo />
                  Use default
                </button>
              )}
            </footer>
          </section>

          {/* ---- preview ---- */}
          <section className="tpl-panel" aria-label="Preview">
            <header className="tpl-panel-head">
              <span className="tpl-panel-title">Preview</span>
              <div className="tpl-platforms" role="tablist" aria-label="Preview as">
                {PLATFORMS.map((value) => (
                  <button
                    key={value}
                    type="button"
                    role="tab"
                    aria-selected={previewPlatform === value}
                    title={PLATFORM_LABEL[value]}
                    className={`tpl-platform ${previewPlatform === value ? 'is-active' : ''}`}
                    onClick={() => setPlatform(value)}
                  >
                    <NotificationPlatformIcon platform={value} />
                    <span className="tpl-platform-label">{PLATFORM_LABEL[value]}</span>
                  </button>
                ))}
              </div>
            </header>

            <div className="tpl-stage">
              <MessagePreview
                key={`${event}-${previewPlatform}`}
                text={rendered.text}
                platform={previewPlatform}
              />
              {rendered.truncated && (
                <p className="tpl-hint tpl-hint-warn">
                  <IconAlertTriangle />
                  Too long for {PLATFORM_LABEL[previewPlatform]} — the end gets cut off.
                </p>
              )}
            </div>

            <footer className="tpl-panel-foot">
              <span
                className={`tpl-hint tpl-count ${rendered.truncated ? 'is-over' : ''}`}
                title={`${PLATFORM_LABEL[previewPlatform]} allows ${rendered.limit.toLocaleString()} characters`}
              >
                {rendered.length.toLocaleString()} / {rendered.limit.toLocaleString()}
              </span>
              <TestSender event={event} template={draft} channels={channels} />
            </footer>
          </section>
        </div>
      )}

      {(dirtyEvents.length > 0 || savedFlash) && (
        <div
          className={`tpl-savebar ${dirtyEvents.length === 0 ? 'is-saved' : ''}`}
          role="status"
        >
          {dirtyEvents.length > 0 ? (
            <>
              <span className="tpl-savebar-text">
                <span className="tpl-savebar-dot" />
                {save.isError
                  ? save.error instanceof ApiError
                    ? save.error.message
                    : 'Could not save.'
                  : dirtyEvents.length > 1
                    ? 'Unsaved changes in both messages'
                    : `Unsaved changes in “${dirtyEvents[0]!.label}”`}
              </span>
              <span className="tpl-savebar-actions">
                <button type="button" className="btn-quiet" onClick={() => setDrafts({})}>
                  Discard
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={save.isPending}
                  onClick={saveAll}
                >
                  {save.isPending ? 'Saving…' : 'Save'}
                </button>
              </span>
            </>
          ) : (
            <span className="tpl-savebar-text">
              <IconCheck />
              Saved — the next notification uses this text.
            </span>
          )}
        </div>
      )}
    </div>
  );
}

/** Grouped variable picker: friendly name, what it is, and what it would
 * say with the example data. */
function VariableMenu({
  event,
  sample,
  onPick,
  onClose,
}: {
  event: NotificationEvent;
  sample: NotificationValues;
  onPick: (name: string) => void;
  onClose: () => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const variables = NOTIFICATION_VARIABLES.filter((v) => v.events.includes(event));

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const anchor = rootRef.current?.parentElement;
      if (anchor && !anchor.contains(e.target as Node)) onClose();
    };
    // Capture phase, so Escape closes only this menu, not the settings modal.
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [onClose]);

  return (
    <div className="tpl-menu" role="menu" ref={rootRef}>
      {GROUP_ORDER.map((group) => {
        const items = variables.filter((v) => v.group === group);
        if (items.length === 0) return null;
        return (
          <div key={group} className="tpl-menu-group">
            <div className="tpl-menu-label">{group}</div>
            {items.map((variable) => {
              const value = String(sample[variable.name] ?? '');
              const firstLine = value.split('\n')[0] ?? '';
              return (
                <button
                  key={variable.name}
                  type="button"
                  role="menuitem"
                  className="tpl-menu-item"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onPick(variable.name)}
                >
                  <span className="tpl-menu-main">
                    <span className="tpl-menu-name">{variable.label}</span>
                    <span className="tpl-menu-desc">{variable.description}</span>
                  </span>
                  <span className="tpl-menu-sample" title={value}>
                    {firstLine}
                    {value.includes('\n') ? ' …' : ''}
                  </span>
                </button>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

/** "Send test" — posts the current (possibly unsaved) text with example
 * data to one channel, so it can be checked in the real client. */
function TestSender({
  event,
  template,
  channels,
}: {
  event: NotificationEvent;
  template: string;
  channels: NotificationChannelsList['channels'];
}) {
  const [channelId, setChannelId] = useState<number | null>(null);
  const channel = channels.find((c) => c.id === channelId) ?? channels[0] ?? null;

  const send = useMutation({
    mutationFn: (id: number) =>
      api.post<void>(`/api/notification-channels/${id}/test`, { event, template }),
  });
  const { isSuccess, reset } = send;

  useEffect(() => {
    if (!isSuccess) return;
    const timer = window.setTimeout(reset, 2500);
    return () => window.clearTimeout(timer);
  }, [isSuccess, reset]);

  if (!channel) {
    return <span className="tpl-hint">Add a channel to send a test</span>;
  }

  const name = (c: (typeof channels)[number]) =>
    c.label ?? (isPlatformKind(c.platform) ? PLATFORM_LABEL[c.platform] : c.platform);

  return (
    <span className="tpl-test">
      {send.isError && (
        <span
          className="tpl-hint tpl-hint-warn"
          title={send.error instanceof ApiError ? send.error.message : undefined}
        >
          Failed
        </span>
      )}
      {channels.length > 1 && (
        <Select
          value={channel.id}
          ariaLabel="Channel for the test message"
          options={channels.map((c) => ({ value: c.id, label: name(c) }))}
          onChange={(id) => {
            setChannelId(id);
            reset();
          }}
        />
      )}
      <button
        type="button"
        className={`btn-secondary tpl-test-btn ${isSuccess ? 'is-sent' : ''}`}
        disabled={send.isPending || template.trim() === ''}
        title={channels.length > 1 ? undefined : `Posts this message to ${name(channel)}`}
        onClick={() => send.mutate(channel.id)}
      >
        {isSuccess ? <IconCheck /> : <IconSend />}
        {send.isPending ? 'Sending…' : isSuccess ? 'Sent' : 'Send test'}
      </button>
    </span>
  );
}

/** Chat-message mock for Discord/Slack, the literal JSON body for the
 * generic webhook. */
function MessagePreview({ text, platform }: { text: string; platform: NotificationPlatformKind }) {
  if (platform === 'webhook') {
    return (
      <div className="tpl-message tpl-message-json">
        <div className="tpl-json-head">
          <span className="tpl-json-method">POST</span>
          <span>application/json</span>
        </div>
        <pre>{JSON.stringify({ text }, null, 2)}</pre>
      </div>
    );
  }
  const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return (
    <div className={`tpl-message tpl-message-${platform}`}>
      <img src="/favicon.svg" alt="" className="tpl-message-avatar" />
      <div className="tpl-message-main">
        <div className="tpl-message-head">
          <strong>LazySentry</strong>
          <span className="tpl-message-badge">{platform === 'slack' ? 'APP' : 'BOT'}</span>
          <span className="tpl-message-time">{time}</span>
        </div>
        <div className="tpl-message-body">
          {text === '' ? (
            <span className="subtle">(empty message)</span>
          ) : (
            formatMessage(text, platform)
          )}
        </div>
      </div>
    </div>
  );
}

/** Renders the platform's bold markup and undoes its escaping — what the
 * reader will actually see in the client. */
function formatMessage(text: string, platform: 'discord' | 'slack'): ReactNode[] {
  const source =
    platform === 'slack'
      ? text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
      : text;
  const nodes: ReactNode[] = [];
  let bold = false;
  let buffer = '';
  const flush = () => {
    if (!buffer) return;
    nodes.push(bold ? <strong key={nodes.length}>{buffer}</strong> : buffer);
    buffer = '';
  };
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i]!;
    if (platform === 'discord' && char === '\\' && i + 1 < source.length) {
      buffer += source[i + 1];
      i += 1;
    } else if (platform === 'discord' && source.startsWith('**', i)) {
      flush();
      bold = !bold;
      i += 1;
    } else if (platform === 'slack' && char === '*') {
      flush();
      bold = !bold;
    } else {
      buffer += char;
    }
  }
  flush();
  return nodes;
}
