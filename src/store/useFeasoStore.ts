import { create } from 'zustand';
import type { ProjectV2 } from '../bridge/types';
import { loadOrCreateActiveSession } from '../data/cloudDealStore';
import {
  buildDefaultRbaMacroSnapshot,
  buildSensitivityMatrix,
  calculateHoldingCostClock,
  computeBreakEvenThresholds,
  computeVendorIndifferenceCurve,
  createVicApartmentsPreset,
  detectHiddenCostAlerts,
  generateDealRescueOptions,
  generateMixArbitrageProposals,
  inferDefaultZoneCode,
  inferOverlaysFromInputs,
  LENDER_MANDATE_PRESETS,
  MAX_SCENARIOS,
  runCashflowModel,
  runLenderCreditAudit,
  runPalantirIntelligence,
  runQsRealityAudit,
  runReverseSolveSuite,
  type ComparableProject,
  type PalantirIntelligenceReport,
  type PlanningOverlayId,
  type PostMortemRecord,
  type RbaMacroSnapshot,
  type SiteCadastreSnapshot,
} from '../engine';
import type {
  BreakEvenThresholds,
  CashflowResult,
  DealRescueOption,
  DealScenario,
  FeasibilityInputs,
  HiddenCostAlert,
  HoldingCostClock,
  LenderAuditResult,
  LenderProfileId,
  MixArbitrageProposal,
  MonteCarloResult,
  QsRealityAudit,
  ReverseSolveSuite,
  SavedDealRecord,
  SensitivityMatrixResult,
  VendorIndifferenceResult,
} from '../engine/types';

export type WorkspaceTab = 'deal' | 'cashflow' | 'solve' | 'lender' | 'scenarios' | 'enterprise';
export type EnterpriseSubTab = 'site' | 'market' | 'credit' | 'portfolio' | 'postmortem';
export type InputDensity = 'quick' | 'pro';
export type ThemeMode = 'dark' | 'light';

export const THEME_STORAGE_KEY = 'da-f-theme';
export const DRAFT_STORAGE_KEY = 'feasolab_draft_v1';

export interface PersistedDraftRecord {
  version: 1;
  ownerId: string;
  savedAt: string;
  dealId: string;
  activeScenarioId: string;
  scenarios: DealScenario[];
  density?: InputDensity;
}

interface DerivedModel {
  cashflow: CashflowResult;
  reverseSolve: ReverseSolveSuite;
  lenderAudit: LenderAuditResult;
  qsAudit: QsRealityAudit;
  holdingClock: HoldingCostClock;
  hiddenAlerts: HiddenCostAlert[];
  rescueOptions: DealRescueOption[];
  vendorCurve: VendorIndifferenceResult;
  mixProposals: MixArbitrageProposal[];
  sensitivity: SensitivityMatrixResult;
  breakEven: BreakEvenThresholds;
  intel: PalantirIntelligenceReport;
}

function deepClone<T>(obj: T): T {
  return JSON.parse(JSON.stringify(obj)) as T;
}

function resolveInitialTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'dark';
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') {
      document.documentElement.setAttribute('data-theme', saved);
      return saved;
    }
    const attr = document.documentElement.getAttribute('data-theme');
    if (attr === 'light' || attr === 'dark') return attr;
    if (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) {
      document.documentElement.setAttribute('data-theme', 'light');
      return 'light';
    }
  } catch {
    // Fall back to dark default
  }
  return 'dark';
}

function applyThemeToDom(theme: ThemeMode, persist = true): void {
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme', theme);
  }
  if (persist && typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Safe no-op if storage unavailable
    }
  }
}

function isValidDraftInputs(candidate: unknown): candidate is FeasibilityInputs {
  if (!candidate || typeof candidate !== 'object') return false;
  const obj = candidate as Partial<FeasibilityInputs>;
  return (
    typeof obj.projectName === 'string' &&
    typeof obj.state === 'string' &&
    typeof obj.assetClass === 'string' &&
    typeof obj.exitMode === 'string' &&
    typeof obj.landPriceAud === 'number' &&
    Array.isArray(obj.stages) &&
    obj.stages.length > 0 &&
    Boolean(obj.capitalStack) &&
    Boolean(obj.btr) &&
    Boolean(obj.earthworks) &&
    Boolean(obj.environment) &&
    Boolean(obj.lenderMandate) &&
    Boolean(obj.monteCarlo) &&
    Boolean(obj.syncLocks) &&
    Array.isArray(obj.provenance)
  );
}

