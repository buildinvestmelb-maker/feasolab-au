import { runCashflowModel } from '../../engine/cashflowEngine';
import {
  buildSitePlanningIntelligence,
  inferDefaultZoneCode,
  inferOverlaysFromInputs,
} from '../../engine/cadastrePlanning';
import {
  buildDefaultRbaMacroSnapshot,
  runCreditMarketAnalysis,
} from '../../engine/creditMarket';
import {
  calculateHoldingCostClock,
  detectHiddenCostAlerts,
  generateDealRescueOptions,
} from '../../engine/dealRescue';
import { generateMixArbitrageProposals } from '../../engine/mixOptimizer';
import { runPalantirIntelligence } from '../../engine/palantirIntel';
import { solveResidualLandValue } from '../../engine/solvers';
import {
  applySubmarketCompsToInputs,
  evaluateSubmarketTelemetry,
} from '../../engine/submarketIntel';
import type {
  AustralianState,
  CashflowResult,
  FeasibilityInputs,
  LenderAuditResult,
} from '../../engine/types';
import { getActiveAccessToken } from '../../data/cloudDealStore';
import { validatePromptInput } from '../../engine/validation';

export interface DealDeskActionCard {
  id: string;
  headline: string;
  provider: 'deterministic-solver' | 'cloud-ai+solver';
  bullets: string[];
  proposedInputs?: FeasibilityInputs;
  scenarioName?: string;
  deltaSummary?: {
    marginBefore: number;
    marginAfter: number;
    irrBefore: number | null;
    irrAfter: number | null;
    peakEquityBefore: number;
    peakEquityAfter: number;
  };
  aiOff?: boolean;
  requiresAuth?: boolean;
  quotaExceeded?: boolean;
  authNotice?: string;
}

function fmtAud(v: number): string {
  const s = v < 0 ? '-' : '';
  return `${s}$${Math.round(Math.abs(v)).toLocaleString('en-AU')}`;
}

/**
 * Command-First Deterministic AI Deal Desk.
 * Supports multi-variable stress tests, compound optimal blueprints, basement elimination,
 * RLV goal-seek with deferred terms, BTR pivots, state switches, and IC memo synthesis.
 * Never lets an LLM hallucinate financial arithmetic.
 */
