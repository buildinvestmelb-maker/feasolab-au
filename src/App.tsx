import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Cloud,
  Download,
  FolderOpen,
  LogOut,
  Redo2,
  Save,
  Terminal,
  Undo2,
  User,
} from 'lucide-react';
import type { OsPatchRejectedMessageV2 } from './bridge/types';
import { formatPatchRejectedNotice, useOSBridge } from './bridge/useOSBridge';
import { AuthScreen } from './components/AuthScreen';
import { CashflowTaxView } from './components/CashflowTaxView';
import { DealDropView } from './components/DealDropView';
import { DealHistoryDrawer } from './components/DealHistoryDrawer';
import { EnterpriseIntelView } from './components/EnterpriseIntelView';
import { IntelligenceDrawer } from './components/IntelligenceDrawer';
import { LenderRiskView } from './components/LenderRiskView';
import { ReverseSolveView } from './components/ReverseSolveView';
import { ScenarioDeskView } from './components/ScenarioDeskView';
import {
  deleteUserDeal,
  getOrCreateLocalGuestSession,
  getPrivateDealById,
  isSupabaseCloudConfigured,
  listUserDeals,
  loadOrCreateActiveSession,
  saveUserDealIdempotent,
  signOutUser,
  type FeasoUserSession,
} from './data/cloudDealStore';
import {
  listUserPostMortems,
  listUserSubmarketComps,
} from './data/enterpriseIntelStore';
import {
  AUSTRALIAN_STATE_LIST,
  createVicApartmentsPreset,
  validateDealNameInput,
  validateFeasibilityInputs,
} from './engine';
import type { AssetClass, AustralianState, SavedDealRecord } from './engine/types';
import {
  downloadMonthlyCashflowCsv,
  downloadSiteProjectJson,
} from './engines/export/csvJsonExport';
import { downloadLiveExcelWorkbook } from './engines/export/excelWorkbook';
import {
  COMMERCIAL_DISCLAIMER,
  downloadCreditPackPdf,
} from './engines/export/pdfPack';
import {
  clearPersistedDraft,
  savePersistedDraft,
  useFeasoStore,
  type WorkspaceTab,
} from './store/useFeasoStore';
import { emitActivity } from './utils/activity';
import { formatAudCompact, formatPct, formatSignedAud } from './utils/format';

const TABS: Array<{ id: WorkspaceTab; code: string; label: string }> = [
  { id: 'deal', code: '01', label: 'Deal & Drop' },
  { id: 'cashflow', code: '02', label: 'Cashflow & Tax' },
  { id: 'solve', code: '03', label: 'Reverse-Solve & Negotiate' },
  { id: 'lender', code: '04', label: 'Lender & Risk' },
  { id: 'scenarios', code: '05', label: 'Scenarios & AI Desk' },
  { id: 'enterprise', code: '06', label: 'Enterprise Intel' },
];

const ASSET_CLASSES: Array<{ id: AssetClass; label: string }> = [
  { id: 'apartments', label: 'Apartments' },
  { id: 'townhouses', label: 'Townhouses / Duplex' },
  { id: 'subdivision', label: 'Land Subdivision' },
  { id: 'mixed-use', label: 'Mixed-Use' },
  { id: 'commercial-industrial', label: 'Commercial / Industrial' },
];

function getUrlDealParam(): string | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  return params.get('deal') || params.get('project');
}

function getUrlTabParam(): WorkspaceTab {
  if (typeof window === 'undefined') return 'deal';
  const raw = new URLSearchParams(window.location.search).get('view');
  if (
    raw === 'deal' ||
    raw === 'cashflow' ||
    raw === 'solve' ||
    raw === 'lender' ||
    raw === 'scenarios' ||
    raw === 'enterprise'
  ) {
    return raw;
  }
  return 'deal';
}

function updateBrowserUrl(params: { dealId?: string; tab?: WorkspaceTab }, push = false): void {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  if (params.dealId) {
    url.searchParams.set('deal', params.dealId);
    url.searchParams.delete('project');
  } else if (params.dealId === '') {
    url.searchParams.delete('deal');
    url.searchParams.delete('project');
  }
  if (params.tab) {
    url.searchParams.set('view', params.tab);
  }
  const nextHref = `${url.pathname}${url.search}${url.hash}`;
  if (nextHref === `${window.location.pathname}${window.location.search}${window.location.hash}`) {
    return;
  }
  if (push) window.history.pushState({ tab: params.tab, dealId: params.dealId }, '', nextHref);
  else window.history.replaceState({ tab: params.tab, dealId: params.dealId }, '', nextHref);
}

