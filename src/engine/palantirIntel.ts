import { runCashflowModel } from './cashflowEngine';
import {
  calculateHoldingCostClock,
  detectHiddenCostAlerts,
  generateDealRescueOptions,
} from './dealRescue';
import { LENDER_MANDATE_PRESETS, runLenderCreditAudit } from './lenderRadar';
import { generateMixArbitrageProposals } from './mixOptimizer';
import { runQsRealityAudit } from './qsBenchmarks';
import { computeBreakEvenThresholds } from './sensitivity';
import { solveResidualLandValue } from './solvers';
import type {
  BreakEvenThresholds,
  CashflowResult,
  FeasibilityInputs,
  HiddenCostAlert,
  HoldingCostClock,
  LenderAuditResult,
  QsRealityAudit,
  RlvResult,
} from './types';

export interface ConvictionDimension {
  id: string;
  label: string;
  score: number; // 0..100
  weightPct: number;
  note: string;
}

export interface DealConvictionScore {
  overall: number; // 0..100
  grade: 'AAA' | 'AA' | 'A' | 'BBB' | 'BB' | 'B' | 'CCC';
  stance: 'COMMIT' | 'RESTRUCTURE' | 'PASS / RE-BID';
  dimensions: ConvictionDimension[];
}

export interface CausalAttributionStep {
  id: string;
  label: string;
  impactAud: number;
  category: 'anchor' | 'drag' | 'uplift' | 'result';
  detail: string;
}

export interface KillChainThreat {
  id: string;
  rank: number;
  severity: 'breach' | 'warn';
  title: string;
  exposureAud: number;
  metricTag: string;
  detail: string;
  fixLabel?: string;
  fixedInputs?: FeasibilityInputs;
}

export interface CompoundBlueprintStep {
  step: number;
  lever: string;
  marginPct: number;
  equityIrrPct: number | null;
  peakEquityAud: number;
  rlvAud: number;
  verdict: 'bankable' | 'conditional' | 'breach';
}

export interface CompoundDealBlueprint {
  title: string;
  appliedLevers: string[];
  baseMarginPct: number;
  finalMarginPct: number;
  baseIrrPct: number | null;
  finalIrrPct: number | null;
  basePeakEquityAud: number;
  finalPeakEquityAud: number;
  baseRlvAud: number;
  finalRlvAud: number;
  baseVerdict: 'bankable' | 'conditional' | 'breach';
  finalVerdict: 'bankable' | 'conditional' | 'breach';
  steps: CompoundBlueprintStep[];
  optimizedInputs: FeasibilityInputs;
}

export interface PalantirIntelligenceReport {
  conviction: DealConvictionScore;
  attribution: CausalAttributionStep[];
  killChain: KillChainThreat[];
  compoundBlueprint: CompoundDealBlueprint;
  icMemoLines: string[];
}

function clamp(v: number, min = 0, max = 100): number {
  return Math.round(Math.min(max, Math.max(min, v)));
}

function fmtAud(v: number): string {
  const s = v < 0 ? '-' : '';
  const abs = Math.abs(v);
  if (abs >= 1_000_000) return `${s}$${(abs / 1_000_000).toFixed(2)}M`;
  return `${s}$${Math.round(abs / 1000).toLocaleString('en-AU')}k`;
}

/**
 * Deterministic 0-100 Institutional Conviction Score across 5 underwriting pillars.
 */