export function loadPersistedDraft(ownerId: string): PersistedDraftRecord | null {
  if (typeof window === 'undefined' || !ownerId) return null;
  try {
    const raw = window.localStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedDraftRecord>;
    if (parsed.version !== 1) return null;
    if (parsed.ownerId && parsed.ownerId !== ownerId) return null;
    if (!Array.isArray(parsed.scenarios) || parsed.scenarios.length === 0) return null;
    if (!parsed.scenarios.every((sc) => sc && typeof sc.id === 'string' && isValidDraftInputs(sc.inputs))) {
      return null;
    }
    const activeId =
      typeof parsed.activeScenarioId === 'string' &&
      parsed.scenarios.some((sc) => sc.id === parsed.activeScenarioId)
        ? parsed.activeScenarioId
        : parsed.scenarios[0].id;
    return {
      version: 1,
      ownerId: parsed.ownerId || ownerId,
      savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : new Date().toISOString(),
      dealId: typeof parsed.dealId === 'string' ? parsed.dealId : '',
      activeScenarioId: activeId,
      scenarios: parsed.scenarios,
      density: parsed.density === 'pro' ? 'pro' : 'quick',
    };
  } catch {
    return null;
  }
}

export function savePersistedDraft(
  ownerId: string,
  payload: {
    dealId: string;
    activeScenarioId: string;
    scenarios: DealScenario[];
    density: InputDensity;
  },
): void {
  if (typeof window === 'undefined' || !ownerId) return;
  try {
    const record: PersistedDraftRecord = {
      version: 1,
      ownerId,
      savedAt: new Date().toISOString(),
      dealId: payload.dealId,
      activeScenarioId: payload.activeScenarioId,
      scenarios: payload.scenarios,
      density: payload.density,
    };
    window.localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(record));
  } catch {
    // Ignore storage quota or private browsing errors gracefully
  }
}

export function clearPersistedDraft(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(DRAFT_STORAGE_KEY);
  } catch {
    // Safe no-op
  }
}

function computeDerived(
  inputs: FeasibilityInputs,
  sensMode: 'cost-vs-revenue' | 'rate-vs-delay',
  vendorAnchor: 'irr' | 'margin',
): DerivedModel {
  const cashflow = runCashflowModel(inputs);
  const reverseSolve = runReverseSolveSuite(inputs);
  const lenderAudit = runLenderCreditAudit(inputs, cashflow);
  const qsAudit = runQsRealityAudit(inputs, cashflow);
  const holdingClock = calculateHoldingCostClock(inputs, cashflow);
  const hiddenAlerts = detectHiddenCostAlerts(inputs, cashflow, holdingClock);
  const rescueOptions = generateDealRescueOptions(inputs, cashflow);
  const vendorCurve = computeVendorIndifferenceCurve(inputs, vendorAnchor);
  const mixProposals = generateMixArbitrageProposals(inputs);
  const sensitivity = buildSensitivityMatrix(inputs, sensMode);
  const breakEven = computeBreakEvenThresholds(inputs);
  const intel = runPalantirIntelligence(
    inputs,
    cashflow,
    reverseSolve.rlv,
    lenderAudit,
    qsAudit,
    breakEven,
  );
  return {
    cashflow,
    reverseSolve,
    lenderAudit,
    qsAudit,
    holdingClock,
    hiddenAlerts,
    rescueOptions,
    vendorCurve,
    mixProposals,
    sensitivity,
    breakEven,
    intel,
  };
}

function createInitialScenario(inputs: FeasibilityInputs): DealScenario {
  return {
    id: 'scen-base',
    name: 'Base Case',
    tag: 'Primary',
    createdAt: new Date().toISOString(),
    inputs: deepClone(inputs),
  };
}

export interface FeasoStoreState {
  dealId: string;
  revision: number;
  activeTab: WorkspaceTab;
  enterpriseSubTab: EnterpriseSubTab;
  density: InputDensity;
  theme: ThemeMode;
  sensitivityMode: 'cost-vs-revenue' | 'rate-vs-delay';
  vendorAnchor: 'irr' | 'margin';
  scenarios: DealScenario[];
  activeScenarioId: string;
  inputs: FeasibilityInputs;
  derived: DerivedModel;
  monteCarlo: MonteCarloResult | null;
  monteCarloRunning: boolean;
  past: FeasibilityInputs[];
  future: FeasibilityInputs[];
  embeddedInOS: boolean;
  lastSyncedApp: string | null;
  osProject: ProjectV2 | null;
  userEditSeq: number;

