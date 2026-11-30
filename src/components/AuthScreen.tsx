import { useEffect, useState, type FormEvent } from 'react';
import { Cloud, LogOut, X } from 'lucide-react';
import {
  isSupabaseCloudConfigured,
  signInAccount,
  signUpAccount,
  type FeasoUserSession,
} from '../data/cloudDealStore';
import { validateEmailInput } from '../engine/validation';

interface AuthScreenProps {
  open: boolean;
  session: FeasoUserSession;
  blockedNotice?: string | null;
  onClose: () => void;
  onAuthenticated: (session: FeasoUserSession) => void;
  onSignOut: () => void;
}

export function AuthScreen({
  open,
  session,
  blockedNotice,
  onClose,
  onAuthenticated,
  onSignOut,
}: AuthScreenProps) {
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cloudActive = isSupabaseCloudConfigured();
  const isSignedInAccount = !session.isGuest;

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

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
      const nextSession =
        mode === 'signup'
          ? await signUpAccount({ email, password, displayName })
          : await signInAccount({ email, password });
      setPassword('');
      onAuthenticated(nextSession);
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
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Cloud Sync and Account"
      onClick={onClose}
    >
      <section className="auth-frame" onClick={(e) => e.stopPropagation()}>
        <div className="panel-head" style={{ marginBottom: 14 }}>
          <div className="brand-lockup">
            <svg
              className="brand-mark"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="butt"
              strokeLinejoin="miter"
              aria-hidden="true"
            >
              <path d="M2.5 8H21.5" />
              <path d="M5.8 19.9L12 8.25L18.2 19.9" />
            </svg>
            <div className="brand-stack">
              <h2 className="brand-title">Feaso.lab</h2>
              <span className="brand-sub">Development Awareness. Lab</span>
            </div>
          </div>

          <button
            type="button"
            className="btn btn-sm"
            onClick={onClose}
            aria-label="Close Cloud Sync dialog"
          >
            <X size={14} />
          </button>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            marginBottom: 12,
          }}
        >
          <span className="panel-code">SYNC-01 · OPTIONAL CLOUD SYNC</span>
          <span className="badge badge-neutral">
            {cloudActive ? 'CLOUD RLS' : 'LOCAL VAULT'}
          </span>
        </div>

        {blockedNotice && (
          <div className="banner banner-warn" role="alert" style={{ marginBottom: 14 }}>
            <span>{blockedNotice}</span>
          </div>
        )}

        {isSignedInAccount ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="rescue-card">
              <div className="kpi-label">Signed-in account</div>
              <div style={{ fontWeight: 600, fontSize: 14 }}>{session.displayName}</div>
              <div className="mono muted" style={{ fontSize: 12 }}>{session.email}</div>
              <div className="subtle" style={{ fontSize: 11.5 }}>
                Your saved deals, private submarket comparables and completed project post-mortems are isolated strictly to this account.
              </div>
            </div>

            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
              <button type="button" className="btn" onClick={onClose}>
                Return to workstation
              </button>
              <button
                id="modal-signout-btn"
                type="button"
                className="btn btn-danger"
                onClick={() => {
                  onSignOut();
                  onClose();
                }}
              >
                <LogOut size={14} />
                Sign out to local workspace
              </button>
            </div>
          </div>
        ) : (
          <>
            <p className="muted" style={{ margin: '0 0 14px', fontSize: 12.5, lineHeight: 1.5 }}>
              Feaso.lab works locally on this device with automatic draft saving and local deal storage. Sign in or create an account to sync private deals across devices or open an account-restricted link.
            </p>

            <div className="auth-tabs" role="tablist">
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
            </div>

            <form
              onSubmit={handleSubmit}
              noValidate
              style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
            >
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
                <Cloud size={14} />
                {busy
                  ? 'Authenticating…'
                  : mode === 'signup'
                    ? 'Create Private Deal Vault'
                    : 'Sign In to Cloud Vault'}
              </button>
            </form>

            <div
              style={{
                marginTop: 14,
                paddingTop: 12,
                borderTop: '1px solid var(--rule)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 8,
                fontSize: 11.5,
                color: 'var(--subtle)',
              }}
            >
              <span>Strict per-account data isolation</span>
              <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
                Continue locally
              </button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