export function computeDealConvictionScore(
  inputs: FeasibilityInputs,
  cf: CashflowResult,
  audit: LenderAuditResult,
  qsAudit: QsRealityAudit,
  breakEven: BreakEvenThresholds,
): DealConvictionScore {
  // 1. Return Quality (30%)
  const targetM = Math.max(10, inputs.targetMarginPct);
  const marginRatio = cf.devMarginPct / targetM;
  const irrScore =
    cf.equityIrrPct !== null
      ? clamp((cf.equityIrrPct / Math.max(12, inputs.targetIrrPct)) * 88)
      : clamp(marginRatio * 75);
  const returnScore = clamp(marginRatio * 55 + irrScore * 0.45);

  // 2. Credit Bankability (25%)
  const bankScore = clamp(
    (audit.passCount / Math.max(1, audit.checks.length)) * 100 - audit.breachCount * 16,
  );

  // 3. QS Cost Realism (20%)
  const qsBreaches = qsAudit.checks.filter((c) => c.status === 'breach').length;
  const qsWarns = qsAudit.checks.filter((c) => c.status === 'warn').length;
  const qsScore = clamp(100 - qsBreaches * 34 - qsWarns * 12);

  // 4. Downside Resilience (15%)
  const costTol = breakEven.maxCostOverrunPct ?? 40;
  const saleTol = breakEven.maxSalesDropPct ?? 30;
  const resilienceScore = clamp(Math.min(100, costTol * 3.2) * 0.5 + Math.min(100, saleTol * 4.5) * 0.5);

  // 5. Structuring Optionality (10%)
  let structScore = 55;
  if (inputs.putCallOptionEnabled) structScore += 18;
  if (inputs.stages.length >= 2) structScore += 15;
  if (inputs.gstScheme === 'margin-scheme' && inputs.exitMode === 'bts') structScore += 12;
  structScore = clamp(structScore);

  const overall = clamp(
    returnScore * 0.3 +
      bankScore * 0.25 +
      qsScore * 0.2 +
      resilienceScore * 0.15 +
      structScore * 0.1,
  );

  const grade: DealConvictionScore['grade'] =
    overall >= 88
      ? 'AAA'
      : overall >= 78
        ? 'AA'
        : overall >= 68
          ? 'A'
          : overall >= 58
            ? 'BBB'
            : overall >= 46
              ? 'BB'
              : overall >= 34
                ? 'B'
                : 'CCC';

  const stance: DealConvictionScore['stance'] =
    overall >= 74 && audit.breachCount === 0 && qsBreaches === 0
      ? 'COMMIT'
      : overall >= 48
        ? 'RESTRUCTURE'
        : 'PASS / RE-BID';

  return {
    overall,
    grade,
    stance,
    dimensions: [
      {
        id: 'return',
        label: 'Return Quality',
        score: returnScore,
        weightPct: 30,
        note: `${cf.devMarginPct.toFixed(1)}% margin · ${cf.equityIrrPct !== null ? `${cf.equityIrrPct.toFixed(1)}% IRR` : 'N/A'}`,
      },
      {
        id: 'credit',
        label: 'Lender Bankability',
        score: bankScore,
        weightPct: 25,
        note: `${audit.passCount}/${audit.checks.length} pass (${audit.breachCount} breach)`,
      },
      {
        id: 'qs',
        label: 'QS Cost Realism',
        score: qsScore,
        weightPct: 20,
        note: `${qsAudit.overallStatus.toUpperCase()} vs ${inputs.state} bands`,
      },
      {
        id: 'resilience',
        label: 'Downside Buffer',
        score: resilienceScore,
        weightPct: 15,
        note: `Cost +${breakEven.maxCostOverrunPct ?? '>40'}% / Sales -${breakEven.maxSalesDropPct ?? '>30'}%`,
      },
      {
        id: 'structuring',
        label: 'Structuring Edge',
        score: structScore,
        weightPct: 10,
        note: `${inputs.putCallOptionEnabled ? 'Put & Call' : 'Standard'} · ${inputs.stages.length} stage(s)`,
      },
    ],
  };
}

/**
 * Causal Dollar Attribution Bridge decomposing the exact gap between Vendor Ask and Solved RLV.
 */
