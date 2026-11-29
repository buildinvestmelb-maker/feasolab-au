import { runCashflowModel } from './cashflowEngine';
import { runLenderCreditAudit } from './lenderRadar';
import type {
  CashflowResult,
  DealRescueOption,
  FeasibilityInputs,
  HiddenCostAlert,
  HoldingCostClock,
} from './types';

/**
 * Quantifies exact monthly and daily burn of approval, VCAT/LEC, or title delays.
 */
export function calculateHoldingCostClock(
  inputs: FeasibilityInputs,
  result: CashflowResult,
): HoldingCostClock {
  const avgDebtRateMonthly =
    Math.max(0, inputs.capitalStack.seniorInterestRatePct) / 100 / 12;
  // Assume land + early soft cost debt exposure (or 55% of land) during approval/delay window
  const landExposure = inputs.putCallOptionEnabled
    ? Math.max(0, inputs.optionFeeAud)
    : Math.max(0, inputs.landPriceAud) * 0.65;
  const monthlyInterestBurnAud = landExposure * avgDebtRateMonthly;
  const monthlyLandTaxAud = inputs.putCallOptionEnabled ? 0 : result.landTax.monthlyLandTaxAud;
  const monthlyRatesAud = inputs.putCallOptionEnabled
    ? 0
    : Math.max(0, inputs.ratesAndHoldingMonthlyAud);
  // 4.5% p.a. Australian construction escalation drift per month of delay
  const monthlyEscalationDriftAud =
    (result.costBreakdown.buildingAndCivilConstructionGrossAud * 0.045) / 12;

  const totalMonthlyBurnAud =
    monthlyInterestBurnAud +
    monthlyLandTaxAud +
    monthlyRatesAud +
    monthlyEscalationDriftAud;

  return {
    monthlyInterestBurnAud,
    monthlyLandTaxAud,
    monthlyRatesAud,
    monthlyEscalationDriftAud,
    totalMonthlyBurnAud,
    dailyBurnAud: totalMonthlyBurnAud / 30.4375,
    sixMonthDelayProfitHitAud: totalMonthlyBurnAud * 6,
  };
}

/**
 * Detects hidden commercial traps that legacy spreadsheet feasibility tools miss:
 * 1. Basement vs. Podium parking excavation cost-cliff
 * 2. Margin Scheme vs. Full GST dollar leakage / Residential BTR non-recoverable GST drag
 * 3. Weak NSA / GFA efficiency drag
 * 4. Upfront land settlement cash drag (unstructured vs Put & Call)
 */
