import { runCashflowModel } from './cashflowEngine';
import { buildTornadoSensitivity } from './sensitivity';
import { solveResidualLandValue } from './solvers';
import type {
  FeasibilityInputs,
  HistogramBucket,
  MonteCarloResult,
  PercentileStats,
} from './types';

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function sampleTriangular(u: number, min: number, mode: number, max: number): number {
  if (max <= min) return mode;
  const clampedU = Math.min(1 - 1e-12, Math.max(1e-12, u));
  const fc = (mode - min) / (max - min);
  if (clampedU < fc) return min + Math.sqrt(clampedU * (max - min) * (mode - min));
  return max - Math.sqrt((1 - clampedU) * (max - min) * (max - mode));
}

function computePercentileStats(values: Float64Array): PercentileStats {
  const n = values.length;
  if (n === 0) return { p10: 0, p50: 0, p90: 0, mean: 0, stdDev: 0, min: 0, max: 0 };
  const sorted = Float64Array.from(values).sort();
  let sum = 0;
  for (let i = 0; i < n; i++) sum += sorted[i];
  const mean = sum / n;
  let varSum = 0;
  for (let i = 0; i < n; i++) {
    const d = sorted[i] - mean;
    varSum += d * d;
  }
  const pick = (q: number) => sorted[Math.min(n - 1, Math.max(0, Math.floor(q * (n - 1))))];
  return {
    p10: pick(0.1),
    p50: pick(0.5),
    p90: pick(0.9),
    mean,
    stdDev: Math.sqrt(varSum / n),
    min: sorted[0],
    max: sorted[n - 1],
  };
}

function buildHistogram(values: Float64Array, binCount = 22): HistogramBucket[] {
  const n = values.length;
  if (n === 0) return [];
  let min = values[0];
  let max = values[0];
  for (let i = 1; i < n; i++) {
    if (values[i] < min) min = values[i];
    if (values[i] > max) max = values[i];
  }
  if (max - min < 1) {
    return [
      {
        binStartAud: min,
        binEndAud: min,
        binMidAud: min,
        label: `$${(min / 1e6).toFixed(2)}M`,
        count: n,
        frequencyPct: 100,
      },
    ];
  }
  const width = (max - min) / binCount;
  const counts = new Int32Array(binCount);
  for (let i = 0; i < n; i++) {
    const idx = Math.min(binCount - 1, Math.floor((values[i] - min) / width));
    counts[idx]++;
  }
  const buckets: HistogramBucket[] = [];
  for (let b = 0; b < binCount; b++) {
    const binStartAud = min + b * width;
    const binEndAud = binStartAud + width;
    const binMidAud = 0.5 * (binStartAud + binEndAud);
    buckets.push({
      binStartAud,
      binEndAud,
      binMidAud,
      label: `$${(binMidAud / 1e6).toFixed(1)}M`,
      count: counts[b],
      frequencyPct: (counts[b] / n) * 100,
    });
  }
  return buckets;
}

function fastAnnualisedIrr(cf: Float64Array, len: number, seedMonthlyRate: number): number {
  let first = -1;
  let hasPos = false;
  let hasNeg = false;
  for (let t = 0; t < len; t++) {
    const v = cf[t];
    if (first === -1 && Math.abs(v) > 1e-3) first = t;
    if (v > 1e-3) hasPos = true;
    if (v < -1e-3) hasNeg = true;
  }
  if (!hasPos || !hasNeg || first === -1) return -45;

  let r = Math.min(0.25, Math.max(-0.15, seedMonthlyRate));
  for (let iter = 0; iter < 10; iter++) {
    const base = 1 + r;
    if (base <= 0.1) {
      r = -0.1;
      break;
    }
    let npv = 0;
    let dNpv = 0;
    let disc = 1;
    for (let t = first; t < len; t++) {
      const k = t - first;
      if (k > 0) disc *= base;
      const val = cf[t];
      if (val !== 0) {
        const pv = val / disc;
        npv += pv;
        if (k > 0) dNpv -= (k * pv) / base;
      }
    }
    if (Math.abs(npv) < 10 || Math.abs(dNpv) < 1e-6) break;
    r -= Math.min(0.15, Math.max(-0.15, npv / dNpv));
    if (r < -0.45) r = -0.45;
    if (r > 0.65) r = 0.65;
  }
  return (Math.pow(1 + r, 12) - 1) * 100;
}

/**
 * 10,000-run stochastic Monte Carlo engine calibrated directly against the
 * deterministic cashflow & RLV solver (<450ms execution budget).
 */