export function App() {
  const [session, setSession] = useState<FeasoUserSession>(() => loadOrCreateActiveSession());
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [blockedNotice, setBlockedNotice] = useState<string | null>(null);
  const [savedDeals, setSavedDeals] = useState<SavedDealRecord[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [intelOpen, setIntelOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  const [isSaving, setIsSaving] = useState(false);
  const savingLockRef = useRef(false);
  const lastSavedRevisionRef = useRef<number>(-1);
  const revisionIdemKeyRef = useRef<string>('');

  const [notice, setNotice] = useState<{ text: string; tone: 'ok' | 'warn' | 'danger' } | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);

  const dealId = useFeasoStore((s) => s.dealId);
  const revision = useFeasoStore((s) => s.revision);
  const activeTab = useFeasoStore((s) => s.activeTab);
  const density = useFeasoStore((s) => s.density);
  const theme = useFeasoStore((s) => s.theme);
  const scenarios = useFeasoStore((s) => s.scenarios);
  const activeScenarioId = useFeasoStore((s) => s.activeScenarioId);
  const inputs = useFeasoStore((s) => s.inputs);
  const derived = useFeasoStore((s) => s.derived);
  const monteCarlo = useFeasoStore((s) => s.monteCarlo);
  const past = useFeasoStore((s) => s.past);
  const future = useFeasoStore((s) => s.future);
  const embeddedInOS = useFeasoStore((s) => s.embeddedInOS);
  const osProject = useFeasoStore((s) => s.osProject);
  const userEditSeq = useFeasoStore((s) => s.userEditSeq);

  const setTabStore = useFeasoStore((s) => s.setTab);
  const setDensity = useFeasoStore((s) => s.setDensity);
  const setTheme = useFeasoStore((s) => s.setTheme);
  const toggleTheme = useFeasoStore((s) => s.toggleTheme);
  const updateInputs = useFeasoStore((s) => s.updateInputs);
  const loadPreset = useFeasoStore((s) => s.loadPreset);
  const loadSavedDeal = useFeasoStore((s) => s.loadSavedDeal);
  const setDealId = useFeasoStore((s) => s.setDealId);
  const undo = useFeasoStore((s) => s.undo);
  const redo = useFeasoStore((s) => s.redo);
  const setEmbeddedInOS = useFeasoStore((s) => s.setEmbeddedInOS);
  const applyEcosystemSync = useFeasoStore((s) => s.applyEcosystemSync);
  const setUserComps = useFeasoStore((s) => s.setUserComps);
  const setPostMortems = useFeasoStore((s) => s.setPostMortems);
  const clearPrivateEnterpriseData = useFeasoStore((s) => s.clearPrivateEnterpriseData);

  const showNotice = useCallback((text: string, tone: 'ok' | 'warn' | 'danger' = 'ok') => {
    setNotice({ text, tone });
  }, []);

  // Rotate stable idempotency key only when deal content revision actually changes
  useEffect(() => {
    if (revision !== lastSavedRevisionRef.current) {
      revisionIdemKeyRef.current = `rev-${dealId || 'new'}-${revision}`;
    }
  }, [dealId, revision]);

  // Debounced auto-save of the active draft to localStorage so edits survive hard refreshes immediately
  const draftStateRef = useRef({
    ownerId: session.userId,
    dealId,
    activeScenarioId,
    scenarios,
    density,
  });
  draftStateRef.current = {
    ownerId: session.userId,
    dealId,
    activeScenarioId,
    scenarios,
    density,
  };

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const current = draftStateRef.current;
      savePersistedDraft(current.ownerId, {
        dealId: current.dealId,
        activeScenarioId: current.activeScenarioId,
        scenarios: current.scenarios,
        density: current.density,
      });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [session.userId, revision, dealId, activeScenarioId, scenarios, density]);

  useEffect(() => {
    const flushDraft = () => {
      const current = draftStateRef.current;
      savePersistedDraft(current.ownerId, {
        dealId: current.dealId,
        activeScenarioId: current.activeScenarioId,
        scenarios: current.scenarios,
        density: current.density,
      });
    };
    window.addEventListener('pagehide', flushDraft);
    window.addEventListener('beforeunload', flushDraft);
    return () => {
      window.removeEventListener('pagehide', flushDraft);
      window.removeEventListener('beforeunload', flushDraft);
    };
  }, []);

  const handleBridgeTheme = useCallback(
    (nextTheme: 'dark' | 'light') => {
      setTheme(nextTheme, true);
    },
    [setTheme],
  );

  const handleBridgeAuthSession = useCallback(
    (nextSession: FeasoUserSession) => {
      setBlockedNotice(null);
      setAuthModalOpen(false);
      setSession(nextSession);
      showNotice(`Signed in with Lab Account (${nextSession.email}). Cloud Vault active.`, 'ok');
    },
    [showNotice],
  );

  const handleBridgeAuthError = useCallback(
    (message: string) => {
      showNotice(message, 'warn');
    },
    [showNotice],
  );

  const handleBridgePatchRejected = useCallback(
    (rejection: OsPatchRejectedMessageV2) => {
      showNotice(formatPatchRejectedNotice(rejection), 'warn');
    },
    [showNotice],
  );

  const sessionRef = useRef(session);
  sessionRef.current = session;

  const handleSignOutToGuest = useCallback(() => {
    signOutUser();
    clearPrivateEnterpriseData();
    clearPersistedDraft();
    loadPreset(createVicApartmentsPreset(), false);
    const guestSession = getOrCreateLocalGuestSession();
    setBlockedNotice(null);
    setSavedDeals([]);
    setDealId('');
    updateBrowserUrl({ dealId: '' }, false);
    setSession(guestSession);
    showNotice('Signed out. Returned to Local Workspace.', 'ok');
  }, [clearPrivateEnterpriseData, loadPreset, setDealId, showNotice]);

  const handleBridgeAuthSignOut = useCallback(() => {
    if (sessionRef.current.isGuest) return;
    handleSignOutToGuest();
  }, [handleSignOutToGuest]);

  // Wire @development-awareness/lab-contract bridge (theme sync, project sync, SSO, sign-out, rejections)
  const { openCompanionApp, requestAuth, pushFeasibilityNow } = useOSBridge({
    inputs,
    result: derived.cashflow,
    rlvAud: derived.reverseSolve.rlv.rlvAud,
    osProject,
    userEditSeq,
    onInboundProject: applyEcosystemSync,
    onBridgeModeChange: setEmbeddedInOS,
    onThemeChange: handleBridgeTheme,
    onAuthSession: handleBridgeAuthSession,
    onAuthError: handleBridgeAuthError,
    onAuthSignOut: handleBridgeAuthSignOut,
    onPatchRejected: handleBridgePatchRejected,
  });

  const handleRequestAuth = useCallback(
    (reason?: string) => {
      const message =
        reason ||
        'Sign in with your free Lab Account to use AI extraction and Deal Desk.';
      if (embeddedInOS) {
        requestAuth('use AI extraction and Deal Desk');
        showNotice(message, 'warn');
        return;
      }
      setBlockedNotice(message);
      setAuthModalOpen(true);
    },
    [embeddedInOS, requestAuth, showNotice],
  );

  const appLoadedEmittedRef = useRef(false);
  useEffect(() => {
    if (appLoadedEmittedRef.current) return;
    appLoadedEmittedRef.current = true;
    const embedded = typeof window !== 'undefined' && window.parent !== window;
    emitActivity('app_loaded', embedded ? 'embedded' : 'standalone', {
      state: inputs.state,
      assetClass: inputs.assetClass,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keyboard shortcut: Cmd/Ctrl + K opens Decision Intelligence & AI Command Rail
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIntelOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Sync browser Back / Forward cleanly without duplicate submissions
  useEffect(() => {
    const initialTab = getUrlTabParam();
    if (initialTab !== activeTab) setTabStore(initialTab);

    const onPopState = () => {
      setTabStore(getUrlTabParam());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const navigateTab = useCallback(
    (tab: WorkspaceTab) => {
      setTabStore(tab);
      updateBrowserUrl({ tab }, true);
    },
    [setTabStore],
  );

  // Load workspace's deals & enforce Strict Private Data Wall on direct ?deal= links
  const refreshUserDeals = useCallback(
    async (activeSession: FeasoUserSession) => {
      setHistoryLoading(true);
      setHistoryError(null);
      try {
        const [list, pmList, compList] = await Promise.all([
          listUserDeals(activeSession),
          listUserPostMortems(activeSession),
          listUserSubmarketComps(activeSession),
        ]);
        setSavedDeals(list);
        setPostMortems(pmList);
        setUserComps(compList);

        const requestedId = getUrlDealParam();
        if (requestedId) {
          const ownDeal = await getPrivateDealById(activeSession, requestedId);
          if (ownDeal) {
            loadSavedDeal(ownDeal, false);
            setBlockedNotice(null);
          } else {
            // Strict Private Data Wall: strip foreign/unknown ID from URL and refuse access
            updateBrowserUrl({ dealId: '' }, false);
            const msg = activeSession.isGuest
              ? 'That private deal link belongs to a signed-in account. Sign in via Cloud Sync to open it, or continue in your local workspace.'
              : 'That private deal link is restricted or belongs to another account. Showing your own workspace.';
            setBlockedNotice(activeSession.isGuest ? msg : null);
            showNotice(msg, 'warn');
          }
        }
      } catch (err) {
        setHistoryError(
          err instanceof Error
            ? err.message
            : 'Could not reach deal storage. Your current work remains intact — please retry.',
        );
      } finally {
        setHistoryLoading(false);
      }
    },
    [loadSavedDeal, setPostMortems, setUserComps, showNotice],
  );

  useEffect(() => {
    void refreshUserDeals(session);
  }, [session, refreshUserDeals]);

  // Strict single-execution idempotent Save Feasibility handler
  const handleSaveDeal = async () => {
    if (savingLockRef.current || isSaving) return;

    const dealNameErr = validateDealNameInput(inputs.projectName);
    if (dealNameErr) {
      setNameError(dealNameErr);
      showNotice(dealNameErr, 'danger');
      return;
    }
    const validationIssues = validateFeasibilityInputs(inputs);
    if (validationIssues.length > 0) {
      showNotice(validationIssues[0].message, 'danger');
      return;
    }

    setNameError(null);
    savingLockRef.current = true;
    setIsSaving(true);

    const idemKey =
      revisionIdemKeyRef.current || `rev-${dealId || 'new'}-${revision}`;

    try {
      const saved = await saveUserDealIdempotent(
        session,
        {
          id: dealId,
          name: inputs.projectName.trim(),
          state: inputs.state,
          assetClass: inputs.assetClass,
          exitMode: inputs.exitMode,
          activeScenarioId,
          scenarios,
          summary: {
            grvAud: derived.cashflow.grossRealisationAud,
            tdcAud: derived.cashflow.totalDevelopmentCostAud,
            devMarginPct: derived.cashflow.devMarginPct,
            equityIrrPct: derived.cashflow.equityIrrPct,
            rlvAud: derived.reverseSolve.rlv.rlvAud,
            verdict: derived.lenderAudit.verdict,
          },
        },
        idemKey,
      );

      lastSavedRevisionRef.current = revision;
      setDealId(saved.id);
      updateBrowserUrl({ dealId: saved.id, tab: activeTab }, false);
      const updatedList = await listUserDeals(session);
      setSavedDeals(updatedList);
      const storageTarget =
        session.provider === 'supabase' && isSupabaseCloudConfigured() && session.accessToken
          ? 'cloud'
          : 'local';
      emitActivity('deal_saved', storageTarget, {
        storage: storageTarget,
        state: inputs.state,
        assetClass: inputs.assetClass,
        exitMode: inputs.exitMode,
      });
      showNotice(
        session.isGuest
          ? `Saved "${saved.name}" to Local Workspace.`
          : `Saved "${saved.name}" to your private deal vault.`,
        'ok',
      );
    } catch (err) {
      showNotice(
        err instanceof Error
          ? err.message
          : 'Storage is temporarily unavailable. Your work is intact — please retry.',
        'danger',
      );
    } finally {
      savingLockRef.current = false;
      setIsSaving(false);
    }
  };

  const handleDeleteDeal = async (targetId: string) => {
    try {
      await deleteUserDeal(session, targetId);
      const list = await listUserDeals(session);
      setSavedDeals(list);
      if (targetId === dealId) {
        setDealId('');
        updateBrowserUrl({ dealId: '' }, false);
      }
      showNotice('Removed feasibility from your deal vault.', 'ok');
    } catch (err) {
      showNotice(
        err instanceof Error ? err.message : 'Could not delete feasibility.',
        'danger',
      );
    }
  };

  const handleCopyPrivateLink = (targetId: string) => {
    const url = new URL(window.location.href);
    url.searchParams.set('deal', targetId);
    void navigator.clipboard?.writeText(url.toString());
    showNotice(
      session.isGuest
        ? 'Copied local deal link (accessible on this browser workspace).'
        : 'Copied private deal link (restricted to your account only).',
      'ok',
    );
  };

  const handleExport = async (kind: 'pdf' | 'xlsx' | 'csv' | 'json') => {
    if (exporting) return;
    setExporting(true);
    setExportMenuOpen(false);
    try {
      if (kind === 'pdf') {
        downloadCreditPackPdf({
          inputs,
          result: derived.cashflow,
          reverseSolve: derived.reverseSolve,
          lenderAudit: derived.lenderAudit,
          sensitivity: derived.sensitivity,
          monteCarlo,
          qsAudit: derived.qsAudit,
          vendorCurve: derived.vendorCurve,
        });
        emitActivity('pack_exported', 'pdf', {
          format: 'pdf',
          state: inputs.state,
          assetClass: inputs.assetClass,
        });
        showNotice('Exported IC & Lender Credit Pack (.PDF).', 'ok');
      } else if (kind === 'xlsx') {
        await downloadLiveExcelWorkbook({
          inputs,
          result: derived.cashflow,
          reverseSolve: derived.reverseSolve,
          lenderAudit: derived.lenderAudit,
          scenarios,
        });
        emitActivity('pack_exported', 'xlsx', {
          format: 'xlsx',
          state: inputs.state,
          assetClass: inputs.assetClass,
        });
        showNotice('Exported Live-Formula Feasibility Workbook (.XLSX).', 'ok');
      } else if (kind === 'csv') {
        downloadMonthlyCashflowCsv(inputs, derived.cashflow);
        showNotice('Exported Monthly Cashflow Ledger (.CSV).', 'ok');
      } else {
        downloadSiteProjectJson(inputs, derived.cashflow, derived.reverseSolve.rlv.rlvAud);
        showNotice('Exported devaware-os SiteProject snapshot (.JSON).', 'ok');
      }
    } catch {
      showNotice('Export failed unexpectedly. Please retry.', 'danger');
    } finally {
      setExporting(false);
    }
  };

  const cf = derived.cashflow;
  const rlv = derived.reverseSolve.rlv;
  const audit = derived.lenderAudit;

  return (
    <div className="app-shell">
      {/* Compact Top Command Bar */}
      <header className="topbar">
        <div className="topbar-left">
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
              <span className="brand-title">Feaso.lab</span>
              <a
                className="brand-parent-link"
                href="https://development-awareness-website.vercel.app"
                target="_blank"
                rel="noreferrer"
              >
                Development Awareness. Lab
              </a>
            </div>
          </div>

          <input
            id="deal-name-input"
            type="text"
            className={`deal-name-input${nameError ? ' invalid' : ''}`}
            aria-label="Deal Name"
            value={inputs.projectName}
            onChange={(e) => {
              const val = e.target.value;
              setNameError(validateDealNameInput(val));
              updateInputs((d) => ({ ...d, projectName: val }), false);
            }}
          />

          <select
            id="state-selector"
            className="select-compact mono"
            aria-label="Australian State or Territory"
            value={inputs.state}
            onChange={(e) =>
              updateInputs((d) => ({ ...d, state: e.target.value as AustralianState }))
            }
          >
            {AUSTRALIAN_STATE_LIST.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>

          <select
            id="asset-class-selector"
            className="select-compact"
            aria-label="Asset Class"
            value={inputs.assetClass}
            onChange={(e) =>
              updateInputs((d) => ({ ...d, assetClass: e.target.value as AssetClass }))
            }
          >
            {ASSET_CLASSES.map((ac) => (
              <option key={ac.id} value={ac.id}>
                {ac.label}
              </option>
            ))}
          </select>

          <div className="segmented" role="group" aria-label="Exit Mode">
            <button
              id="mode-bts"
              type="button"
              className={inputs.exitMode === 'bts' ? 'active' : ''}
              onClick={() => updateInputs((d) => ({ ...d, exitMode: 'bts' }))}
            >
              BTS
            </button>
            <button
              id="mode-btr"
              type="button"
              className={inputs.exitMode === 'btr' ? 'active' : ''}
              onClick={() => updateInputs((d) => ({ ...d, exitMode: 'btr' }))}
            >
              BTR Hold
            </button>
          </div>
        </div>

        <div className="topbar-right">
          <div className="segmented" role="group" aria-label="Input Density">
            <button
              id="density-quick"
              type="button"
              className={density === 'quick' ? 'active' : ''}
              onClick={() => {
                setDensity('quick');
                showNotice('Quick Mode — essential underwriting controls.', 'ok');
              }}
            >
              Quick
            </button>
            <button
              id="density-pro"
              type="button"
              className={density === 'pro' ? 'active' : ''}
              onClick={() => {
                setDensity('pro');
                showNotice(
                  'Pro Terminal — active unit economics telemetry, multi-stage editor, statutory overrides, JV promote and lender caps.',
                  'ok',
                );
              }}
            >
              Pro
            </button>
          </div>

          <button
            id="ai-intel-btn"
            type="button"
            className="btn"
            style={{ borderColor: 'var(--amber)', color: 'var(--fg)' }}
            onClick={() => setIntelOpen(true)}
            title="Decision Intelligence, Kill-Chain & AI Command Desk (⌘K / Ctrl+K)"
          >
            <Terminal size={14} color="var(--amber)" />
            <span>AI Intel</span>
            <span className="badge badge-amber">{derived.intel.conviction.overall}</span>
          </button>

          <button
            type="button"
            className="btn btn-sm"
            disabled={past.length === 0}
            onClick={undo}
            aria-label="Undo"
            title="Undo"
          >
            <Undo2 size={14} />
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={future.length === 0}
            onClick={redo}
            aria-label="Redo"
            title="Redo"
          >
            <Redo2 size={14} />
          </button>

          <button
            id="save-deal-btn"
            type="button"
            className="btn btn-primary"
            aria-label="Save Feasibility"
            disabled={isSaving}
            onClick={() => void handleSaveDeal()}
          >
            <Save size={14} />
            {isSaving ? 'Saving…' : 'Save'}
          </button>

          <div className="dropdown-wrap">
            <button
              id="export-menu-btn"
              type="button"
              className="btn"
              disabled={exporting}
              onClick={() => setExportMenuOpen((prev) => !prev)}
            >
              <Download size={14} />
              {exporting ? 'Exporting…' : 'Export'}
            </button>
            {exportMenuOpen && (
              <div className="dropdown-menu" role="menu">
                <button
                  id="export-pdf-btn"
                  type="button"
                  className="dropdown-item"
                  onClick={() => void handleExport('pdf')}
                >
                  <span>IC &amp; Lender Credit Pack</span>
                  <span className="mono subtle">.PDF</span>
                </button>
                <button
                  id="export-xlsx-btn"
                  type="button"
                  className="dropdown-item"
                  onClick={() => void handleExport('xlsx')}
                >
                  <span>Live-Formula Workbook</span>
                  <span className="mono subtle">.XLSX</span>
                </button>
                <button
                  id="export-csv-btn"
                  type="button"
                  className="dropdown-item"
                  onClick={() => void handleExport('csv')}
                >
                  <span>Monthly Cashflow Ledger</span>
                  <span className="mono subtle">.CSV</span>
                </button>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => void handleExport('json')}
                >
                  <span>OS SiteProject Snapshot</span>
                  <span className="mono subtle">.JSON</span>
                </button>
              </div>
            )}
          </div>

          <button
            id="history-btn"
            type="button"
            className="btn"
            onClick={() => setHistoryOpen(true)}
          >
            <FolderOpen size={14} />
            Deals ({savedDeals.length})
          </button>

          {session.isGuest ? (
            <button
              id="cloud-sync-btn"
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setAuthModalOpen(true)}
              title="Optional Cloud Sync and multi-device account sign-in"
            >
              <Cloud size={14} />
              <span>Cloud Sync</span>
            </button>
          ) : (
            <>
              <button
                id="account-btn"
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setAuthModalOpen(true)}
                title={`Signed in as ${session.email}`}
              >
                <User size={14} />
                <span className="mono" style={{ fontSize: 11 }}>
                  {session.displayName.split(' ')[0]}
                </span>
              </button>
              <button
                id="signout-btn"
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={handleSignOutToGuest}
                aria-label="Sign out"
                title="Sign out to Local Workspace"
              >
                <LogOut size={14} />
              </button>
            </>
          )}

          <button
            id="theme-btn"
            type="button"
            className="theme-toggle-btn"
            data-mode={theme}
            onClick={toggleTheme}
            aria-label="Switch theme"
            title={theme === 'dark' ? 'Switch to light (paper) theme' : 'Switch to dark theme'}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="12" cy="12" r="7.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
              <path className="half" d="M12 4.5a7.5 7.5 0 0 1 0 15Z" fill="currentColor" />
            </svg>
          </button>
        </div>
      </header>

      {/* Persistent 6-KPI Live Deal Verdict Strip */}
      <section className="kpi-strip" aria-label="Live Deal Verdict">
        <div className="kpi-tile">
          <span className="kpi-label">
            {inputs.exitMode === 'btr' ? 'Stabilised Value' : 'Gross Realisation'}
          </span>
          <span className="kpi-value" id="kpi-grv">
            {formatAudCompact(cf.grossRealisationAud)}
          </span>
          <span className="kpi-sub">
            Net {formatAudCompact(cf.netRealisationAud)} · {cf.totalLotsOrUnits} yield
          </span>
        </div>

        <div className="kpi-tile">
          <span className="kpi-label">Total Dev Cost</span>
          <span className="kpi-value" id="kpi-tdc">
            {formatAudCompact(cf.totalDevelopmentCostAud)}
          </span>
          <span className="kpi-sub">
            ${Math.round(cf.costPerSqmGfaAud).toLocaleString('en-AU')}/m² · Fin {formatAudCompact(cf.costBreakdown.totalFinanceCostsAud)}
          </span>
        </div>

        <div className="kpi-tile">
          <span className="kpi-label">Dev Margin / Profit</span>
          <span
            className={`kpi-value ${cf.devMarginPct >= inputs.targetMarginPct ? 'positive' : cf.devMarginPct < 0 ? 'negative' : ''}`}
            id="kpi-margin"
          >
            {cf.devMarginPct.toFixed(1)}%
          </span>
          <span className="kpi-sub">Net {formatAudCompact(cf.netProfitAud)} on cost</span>
        </div>

        <div className="kpi-tile">
          <span className="kpi-label">
            {inputs.exitMode === 'btr' ? 'Yield-on-Cost / DSCR' : 'Equity / Project IRR'}
          </span>
          <span className="kpi-value" id="kpi-irr">
            {inputs.exitMode === 'btr'
              ? `${cf.btr.yieldOnCostPct.toFixed(2)}%`
              : formatPct(cf.equityIrrPct)}
          </span>
          <span className="kpi-sub">
            {inputs.exitMode === 'btr'
              ? `DSCR ${cf.btr.stabilisedDscr.toFixed(2)}x · Spread ${cf.btr.valueSpreadBps >= 0 ? '+' : ''}${cf.btr.valueSpreadBps}bps`
              : `Proj ${formatPct(cf.projectIrrPct)} · Peak Eq ${formatAudCompact(cf.peakEquityAud)}`}
          </span>
        </div>

        <div
          className="kpi-tile clickable"
          onClick={() => navigateTab('solve')}
          title="Open Reverse-Solve & Negotiate"
        >
          <span className="kpi-label">Max Land Bid (RLV)</span>
          <span className="kpi-value" style={{ color: 'var(--amber)' }} id="kpi-rlv">
            {rlv.feasible ? formatAudCompact(rlv.rlvAud) : '$0'}
          </span>
          <span
            className={`kpi-sub ${rlv.deltaVsCurrentLandAud >= 0 ? 'positive' : 'negative'}`}
          >
            Δ {formatSignedAud(rlv.deltaVsCurrentLandAud)} @ {rlv.targetValuePct}%
          </span>
        </div>

        <div
          className="kpi-tile clickable"
          onClick={() => setIntelOpen(true)}
          title="Open Decision Intelligence & Lender Radar"
        >
          <span className="kpi-label">Conviction / Credit</span>
          <div style={{ marginTop: 2, display: 'flex', gap: 5, alignItems: 'center' }}>
            <span
              id="kpi-verdict"
              className={`badge ${
                audit.verdict === 'bankable'
                  ? 'badge-ok'
                  : audit.verdict === 'conditional'
                    ? 'badge-warn'
                    : 'badge-danger'
              }`}
            >
              {audit.verdict}
            </span>
            <span className="badge badge-neutral">
              {derived.intel.conviction.overall}/100
            </span>
          </div>
          <span className="kpi-sub">
            {audit.breachCount} breach · {derived.intel.conviction.stance}
          </span>
        </div>
      </section>

      {/* Lean 6-View Progressive Navigation Strip */}
      <nav className="nav-strip" aria-label="Feasibility Workspace Views">
        <div className="nav-tabs" role="tablist">
          {TABS.map((t) => (
            <button
              key={t.id}
              id={`nav-${t.id}`}
              type="button"
              role="tab"
              aria-selected={activeTab === t.id}
              className={`nav-tab${activeTab === t.id ? ' active' : ''}`}
              onClick={() => navigateTab(t.id)}
            >
              <span className="tab-num">{t.code}</span>
              {t.label}
              {t.id === 'scenarios' && scenarios.length > 1 && (
                <span className="badge badge-amber">{scenarios.length}</span>
              )}
            </button>
          ))}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {density === 'pro' && <span className="badge badge-amber">PRO</span>}
          <span className="mono subtle" style={{ fontSize: 11, whiteSpace: 'nowrap' }}>
            Active: {scenarios.find((s) => s.id === activeScenarioId)?.name ?? 'Base Case'}
          </span>
        </div>
      </nav>

      {/* Active View Body */}
      <main className="workspace-main">
        {(notice || nameError) && (
          <div
            className={`banner ${
              nameError || notice?.tone === 'danger'
                ? 'banner-danger'
                : notice?.tone === 'warn'
                  ? 'banner-warn'
                  : 'banner-ok'
            }`}
            role="status"
          >
            <span>{nameError || notice?.text}</span>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setNotice(null);
                setNameError(null);
              }}
            >
              Dismiss
            </button>
          </div>
        )}

        {activeTab === 'deal' && (
          <DealDropView
            onOpenCompanion={openCompanionApp}
            onPushFeasibilityAnyway={pushFeasibilityNow}
            onOpenIntel={() => setIntelOpen(true)}
            onNotice={showNotice}
            onRequestAuth={handleRequestAuth}
          />
        )}
        {activeTab === 'cashflow' && <CashflowTaxView />}
        {activeTab === 'solve' && <ReverseSolveView onNotice={showNotice} />}
        {activeTab === 'lender' && <LenderRiskView />}
        {activeTab === 'scenarios' && (
          <ScenarioDeskView onNotice={showNotice} onRequestAuth={handleRequestAuth} />
        )}
        {activeTab === 'enterprise' && (
          <EnterpriseIntelView
            session={session}
            savedDeals={savedDeals}
            onOpenDealRecord={(deal) => {
              loadSavedDeal(deal);
              updateBrowserUrl({ dealId: deal.id, tab: 'deal' }, true);
            }}
            onOpenCompanion={openCompanionApp}
            onNotice={showNotice}
          />
        )}
      </main>

      <footer className="disclaimer-bar">
        <span>{COMMERCIAL_DISCLAIMER}</span>
        <span className="mono">Feaso.lab · Development Awareness. Lab · Deterministic AU Engine</span>
      </footer>

      <AuthScreen
        open={authModalOpen}
        session={session}
        blockedNotice={blockedNotice}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={(newSession) => {
          setBlockedNotice(null);
          setAuthModalOpen(false);
          setSession(newSession);
          showNotice(`Signed in as ${newSession.displayName}.`, 'ok');
        }}
        onSignOut={handleSignOutToGuest}
      />

      <DealHistoryDrawer
        open={historyOpen}
        deals={savedDeals}
        activeDealId={dealId}
        loading={historyLoading}
        error={historyError}
        onClose={() => setHistoryOpen(false)}
        onRetry={() => void refreshUserDeals(session)}
        onOpenDeal={(deal) => {
          loadSavedDeal(deal);
          updateBrowserUrl({ dealId: deal.id, tab: activeTab }, true);
          showNotice(`Opened "${deal.name}".`, 'ok');
        }}
        onDeleteDeal={(id) => void handleDeleteDeal(id)}
        onCopyLink={handleCopyPrivateLink}
      />

      <IntelligenceDrawer
        open={intelOpen}
        onClose={() => setIntelOpen(false)}
        onNotice={showNotice}
        onRequestAuth={handleRequestAuth}
      />
    </div>
  );
}

export default App;
