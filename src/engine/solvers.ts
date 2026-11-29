import { runCashflowModel } from './cashflowEngine';
import type {
  FeasibilityInputs,
  GoalSeekTargetMetric,
  ReverseSolveSuite,
  RlvResult,
} from './types';

export interface RlvSolveOptions {
  targetMetric?: GoalSeekTargetMetric;
  targetMarginPct?: number;
  targetIrrPct?: number;
  targetYocPct?: number;
  maxIterations?: number;
  tolerancePct?: number;
}

/**
 * Iterative Residual Land Value (RLV) Goal-Seek Solver.
 * Converges to exact max land bid reproducing Target Dev Margin %, Target Equity IRR %,
 * or Target BTR Yield-on-Cost %, dynamically accounting for progressive Australian stamp duty,
 * GST Margin Scheme base, land tax, and capitalised debt carry.
 */
export function solveResidualLandValue(
  inputs: FeasibilityInputs,
  options: RlvSolveOptions = {},
): RlvResult {
  const requestedMetric = options.targetMetric ?? inputs.targetMetric;
  const targetMetric: GoalSeekTargetMetric =
    requestedMetric === 'yoc' && inputs.exitMode !== 'btr' ? 'margin' : requestedMetric;

  const targetValuePct =
    targetMetric === 'margin'
      ? (options.targetMarginPct ?? inputs.targetMarginPct)
      : targetMetric === 'yoc'
        ? (options.targetYocPct ?? inputs.targetYocPct)
        : (options.targetIrrPct ?? inputs.targetIrrPct);

  const maxIterations = options.maxIterations ?? 48;
  const tolerancePct = options.tolerancePct ?? 0.002;

  const evaluateAtLand = (candidateLand: number) => {
    const clampedLand = Math.max(0, candidateLand);
    const res = runCashflowModel({
      ...inputs,
      landPriceAud: clampedLand,
      originalLandCostOverrideAud:
        inputs.originalLandCostOverrideAud !== null
          ? inputs.originalLandCostOverrideAud
          : clampedLand,
    });
    const metricVal =
      targetMetric === 'margin'
        ? res.devMarginPct
        : targetMetric === 'yoc'
          ? res.btr.yieldOnCostPct
          : (res.equityIrrPct ?? res.projectIrrPct ?? -100);
    return { res, metricVal, error: metricVal - targetValuePct };
  };

  const atZero = evaluateAtLand(0);
  const grv = Math.max(1_000_000, atZero.res.grossRealisationAud);

  if (atZero.error < 0) {
    return {
      targetMetric,
      targetValuePct,
      rlvAud: 0,
      rlvPerSqmGrossAud: 0,
      rlvPerSqmNdaAud: 0,
      rlvPerLotOrUnitAud: 0,
      achievedMarginPct: atZero.res.devMarginPct,
      achievedIrrPct: atZero.res.equityIrrPct,
      achievedYocPct: atZero.res.btr.yieldOnCostPct,
      stampDutyAtRlvAud: 0,
      deltaVsCurrentLandAud: -inputs.landPriceAud,
      iterations: 1,
      converged: true,
      feasible: false,
    };
  }

  let lo = 0;
  let fLo = atZero.error;
  let hi = grv;
  let atHi = evaluateAtLand(hi);
  let fHi = atHi.error;

  let expand = 0;
  while (fHi > 0 && expand < 6) {
    hi *= 2;
    atHi = evaluateAtLand(hi);
    fHi = atHi.error;
    expand++;
  }

  let bestLand = lo;
  let iterations = 0;
  let converged = false;

  for (let i = 1; i <= maxIterations; i++) {
    iterations = i;
    let candidate: number;
    if (Math.abs(fHi - fLo) > 1e-9 && i % 3 !== 0) {
      const secant = lo - (fLo * (hi - lo)) / (fHi - fLo);
      const pad = (hi - lo) * 0.08;
      candidate = secant > lo + pad && secant < hi - pad ? secant : 0.5 * (lo + hi);
    } else {
      candidate = 0.5 * (lo + hi);
    }

    const curr = evaluateAtLand(candidate);
    bestLand = candidate;

    if (Math.abs(curr.error) <= tolerancePct || hi - lo < 1) {
      converged = true;
      break;
    }

    if (curr.error > 0) {
      lo = candidate;
      fLo = curr.error;
    } else {
      hi = candidate;
      fHi = curr.error;
    }
  }

  const rlvAud = Math.round(bestLand);
  const finalCheck = evaluateAtLand(rlvAud);
  const grossArea = Math.max(1, inputs.grossAreaSqm);
  const nda = Math.max(1, inputs.netDevelopableAreaSqm || grossArea);
  const totalLots = Math.max(1, finalCheck.res.totalLotsOrUnits);

  return {
    targetMetric,
    targetValuePct,
    rlvAud,
    rlvPerSqmGrossAud: Math.round(rlvAud / grossArea),
    rlvPerSqmNdaAud: Math.round(rlvAud / nda),
    rlvPerLotOrUnitAud: Math.round(rlvAud / totalLots),
    achievedMarginPct: finalCheck.res.devMarginPct,
    achievedIrrPct: finalCheck.res.equityIrrPct,
    achievedYocPct: finalCheck.res.btr.yieldOnCostPct,
    stampDutyAtRlvAud: Math.round(finalCheck.res.stampDuty.totalDutyAud),
    deltaVsCurrentLandAud: rlvAud - inputs.landPriceAud,
    iterations,
    converged: converged || Math.abs(finalCheck.error) <= 0.05,
    feasible: true,
  };
}