export function runMonteCarloSimulation(inputs: FeasibilityInputs): MonteCarloResult {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const iterations = Math.min(10000, Math.max(250, Math.round(inputs.monteCarlo.iterations)));
  const costVol = Math.max(0, inputs.monteCarlo.constructionCostVolPct) / 100;
  const priceVol = Math.max(0, inputs.monteCarlo.salePriceVolPct) / 100;
  const rateVolPct = Math.max(0, inputs.monteCarlo.interestRateVolBps) / 100;
  const capVolPct = Math.max(0, inputs.monteCarlo.capRateVolBps) / 100;
  const delayVol = Math.max(0, inputs.monteCarlo.salesDelayVolMonths);

  const baseCf = runCashflowModel(inputs);
  const baseRlv = solveResidualLandValue(inputs, { maxIterations: 28, tolerancePct: 0.02 });
  const tornado = buildTornadoSensitivity(inputs);

  // Calibrate marginal TDC sensitivity per $1 land around RLV
  const probeDelta = 250_000;
  const baseAtRlv = runCashflowModel({ ...inputs, landPriceAud: baseRlv.rlvAud });
  const probeAtRlv = runCashflowModel({
    ...inputs,
    landPriceAud: baseRlv.rlvAud + probeDelta,
  });
  const dTdcPerLand = Math.max(
    1.0,
    (probeAtRlv.totalDevelopmentCostAud - baseAtRlv.totalDevelopmentCostAud) / probeDelta,
  );
  const targetM = Math.max(0, inputs.targetMarginPct) / 100;

  const h = baseCf.horizonMonths;
  const maxSimLen = Math.min(96, h + Math.ceil(delayVol) + 2);
  const baseBuildOutflow = new Float64Array(h);
  const baseFixedOutflow = new Float64Array(h);
  const baseNetSalesInflow = new Float64Array(h);
  const itcFactor =
    inputs.gstScheme !== 'gst-free' &&
    !(inputs.exitMode === 'btr' && inputs.assetClass !== 'commercial-industrial')
      ? 10 / 11
      : 1;

  for (let m = 0; m < h; m++) {
    const r = baseCf.monthly[m];
    baseBuildOutflow[m] = (r.constructionAud + r.earthworksAud + r.environmentAud + r.softCostsAud) * itcFactor;
    baseFixedOutflow[m] = r.landAud + r.stampDutyAud + r.statutoryAud + r.holdingAud + r.sellingAud * itcFactor;
    baseNetSalesInflow[m] = r.grossSalesAud - r.outputGstAud + r.btrNetOperatingIncomeAud;
  }

  const cs = inputs.capitalStack;
  const baseSeniorMonthly = Math.max(0, cs.seniorInterestRatePct) / 100 / 12;
  const baseCapRate = Math.max(0.015, inputs.btr.stabilisedCapRatePct / 100);
  const seedIrrMonthly =
    baseCf.equityIrrPct !== null && baseCf.equityIrrPct > -80
      ? Math.pow(1 + baseCf.equityIrrPct / 100, 1 / 12) - 1
      : 0.015;

  const rlvSamples = new Float64Array(iterations);
  const marginSamples = new Float64Array(iterations);
  const irrSamples = new Float64Array(iterations);
  const eqCfScratch = new Float64Array(maxSimLen);

  const rand = createMulberry32(inputs.monteCarlo.seed || 202604);
  let meetTargetCount = 0;
  let posProfitCount = 0;
  let covenantBreachCount = 0;

  const maxLtcAllowed = inputs.lenderMandate.maxLtcPct;
  const maxLvrAllowed = inputs.lenderMandate.maxLvrPct;
  const minMarginCredit = inputs.lenderMandate.profileId === 'big4' ? 15 : 10;

  for (let it = 0; it < iterations; it++) {
    const costMult = sampleTriangular(rand(), 1 - costVol * 0.65, 1, 1 + costVol * 1.25);
    const priceMult = sampleTriangular(rand(), 1 - priceVol * 1.15, 1, 1 + priceVol * 0.85);
    const rateDeltaPct = sampleTriangular(rand(), -rateVolPct * 0.6, 0, rateVolPct * 1.3);
    const delayShift = Math.round(sampleTriangular(rand(), -delayVol * 0.4, 0, delayVol * 1.3));
    const capRateDelta =
      inputs.exitMode === 'btr'
        ? sampleTriangular(rand(), -capVolPct * 0.6, 0, capVolPct * 1.25) / 100
        : 0;
    const capMult =
      inputs.exitMode === 'btr'
        ? baseCapRate / Math.max(0.015, baseCapRate + capRateDelta)
        : 1;
    const revMult = priceMult * capMult;

    const simLen = Math.min(maxSimLen, Math.max(h, h + Math.max(0, delayShift)));
    eqCfScratch.fill(0, 0, simLen);

    const monthlyRate = Math.max(0, baseSeniorMonthly + rateDeltaPct / 100 / 12);
    const simSeniorCap = baseCf.seniorFacilityLimitAud * (0.65 + 0.35 * costMult);
    let remEq = Math.max(0, baseCf.peakEquityAud * costMult * 0.9);
    let debtBal = 0;
    let peakDebt = 0;
    let totalCost = 0;
    let totalRev = 0;
    let totalInt = 0;

    for (let m = 0; m < simLen; m++) {
      const buildOut = m < h ? baseBuildOutflow[m] * costMult : 0;
      const fixedOut =
        m < h
          ? baseFixedOutflow[m]
          : delayShift > 0
            ? baseCf.landTax.monthlyLandTaxAud + inputs.ratesAndHoldingMonthlyAud
            : 0;
      const revIdx = m - delayShift;
      const revIn = revIdx >= 0 && revIdx < h ? baseNetSalesInflow[revIdx] * revMult : 0;

      totalCost += buildOut + fixedOut;
      totalRev += revIn;

      const interest = debtBal * monthlyRate;
      totalInt += interest;
      let eqC = 0;
      let eqD = 0;

      if (cs.interestCapitalised) {
        const room = Math.max(0, simSeniorCap - debtBal);
        const cap = Math.min(interest, room);
        debtBal += cap;
        eqC += interest - cap;
      } else {
        eqC += interest;
      }

      const opCf = revIn - (buildOut + fixedOut);
      if (opCf < 0) {
        let deficit = -opCf;
        if (remEq > 0) {
          const used = Math.min(deficit, remEq);
          eqC += used;
          remEq -= used;
          deficit -= used;
        }
        if (deficit > 0 && cs.seniorDebtEnabled) {
          const room = Math.max(0, simSeniorCap - debtBal);
          const draw = Math.min(deficit, room);
          debtBal += draw;
          deficit -= draw;
        }
        if (deficit > 0) eqC += deficit;
      } else if (opCf > 0) {
        let surplus = opCf;
        if (debtBal > 0) {
          const rep = Math.min(surplus, debtBal);
          debtBal -= rep;
          surplus -= rep;
        }
        if (surplus > 0) eqD += surplus;
      }

      if (m === simLen - 1 && debtBal > 1) {
        eqC += debtBal;
        debtBal = 0;
      }
      if (debtBal > peakDebt) peakDebt = debtBal;
      eqCfScratch[m] = eqD - eqC;
    }

    const simTdc = totalCost + totalInt;
    const simProfit = totalRev - simTdc;
    const simMarginPct = simTdc > 0 ? (simProfit / simTdc) * 100 : -100;
    const simLtcPct = simTdc > 0 ? (peakDebt / simTdc) * 100 : 0;
    const simLvrPct = totalRev > 0 ? (peakDebt / totalRev) * 100 : 100;

    // Approximate RLV shift around calibrated base RLV
    const requiredTdcAtTarget = totalRev / (1 + targetM);
    const tdcDelta = requiredTdcAtTarget - simTdc;
    const simRlv = Math.max(0, inputs.landPriceAud + tdcDelta / dTdcPerLand);

    rlvSamples[it] = simRlv;
    marginSamples[it] = simMarginPct;
    irrSamples[it] = fastAnnualisedIrr(eqCfScratch, simLen, seedIrrMonthly);

    if (simProfit > 0) posProfitCount++;
    if (simMarginPct >= inputs.targetMarginPct) meetTargetCount++;
    if (
      simLtcPct > maxLtcAllowed ||
      simLvrPct > maxLvrAllowed ||
      simMarginPct < minMarginCredit
    ) {
      covenantBreachCount++;
    }
  }

  const elapsedMs = Math.round(
    (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0,
  );

  const probPositiveProfitPct = (posProfitCount / iterations) * 100;

  return {
    iterations,
    elapsedMs,
    rlv: computePercentileStats(rlvSamples),
    devMarginPct: computePercentileStats(marginSamples),
    equityIrrPct: computePercentileStats(irrSamples),
    probMeetsTargetMarginPct: (meetTargetCount / iterations) * 100,
    probPositiveProfitPct,
    probLossPct: 100 - probPositiveProfitPct,
    probCovenantBreachPct: (covenantBreachCount / iterations) * 100,
    rlvHistogram: buildHistogram(rlvSamples, 20),
    tornado,
  };
}
