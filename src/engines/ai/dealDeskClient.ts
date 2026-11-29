import { runCashflowModel } from '../../engine/cashflowEngine';
import {
  calculateHoldingCostClock,
  detectHiddenCostAlerts,
  generateDealRescueOptions,
} from '../../engine/dealRescue';
import { solveResidualLandValue } from '../../engine/solvers';
import type {
  AustralianState,
  CashflowResult,
  FeasibilityInputs,
  LenderAuditResult,
} from '../../engine/types';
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
}

function fmtAud(v: number): string {
  const s = v < 0 ? '-' : '';
  return `${s}$${Math.round(Math.abs(v)).toLocaleString('en-AU')}`;
}

/**
 * Command-First Deterministic Deal Desk.
 * Never lets an LLM hallucinate financial arithmetic: parses intent, executes audited
 * deterministic solvers, and optionally augments qualitative commentary via /api/ai-deal-desk.
 */
export async function executeDealDeskCommand(params: {
  prompt: string;
  inputs: FeasibilityInputs;
  result: CashflowResult;
  lenderAudit: LenderAuditResult;
}): Promise<DealDeskActionCard> {
  const validationErr = validatePromptInput(params.prompt);
  if (validationErr) {
    throw new Error(validationErr);
  }

  const { prompt, inputs, result, lenderAudit } = params;
  const lower = prompt.toLowerCase();

  let headline = 'Deterministic Deal Diagnosis';
  let bullets: string[] = [];
  let proposedInputs: FeasibilityInputs | undefined;
  let scenarioName: string | undefined;

  // 1. State switch command
  const stateMatch = prompt.match(/\b(NSW|VIC|QLD|WA|SA|TAS|ACT|NT)\b/);
  if (stateMatch && (lower.includes('switch') || lower.includes('move') || lower.includes('test in'))) {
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
  } else if (lower.includes('rlv') || lower.includes('max land') || lower.includes('land bid') || lower.includes('land price')) {
    // 2. Goal-seek Max Land Bid RLV (optionally with deferred settlement)
    const marginMatch = lower.match(/(\d{1,2}(?:\.\d+)?)\s*%/);
    const targetMargin = marginMatch ? Math.min(45, Math.max(5, Number(marginMatch[1]))) : inputs.targetMarginPct;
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
      targetMetric: 'margin',
      targetMarginPct: targetMargin,
    });
    proposedInputs = {
      ...working,
      landPriceAud: rlv.rlvAud,
      targetMarginPct: targetMargin,
    };
    scenarioName = deferMatch
      ? `RLV @ ${targetMargin}% (${deferMatch[1]}m Deferred)`
      : `RLV @ ${targetMargin}% Margin`;
    headline = `Solved Max Land Bid: ${fmtAud(rlv.rlvAud)}`;
    bullets = [
      `Target: ${targetMargin.toFixed(1)}% Dev Margin → RLV ${fmtAud(rlv.rlvAud)} (${fmtAud(rlv.rlvPerSqmGrossAud)}/m² site, ${fmtAud(rlv.rlvPerLotOrUnitAud)}/unit).`,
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
      `Stabilised DSCR: ${nextRes.btr.stabilisedDscr.toFixed(2)}x | Equity left in deal after ${inputs.btr.refinanceLvrPct}% refi: ${fmtAud(nextRes.btr.equityLeftInDealAud)}.`,
      nextRes.gst.isResidentialBtrTrap
        ? `Residential BTR GST trap: ${fmtAud(nextRes.gst.nonRecoverableGstDragAud)} construction ITCs non-recoverable.`
        : 'Commercial BTR: construction ITCs remain recoverable.',
    ];
  } else if (lower.includes('stage') || lower.includes('recycle') || lower.includes('rescue') || lower.includes('bankable') || lower.includes('credit') || lower.includes('fix')) {
    const rescues = generateDealRescueOptions(inputs, result);
    const best = rescues[0];
    const failing = lenderAudit.checks.filter((c) => c.severity !== 'pass');
    headline =
      failing.length > 0
        ? `${lenderAudit.profileName}: ${lenderAudit.breachCount} Breach · Top Fix Ready`
        : `Deal Bankable — Top Capital Optimisation Ready`;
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
      scenarioName = best.title.slice(0, 28);
    }
  } else {
    const clock = calculateHoldingCostClock(inputs, result);
    const alerts = detectHiddenCostAlerts(inputs, result, clock);
    const rlv = solveResidualLandValue(inputs);
    headline = `Snapshot: ${result.devMarginPct.toFixed(1)}% Margin · ${lenderAudit.verdict.toUpperCase()}`;
    bullets = [
      `RLV @ ${inputs.targetMarginPct}% target: ${fmtAud(rlv.rlvAud)} (Δ ${rlv.deltaVsCurrentLandAud >= 0 ? '+' : ''}${fmtAud(rlv.deltaVsCurrentLandAud)} vs current land).`,
      `Delay burn clock: ${fmtAud(clock.dailyBurnAud)}/day (${fmtAud(clock.totalMonthlyBurnAud)}/mo).`,
      ...(alerts[0] ? [`Top hidden-cost flag: ${alerts[0].title} (${alerts[0].metric}).`] : []),
    ];
  }

  let provider: DealDeskActionCard['provider'] = 'deterministic-solver';

  // Optional cloud AI concise bullet synthesis (strictly server-side keys; deterministic math remains authoritative)
  try {
    const resp = await fetch('/api/ai-deal-desk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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
    if (resp.ok) {
      const data = (await resp.json()) as { provider?: string; note?: string };
      if (data.provider === 'cloud-ai' && data.note) {
        provider = 'cloud-ai+solver';
        bullets = [...bullets, data.note];
      }
    }
  } catch {
    // Offline or serverless unavailable — deterministic result remains 100% functional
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
  };
}
