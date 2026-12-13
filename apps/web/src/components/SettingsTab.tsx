// Settings tab (docs/CONCEPT.md 8.2): secret-scanning toggles, full rescan,
// remove project.

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { Project } from '@lazysentry/shared';
import { api, ApiError } from '../lib/api';
import { PaneHeader } from './PaneHeader';

export function SettingsTab({
  project,
  onRemoved,
}: {
  project: Project;
  onRemoved: () => void;
}) {
  const queryClient = useQueryClient();
  const [confirmingRemove, setConfirmingRemove] = useState(false);

  const updateSettings = useMutation({
    mutationFn: (input: Partial<Pick<Project, 'scanSecretsEnabled' | 'verifySecretsEnabled'>>) =>
      api.patch(`/api/projects/${project.id}`, input),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['project', project.id] });
      queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
  });

  const fullRescan = useMutation({
    mutationFn: () => api.post(`/api/projects/${project.id}/scans`, { full: true }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['project', project.id] });
      queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
  });

  const removeProject = useMutation({
    mutationFn: () => api.delete(`/api/projects/${project.id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['projects'] });
      onRemoved();
    },
  });

  return (
    <div className="stack">
      <PaneHeader title="Settings" subtitle={`Scanning options for ${project.fullName}`} />

      <section className="pd-settings-group">
        <h3 className="pd-settings-title">Secret scanning</h3>
        <div className="pd-settings-card">
          <div className="pd-setting">
            <span className="pd-setting-text">
              <strong>Scan for secrets</strong>
              <span className="subtle">
                Runs TruffleHog against the working tree and full git history.
              </span>
            </span>
            <Switch
              checked={project.scanSecretsEnabled}
              disabled={updateSettings.isPending}
              onChange={(checked) => updateSettings.mutate({ scanSecretsEnabled: checked })}
            />
          </div>
          <div className={`pd-setting ${project.scanSecretsEnabled ? '' : 'is-disabled'}`}>
            <span className="pd-setting-text">
              <strong>Verify found credentials</strong>
              <span className="subtle">
                Tests each credential live against its provider's API. This sends outbound
                requests from this server to third parties.
              </span>
            </span>
            <Switch
              checked={project.verifySecretsEnabled}
              disabled={updateSettings.isPending || !project.scanSecretsEnabled}
              onChange={(checked) => updateSettings.mutate({ verifySecretsEnabled: checked })}
            />
          </div>
        </div>
      </section>

      <section className="pd-settings-group">
        <h3 className="pd-settings-title">Maintenance</h3>
        <div className="pd-settings-card">
          <div className="pd-setting">
            <span className="pd-setting-text">
              <strong>Full rescan</strong>
              <span className="subtle">
                Normal scans only look at commits since the last scan. A full rescan walks the
                entire git history again — useful if a secret was missed or a detector was
                updated.
              </span>
            </span>
            <button
              type="button"
              className="btn-secondary"
              disabled={fullRescan.isPending || project.scanState !== 'idle'}
              onClick={() => fullRescan.mutate()}
            >
              {fullRescan.isPending ? 'Queuing…' : 'Run full rescan'}
            </button>
          </div>
          {fullRescan.isError && (
            <p className="notice notice-error">
              {fullRescan.error instanceof ApiError
                ? fullRescan.error.message
                : 'Could not queue a full rescan'}
            </p>
          )}
        </div>
      </section>

      <section className="pd-settings-group">
        <h3 className="pd-settings-title pd-danger-title">Danger zone</h3>
        <div className="pd-settings-card pd-danger-card">
          <div className="pd-setting">
            <span className="pd-setting-text">
              <strong>Remove project</strong>
              <span className="subtle">
                Stops scanning this repository and deletes its scan history, findings and
                settings from LazySentry. The repository itself is untouched.
              </span>
            </span>
            {!confirmingRemove && (
              <button type="button" className="btn-danger" onClick={() => setConfirmingRemove(true)}>
                Remove…
              </button>
            )}
          </div>
          {confirmingRemove && (
            <div className="pd-confirm">
              <span>
                Remove <strong>{project.fullName}</strong> and all of its findings?
              </span>
              <span className="row" style={{ gap: 'var(--space-2)' }}>
                <button
                  type="button"
                  className="btn-quiet"
                  onClick={() => setConfirmingRemove(false)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn-danger"
                  disabled={removeProject.isPending}
                  onClick={() => removeProject.mutate()}
                >
                  {removeProject.isPending ? 'Removing…' : 'Yes, remove'}
                </button>
              </span>
            </div>
          )}
          {removeProject.isError && (
            <p className="notice notice-error">
              {removeProject.error instanceof ApiError
                ? removeProject.error.message
                : 'Could not remove this project'}
            </p>
          )}
        </div>
      </section>
    </div>
  );
}

function Switch({
  checked,
  disabled,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="switch">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="switch-track" />
    </label>
  );
}