export function computeRlvAttributionBridge(
  inputs: FeasibilityInputs,
  cf: CashflowResult,
  rlv: RlvResult,
  alerts: HiddenCostAlert[],
): CausalAttributionStep[] {
  const cb = cf.costBreakdown;
  const basementAlert = alerts.find((a) => a.id === 'basement-cliff');
  const gstDrag =
    cf.gst.isResidentialBtrTrap
      ? -cf.gst.nonRecoverableGstDragAud
      : inputs.gstScheme === 'full-gst'
        ? -cf.gst.marginVsFullDeltaAud
        : 0;

  return [
    {
      id: 'attr-grv',
      label: 'Net Realisation (ex-GST)',
      impactAud: cf.netRealisationAud,
      category: 'anchor',
      detail: `${cf.totalLotsOrUnits} yield · ${cf.totalNsaSqm.toLocaleString('en-AU')} m² NSA`,
    },
    {
      id: 'attr-build',
      label: 'Hard Build, Civil & Soft Costs',
      impactAud: -(
        cb.buildingAndCivilConstructionGrossAud +
        cb.carBaysGrossAud +
        cb.roadsGrossAud +
        cb.totalEarthworksGrossAud +
        cb.professionalFeesGrossAud +
        cb.projectManagementGrossAud +
        cb.contingencyGrossAud -
        cb.inputTaxCreditsAud
      ),
      category: 'drag',
      detail: basementAlert
        ? `Includes ~$${Math.round(Math.abs(basementAlert.impactAud) / 1000).toLocaleString('en-AU')}k Basement Level cliff`
        : `$${Math.round(cf.costPerSqmGfaAud).toLocaleString('en-AU')}/m² GFA all-in`,
    },
    {
      id: 'attr-stat',
      label: `${inputs.state} Duty, Levies & Holding`,
      impactAud: -(
        cb.stampDutyAud +
        cb.infrastructureLeviesAud +
        cb.daApprovalFeesAud +
        cb.landTaxHoldingAud +
        cb.ratesHoldingAud
      ),
      category: 'drag',
      detail: `${cf.stampDuty.effectiveRatePct.toFixed(2)}% eff. duty + ${cf.infrastructureLevy.levyLabel}`,
    },
    {
      id: 'attr-fin',
      label: 'Debt Interest & Finance Carry',
      impactAud: -cb.totalFinanceCostsAud,
      category: 'drag',
      detail: `Peak debt ${fmtAud(cf.peakDebtAud)} (${cf.peakLtcPct.toFixed(0)}% LTC)`,
    },
    ...(gstDrag < -10_000
      ? [
          {
            id: 'attr-gst',
            label: cf.gst.isResidentialBtrTrap ? 'Residential BTR Non-Recov. GST' : 'Full GST vs Margin Leakage',
            impactAud: gstDrag,
            category: 'drag' as const,
            detail: cf.gst.formulaDescription,
          },
        ]
      : []),
    {
      id: 'attr-rlv',
      label: `Solved Max Land Bid (${rlv.targetValuePct}% Target)`,
      impactAud: rlv.rlvAud,
      category: 'result',
      detail: `Gap vs Ask (${fmtAud(inputs.landPriceAud)}): ${rlv.deltaVsCurrentLandAud >= 0 ? '+' : ''}${fmtAud(rlv.deltaVsCurrentLandAud)}`,
    },
  ];
}

/**
 * Palantir-grade Multi-Lever Compound Strategy Synthesizer.
 * Chains compatible physical, tax, land-term, and capital-stack levers in sequence
 * to compute the Global Optimal Bankable Deal Blueprint automatically.
 */