  // Enterprise Intelligence · Layer B state
  rbaMacro: RbaMacroSnapshot;
  liveAbsTelemetry: {
    state: string;
    absAnnualApprovalsTrendPct: number;
    competingPipelineUnits3km: number;
    provenance: 'live-abs+curated' | 'calibrated-au-baseline';
  } | null;
  userComps: ComparableProject[];
  postMortems: PostMortemRecord[];
  liveSiteSnapshot: SiteCadastreSnapshot | null;
  activeZoneCode: string;
  activeOverlays: PlanningOverlayId[];

  setTab: (tab: WorkspaceTab) => void;
  setEnterpriseSubTab: (sub: EnterpriseSubTab) => void;
  setDensity: (density: InputDensity) => void;
  setTheme: (theme: ThemeMode, persist?: boolean) => void;
  toggleTheme: () => void;
  setSensitivityMode: (mode: 'cost-vs-revenue' | 'rate-vs-delay') => void;
  setVendorAnchor: (anchor: 'irr' | 'margin') => void;
  updateInputs: (updater: (draft: FeasibilityInputs) => FeasibilityInputs, recordUndo?: boolean) => void;
  replaceInputs: (next: FeasibilityInputs, recordUndo?: boolean) => void;
  selectLenderProfile: (profileId: LenderProfileId) => void;
  loadPreset: (inputs: FeasibilityInputs, markUserEdit?: boolean) => void;
  loadSavedDeal: (deal: SavedDealRecord, markUserEdit?: boolean) => void;
  setDealId: (id: string) => void;

  // Scenario Arena (max 4 isolated scenarios)
  switchScenario: (scenarioId: string) => void;
  cloneScenario: (name: string, tag: string, customInputs?: FeasibilityInputs) => string | null;
  renameScenario: (scenarioId: string, name: string) => void;
  deleteScenario: (scenarioId: string) => void;

  // Undo / Redo
  undo: () => void;
  redo: () => void;

  // Monte Carlo state
  setMonteCarloResult: (result: MonteCarloResult | null) => void;
  setMonteCarloRunning: (running: boolean) => void;

  // Enterprise Layer B setters
  setRbaMacro: (macro: RbaMacroSnapshot) => void;
  setLiveAbsTelemetry: (
    data: {
      state: string;
      absAnnualApprovalsTrendPct: number;
      competingPipelineUnits3km: number;
      provenance: 'live-abs+curated' | 'calibrated-au-baseline';
    } | null,
  ) => void;
  setUserComps: (comps: ComparableProject[]) => void;
  setPostMortems: (records: PostMortemRecord[]) => void;
  setLiveSiteSnapshot: (snap: SiteCadastreSnapshot | null) => void;
  setActiveZoneCode: (code: string) => void;
  toggleOverlay: (id: PlanningOverlayId) => void;
  clearPrivateEnterpriseData: () => void;

  // Ecosystem bridge
  setEmbeddedInOS: (embedded: boolean) => void;
  applyEcosystemSync: (
    project: ProjectV2,
    sourceAppId?: string,
    opts?: { isInit?: boolean },
  ) => void;
  resetUnownedInputsToOsProject: () => void;
}

function buildInitialWorkspaceState() {
  const activeSession = typeof window !== 'undefined' ? loadOrCreateActiveSession() : null;
  const restored = activeSession ? loadPersistedDraft(activeSession.userId) : null;
  if (restored) {
    const activeScen =
      restored.scenarios.find((s) => s.id === restored.activeScenarioId) ?? restored.scenarios[0];
    const clonedInputs = deepClone(activeScen.inputs);
    return {
      dealId: restored.dealId,
      density: restored.density ?? ('quick' as InputDensity),
      scenarios: deepClone(restored.scenarios),
      activeScenarioId: activeScen.id,
      inputs: clonedInputs,
      derived: computeDerived(clonedInputs, 'cost-vs-revenue', 'irr'),
    };
  }
  const fallbackInputs = createVicApartmentsPreset();
  const fallbackScenario = createInitialScenario(fallbackInputs);
  return {
    dealId: '',
    density: 'quick' as InputDensity,
    scenarios: [fallbackScenario],
    activeScenarioId: fallbackScenario.id,
    inputs: fallbackInputs,
    derived: computeDerived(fallbackInputs, 'cost-vs-revenue', 'irr'),
  };
}