export async function executeDealDeskCommand(params: {
  prompt: string;
  inputs: FeasibilityInputs;
  result: CashflowResult;
  lenderAudit: LenderAuditResult;
}): Promise<DealDeskActionCard> {
  const validationErr = validatePromptInput(params.prompt);
  if (validationErr) throw new Error(validationErr);

  const { prompt, inputs, result, lenderAudit } = params;
  const lower = prompt.toLowerCase();

  let headline = 'Deterministic Deal Intelligence';
  let bullets: string[] = [];
  let proposedInputs: FeasibilityInputs | undefined;
  let scenarioName: string | undefined;

  // 1. Multi-Variable Stress Test Parser (e.g. "Stress +12% build, -6% sales, +150bps rate")
  const buildShockMatch = lower.match(/([+-]?\d{1,2}(?:\.\d+)?)\s*%\s*(?:build|construction|cost)/);
  const saleShockMatch = lower.match(/([+-]?\d{1,2}(?:\.\d+)?)\s*%\s*(?:sales?|revenue|price|rent)/);
  const rateShockMatch = lower.match(/([+-]?\d{2,4})\s*bps/);
  const delayShockMatch = lower.match(/\+?\s*(\d{1,2})\s*(?:mo|month)s?\s*delay/);

  if (
    lower.includes('stress') ||
    buildShockMatch ||
    saleShockMatch ||
    rateShockMatch ||
    delayShockMatch
  ) {
    const buildDelta = buildShockMatch ? Number(buildShockMatch[1]) : lower.includes('stress') ? 10 : 0;
    const saleDelta = saleShockMatch ? Number(saleShockMatch[1]) : lower.includes('stress') ? -5 : 0;
    const rateBps = rateShockMatch ? Number(rateShockMatch[1]) : lower.includes('stress') ? 150 : 0;
    const delayMo = delayShockMatch ? Number(delayShockMatch[1]) : 0;

    const costMult = Math.max(0.4, 1 + buildDelta / 100);
    const revMult = Math.max(0.4, 1 + saleDelta / 100);

    proposedInputs = {
      ...inputs,
      capitalStack: {
        ...inputs.capitalStack,
        seniorInterestRatePct: Math.max(0, inputs.capitalStack.seniorInterestRatePct + rateBps / 100),
        mezzanineInterestRatePct: Math.max(0, inputs.capitalStack.mezzanineInterestRatePct + rateBps / 100),
      },
      stages: inputs.stages.map((s) => ({
        ...s,
        constructionRatePerSqmAud: Math.round(s.constructionRatePerSqmAud * costMult),
        avgSalePriceAud: Math.round(s.avgSalePriceAud * revMult),
        settlementLagMonths: s.settlementLagMonths + delayMo,
      })),
      btr: {
        ...inputs.btr,
        avgWeeklyRentPerUnitAud: Math.round(inputs.btr.avgWeeklyRentPerUnitAud * revMult),
      },
    };

    const stressedCf = runCashflowModel(proposedInputs);
    const stressedRlv = solveResidualLandValue(proposedInputs, { maxIterations: 24, tolerancePct: 0.04 });
    scenarioName = `Stress (${buildDelta >= 0 ? '+' : ''}${buildDelta}% / ${saleDelta >= 0 ? '+' : ''}${saleDelta}%)`;
    headline = `Compound Downside Stress Test: ${stressedCf.devMarginPct.toFixed(1)}% Margin`;
    bullets = [
      `Shock applied: Build ${buildDelta >= 0 ? '+' : ''}${buildDelta}%, Sales ${saleDelta >= 0 ? '+' : ''}${saleDelta}%, Rates ${rateBps >= 0 ? '+' : ''}${rateBps} bps${delayMo > 0 ? `, Delay +${delayMo}m` : ''}.`,
      `Net Profit: ${fmtAud(result.netProfitAud)} → ${fmtAud(stressedCf.netProfitAud)} (Margin ${result.devMarginPct.toFixed(1)}% → ${stressedCf.devMarginPct.toFixed(1)}%).`,
      `Solved RLV drops to ${fmtAud(stressedRlv.rlvAud)} | Peak Equity ${fmtAud(stressedCf.peakEquityAud)}.`,
    ];
  } else if (
    lower.includes('compound') ||
    lower.includes('optimal') ||
    lower.includes('blueprint') ||
    lower.includes('best structure')
  ) {
    // 2. Palantir Compound Multi-Lever Optimal Blueprint
    const intel = runPalantirIntelligence(inputs, result, undefined, lenderAudit);
    const bp = intel.compoundBlueprint;
    proposedInputs = bp.optimizedInputs;
    scenarioName = 'Compound Blueprint';
    headline = `${bp.title} — ${bp.finalVerdict.toUpperCase()}`;
    bullets = [
      `Chained levers: ${bp.appliedLevers.length > 0 ? bp.appliedLevers.join(' → ') : 'Base already near optimal'}.`,
      `Dev Margin: ${bp.baseMarginPct.toFixed(1)}% → ${bp.finalMarginPct.toFixed(1)}% | RLV: ${fmtAud(bp.baseRlvAud)} → ${fmtAud(bp.finalRlvAud)}.`,
      `Peak Equity: ${fmtAud(bp.basePeakEquityAud)} → ${fmtAud(bp.finalPeakEquityAud)} | Conviction Score: ${intel.conviction.overall}/100 (${intel.conviction.grade}).`,
    ];
  } else if (lower.includes('ic memo') || lower.includes('investment committee') || lower.includes('brief')) {
    // 3. Executive IC Memo Brief
    const intel = runPalantirIntelligence(inputs, result, undefined, lenderAudit);
    headline = `IC Executive Brief — ${intel.conviction.stance} (${intel.conviction.overall}/100)`;
    bullets = intel.icMemoLines;
  } else if (lower.includes('desk') || lower.includes('term sheet') || lower.includes('bbsy') || lower.includes('rba')) {
    // 3B. Australian Credit Desk & Forward Curve Matcher
    const macro = buildDefaultRbaMacroSnapshot();
    const report = runCreditMarketAnalysis(inputs, macro, result);
    const best = report.deskMatches[0];
    if (best) {
      proposedInputs = best.termSheetInputs;
      scenarioName = best.desk.category;
      headline = `Best AU Credit Match: ${best.desk.name} (${best.verdict.toUpperCase()})`;
      bullets = [
        `All-in rate ${best.allInRatePct.toFixed(2)}% (BBSY ${macro.bbsy90DayPct.toFixed(2)}% + ${best.desk.marginOverBbsyBps}bps + ${best.desk.lineFeePct}% line) | Max ${best.desk.maxLtcPct}% LTC / ${best.desk.maxLvrPct}% LVR.`,
        `Peak Equity: ${fmtAud(result.peakEquityAud)} → ${fmtAud(best.projectedPeakEquityAud)} | Equity IRR: ${best.projectedEquityIrrPct !== null ? `${best.projectedEquityIrrPct.toFixed(1)}%` : 'N/A'}.`,
        `Hawkish RBA (+100bps) finance carry: ${fmtAud(report.regimeImpacts[1]?.totalFinanceAud ?? result.costBreakdown.totalFinanceCostsAud)}.`,
      ];
    }
  } else if (lower.includes('comp') || lower.includes('submarket') || lower.includes('absorption')) {
    // 3C. Submarket Comps & Absorption Sync
    const sub = evaluateSubmarketTelemetry(inputs, result);
    proposedInputs = applySubmarketCompsToInputs(inputs, sub);
    scenarioName = 'Market Comps Sync';
    headline = `Submarket Comps (${sub.submarketLabel}) — ${sub.valuationRisk.toUpperCase()}`;
    bullets = [
      `Deal pricing spread vs comps median: ${sub.priceSpreadVsMedianPct >= 0 ? '+' : ''}${sub.priceSpreadVsMedianPct.toFixed(1)}% (Median $${sub.medianCompPricePerSqmAud.toLocaleString('en-AU')}/m² NSA).`,
      `Required absorption ${sub.requiredAbsorptionUnitsPerMonth}/mo vs ${sub.benchmarkAbsorptionUnitsPerMonth}/mo velocity (${sub.competingPipelineUnits3km} competing units within 3 km).`,
      `Settlement valuation haircut (-${sub.settlementHaircutStressPct}%) shifts Dev Margin to ${sub.haircutMarginPct.toFixed(1)}% (RLV ${fmtAud(sub.haircutRlvAud)}).`,
    ];
  } else if (lower.includes('overlay') || lower.includes('cadastre') || lower.includes('envelope') || lower.includes('zoning')) {
    // 3D. Site Planning Envelope & Overlays Audit
    const site = buildSitePlanningIntelligence(
      inputs,
      inferDefaultZoneCode(inputs),
      inferOverlaysFromInputs(inputs),
      null,
      result,
    );
    headline = `Site Planning Envelope (${site.activeZone.code}) — ${site.envelopeStatus.toUpperCase()}`;
    bullets = [
      site.envelopeNote,
      `Active overlays (${site.overlayImpacts.length}): direct cost ${fmtAud(site.totalOverlayCostAud)} + ${site.totalOverlayDelayMonths}m delay holding hit (${fmtAud(site.delayHoldingHitAud)}).`,
      `Authority: ${site.snapshot.authority} | Tribunal: ${site.snapshot.tribunalName}.`,
    ];
  } else if (lower.includes('basement') || lower.includes('mix') || lower.includes('cliff')) {
    // 4. Basement-Cliff & Product-Mix Arbitrage
    const plays = generateMixArbitrageProposals(inputs);
    const best = plays[0];
    if (best) {
      proposedInputs = best.restructuredInputs;
      scenarioName = best.tag;
      headline = `Mix Arbitrage: ${best.title}`;
      bullets = [
        `Solved RLV Impact: ${best.deltaRlvAud >= 0 ? '+' : ''}${fmtAud(best.deltaRlvAud)} (New RLV ${fmtAud(best.newRlvAud)}).`,
        `Basement Levels: B${best.basementLevelsBefore} → B${best.basementLevelsAfter} | Car Bays: ${best.totalCarBays} | Pre-Sale Cover: ${best.newPreSaleCoverPct.toFixed(0)}%.`,
        `Dev Margin: ${result.devMarginPct.toFixed(1)}% → ${best.newMarginPct.toFixed(1)}% (${best.totalUnits} units).`,
      ];
    }
  } else if (
    prompt.match(/\b(NSW|VIC|QLD|WA|SA|TAS|ACT|NT)\b/) &&
    (lower.includes('switch') || lower.includes('move') || lower.includes('test in') || lower.includes('compare'))
  ) {
    const stateMatch = prompt.match(/\b(NSW|VIC|QLD|WA|SA|TAS|ACT|NT)\b/)!;
    const targetState = stateMatch[1] as AustralianState;
    proposedInputs = { ...inputs, state: targetState };
    scenarioName = `${targetState} Statutory Test`;
    const nextRes = runCashflowModel(proposedInputs);
    headline = `Jurisdiction Switch: ${inputs.state} → ${targetState}`;
    bullets = [
      `Stamp Duty: ${fmtAud(result.stampDuty.totalDutyAud)} → ${fmtAud(nextRes.stampDuty.totalDutyAud)}`,
      `Statutory Levies: ${fmtAud(result.infrastructureLevy.totalLevyAud)} → ${fmtAud(nextRes.infrastructureLevy.totalLevyAud)}`,
      `Dev Margin: ${result.devMarginPct.toFixed(1)}% → ${nextRes.devMarginPct.toFixed(1)}%`,
    ];
  } else if (
    lower.includes('rlv') ||
    lower.includes('max land') ||
    lower.includes('land bid') ||
    lower.includes('land price')
  ) {
    const pctMatch = lower.match(/(\d{1,2}(?:\.\d+)?)\s*%/);
    const useIrr = lower.includes('irr');
    const targetVal = pctMatch
      ? Math.min(50, Math.max(5, Number(pctMatch[1])))
      : useIrr
        ? inputs.targetIrrPct
        : inputs.targetMarginPct;
    const deferMatch = lower.match(/(\d{1,2})\s*(?:-|\s)?month/);
    const working: FeasibilityInputs = deferMatch
      ? {
          ...inputs,
          putCallOptionEnabled: true,
          optionFeeAud: Math.round(inputs.landPriceAud * 0.05),
          landSettlementMonth: Math.min(24, Math.max(1, Number(deferMatch[1]))),
        }
      : { ...inputs };
    const rlv = solveResidualLandValue(working, {
      targetMetric: useIrr ? 'irr' : 'margin',
      targetMarginPct: targetVal,
      targetIrrPct: targetVal,
    });
    proposedInputs = {
      ...working,
      landPriceAud: rlv.rlvAud,
      optionFeeAud: working.putCallOptionEnabled ? Math.round(rlv.rlvAud * 0.05) : 0,
      targetMarginPct: useIrr ? inputs.targetMarginPct : targetVal,
      targetIrrPct: useIrr ? targetVal : inputs.targetIrrPct,
    };
    scenarioName = deferMatch
      ? `RLV @ ${targetVal}% (${deferMatch[1]}m P&C)`
      : `RLV @ ${targetVal}% ${useIrr ? 'IRR' : 'Margin'}`;
    headline = `Solved Max Land Bid: ${fmtAud(rlv.rlvAud)}`;
    bullets = [
      `Target: ${targetVal.toFixed(1)}% ${useIrr ? 'Equity IRR' : 'Dev Margin'} → RLV ${fmtAud(rlv.rlvAud)} (${fmtAud(rlv.rlvPerSqmGrossAud)}/m² site, ${fmtAud(rlv.rlvPerLotOrUnitAud)}/unit).`,
      `Spread vs current land ask (${fmtAud(inputs.landPriceAud)}): ${rlv.deltaVsCurrentLandAud >= 0 ? '+' : ''}${fmtAud(rlv.deltaVsCurrentLandAud)}.`,
      `Stamp duty at solved RLV: ${fmtAud(rlv.stampDutyAtRlvAud)}.`,
    ];
  } else if (lower.includes('btr') || lower.includes('build-to-rent') || lower.includes('hold')) {
    proposedInputs = { ...inputs, exitMode: 'btr' };
    scenarioName = 'Build-to-Rent Hold';
    const nextRes = runCashflowModel(proposedInputs);
    headline = `BTR Hold Conversion — YoC ${nextRes.btr.yieldOnCostPct.toFixed(2)}%`;
    bullets = [
      `Stabilised NOI: ${fmtAud(nextRes.btr.stabilisedNoiAud)}/yr → Terminal Value ${fmtAud(nextRes.btr.stabilisedTerminalValueAud)} @ ${inputs.btr.stabilisedCapRatePct}% cap.`,
      `Stabilised DSCR: ${nextRes.btr.stabilisedDscr.toFixed(2)}x | Equity left after ${inputs.btr.refinanceLvrPct}% refi: ${fmtAud(nextRes.btr.equityLeftInDealAud)}.`,
      nextRes.gst.isResidentialBtrTrap
        ? `Residential BTR GST trap: ${fmtAud(nextRes.gst.nonRecoverableGstDragAud)} construction ITCs non-recoverable.`
        : 'Commercial BTR: construction ITCs remain recoverable.',
    ];
  } else if (
    lower.includes('stage') ||
    lower.includes('recycle') ||
    lower.includes('rescue') ||
    lower.includes('bankable') ||
    lower.includes('credit') ||
    lower.includes('fix')
  ) {
    const rescues = generateDealRescueOptions(inputs, result);
    const best = rescues[0];
    const failing = lenderAudit.checks.filter((c) => c.severity !== 'pass');
    headline =
      failing.length > 0
        ? `${lenderAudit.profileName}: ${lenderAudit.breachCount} Breach · Top Fix Ready`
        : 'Deal Bankable — Top Capital Optimisation Ready';
    bullets = [
      ...(failing.length > 0
        ? failing.slice(0, 3).map((c) => `${c.severity.toUpperCase()} ${c.label}: ${c.measuredLabel} (limit ${c.requiredLabel}).`)
        : [`All ${lenderAudit.passCount} ${lenderAudit.profileName} covenants pass cleanly.`]),
      ...(best
        ? [
            `Top ranked lever: ${best.title} → Margin ${best.newMarginPct.toFixed(1)}% (${best.deltaMarginPct >= 0 ? '+' : ''}${best.deltaMarginPct.toFixed(1)}%), Peak Equity ${fmtAud(best.newPeakEquityAud)} (${best.deltaPeakEquityAud >= 0 ? '+' : ''}${fmtAud(best.deltaPeakEquityAud)}).`,
          ]
        : []),
    ];
    if (best) {
      proposedInputs = best.restructuredInputs;
      scenarioName = best.title.slice(0, 26);
    }
  } else {
    const clock = calculateHoldingCostClock(inputs, result);
    const alerts = detectHiddenCostAlerts(inputs, result, clock);
    const intel = runPalantirIntelligence(inputs, result, undefined, lenderAudit);
    headline = `Intel Snapshot: Conviction ${intel.conviction.overall}/100 (${intel.conviction.grade})`;
    bullets = [
      `Stance: ${intel.conviction.stance} | Margin ${result.devMarginPct.toFixed(1)}% | Delay burn ${fmtAud(clock.dailyBurnAud)}/day.`,
      ...(intel.killChain[0] ? [`#1 Threat: ${intel.killChain[0].title} (${intel.killChain[0].metricTag}).`] : []),
      ...(alerts[0] ? [`Hidden Cost: ${alerts[0].title} (${alerts[0].metric}).`] : []),
    ];
  }

  let provider: DealDeskActionCard['provider'] = 'deterministic-solver';
  let aiOff = false;
  let requiresAuth = false;
  let quotaExceeded = false;
  let authNotice: string | undefined;

  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const accessToken = getActiveAccessToken();
    if (accessToken) {
      headers.Authorization = `Bearer ${accessToken}`;
    }
    const resp = await fetch('/api/ai-deal-desk', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        prompt: prompt.trim(),
        summary: {
          state: inputs.state,
          assetClass: inputs.assetClass,
          exitMode: inputs.exitMode,
          devMarginPct: Number(result.devMarginPct.toFixed(2)),
          equityIrrPct: result.equityIrrPct !== null ? Number(result.equityIrrPct.toFixed(2)) : null,
          peakDebtAud: Math.round(result.peakDebtAud),
          peakEquityAud: Math.round(result.peakEquityAud),
          lenderVerdict: lenderAudit.verdict,
          deterministicBullets: bullets,
        },
      }),
    });
    if (resp.status === 401) {
      const authBody = (await resp.json().catch(() => ({}))) as {
        error?: string;
        requiresAuth?: boolean;
      };
      if (authBody.requiresAuth) {
        requiresAuth = true;
        authNotice =
          authBody.error ||
          'Sign in with your free Lab Account to use AI extraction and Deal Desk.';
      }
    } else if (resp.status === 429) {
      const quotaBody = (await resp.json().catch(() => ({}))) as {
        error?: string;
        quotaExceeded?: boolean;
      };
      if (quotaBody.quotaExceeded) {
        quotaExceeded = true;
        authNotice =
          quotaBody.error ||
          'You have reached today’s AI usage limit. Deterministic feasibility and Monte Carlo remain unlimited.';
      }
    } else if (resp.status === 503) {
      const statusBody = (await resp.json().catch(() => ({}))) as {
        status?: string;
        aiOff?: boolean;
        authUnconfigured?: boolean;
        error?: string;
      };
      if (
        statusBody.status === 'ai_off' ||
        statusBody.aiOff ||
        statusBody.status === 'auth_unconfigured' ||
        statusBody.authUnconfigured
      ) {
        aiOff = true;
        authNotice =
          statusBody.error ||
          'AI is off. Deterministic feasibility, Monte Carlo, and exports remain available.';
      } else if (statusBody.error) {
        authNotice = statusBody.error;
      }
    } else if (resp.ok) {
      const data = (await resp.json()) as {
        status?: string;
        aiOff?: boolean;
        error?: string;
        provider?: string;
        note?: string;
      };
      if (data.status === 'ai_off' || data.aiOff) {
        aiOff = true;
        authNotice =
          data.error ||
          'AI is off. Deterministic feasibility, Monte Carlo, and exports remain available.';
      } else if (data.provider === 'cloud-ai' && data.note) {
        provider = 'cloud-ai+solver';
        bullets = [...bullets, data.note];
      }
    }
  } catch {
    // Offline/serverless fallback
  }

  let deltaSummary: DealDeskActionCard['deltaSummary'];
  if (proposedInputs) {
    const after = runCashflowModel(proposedInputs);
    deltaSummary = {
      marginBefore: result.devMarginPct,
      marginAfter: after.devMarginPct,
      irrBefore: result.equityIrrPct,
      irrAfter: after.equityIrrPct,
      peakEquityBefore: result.peakEquityAud,
      peakEquityAfter: after.peakEquityAud,
    };
  }

  return {
    id: `desk-${Date.now()}`,
    headline,
    provider,
    bullets,
    proposedInputs,
    scenarioName,
    deltaSummary,
    ...(aiOff ? { aiOff: true } : {}),
    ...(requiresAuth ? { requiresAuth: true } : {}),
    ...(quotaExceeded ? { quotaExceeded: true } : {}),
    ...(authNotice ? { authNotice } : {}),
  };
}