export function synthesizeCompoundDealBlueprint(
  inputs: FeasibilityInputs,
  baseCf: CashflowResult,
  baseRlv: RlvResult,
  baseAudit: LenderAuditResult,
): CompoundDealBlueprint {
  const steps: CompoundBlueprintStep[] = [
    {
      step: 0,
      lever: 'Current Base Case',
      marginPct: baseCf.devMarginPct,
      equityIrrPct: baseCf.equityIrrPct,
      peakEquityAud: baseCf.peakEquityAud,
      rlvAud: baseRlv.rlvAud,
      verdict: baseAudit.verdict,
    },
  ];

  let cur: FeasibilityInputs = JSON.parse(JSON.stringify(inputs)) as FeasibilityInputs;
  let curCf = baseCf;
  let curRlv = baseRlv;
  const appliedLevers: string[] = [];

  const tryStep = (label: string, candidate: FeasibilityInputs, requireImprovement = true) => {
    const nextCf = runCashflowModel(candidate);
    const nextRlv = solveResidualLandValue(candidate, { maxIterations: 22, tolerancePct: 0.04 });
    const nextAudit = runLenderCreditAudit(candidate, nextCf);
    const betterRlv = nextRlv.rlvAud > curRlv.rlvAud + 50_000;
    const betterIrr = (nextCf.equityIrrPct ?? -100) > (curCf.equityIrrPct ?? -100) + 1.0;
    const curAudit = runLenderCreditAudit(cur, curCf);
    const betterVerdict =
      (nextAudit.verdict === 'bankable' && curAudit.verdict !== 'bankable') ||
      nextAudit.breachCount < curAudit.breachCount;

    if (!requireImprovement || betterRlv || betterIrr || betterVerdict) {
      cur = candidate;
      curCf = nextCf;
      curRlv = nextRlv;
      appliedLevers.push(label);
      steps.push({
        step: steps.length,
        lever: label,
        marginPct: nextCf.devMarginPct,
        equityIrrPct: nextCf.equityIrrPct,
        peakEquityAud: nextCf.peakEquityAud,
        rlvAud: nextRlv.rlvAud,
        verdict: nextAudit.verdict,
      });
    }
  };

  // Step 1: Physical Basement-Cliff / Best Product Mix Arbitrage
  const mixPlays = generateMixArbitrageProposals(cur);
  const bestMix = mixPlays.find((p) => p.deltaRlvAud > 150_000);
  if (bestMix) {
    tryStep(
      bestMix.id === 'mix-basement-cliff'
        ? `Eliminate Basement Level ${bestMix.basementLevelsBefore} (Mix)`
        : bestMix.title,
      bestMix.restructuredInputs,
    );
  }

  // Step 2: ATO GST Margin Scheme (when currently on Full GST in BTS)
  if (cur.exitMode === 'bts' && cur.gstScheme === 'full-gst' && cur.assetClass !== 'commercial-industrial') {
    tryStep('Elect ATO GST Margin Scheme', { ...cur, gstScheme: 'margin-scheme' });
  }

  // Step 3: Put & Call 12-Month Deferred Settlement (5% credited option fee)
  if (!cur.putCallOptionEnabled || cur.landSettlementMonth < 12) {
    tryStep('12-Month Put & Call Option (5% Credited)', {
      ...cur,
      putCallOptionEnabled: true,
      optionFeeAud: Math.round(cur.landPriceAud * 0.05),
      landSettlementMonth: Math.max(12, cur.landSettlementMonth),
    });
  }

  // Step 4: Re-price Land to Solved RLV if current ask still leaves deal below target margin
  if (curCf.devMarginPct < cur.targetMarginPct - 0.5 && curRlv.feasible && curRlv.rlvAud > 0) {
    const bidLand = curRlv.rlvAud;
    tryStep(`Re-Bid Land at RLV (${fmtAud(bidLand)})`, {
      ...cur,
      landPriceAud: bidLand,
      optionFeeAud: cur.putCallOptionEnabled ? Math.round(bidLand * 0.05) : 0,
      originalLandCostOverrideAud: null,
    });
  }

  // Step 5: Align Pre-Sale Cover & Credit Mandate if breaches remain
  const curAuditNow = runLenderCreditAudit(cur, curCf);
  if (curAuditNow.breachCount > 0) {
    const alignedCandidate: FeasibilityInputs = {
      ...cur,
      preSaleCoverageInputPct: Math.max(cur.preSaleCoverageInputPct, 80),
      contingencyPct: Math.max(cur.contingencyPct, 5.5),
      lenderMandate:
        curAuditNow.checks.some((c) => c.id === 'presale' && c.severity === 'breach')
          ? { ...LENDER_MANDATE_PRESETS['non-bank'] }
          : cur.lenderMandate,
    };
    tryStep('Credit Mandate & Pre-Sale Alignment', alignedCandidate);
  }

  const finalAudit = runLenderCreditAudit(cur, curCf);

  return {
    title:
      appliedLevers.length > 0
        ? `Compound Optimal Blueprint (${appliedLevers.length} Chained Levers)`
        : 'Current Structure Already Near Optimal Frontier',
    appliedLevers,
    baseMarginPct: baseCf.devMarginPct,
    finalMarginPct: curCf.devMarginPct,
    baseIrrPct: baseCf.equityIrrPct,
    finalIrrPct: curCf.equityIrrPct,
    basePeakEquityAud: baseCf.peakEquityAud,
    finalPeakEquityAud: curCf.peakEquityAud,
    baseRlvAud: baseRlv.rlvAud,
    finalRlvAud: curRlv.rlvAud,
    baseVerdict: baseAudit.verdict,
    finalVerdict: finalAudit.verdict,
    steps,
    optimizedInputs: cur,
  };
}

/**
 * Ranks top existential deal-killer vulnerabilities with exact dollar exposure and 1-click fixes.
 */