export function detectHiddenCostAlerts(
  inputs: FeasibilityInputs,
  result: CashflowResult,
  clock: HoldingCostClock,
): HiddenCostAlert[] {
  const alerts: HiddenCostAlert[] = [];

  // 1. Basement Parking Cost-Cliff Detector
  const hasBasement = inputs.stages.some((s) => s.basementParking && s.carBays > 0);
  if (hasBasement && inputs.grossAreaSqm > 0) {
    // ~36 m² gross basement plate required per bay (ramps, aisles, columns, services) at 75% site coverage
    const usablePlateSqm = Math.max(300, inputs.grossAreaSqm * 0.72);
    const baysPerLevel = Math.max(10, Math.floor(usablePlateSqm / 36));
    const impliedLevels = Math.ceil(result.totalCarBays / baysPerLevel);
    const overflowBays = result.totalCarBays - (impliedLevels - 1) * baysPerLevel;

    if (impliedLevels >= 2 && overflowBays <= Math.max(8, Math.round(baysPerLevel * 0.35))) {
      const cliffCostAud = overflowBays * 68_000 + 380_000;
      alerts.push({
        id: 'basement-cliff',
        severity: 'breach',
        title: `Basement Level ${impliedLevels} Cost-Cliff`,
        metric: `${overflowBays} overflow bays`,
        impactAud: -cliffCostAud,
        detail: `${result.totalCarBays} bays push excavation into Basement Level ${impliedLevels} (~${baysPerLevel} bays/plate). Trimming ${overflowBays} bays or shifting to podium avoids ~$${Math.round(cliffCostAud / 1000).toLocaleString('en-AU')}k in shoring/dewatering.`,
      });
    } else if (impliedLevels >= 2) {
      alerts.push({
        id: 'basement-depth',
        severity: 'warn',
        title: `${impliedLevels}-Level Basement Exposure`,
        metric: `${result.totalCarBays} bays`,
        impactAud: -(result.costBreakdown.carBaysGrossAud * 0.18),
        detail: `Deep excavation carries groundwater & shoring risk (${Math.round((result.costBreakdown.carBaysGrossAud / Math.max(1, result.totalDevelopmentCostAud)) * 100)}% of TDC in parking).`,
      });
    }
  }

  // 2. GST Margin Scheme vs Full GST Leakage OR Residential BTR ITC Disallowance
  if (result.gst.isResidentialBtrTrap && result.gst.nonRecoverableGstDragAud > 0) {
    alerts.push({
      id: 'btr-gst-trap',
      severity: 'warn',
      title: 'Residential BTR Non-Recoverable GST Drag',
      metric: `-$${(result.gst.nonRecoverableGstDragAud / 1e6).toFixed(2)}M ITC lost`,
      impactAud: -result.gst.nonRecoverableGstDragAud,
      detail:
        'Residential Build-to-Rent is an input-taxed supply under ATO rules; 1/11th construction GST cannot be claimed as ITCs and increases TDC directly.',
    });
  } else if (
    inputs.exitMode === 'bts' &&
    inputs.gstScheme === 'full-gst' &&
    result.gst.marginVsFullDeltaAud > 25_000
  ) {
    alerts.push({
      id: 'gst-margin-leak',
      severity: 'warn',
      title: 'Full GST Leakage vs Margin Scheme',
      metric: `+$${Math.round(result.gst.marginVsFullDeltaAud / 1000).toLocaleString('en-AU')}k recoverable`,
      impactAud: result.gst.marginVsFullDeltaAud,
      detail:
        'If vendor acquisition qualifies under ATO Div 75 Margin Scheme, switching from Full GST saves output GST on the land cost base immediately.',
    });
  }

  // 3. NSA / GFA Efficiency Ratio Alert
  if (
    inputs.assetClass !== 'subdivision' &&
    result.totalGfaSqm > 0 &&
    result.efficiencyRatioPct < 78
  ) {
    const targetNsa = result.totalGfaSqm * 0.82;
    const lostNsa = Math.max(0, targetNsa - result.totalNsaSqm);
    const lostGrv = lostNsa * result.revenuePerSqmNsaAud;
    alerts.push({
      id: 'efficiency-drag',
      severity: 'warn',
      title: 'Low NSA / GFA Floorplate Efficiency',
      metric: `${result.efficiencyRatioPct.toFixed(1)}% eff.`,
      impactAud: -lostGrv,
      detail: `Core/corridor waste leaves ${Math.round(lostNsa)} m² unsaleable vs 82% benchmark (~$${(lostGrv / 1e6).toFixed(2)}M unrealised revenue).`,
    });
  }

  // 4. Approval / Holding Delay Clock Alert
  if (clock.totalMonthlyBurnAud > 15_000) {
    alerts.push({
      id: 'holding-burn',
      severity: clock.totalMonthlyBurnAud > 80_000 ? 'warn' : 'info',
      title: 'Holding & Escalation Burn Rate',
      metric: `$${Math.round(clock.dailyBurnAud).toLocaleString('en-AU')}/day`,
      impactAud: -clock.sixMonthDelayProfitHitAud,
      detail: `Every month of DA/VCAT/title delay burns $${Math.round(clock.totalMonthlyBurnAud).toLocaleString('en-AU')} (carry + land tax + 4.5% p.a. build escalation).`,
    });
  }

  return alerts;
}

/**
 * Deterministic Deal Rescue Optimizer:
 * Simulates real commercial restructures and ranks them by impact on Peak Equity & Equity IRR.
 */
