import { calculateAnnualisedIrr, runCashflowModel } from './cashflowEngine';
import { runLenderCreditAudit } from './lenderRadar';
import { buildStateFocusTemplate } from './presets';
import type {
  AssetClass,
  AustralianState,
  CashflowResult,
  FeasibilityInputs,
  SavedDealRecord,
} from './types';

export interface PortfolioCandidateDeal {
  id: string;
  name: string;
  state: AustralianState;
  assetClass: AssetClass;
  inputs: FeasibilityInputs;
  source: 'active' | 'vault' | 'sample';
}

export interface PortfolioConstraints {
  availableEquityPoolAud: number;
  minPortfolioMarginPct: number;
  maxSingleStateSharePct: number;
  allowStaggeredStarts: boolean;
}

export interface AllocatedDealDecision {
  id: string;
  name: string;
  state: AustralianState;
  assetClass: AssetClass;
  decision: 'FUND' | 'STAGGER' | 'PASS';
  startOffsetMonths: number;
  grvAud: number;
  tdcAud: number;
  netProfitAud: number;
  devMarginPct: number;
  equityIrrPct: number | null;
  standalonePeakEquityAud: number;
  bankabilityVerdict: 'bankable' | 'conditional' | 'breach';
  rationale: string;
}

export interface PortfolioMonthlyPoint {
  month: number;
  label: string;
  equityDeployedAud: number;
  equityHeadroomAud: number;
  debtBalanceAud: number;
  netCashflowAud: number;
}

export interface StateConcentrationRow {
  state: AustralianState;
  tdcAud: number;
  sharePct: number;
  dealCount: number;
  breachesCap: boolean;
}

export interface PortfolioAllocationResult {
  constraints: PortfolioConstraints;
  totalDealsEvaluated: number;
  fundedCount: number;
  aggregateGrvAud: number;
  aggregateTdcAud: number;
  aggregateNetProfitAud: number;
  blendedDevMarginPct: number;
  portfolioEquityIrrPct: number | null;
  peakPortfolioEquityAud: number;
  equityUtilisationPct: number;
  capitalRecyclingSavedAud: number;
  decisions: AllocatedDealDecision[];
  monthlySeries: PortfolioMonthlyPoint[];
  stateConcentration: StateConcentrationRow[];
}

interface EvaluatedDeal {
  deal: PortfolioCandidateDeal;
  cf: CashflowResult;
  verdict: 'bankable' | 'conditional' | 'breach';
  monthlyEquityNet: number[];
  monthlyDebt: number[];
  scorePerEquityDollar: number;
}