export function buildDealKillChain(
  inputs: FeasibilityInputs,
  cf: CashflowResult,
  rlv: RlvResult,
  audit: LenderAuditResult,
  qsAudit: QsRealityAudit,
  alerts: HiddenCostAlert[],
  clock: HoldingCostClock,
): KillChainThreat[] {
  const threats: KillChainThreat[] = [];

  // 1. Land Overpay vs RLV
  if (rlv.deltaVsCurrentLandAud < -100_000) {
    threats.push({
      id: 'kc-land-overpay',
      rank: 1,
      severity: 'breach',
      title: 'Land Asking Price Exceeds Feasible RLV',
      exposureAud: rlv.deltaVsCurrentLandAud,
      metricTag: `${fmtAud(rlv.deltaVsCurrentLandAud)} overpay`,
      detail: `Ask ${fmtAud(inputs.landPriceAud)} vs ${rlv.targetValuePct}% target RLV ${fmtAud(rlv.rlvAud)}. Paying ask compresses margin to ${cf.devMarginPct.toFixed(1)}%.`,
      fixLabel: `Re-Bid at ${fmtAud(rlv.rlvAud)}`,
      fixedInputs: {
        ...inputs,
        landPriceAud: Math.max(0, rlv.rlvAud),
        originalLandCostOverrideAud: null,
      },
    });
  }

  // 2. Basement Level Cost-Cliff
  const baseCliff = alerts.find((a) => a.id === 'basement-cliff');
  if (baseCliff) {
    const cliffMix = generateMixArbitrageProposals(inputs).find((m) => m.id === 'mix-basement-cliff');
    threats.push({
      id: 'kc-basement',
      rank: 2,
      severity: 'breach',
      title: baseCliff.title,
      exposureAud: baseCliff.impactAud,
      metricTag: baseCliff.metric,
      detail: baseCliff.detail,
      fixLabel: cliffMix ? `Eliminate Level (RLV +${fmtAud(cliffMix.deltaRlvAud)})` : undefined,
      fixedInputs: cliffMix?.restructuredInputs,
    });
  }

  // 3. QS Cost-Reality Breach
  for (const check of qsAudit.checks.filter((c) => c.status === 'breach')) {
    threats.push({
      id: `kc-${check.id}`,
      rank: 3,
      severity: 'breach',
      title: `QS Realism Risk: ${check.category}`,
      exposureAud: check.exposureAud,
      metricTag: `${check.measuredLabel} vs ${check.benchmarkLabel}`,
      detail: check.detail,
    });
  }

  // 4. Lender Covenant Breaches
  for (const cov of audit.checks.filter((c) => c.severity === 'breach').slice(0, 2)) {
    threats.push({
      id: `kc-cov-${cov.id}`,
      rank: 4,
      severity: 'breach',
      title: `Credit Breach: ${cov.label}`,
      exposureAud: -Math.round(cf.peakDebtAud * 0.1),
      metricTag: `${cov.measuredLabel} (limit ${cov.requiredLabel})`,
      detail: cov.detail,
    });
  }

  // 5. GST Leakage / BTR Trap
  const gstAlert = alerts.find((a) => a.id === 'gst-margin-leak' || a.id === 'btr-gst-trap');
  if (gstAlert) {
    threats.push({
      id: `kc-${gstAlert.id}`,
      rank: 5,
      severity: 'warn',
      title: gstAlert.title,
      exposureAud: gstAlert.id === 'gst-margin-leak' ? -gstAlert.impactAud : gstAlert.impactAud,
      metricTag: gstAlert.metric,
      detail: gstAlert.detail,
      fixLabel: gstAlert.id === 'gst-margin-leak' ? 'Elect Margin Scheme' : undefined,
      fixedInputs: gstAlert.id === 'gst-margin-leak' ? { ...inputs, gstScheme: 'margin-scheme' } : undefined,
    });
  }

  // 6. Unstructured Pre-Build Holding Burn
  if (!inputs.putCallOptionEnabled && clock.sixMonthDelayProfitHitAud > 250_000) {
    const pcRescue = generateDealRescueOptions(inputs, cf).find((r) => r.id === 'rescue-put-call');
    threats.push({
      id: 'kc-holding',
      rank: 6,
      severity: 'warn',
      title: 'Unhedged DA / Holding Burn Exposure',
      exposureAud: -clock.sixMonthDelayProfitHitAud,
      metricTag: `$${Math.round(clock.dailyBurnAud).toLocaleString('en-AU')}/day`,
      detail: `6-month authority slippage erodes ${fmtAud(clock.sixMonthDelayProfitHitAud)} while carrying land on balance sheet.`,
      fixLabel: pcRescue ? 'Shift to Put & Call' : undefined,
      fixedInputs: pcRescue?.restructuredInputs,
    });
  }

  return threats
    .sort((a, b) => {
      if (a.severity !== b.severity) return a.severity === 'breach' ? -1 : 1;
      return Math.abs(b.exposureAud) - Math.abs(a.exposureAud);
    })
    .slice(0, 5)
    .map((t, i) => ({ ...t, rank: i + 1 }));
}