const initialWorkspace = buildInitialWorkspaceState();
const initialTheme = resolveInitialTheme();

export const useFeasoStore = create<FeasoStoreState>((set, get) => ({
  dealId: initialWorkspace.dealId,
  revision: 1,
  activeTab: 'deal',
  enterpriseSubTab: 'site',
  density: initialWorkspace.density,
  theme: initialTheme,
  sensitivityMode: 'cost-vs-revenue',
  vendorAnchor: 'irr',
  scenarios: initialWorkspace.scenarios,
  activeScenarioId: initialWorkspace.activeScenarioId,
  inputs: initialWorkspace.inputs,
  derived: initialWorkspace.derived,
  monteCarlo: null,
  monteCarloRunning: false,
  past: [],
  future: [],
  embeddedInOS: false,
  lastSyncedApp: null,
  osProject: null,
  userEditSeq: 0,

  rbaMacro: buildDefaultRbaMacroSnapshot(),
  liveAbsTelemetry: null,
  userComps: [],
  postMortems: [],
  liveSiteSnapshot: null,
  activeZoneCode: inferDefaultZoneCode(initialWorkspace.inputs),
  activeOverlays: inferOverlaysFromInputs(initialWorkspace.inputs),

  setTab: (tab) => set({ activeTab: tab }),
  setEnterpriseSubTab: (enterpriseSubTab) => set({ enterpriseSubTab }),
  setDensity: (density) => set({ density }),
  setTheme: (theme, persist = true) => {
    applyThemeToDom(theme, persist);
    set({ theme });
  },
  toggleTheme: () =>
    set((state) => {
      const next: ThemeMode = state.theme === 'dark' ? 'light' : 'dark';
      applyThemeToDom(next, true);
      return { theme: next };
    }),

  setSensitivityMode: (mode) =>
    set((state) => ({
      sensitivityMode: mode,
      derived: {
        ...state.derived,
        sensitivity: buildSensitivityMatrix(state.inputs, mode),
      },
    })),

  setVendorAnchor: (anchor) =>
    set((state) => ({
      vendorAnchor: anchor,
      derived: {
        ...state.derived,
        vendorCurve: computeVendorIndifferenceCurve(state.inputs, anchor),
      },
    })),

  updateInputs: (updater, recordUndo = true) =>
    set((state) => {
      const prev = deepClone(state.inputs);
      const next = updater(deepClone(state.inputs));
      const nextScenarios = state.scenarios.map((sc) =>
        sc.id === state.activeScenarioId ? { ...sc, inputs: deepClone(next) } : sc,
      );
      return {
        inputs: next,
        scenarios: nextScenarios,
        derived: computeDerived(next, state.sensitivityMode, state.vendorAnchor),
        revision: state.revision + 1,
        userEditSeq: state.userEditSeq + 1,
        past: recordUndo ? [...state.past.slice(-24), prev] : state.past,
        future: recordUndo ? [] : state.future,
      };
    }),

  replaceInputs: (next, recordUndo = true) =>
    set((state) => {
      const cloned = deepClone(next);
      const nextScenarios = state.scenarios.map((sc) =>
        sc.id === state.activeScenarioId ? { ...sc, inputs: deepClone(cloned) } : sc,
      );
      return {
        inputs: cloned,
        scenarios: nextScenarios,
        derived: computeDerived(cloned, state.sensitivityMode, state.vendorAnchor),
        revision: state.revision + 1,
        userEditSeq: state.userEditSeq + 1,
        past: recordUndo ? [...state.past.slice(-24), deepClone(state.inputs)] : state.past,
        future: recordUndo ? [] : state.future,
      };
    }),

  selectLenderProfile: (profileId) =>
    get().updateInputs((d) => ({
      ...d,
      lenderMandate: { ...LENDER_MANDATE_PRESETS[profileId] },
    })),

  loadPreset: (presetInputs, markUserEdit = true) => {
    const fresh = deepClone(presetInputs);
    const baseScen = createInitialScenario(fresh);
    set((state) => ({
      dealId: '',
      revision: state.revision + 1,
      userEditSeq: markUserEdit ? state.userEditSeq + 1 : state.userEditSeq,
      scenarios: [baseScen],
      activeScenarioId: baseScen.id,
      inputs: fresh,
      derived: computeDerived(fresh, state.sensitivityMode, state.vendorAnchor),
      monteCarlo: null,
      liveSiteSnapshot: null,
      activeZoneCode: inferDefaultZoneCode(fresh),
      activeOverlays: inferOverlaysFromInputs(fresh),
      past: [],
      future: [],
    }));
  },

  loadSavedDeal: (deal, markUserEdit = true) => {
    const scenarios =
      deal.scenarios && deal.scenarios.length > 0
        ? deepClone(deal.scenarios)
        : [createInitialScenario(createVicApartmentsPreset())];
    const activeScen =
      scenarios.find((s) => s.id === deal.activeScenarioId) ?? scenarios[0];
    set((state) => ({
      dealId: deal.id,
      revision: state.revision + 1,
      userEditSeq: markUserEdit ? state.userEditSeq + 1 : state.userEditSeq,
      scenarios,
      activeScenarioId: activeScen.id,
      inputs: deepClone(activeScen.inputs),
      derived: computeDerived(activeScen.inputs, state.sensitivityMode, state.vendorAnchor),
      monteCarlo: null,
      liveSiteSnapshot: null,
      activeZoneCode: inferDefaultZoneCode(activeScen.inputs),
      activeOverlays: inferOverlaysFromInputs(activeScen.inputs),
      past: [],
      future: [],
    }));
  },

  setDealId: (id) => set({ dealId: id }),

  switchScenario: (scenarioId) =>
    set((state) => {
      const target = state.scenarios.find((s) => s.id === scenarioId);
      if (!target || target.id === state.activeScenarioId) return state;
      const cloned = deepClone(target.inputs);
      return {
        activeScenarioId: target.id,
        inputs: cloned,
        derived: computeDerived(cloned, state.sensitivityMode, state.vendorAnchor),
        userEditSeq: state.userEditSeq + 1,
        monteCarlo: null,
      };
    }),

  cloneScenario: (name, tag, customInputs) => {
    const state = get();
    if (state.scenarios.length >= MAX_SCENARIOS) return null;
    const id = `scen-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
    const source = deepClone(customInputs ?? state.inputs);
    const created: DealScenario = {
      id,
      name: name.trim() || `Scenario ${state.scenarios.length + 1}`,
      tag: tag.trim() || 'Variant',
      createdAt: new Date().toISOString(),
      inputs: source,
    };
    set({
      scenarios: [...state.scenarios, created],
      activeScenarioId: id,
      inputs: deepClone(source),
      derived: computeDerived(source, state.sensitivityMode, state.vendorAnchor),
      revision: state.revision + 1,
      userEditSeq: state.userEditSeq + 1,
      monteCarlo: null,
    });
    return id;
  },

  renameScenario: (scenarioId, name) =>
    set((state) => ({
      scenarios: state.scenarios.map((s) =>
        s.id === scenarioId ? { ...s, name: name.trim() || s.name } : s,
      ),
      revision: state.revision + 1,
    })),

  deleteScenario: (scenarioId) =>
    set((state) => {
      if (state.scenarios.length <= 1) return state;
      const remaining = state.scenarios.filter((s) => s.id !== scenarioId);
      const nextActive =
        state.activeScenarioId === scenarioId ? remaining[0] : remaining.find((s) => s.id === state.activeScenarioId) ?? remaining[0];
      return {
        scenarios: remaining,
        activeScenarioId: nextActive.id,
        inputs: deepClone(nextActive.inputs),
        derived: computeDerived(nextActive.inputs, state.sensitivityMode, state.vendorAnchor),
        revision: state.revision + 1,
        userEditSeq: state.userEditSeq + 1,
      };
    }),

  undo: () =>
    set((state) => {
      if (state.past.length === 0) return state;
      const previous = state.past[state.past.length - 1];
      const nextScenarios = state.scenarios.map((s) =>
        s.id === state.activeScenarioId ? { ...s, inputs: deepClone(previous) } : s,
      );
      return {
        inputs: deepClone(previous),
        scenarios: nextScenarios,
        derived: computeDerived(previous, state.sensitivityMode, state.vendorAnchor),
        past: state.past.slice(0, -1),
        future: [deepClone(state.inputs), ...state.future.slice(0, 24)],
        revision: state.revision + 1,
        userEditSeq: state.userEditSeq + 1,
      };
    }),

  redo: () =>
    set((state) => {
      if (state.future.length === 0) return state;
      const next = state.future[0];
      const nextScenarios = state.scenarios.map((s) =>
        s.id === state.activeScenarioId ? { ...s, inputs: deepClone(next) } : s,
      );
      return {
        inputs: deepClone(next),
        scenarios: nextScenarios,
        derived: computeDerived(next, state.sensitivityMode, state.vendorAnchor),
        past: [...state.past.slice(-24), deepClone(state.inputs)],
        future: state.future.slice(1),
        revision: state.revision + 1,
        userEditSeq: state.userEditSeq + 1,
      };
    }),

  setMonteCarloResult: (result) => set({ monteCarlo: result }),
  setMonteCarloRunning: (running) => set({ monteCarloRunning: running }),
  setEmbeddedInOS: (embedded) => set({ embeddedInOS: embedded }),

  applyEcosystemSync: (project, sourceAppId, opts) => {
    const state = get();
    const cur = deepClone(state.inputs);
    const locks = cur.syncLocks;
    const isNewProject =
      Boolean(opts?.isInit) || state.osProject?.identity.id !== project.identity.id;

    cur.projectId = project.identity.id;
    if (project.identity.name && (isNewProject || sourceAppId === 'lab-os' || !cur.projectName)) {
      cur.projectName = project.identity.name;
    }
    cur.state = project.site.state;
    if (project.site.address !== null) cur.address = project.site.address;
    if (project.site.lga !== null) cur.lga = project.site.lga;

    if (isNewProject || !locks.siteAreaLocked) {
      if (project.site.lotPlan !== null) cur.parcelId = project.site.lotPlan;
      if (project.site.grossAreaSqm !== null && project.site.grossAreaSqm >= 80) {
        cur.grossAreaSqm = Math.round(project.site.grossAreaSqm);
      }
      if (project.site.netAreaSqm !== null && project.site.netAreaSqm >= 80) {
        cur.netDevelopableAreaSqm = Math.round(project.site.netAreaSqm);
      }
    }

    if (isNewProject || !locks.earthworksLocked) {
      if (project.terrain.cutM3 !== null) {
        cur.earthworks.cutM3 = Math.max(0, Math.round(project.terrain.cutM3));
      }
      if (project.terrain.fillM3 !== null) {
        cur.earthworks.fillM3 = Math.max(0, Math.round(project.terrain.fillM3));
      }
      if (project.terrain.netBalanceM3 !== null) {
        cur.earthworks.netSpoilM3 = Math.round(project.terrain.netBalanceM3);
      }
    }

    if ((isNewProject || !locks.massingLocked) && cur.stages[0]) {
      if (project.design.yield !== null && project.design.yield >= 1) {
        cur.stages[0].lotsOrUnits = Math.round(project.design.yield);
      }
      if (project.design.gfaSqm !== null && project.design.gfaSqm > 0) {
        cur.stages[0].gfaSqm = Math.round(project.design.gfaSqm);
      }
      if (project.design.nsaSqm !== null && project.design.nsaSqm > 0) {
        cur.stages[0].nsaSqm = Math.round(project.design.nsaSqm);
      }
      if (project.design.storeys !== null && project.design.storeys >= 1) {
        cur.storeys = Math.round(project.design.storeys);
      }
      if (project.design.carBays !== null && project.design.carBays >= 0) {
        cur.stages[0].carBays = Math.round(project.design.carBays);
      }
    }

    if (isNewProject && cur.stages[0] && project.feasibility.buildCostPerSqmAud !== null) {
      cur.stages[0].constructionRatePerSqmAud = Math.max(
        0,
        Math.round(project.feasibility.buildCostPerSqmAud),
      );
    }

    if (isNewProject || !locks.environmentLocked) {
      if (project.environment.bal !== null) {
        cur.environment.bushfireAttackLevel = project.environment.bal;
        const balMap: Record<string, number> = {
          'BAL-LOW': 0,
          'BAL-12.5': 45_000,
          'BAL-19': 95_000,
          'BAL-29': 165_000,
          'BAL-40': 280_000,
          'BAL-FZ': 450_000,
        };
        cur.environment.balAllowanceAud = balMap[project.environment.bal] ?? 0;
      }
      if (project.environment.floodOverlay !== null) {
        cur.environment.floodOverlay = project.environment.floodOverlay;
      }
    }

    // Inbound sync must NEVER increment userEditSeq (prevents echoing PROJECT_PATCH).
    set({
      inputs: cur,
      scenarios: state.scenarios.map((s) =>
        s.id === state.activeScenarioId ? { ...s, inputs: deepClone(cur) } : s,
      ),
      derived: computeDerived(cur, state.sensitivityMode, state.vendorAnchor),
      lastSyncedApp: sourceAppId ?? 'lab-os',
      osProject: project,
      revision: state.revision + 1,
    });
  },

  resetUnownedInputsToOsProject: () => {
    const state = get();
    const project = state.osProject;
    if (!project) return;
    const cur = deepClone(state.inputs);

    cur.projectId = project.identity.id;
    cur.projectName = project.identity.name;
    cur.state = project.site.state;
    if (project.site.address !== null) cur.address = project.site.address;
    if (project.site.lga !== null) cur.lga = project.site.lga;
    if (project.site.lotPlan !== null) cur.parcelId = project.site.lotPlan;
    if (project.site.grossAreaSqm !== null && project.site.grossAreaSqm >= 80) {
      cur.grossAreaSqm = Math.round(project.site.grossAreaSqm);
    }
    if (project.site.netAreaSqm !== null && project.site.netAreaSqm >= 80) {
      cur.netDevelopableAreaSqm = Math.round(project.site.netAreaSqm);
    }
    if (project.terrain.cutM3 !== null) {
      cur.earthworks.cutM3 = Math.max(0, Math.round(project.terrain.cutM3));
    }
    if (project.terrain.fillM3 !== null) {
      cur.earthworks.fillM3 = Math.max(0, Math.round(project.terrain.fillM3));
    }
    if (project.terrain.netBalanceM3 !== null) {
      cur.earthworks.netSpoilM3 = Math.round(project.terrain.netBalanceM3);
    }
    if (cur.stages[0]) {
      if (project.design.yield !== null && project.design.yield >= 1) {
        cur.stages[0].lotsOrUnits = Math.round(project.design.yield);
      }
      if (project.design.gfaSqm !== null && project.design.gfaSqm > 0) {
        cur.stages[0].gfaSqm = Math.round(project.design.gfaSqm);
      }
      if (project.design.nsaSqm !== null && project.design.nsaSqm > 0) {
        cur.stages[0].nsaSqm = Math.round(project.design.nsaSqm);
      }
      if (project.design.storeys !== null && project.design.storeys >= 1) {
        cur.storeys = Math.round(project.design.storeys);
      }
      if (project.design.carBays !== null && project.design.carBays >= 0) {
        cur.stages[0].carBays = Math.round(project.design.carBays);
      }
    }
    if (project.environment.bal !== null) {
      cur.environment.bushfireAttackLevel = project.environment.bal;
    }
    if (project.environment.floodOverlay !== null) {
      cur.environment.floodOverlay = project.environment.floodOverlay;
    }

    set({
      inputs: cur,
      scenarios: state.scenarios.map((s) =>
        s.id === state.activeScenarioId ? { ...s, inputs: deepClone(cur) } : s,
      ),
      derived: computeDerived(cur, state.sensitivityMode, state.vendorAnchor),
      revision: state.revision + 1,
    });
  },

  setRbaMacro: (rbaMacro) => set({ rbaMacro }),
  setLiveAbsTelemetry: (liveAbsTelemetry) => set({ liveAbsTelemetry }),
  setUserComps: (userComps) => set({ userComps }),
  setPostMortems: (postMortems) => set({ postMortems }),
  setLiveSiteSnapshot: (liveSiteSnapshot) => set({ liveSiteSnapshot }),
  setActiveZoneCode: (activeZoneCode) => set({ activeZoneCode }),
  toggleOverlay: (id) =>
    set((state) => ({
      activeOverlays: state.activeOverlays.includes(id)
        ? state.activeOverlays.filter((o) => o !== id)
        : [...state.activeOverlays, id],
    })),
  clearPrivateEnterpriseData: () =>
    set({
      userComps: [],
      postMortems: [],
      liveSiteSnapshot: null,
    }),
}));