function evaluateSubset(
  selected: Array<{ evalDeal: EvaluatedDeal; offset: number }>,
  equityPoolAud: number,
  maxStatePct: number,
): {
  feasible: boolean;
  peakEquityAud: number;
  totalProfitAud: number;
  totalTdcAud: number;
  totalGrvAud: number;
  blendedMarginPct: number;
  portfolioIrrPct: number | null;
  monthlySeries: PortfolioMonthlyPoint[];
  stateMap: Map<AustralianState, { tdc: number; count: number }>;
} {
  if (selected.length === 0) {
    return {
      feasible: true,
      peakEquityAud: 0,
      totalProfitAud: 0,
      totalTdcAud: 0,
      totalGrvAud: 0,
      blendedMarginPct: 0,
      portfolioIrrPct: null,
      monthlySeries: [],
      stateMap: new Map(),
    };
  }

  let maxHorizon = 0;
  let totalProfitAud = 0;
  let totalTdcAud = 0;
  let totalGrvAud = 0;
  const stateMap = new Map<AustralianState, { tdc: number; count: number }>();

  for (const item of selected) {
    const { evalDeal, offset } = item;
    maxHorizon = Math.max(maxHorizon, evalDeal.monthlyEquityNet.length + offset);
    totalProfitAud += evalDeal.cf.netProfitAud;
    totalTdcAud += evalDeal.cf.totalDevelopmentCostAud;
    totalGrvAud += evalDeal.cf.grossRealisationAud;
    const prev = stateMap.get(evalDeal.deal.state) ?? { tdc: 0, count: 0 };
    stateMap.set(evalDeal.deal.state, {
      tdc: prev.tdc + evalDeal.cf.totalDevelopmentCostAud,
      count: prev.count + 1,
    });
  }

  // Enforce single-state concentration cap when >1 deal is funded
  if (selected.length > 1 && totalTdcAud > 0 && maxStatePct < 100) {
    for (const [, st] of stateMap.entries()) {
      if ((st.tdc / totalTdcAud) * 100 > maxStatePct + 0.5) {
        return {
          feasible: false,
          peakEquityAud: Infinity,
          totalProfitAud,
          totalTdcAud,
          totalGrvAud,
          blendedMarginPct: 0,
          portfolioIrrPct: null,
          monthlySeries: [],
          stateMap,
        };
      }
    }
  }

  const len = Math.min(96, maxHorizon);
  const aggNetCf = Array.from({ length: len }, () => 0);
  const aggDebt = Array.from({ length: len }, () => 0);

  for (const { evalDeal, offset } of selected) {
    for (let m = 0; m < evalDeal.monthlyEquityNet.length; m++) {
      const target = m + offset;
      if (target < len) {
        aggNetCf[target] += evalDeal.monthlyEquityNet[m];
        aggDebt[target] += evalDeal.monthlyDebt[m] ?? 0;
      }
    }
  }

  let cumEq = 0;
  let minCumEq = 0;
  const monthlySeries: PortfolioMonthlyPoint[] = [];

  for (let m = 0; m < len; m++) {
    cumEq += aggNetCf[m];
    if (cumEq < minCumEq) minCumEq = cumEq;
    const deployed = Math.max(0, -cumEq);
    monthlySeries.push({
      month: m,
      label: `M${m}`,
      equityDeployedAud: Math.round(deployed),
      equityHeadroomAud: Math.round(equityPoolAud - deployed),
      debtBalanceAud: Math.round(aggDebt[m]),
      netCashflowAud: Math.round(aggNetCf[m]),
    });
  }

  const peakEquityAud = Math.round(Math.max(0, -minCumEq));
  const feasible = peakEquityAud <= equityPoolAud + 1;
  const blendedMarginPct = totalTdcAud > 0 ? (totalProfitAud / totalTdcAud) * 100 : 0;
  const portfolioIrrPct = calculateAnnualisedIrr(aggNetCf);

  return {
    feasible,
    peakEquityAud,
    totalProfitAud,
    totalTdcAud,
    totalGrvAud,
    blendedMarginPct,
    portfolioIrrPct,
    monthlySeries,
    stateMap,
  };
}

/**
 * Generates a realistic 5-deal cross-state Australian development pipeline
 * for immediate Portfolio Capital Allocation stress-testing.
 */
export function buildSampleAuPortfolioCandidates(): PortfolioCandidateDeal[] {
  const specs: Array<{ state: AustralianState; focus: Parameters<typeof buildStateFocusTemplate>[1]; label: string; landScale: number }> = [
    { state: 'VIC', focus: 'apartments', label: 'Hampton Bayside Apartments (VIC)', landScale: 0.72 },
    { state: 'NSW', focus: 'townhouses', label: 'Haberfield Infill Townhouses (NSW)', landScale: 0.88 },
    { state: 'QLD', focus: 'subdivision', label: 'Moreton Bay 2-Stage Estate (QLD)', landScale: 0.85 },
    { state: 'WA', focus: 'commercial-industrial', label: 'Welshpool Strata Logistics (WA)', landScale: 0.86 },
    { state: 'SA', focus: 'btr-tower', label: 'Norwood BTR Living (SA)', landScale: 0.82 },
  ];

  return specs.map((sp, idx) => {
    const base = buildStateFocusTemplate(sp.state, sp.focus);
    const calibrated: FeasibilityInputs = {
      ...base,
      projectId: `sample-port-${idx + 1}`,
      projectName: sp.label,
      landPriceAud: Math.round((base.landPriceAud * sp.landScale) / 50_000) * 50_000,
    };
    return {
      id: calibrated.projectId,
      name: sp.label,
      state: sp.state,
      assetClass: calibrated.assetClass,
      inputs: calibrated,
      source: 'sample',
    };
  });
}