export function generateIcMemoBrief(params: {
  inputs: FeasibilityInputs;
  cf: CashflowResult;
  rlv: RlvResult;
  audit: LenderAuditResult;
  qsAudit: QsRealityAudit;
  conviction: DealConvictionScore;
  killChain: KillChainThreat[];
  blueprint: CompoundDealBlueprint;
}): string[] {
  const { inputs, cf, rlv, audit, qsAudit, conviction, killChain, blueprint } = params;
  return [
    `VERDICT: ${conviction.stance} — Conviction ${conviction.overall}/100 (Grade ${conviction.grade}) | ${inputs.projectName} (${inputs.state} ${inputs.assetClass.toUpperCase()} ${inputs.exitMode.toUpperCase()}).`,
    `ECONOMICS: GRV ${fmtAud(cf.grossRealisationAud)} | TDC ${fmtAud(cf.totalDevelopmentCostAud)} | Profit ${fmtAud(cf.netProfitAud)} (${cf.devMarginPct.toFixed(1)}% on cost) | Equity IRR ${cf.equityIrrPct !== null ? `${cf.equityIrrPct.toFixed(1)}%` : 'N/A'} | Peak Equity ${fmtAud(cf.peakEquityAud)}.`,
    `VALUATION & QS: Max Land Bid RLV @ ${rlv.targetValuePct}% target is ${fmtAud(rlv.rlvAud)} (${rlv.deltaVsCurrentLandAud >= 0 ? '+' : ''}${fmtAud(rlv.deltaVsCurrentLandAud)} vs ask). QS Realism: ${qsAudit.overallStatus.toUpperCase()} (${inputs.state} band $${qsAudit.expectedBuildLowPerSqm}–$${qsAudit.expectedBuildHighPerSqm}/m²).`,
    `CREDIT & TOP RISK: ${audit.profileName} verdict ${audit.verdict.toUpperCase()} (${audit.breachCount} breach, Peak LTC ${cf.peakLtcPct.toFixed(1)}%). Primary threat: ${killChain[0] ? `${killChain[0].title} (${killChain[0].metricTag})` : 'No critical kill-chain breach detected'}.`,
    `COMPOUND PATH: Chaining ${blueprint.appliedLevers.length > 0 ? blueprint.appliedLevers.join(' + ') : 'current parameters'} moves Margin ${blueprint.baseMarginPct.toFixed(1)}% → ${blueprint.finalMarginPct.toFixed(1)}%, RLV ${fmtAud(blueprint.baseRlvAud)} → ${fmtAud(blueprint.finalRlvAud)}, Verdict → ${blueprint.finalVerdict.toUpperCase()}.`,
  ];
}

export function runPalantirIntelligence(
  inputs: FeasibilityInputs,
  cf?: CashflowResult,
  rlv?: RlvResult,
  audit?: LenderAuditResult,
  qsAudit?: QsRealityAudit,
  breakEven?: BreakEvenThresholds,
): PalantirIntelligenceReport {
  const resolvedCf = cf ?? runCashflowModel(inputs);
  const resolvedRlv = rlv ?? solveResidualLandValue(inputs, { maxIterations: 26, tolerancePct: 0.03 });
  const resolvedAudit = audit ?? runLenderCreditAudit(inputs, resolvedCf);
  const resolvedQs = qsAudit ?? runQsRealityAudit(inputs, resolvedCf);
  const resolvedBe = breakEven ?? computeBreakEvenThresholds(inputs);
  const clock = calculateHoldingCostClock(inputs, resolvedCf);
  const alerts = detectHiddenCostAlerts(inputs, resolvedCf, clock);

  const conviction = computeDealConvictionScore(
    inputs,
    resolvedCf,
    resolvedAudit,
    resolvedQs,
    resolvedBe,
  );
  const attribution = computeRlvAttributionBridge(inputs, resolvedCf, resolvedRlv, alerts);
  const killChain = buildDealKillChain(
    inputs,
    resolvedCf,
    resolvedRlv,
    resolvedAudit,
    resolvedQs,
    alerts,
    clock,
  );
  const compoundBlueprint = synthesizeCompoundDealBlueprint(
    inputs,
    resolvedCf,
    resolvedRlv,
    resolvedAudit,
  );
  const icMemoLines = generateIcMemoBrief({
    inputs,
    cf: resolvedCf,
    rlv: resolvedRlv,
    audit: resolvedAudit,
    qsAudit: resolvedQs,
    conviction,
    killChain,
    blueprint: compoundBlueprint,
  });

  return {
    conviction,
    attribution,
    killChain,
    compoundBlueprint,
    icMemoLines,
  };
}
