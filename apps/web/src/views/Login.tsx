import { useState, type FormEvent, type KeyboardEvent } from 'react';
import { api, ApiError, type CurrentUser } from '../lib/api';
import {
  IconAlertTriangle,
  IconArrowRight,
  IconBug,
  IconEye,
  IconEyeOff,
  IconKey,
  IconLock,
  IconPackage,
  IconUser,
} from '../components/icons';

// What the instance does, shown beside the form on wide screens — the
// sign-in page is the first thing a teammate sees of a fresh install.
const FEATURES = [
  {
    icon: IconBug,
    title: 'Vulnerable dependencies',
    text: 'Known CVEs across every lockfile, with the version that fixes them.',
  },
  {
    icon: IconKey,
    title: 'Leaked secrets',
    text: 'Credentials in the code and the full git history, redacted on sight.',
  },
  {
    icon: IconPackage,
    title: 'Outdated packages',
    text: 'Major, minor and patch updates for every repository at a glance.',
  },
];

export function Login({ onSignedIn }: { onSignedIn: () => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Bumped on every failed attempt so the error re-mounts and shakes again.
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await api.post<CurrentUser>('/api/auth/login', { username, password });
      onSignedIn();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Sign in failed');
      setAttempt((current) => current + 1);
    } finally {
      setBusy(false);
    }
  }

  function trackCapsLock(event: KeyboardEvent<HTMLInputElement>) {
    setCapsLock(event.getModifierState('CapsLock'));
  }

  const canSubmit = username.trim() !== '' && password !== '' && !busy;

  return (
    <div className="login-page">
      <div className="login-backdrop" aria-hidden="true" />

      <div className="login-shell">
        <aside className="login-brand">
          <img src="/wordmark-dark.svg" alt="LazySentry" className="login-brand-wordmark" />
          <div className="login-brand-copy">
            <h2>Security and maintenance for all your repositories.</h2>
            <p>Self-hosted, on your own infrastructure.</p>
          </div>
          <ul className="login-features">
            {FEATURES.map(({ icon: Icon, title, text }, index) => (
              <li key={title} style={{ animationDelay: `${180 + index * 70}ms` }}>
                <span className="login-feature-icon">
                  <Icon />
                </span>
                <span>
                  <strong>{title}</strong>
                  <span>{text}</span>
                </span>
              </li>
            ))}
          </ul>
        </aside>

        <form className="login-form" onSubmit={handleSubmit} noValidate>
          <img src="/wordmark-light.svg" alt="LazySentry" className="login-wordmark login-wordmark-light" />
          <img src="/wordmark-dark.svg" alt="LazySentry" className="login-wordmark login-wordmark-dark" />

          <div className="login-heading">
            <h1>Welcome back</h1>
            <p>Sign in to your LazySentry instance.</p>
          </div>

          <div className="login-field">
            <label htmlFor="login-username">Username</label>
            <span className="login-input">
              <IconUser className="login-input-icon" />
              <input
                id="login-username"
                type="text"
                value={username}
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                autoFocus
                onChange={(event) => setUsername(event.target.value)}
              />
            </span>
          </div>

          <div className="login-field">
            <label htmlFor="login-password">Password</label>
            <span className="login-input">
              <IconLock className="login-input-icon" />
              <input
                id="login-password"
                type={showPassword ? 'text' : 'password'}
                value={password}
                autoComplete="current-password"
                onChange={(event) => setPassword(event.target.value)}
                onKeyDown={trackCapsLock}
                onKeyUp={trackCapsLock}
                onBlur={() => setCapsLock(false)}
              />
              <button
                type="button"
                className="login-reveal"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                aria-pressed={showPassword}
                onClick={() => setShowPassword((current) => !current)}
              >
                {showPassword ? <IconEyeOff /> : <IconEye />}
              </button>
            </span>
            {capsLock && <span className="login-hint">Caps Lock is on</span>}
          </div>

          {error && (
            <p key={attempt} className="login-error" role="alert">
              <IconAlertTriangle />
              {error}
            </p>
          )}

          <button type="submit" className="btn-primary login-submit" disabled={!canSubmit}>
            {busy ? (
              <>
                <span className="pd-btn-spinner" aria-hidden="true" />
                Signing in…
              </>
            ) : (
              <>
                Sign in
                <IconArrowRight className="login-submit-arrow" />
              </>
            )}
          </button>

          <p className="login-footnote">
            No account? Ask an admin of this instance to create one.
          </p>
        </form>
      </div>
    </div>
  );
}