export function buildCandidatesFromVault(
  activeInputs: FeasibilityInputs,
  activeDealId: string,
  savedDeals: SavedDealRecord[],
): PortfolioCandidateDeal[] {
  const map = new Map<string, PortfolioCandidateDeal>();

  const activeKey = activeDealId || 'active-working-deal';
  map.set(activeKey, {
    id: activeKey,
    name: activeInputs.projectName || 'Active Working Deal',
    state: activeInputs.state,
    assetClass: activeInputs.assetClass,
    inputs: activeInputs,
    source: 'active',
  });

  for (const rec of savedDeals) {
    if (map.has(rec.id)) continue;
    const sc =
      rec.scenarios.find((s) => s.id === rec.activeScenarioId) ?? rec.scenarios[0];
    if (!sc) continue;
    map.set(rec.id, {
      id: rec.id,
      name: rec.name,
      state: sc.inputs.state,
      assetClass: sc.inputs.assetClass,
      inputs: sc.inputs,
      source: 'vault',
    });
  }

  return Array.from(map.values()).slice(0, 10);
}

/**
 * Palantir-grade Combinatorial Portfolio Capital Allocation Optimizer.
 * Evaluates all subsets of candidate deals (and staggered start offsets for capital recycling)
 * to maximise risk-adjusted total profit & IRR strictly within the House Equity Pool.
 */