export function generateDealRescueOptions(
  inputs: FeasibilityInputs,
  baseResult: CashflowResult,
): DealRescueOption[] {
  const options: DealRescueOption[] = [];

  const evaluateOption = (
    id: string,
    title: string,
    leverTag: string,
    summary: string,
    candidate: FeasibilityInputs,
  ) => {
    const res = runCashflowModel(candidate);
    const audit = runLenderCreditAudit(candidate, res);
    const deltaMarginPct = res.devMarginPct - baseResult.devMarginPct;
    const deltaPeakEquityAud = res.peakEquityAud - baseResult.peakEquityAud;
    const deltaEquityIrrPct =
      res.equityIrrPct !== null && baseResult.equityIrrPct !== null
        ? res.equityIrrPct - baseResult.equityIrrPct
        : null;

    options.push({
      id,
      title,
      leverTag,
      summary,
      newMarginPct: res.devMarginPct,
      deltaMarginPct,
      newEquityIrrPct: res.equityIrrPct,
      deltaEquityIrrPct,
      newPeakEquityAud: res.peakEquityAud,
      deltaPeakEquityAud,
      newVerdict: audit.verdict,
      restructuredInputs: candidate,
    });
  };

  // Lever 1: Put & Call Option + Deferred Land Settlement to Construction Start
  const earliestStart = Math.max(
    6,
    inputs.stages.reduce((m, s) => Math.min(m, s.startMonth), 12),
  );
  if (!inputs.putCallOptionEnabled || inputs.landSettlementMonth < earliestStart) {
    const deferredInputs: FeasibilityInputs = {
      ...inputs,
      putCallOptionEnabled: true,
      optionFeeAud: Math.round(inputs.landPriceAud * 0.05),
      landSettlementMonth: Math.min(18, Math.max(earliestStart, inputs.landSettlementMonth + 6)),
      notes: `${inputs.notes ? `${inputs.notes} | ` : ''}Restructured: Put & Call option (5% fee), settlement deferred to M${Math.min(18, Math.max(earliestStart, inputs.landSettlementMonth + 6))}.`,
    };
    evaluateOption(
      'rescue-put-call',
      'Put & Call (Deferred)',
      'Land Terms',
      `Shift land settlement to M${deferredInputs.landSettlementMonth} via 5% credited option fee, cutting pre-build carry and land tax.`,
      deferredInputs,
    );
  }

  // Lever 2: 2-Stage Capital Recycling Split (when single stage with >= 8 units/lots)
  if (inputs.stages.length === 1 && inputs.stages[0].lotsOrUnits >= 8 && inputs.exitMode === 'bts') {
    const s = inputs.stages[0];
    const halfUnits = Math.floor(s.lotsOrUnits / 2);
    const remUnits = s.lotsOrUnits - halfUnits;
    const ratio1 = halfUnits / s.lotsOrUnits;
    const ratio2 = 1 - ratio1;
    const stage1Build = Math.max(6, Math.round(s.constructionMonths * 0.72));
    const stage2Start = s.startMonth + Math.max(5, Math.round(stage1Build * 0.75));
    const stage1SalesLen = Math.max(2, Math.round(s.salesMonths * 0.6));

    const stagedInputs: FeasibilityInputs = {
      ...inputs,
      horizonMonths: Math.min(84, Math.max(inputs.horizonMonths, stage2Start + stage1Build + 10)),
      stages: [
        {
          ...s,
          id: `${s.id}-st1`,
          name: 'Stage 1 (Capital Seed)',
          lotsOrUnits: halfUnits,
          gfaSqm: Math.round(s.gfaSqm * ratio1),
          nsaSqm: Math.round(s.nsaSqm * ratio1),
          carBays: Math.round(s.carBays * ratio1),
          roadLengthM: Math.round(s.roadLengthM * ratio1),
          constructionMonths: stage1Build,
          salesMonths: stage1SalesLen,
          settlementLagMonths: Math.max(stage1Build - 2, 4),
        },
        {
          ...s,
          id: `${s.id}-st2`,
          name: 'Stage 2 (Recycled Equity)',
          startMonth: stage2Start,
          constructionMonths: stage1Build,
          salesStartMonth: stage2Start - 1,
          salesMonths: stage1SalesLen,
          settlementLagMonths: Math.max(stage1Build - 2, 4),
          lotsOrUnits: remUnits,
          gfaSqm: Math.round(s.gfaSqm * ratio2),
          nsaSqm: Math.round(s.nsaSqm * ratio2),
          carBays: Math.round(s.carBays * ratio2),
          roadLengthM: Math.round(s.roadLengthM * ratio2),
        },
      ],
    };

    evaluateOption(
      'rescue-2stage',
      '2-Stage Capital Recycling Split',
      'Staging',
      'Split delivery into 2 overlapping stages so Stage 1 settlements recycle equity into Stage 2, lowering Peak Equity.',
      stagedInputs,
    );
  }

  // Lever 3: Capital Stack Rebalance (Non-Bank + Mezzanine + Pre-Sale Alignment)
  const stackInputs: FeasibilityInputs = {
    ...inputs,
    preSaleCoverageInputPct: Math.max(inputs.preSaleCoverageInputPct, 75),
    capitalStack: {
      ...inputs.capitalStack,
      seniorDebtEnabled: true,
      seniorLimitType: 'LTC',
      seniorMaxPct: 65,
      seniorMaxLvrPct: 60,
      mezzanineEnabled: true,
      mezzanineMaxPct: 10,
      mezzanineInterestRatePct: 14.5,
    },
    lenderMandate: {
      ...inputs.lenderMandate,
      profileId: 'non-bank',
      name: 'Non-Bank / Private Credit',
      maxLtcPct: 75,
      maxLvrPct: 68,
      minPreSaleCoverPct: 50,
      minEquityPctOfTdc: 15,
    },
  };
  evaluateOption(
    'rescue-capital-stack',
    'Senior + 10% Mezzanine Stack Rebalance',
    'Capital Stack',
    'Cap senior at 65% LTC / 60% LVR, layer 10% mezzanine tranche, and align credit policy to Private Credit mandate.',
    stackInputs,
  );

  // Lever 4: Exit Mode Pivot (BTS <-> BTR Hold) or Margin Scheme Optimisation
  if (inputs.exitMode === 'bts' && inputs.gstScheme === 'full-gst') {
    const gstInputs: FeasibilityInputs = {
      ...inputs,
      gstScheme: 'margin-scheme',
    };
    evaluateOption(
      'rescue-margin-scheme',
      'Switch to ATO GST Margin Scheme',
      'Tax',
      'Elect Div 75 Margin Scheme on eligible land acquisition to cut output GST on the land cost base.',
      gstInputs,
    );
  } else {
    const pivotMode = inputs.exitMode === 'bts' ? 'btr' : 'bts';
    const pivotInputs: FeasibilityInputs = {
      ...inputs,
      exitMode: pivotMode,
    };
    evaluateOption(
      'rescue-exit-pivot',
      pivotMode === 'btr' ? 'Pivot Exit to Build-to-Rent (Hold)' : 'Pivot Exit to Build-to-Sell',
      'Exit Pivot',
      pivotMode === 'btr'
        ? 'Convert project to institutional Build-to-Rent hold with stabilised NOI valuation and takeout refinance.'
        : 'Convert project to Build-to-Sell presale exit with recoverable construction ITCs.',
      pivotInputs,
    );
  }

  // Rank by composite score: bankability improvement, peak equity reduction, and IRR/Margin lift
  return options.sort((a, b) => {
    const score = (o: DealRescueOption) =>
      (o.newVerdict === 'bankable' ? 100 : o.newVerdict === 'conditional' ? 40 : 0) +
      (o.deltaEquityIrrPct ?? 0) * 3 +
      o.deltaMarginPct * 4 -
      o.deltaPeakEquityAud / 250_000;
    return score(b) - score(a);
  });
}
