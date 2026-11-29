import { useState, type FormEvent } from 'react';
import {
  isSupabaseCloudConfigured,
  signInAccount,
  signUpAccount,
  type FeasoUserSession,
} from '../data/cloudDealStore';
import { validateEmailInput } from '../engine/validation';

interface AuthScreenProps {
  blockedNotice?: string | null;
  onAuthenticated: (session: FeasoUserSession) => void;
}

export function AuthScreen({ blockedNotice, onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<'signin' | 'signup'>('signup');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cloudActive = isSupabaseCloudConfigured();

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;

    const emailErr = validateEmailInput(email);
    if (emailErr) {
      setError(emailErr);
      return;
    }
    if (!password || (mode === 'signup' && password.length < 6)) {
      setError(
        mode === 'signup'
          ? 'Password must be at least 6 characters.'
          : 'Enter your password.',
      );
      return;
    }
    if (mode === 'signup' && (!displayName.trim() || !/[a-zA-Z0-9]/.test(displayName))) {
      setError('Enter your name or company name using letters or numbers.');
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const session =
        mode === 'signup'
          ? await signUpAccount({ email, password, displayName })
          : await signInAccount({ email, password });
      onAuthenticated(session);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to sign in right now. Please retry.',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="auth-shell">
      <section className="auth-frame" aria-label="Sign in to Feaso Lab. DA">
        <div className="brand-lockup">
          <svg className="brand-mark" viewBox="0 0 32 32" fill="none" aria-hidden="true">
            <rect width="32" height="32" rx="4" fill="#151b24" />
            <rect x="6" y="7" width="20" height="3" fill="#e09f3e" />
            <path d="M7 23L16 14L25 23" stroke="currentColor" strokeWidth="2.6" strokeLinecap="square" />
          </svg>
          <div>
            <h1 className="brand-title">Feaso Lab. DA</h1>
            <div className="brand-sub">AU Commercial Feasibility Workstation</div>
          </div>
        </div>

        <div className="auth-steps" aria-label="Workflow steps">
          <div className="auth-step">
            <strong>01 · DROP</strong>
            IM, QS or site sync
          </div>
          <div className="auth-step">
            <strong>02 · SOLVE</strong>
            RLV &amp; deal rescue
          </div>
          <div className="auth-step">
            <strong>03 · CREDIT</strong>
            Covenants &amp; XLSX/PDF
          </div>
        </div>

        {blockedNotice && (
          <div className="banner banner-warn" role="alert" style={{ marginBottom: 14 }}>
            <span>{blockedNotice}</span>
          </div>
        )}

        <div className="auth-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            id="tab-signup"
            aria-selected={mode === 'signup'}
            className={`auth-tab${mode === 'signup' ? ' active' : ''}`}
            onClick={() => {
              setMode('signup');
              setError(null);
            }}
          >
            Create Account
          </button>
          <button
            type="button"
            role="tab"
            id="tab-signin"
            aria-selected={mode === 'signin'}
            className={`auth-tab${mode === 'signin' ? ' active' : ''}`}
            onClick={() => {
              setMode('signin');
              setError(null);
            }}
          >
            Sign In
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {mode === 'signup' && (
            <div className="field">
              <label className="field-label" htmlFor="auth-name">
                Name / Development Group
              </label>
              <input
                id="auth-name"
                type="text"
                className="input"
                placeholder="e.g. Bayside Capital"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                autoComplete="name"
                required
              />
            </div>
          )}

          <div className="field">
            <label className="field-label" htmlFor="auth-email">
              Work Email
            </label>
            <input
              id="auth-email"
              type="email"
              className="input"
              placeholder="analyst@company.com.au"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              required
            />
          </div>

          <div className="field">
            <label className="field-label" htmlFor="auth-password">
              Password
              <span className="field-unit">min 6 chars</span>
            </label>
            <input
              id="auth-password"
              type="password"
              className="input"
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
              required
            />
          </div>

          {error && (
            <div className="banner banner-danger" role="alert">
              <span>{error}</span>
            </div>
          )}

          <button
            id="auth-submit-btn"
            type="submit"
            className="btn btn-primary"
            disabled={busy}
            style={{ width: '100%', minHeight: 40, marginTop: 4 }}
          >
            {busy
              ? 'Authenticating…'
              : mode === 'signup'
                ? 'Create Private Deal Vault'
                : 'Open Deal Vault'}
          </button>
        </form>

        <div
          style={{
            marginTop: 16,
            paddingTop: 12,
            borderTop: '1px solid var(--border)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 8,
            fontSize: 11,
            color: 'var(--subtle)',
          }}
        >
          <span>Strict per-account deal isolation</span>
          <span className="mono">{cloudActive ? 'CLOUD RLS' : 'LOCAL VAULT'}</span>
        </div>
      </section>
    </main>
  );
}