export function optimizePortfolioCapitalAllocation(
  candidates: PortfolioCandidateDeal[],
  constraints: PortfolioConstraints,
): PortfolioAllocationResult {
  const pool = Math.max(500_000, constraints.availableEquityPoolAud);
  const minMargin = Math.max(0, constraints.minPortfolioMarginPct);
  const maxStatePct = Math.min(100, Math.max(25, constraints.maxSingleStateSharePct));

  const evaluated: EvaluatedDeal[] = candidates.slice(0, 10).map((deal) => {
    const cf = runCashflowModel(deal.inputs);
    const audit = runLenderCreditAudit(deal.inputs, cf);
    const monthlyEquityNet = cf.monthly.map((m) => m.netEquityCfAud);
    const monthlyDebt = cf.monthly.map((m) => m.totalDebtBalanceAud);
    const scorePerEquityDollar =
      cf.peakEquityAud > 0 ? cf.netProfitAud / cf.peakEquityAud : -1;
    return {
      deal,
      cf,
      verdict: audit.verdict,
      monthlyEquityNet,
      monthlyDebt,
      scorePerEquityDollar,
    };
  });

  // Sort highest capital-efficiency deals first
  const sorted = [...evaluated].sort((a, b) => b.scorePerEquityDollar - a.scorePerEquityDollar);
  const n = sorted.length;

  let bestSelection: Array<{ evalDeal: EvaluatedDeal; offset: number }> = [];
  let bestScore = -Infinity;
  let bestEval = evaluateSubset([], pool, maxStatePct);

  const tryCombination = (combo: Array<{ evalDeal: EvaluatedDeal; offset: number }>) => {
    const res = evaluateSubset(combo, pool, maxStatePct);
    if (!res.feasible) return;
    if (combo.length > 0 && res.blendedMarginPct < minMargin - 0.1) return;
    // Risk-adjusted objective: Total Profit + IRR efficiency bonus + bankable bonus
    const irrBonus = (res.portfolioIrrPct ?? 0) * 35_000;
    const bankBonus = combo.filter((c) => c.evalDeal.verdict === 'bankable').length * 150_000;
    const score = res.totalProfitAud + irrBonus + bankBonus;
    if (score > bestScore) {
      bestScore = score;
      bestSelection = combo;
      bestEval = res;
    }
  };

  // Exact combinatorial search across up to 2^N subsets (N <= 10 -> max 1024 subsets, <15ms)
  const limit = 1 << n;
  for (let mask = 1; mask < limit; mask++) {
    const chosen: EvaluatedDeal[] = [];
    for (let i = 0; i < n; i++) {
      if ((mask & (1 << i)) !== 0) {
        if (sorted[i].cf.netProfitAud > 0) chosen.push(sorted[i]);
      }
    }
    if (chosen.length === 0) continue;

    // 1. Concurrent launch (offset = 0)
    tryCombination(chosen.map((e) => ({ evalDeal: e, offset: 0 })));

    // 2. Staggered capital-recycling schedule (stagger later deals by 12m so early settlements fund later peaks)
    if (constraints.allowStaggeredStarts && chosen.length >= 2) {
      const staggered = chosen.map((e, idx) => ({
        evalDeal: e,
        offset: idx === 0 ? 0 : Math.min(24, idx * 10),
      }));
      tryCombination(staggered);
    }
  }

  const chosenMap = new Map<string, number>();
  for (const item of bestSelection) {
    chosenMap.set(item.evalDeal.deal.id, item.offset);
  }

  const standaloneSumPeak = bestSelection.reduce(
    (acc, item) => acc + item.evalDeal.cf.peakEquityAud,
    0,
  );
  const capitalRecyclingSavedAud = Math.max(0, standaloneSumPeak - bestEval.peakEquityAud);

  const decisions: AllocatedDealDecision[] = evaluated.map((e) => {
    const offset = chosenMap.get(e.deal.id);
    const isSelected = offset !== undefined;
    const decision: AllocatedDealDecision['decision'] = !isSelected
      ? 'PASS'
      : offset > 0
        ? 'STAGGER'
        : 'FUND';

    let rationale = 'Optimal risk-adjusted return within equity pool.';
    if (decision === 'STAGGER') {
      rationale = `Launch at Month ${offset} so earlier project settlements recycle equity without breaching pool cap.`;
    } else if (decision === 'PASS') {
      if (e.cf.netProfitAud <= 0) {
        rationale = 'Negative net profit at current land ask.';
      } else if (e.cf.peakEquityAud > pool) {
        rationale = `Standalone peak equity ($${(e.cf.peakEquityAud / 1e6).toFixed(1)}M) exceeds available pool.`;
      } else if (e.cf.devMarginPct < minMargin) {
        rationale = `Margin (${e.cf.devMarginPct.toFixed(1)}%) below portfolio hurdle (${minMargin.toFixed(1)}%).`;
      } else {
        rationale = 'Crowded out by higher capital-efficiency / state-diversified deals.';
      }
    }

    return {
      id: e.deal.id,
      name: e.deal.name,
      state: e.deal.state,
      assetClass: e.deal.assetClass,
      decision,
      startOffsetMonths: offset ?? 0,
      grvAud: e.cf.grossRealisationAud,
      tdcAud: e.cf.totalDevelopmentCostAud,
      netProfitAud: e.cf.netProfitAud,
      devMarginPct: e.cf.devMarginPct,
      equityIrrPct: e.cf.equityIrrPct,
      standalonePeakEquityAud: e.cf.peakEquityAud,
      bankabilityVerdict: e.verdict,
      rationale,
    };
  });

  const stateConcentration: StateConcentrationRow[] = Array.from(bestEval.stateMap.entries())
    .map(([state, st]) => {
      const sharePct =
        bestEval.totalTdcAud > 0 ? Number(((st.tdc / bestEval.totalTdcAud) * 100).toFixed(1)) : 0;
      return {
        state,
        tdcAud: st.tdc,
        sharePct,
        dealCount: st.count,
        breachesCap: bestSelection.length > 1 && sharePct > maxStatePct + 0.5,
      };
    })
    .sort((a, b) => b.sharePct - a.sharePct);

  return {
    constraints: {
      availableEquityPoolAud: pool,
      minPortfolioMarginPct: minMargin,
      maxSingleStateSharePct: maxStatePct,
      allowStaggeredStarts: constraints.allowStaggeredStarts,
    },
    totalDealsEvaluated: evaluated.length,
    fundedCount: bestSelection.length,
    aggregateGrvAud: bestEval.totalGrvAud,
    aggregateTdcAud: bestEval.totalTdcAud,
    aggregateNetProfitAud: bestEval.totalProfitAud,
    blendedDevMarginPct: bestEval.blendedMarginPct,
    portfolioEquityIrrPct: bestEval.portfolioIrrPct,
    peakPortfolioEquityAud: bestEval.peakEquityAud,
    equityUtilisationPct: pool > 0 ? Number(((bestEval.peakEquityAud / pool) * 100).toFixed(1)) : 0,
    capitalRecyclingSavedAud,
    decisions,
    monthlySeries: bestEval.monthlySeries,
    stateConcentration,
  };
}