/**
 * Solves for required sales multiplier (average sale price / $/m² NSA) to hit target Dev Margin %.
 */
export function solveRequiredSalesMultiplier(
  inputs: FeasibilityInputs,
  targetMarginPct = inputs.targetMarginPct,
): number {
  let lo = 0.4;
  let hi = 2.6;
  const evalMult = (mult: number) => {
    const res = runCashflowModel({
      ...inputs,
      exitMode: 'bts',
      stages: inputs.stages.map((s) => ({
        ...s,
        avgSalePriceAud: Math.max(1, s.avgSalePriceAud * mult),
      })),
    });
    return res.devMarginPct - targetMarginPct;
  };

  for (let i = 0; i < 32; i++) {
    const mid = 0.5 * (lo + hi);
    const err = evalMult(mid);
    if (Math.abs(err) < 0.01) return mid;
    if (err < 0) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

/**
 * Solves for maximum build cost multiplier ($/m² GFA ceiling) that achieves target Dev Margin %.
 */
export function solveMaxBuildMultiplier(
  inputs: FeasibilityInputs,
  targetMarginPct = inputs.targetMarginPct,
): number {
  let lo = 0.25;
  let hi = 2.2;
  const evalMult = (mult: number) => {
    const res = runCashflowModel({
      ...inputs,
      stages: inputs.stages.map((s) => ({
        ...s,
        constructionRatePerSqmAud: Math.max(1, s.constructionRatePerSqmAud * mult),
      })),
    });
    return res.devMarginPct - targetMarginPct;
  };

  if (evalMult(lo) < 0) return lo;
  if (evalMult(hi) > 0) return hi;

  for (let i = 0; i < 32; i++) {
    const mid = 0.5 * (lo + hi);
    const err = evalMult(mid);
    if (Math.abs(err) < 0.01) return mid;
    if (err > 0) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

/**
 * Computes full Reverse-Solve suite: Max Land Bid (RLV), Required Sale Price,
 * Max Build Rate, and Required BTR Weekly Rent.
 */
export function runReverseSolveSuite(inputs: FeasibilityInputs): ReverseSolveSuite {
  const base = runCashflowModel(inputs);
  const rlv = solveResidualLandValue(inputs);

  const avgCurrentSalePrice =
    base.totalLotsOrUnits > 0
      ? inputs.stages.reduce((acc, s) => acc + s.lotsOrUnits * s.avgSalePriceAud, 0) /
        base.totalLotsOrUnits
      : 0;
  const avgCurrentBuildRate =
    base.totalGfaSqm > 0
      ? inputs.stages.reduce((acc, s) => acc + s.gfaSqm * s.constructionRatePerSqmAud, 0) /
        base.totalGfaSqm
      : 0;

  const salesMult = solveRequiredSalesMultiplier(inputs, inputs.targetMarginPct);
  const buildMult = solveMaxBuildMultiplier(inputs, inputs.targetMarginPct);

  const requiredSalePricePerUnitAud = Math.round(avgCurrentSalePrice * salesMult);
  const requiredSaleRatePerSqmNsaAud =
    base.totalNsaSqm > 0
      ? Math.round((requiredSalePricePerUnitAud * base.totalLotsOrUnits) / base.totalNsaSqm)
      : 0;
  const maxBuildRatePerSqmAud = Math.round(avgCurrentBuildRate * buildMult);

  // Required BTR weekly rent to achieve Target Yield-on-Cost %
  const targetNoi = base.totalDevelopmentCostAud * (Math.max(1, inputs.targetYocPct) / 100);
  const netFactor =
    (1 - Math.min(0.5, inputs.btr.vacancyRatePct / 100)) *
    (1 - Math.min(0.75, inputs.btr.opexRatioPct / 100));
  const reqGrossAnnualRent = netFactor > 0 ? targetNoi / netFactor : 0;
  const requiredBtrWeeklyRentAud =
    base.totalLotsOrUnits > 0 ? Math.round(reqGrossAnnualRent / (base.totalLotsOrUnits * 52)) : 0;
  const btrRentDeltaPct =
    inputs.btr.avgWeeklyRentPerUnitAud > 0
      ? ((requiredBtrWeeklyRentAud - inputs.btr.avgWeeklyRentPerUnitAud) /
          inputs.btr.avgWeeklyRentPerUnitAud) *
        100
      : 0;

  return {
    rlv,
    requiredSalePricePerUnitAud,
    requiredSaleRatePerSqmNsaAud,
    saleRateDeltaPct: (salesMult - 1) * 100,
    maxBuildRatePerSqmAud,
    buildRateDeltaPct: (buildMult - 1) * 100,
    requiredBtrWeeklyRentAud,
    btrRentDeltaPct,
  };
}
