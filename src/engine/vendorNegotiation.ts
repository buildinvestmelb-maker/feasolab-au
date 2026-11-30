import { runCashflowModel } from './cashflowEngine';
import { solveResidualLandValue } from './solvers';
import type {
  FeasibilityInputs,
  VendorIndifferenceResult,
  VendorOfferPoint,
} from './types';

function makeTermStructure(
  base: FeasibilityInputs,
  params: {
    settlementMonth: number;
    putCall: boolean;
    optionFeePct: number;
    depositPct?: number;
  },
): FeasibilityInputs {
  const clampedSettle = Math.min(24, Math.max(0, Math.round(params.settlementMonth)));
  return {
    ...base,
    landAcquisitionMonth: 0,
    landSettlementMonth: clampedSettle,
    putCallOptionEnabled: params.putCall,
    landDepositPct: params.putCall ? 0 : (params.depositPct ?? 10),
    optionFeeAud: params.putCall
      ? Math.round(base.landPriceAud * (Math.max(0, params.optionFeePct) / 100))
      : 0,
    originalLandCostOverrideAud: null,
  };
}

/**
 * Solves exact maximum indifference land price for ANY custom negotiation term structure
 * (holding anchor Equity IRR % or Target Dev Margin % strictly constant).
 */
export function solveCustomVendorOffer(
  baseInputs: FeasibilityInputs,
  params: {
    id: string;
    label: string;
    shortLabel: string;
    settlementMonth: number;
    putCall: boolean;
    optionFeePct: number;
    anchorMetric: 'irr' | 'margin';
    anchorTargetPct: number;
    cashBaselineAud?: number;
    termsNote: string;
  },
): VendorOfferPoint {
  // Solve land price iteratively while keeping option fee proportional to candidate land price
  const maxIter = 34;
  const tol = 0.015;

  const evalLand = (candidateLand: number) => {
    const clampedLand = Math.max(0, candidateLand);
    const candidate: FeasibilityInputs = {
      ...baseInputs,
      landPriceAud: clampedLand,
      landAcquisitionMonth: 0,
      landSettlementMonth: Math.min(24, Math.max(0, Math.round(params.settlementMonth))),
      putCallOptionEnabled: params.putCall,
      landDepositPct: params.putCall ? 0 : 10,
      optionFeeAud: params.putCall
        ? Math.round(clampedLand * (Math.max(0, params.optionFeePct) / 100))
        : 0,
      originalLandCostOverrideAud: null,
    };
    const cf = runCashflowModel(candidate);
    const metricVal =
      params.anchorMetric === 'margin'
        ? cf.devMarginPct
        : (cf.equityIrrPct ?? cf.projectIrrPct ?? -100);
    return { candidate, cf, error: metricVal - params.anchorTargetPct };
  };

  const atZero = evalLand(0);
  let solvedLand = 0;

  if (atZero.error >= 0) {
    let lo = 0;
    let fLo = atZero.error;
    let hi = Math.max(1_000_000, atZero.cf.grossRealisationAud);
    let fHi = evalLand(hi).error;
    let exp = 0;
    while (fHi > 0 && exp < 5) {
      hi *= 1.8;
      fHi = evalLand(hi).error;
      exp++;
    }
    for (let i = 0; i < maxIter; i++) {
      let mid = 0.5 * (lo + hi);
      if (Math.abs(fHi - fLo) > 1e-9 && i % 3 !== 0) {
        const sec = lo - (fLo * (hi - lo)) / (fHi - fLo);
        const pad = (hi - lo) * 0.08;
        if (sec > lo + pad && sec < hi - pad) mid = sec;
      }
      const curr = evalLand(mid);
      solvedLand = mid;
      if (Math.abs(curr.error) <= tol || hi - lo < 50) break;
      if (curr.error > 0) {
        lo = mid;
        fLo = curr.error;
      } else {
        hi = mid;
        fHi = curr.error;
      }
    }
  }

  const finalLand = Math.round(solvedLand);
  const finalEval = evalLand(finalLand);
  const cashRef = params.cashBaselineAud ?? finalLand;

  return {
    id: params.id,
    label: params.label,
    shortLabel: params.shortLabel,
    settlementMonth: params.settlementMonth,
    optionFeePct: params.putCall ? params.optionFeePct : 10,
    isLandJv: false,
    indifferenceLandPriceAud: finalLand,
    deltaVsCashAud: finalLand - cashRef,
    deltaVsAskAud: finalLand - baseInputs.landPriceAud,
    peakEquityAud: finalEval.cf.peakEquityAud,
    achievedIrrPct: finalEval.cf.equityIrrPct,
    achievedMarginPct: finalEval.cf.devMarginPct,
    termsNote: params.termsNote,
    inputs: finalEval.candidate,
  };
}

/**
 * Computes the Vendor Indifference Curve ("Live Negotiation Table Mode"):
 * Plots exact equivalent land prices across 5 real-world Australian acquisition structures
 * (Cash M2 -> Standard M6 -> 12m Put & Call -> 18m Put & Call -> Land-Contribution JV)
 * holding the developer's target Equity IRR % (or Dev Margin %) constant.
 */
export function computeVendorIndifferenceCurve(
  inputs: FeasibilityInputs,
  anchorMetric: 'irr' | 'margin' = 'irr',
): VendorIndifferenceResult {
  const anchorTargetPct =
    anchorMetric === 'margin' ? inputs.targetMarginPct : inputs.targetIrrPct;

  // 1. Cash M2 baseline (fastest unconditional cash settlement)
  const cashM2 = solveCustomVendorOffer(inputs, {
    id: 'offer-cash-m2',
    label: '60-Day Cash Settlement (M2)',
    shortLabel: 'Cash M2',
    settlementMonth: 2,
    putCall: false,
    optionFeePct: 10,
    anchorMetric,
    anchorTargetPct,
    termsNote: '10% deposit M0 · Balance & duty M2 · Unconditional rapid cash close',
  });
  const cashBase = cashM2.indifferenceLandPriceAud;

  // 2. Standard 6-Month Settlement
  const stdM6 = solveCustomVendorOffer(inputs, {
    id: 'offer-std-m6',
    label: '6-Month Standard Terms (M6)',
    shortLabel: 'Std M6',
    settlementMonth: 6,
    putCall: false,
    optionFeePct: 10,
    anchorMetric,
    anchorTargetPct,
    cashBaselineAud: cashBase,
    termsNote: '10% deposit M0 · Settlement M6 · Standard commercial DD & pre-DA window',
  });

  // 3. 12-Month Put & Call Option (5% credited option fee)
  const pcM12 = solveCustomVendorOffer(inputs, {
    id: 'offer-pc-m12',
    label: '12-Month Put & Call Option (5% Fee)',
    shortLabel: 'P&C M12',
    settlementMonth: 12,
    putCall: true,
    optionFeePct: 5,
    anchorMetric,
    anchorTargetPct,
    cashBaselineAud: cashBase,
    termsNote: '5% credited option fee M0 · Duty & land settlement deferred to M12 (DA cleared)',
  });

  // 4. 18-Month Put & Call Option (5% credited option fee)
  const pcM18 = solveCustomVendorOffer(inputs, {
    id: 'offer-pc-m18',
    label: '18-Month Put & Call Option (5% Fee)',
    shortLabel: 'P&C M18',
    settlementMonth: 18,
    putCall: true,
    optionFeePct: 5,
    anchorMetric,
    anchorTargetPct,
    cashBaselineAud: cashBase,
    termsNote: '5% credited option fee M0 · Settle M18 at builder tender + pre-sale lock',
  });

  // 5. Land-Contribution JV (Vendor contributes land at $0 upfront cash, takes back land payout + 30% profit share at exit)
  // Solve total exit vendor payout where developer earns exact target IRR/Margin on non-land project cashflows
  const exitSettleMonth = Math.min(
    24,
    Math.max(
      14,
      inputs.stages.reduce(
        (maxM, s) => Math.max(maxM, s.startMonth + Math.round(s.constructionMonths * 0.85)),
        18,
      ),
    ),
  );
  const jvBaseTemplate = makeTermStructure(inputs, {
    settlementMonth: exitSettleMonth,
    putCall: true,
    optionFeePct: 0,
  });
  const jvRlv = solveResidualLandValue(
    {
      ...jvBaseTemplate,
      putCallOptionEnabled: true,
      optionFeeAud: 0,
      landDepositPct: 0,
    },
    {
      targetMetric: anchorMetric === 'margin' ? 'margin' : 'irr',
      targetMarginPct: inputs.targetMarginPct,
      targetIrrPct: inputs.targetIrrPct,
      maxIterations: 34,
      tolerancePct: 0.02,
    },
  );
  const jvInputs: FeasibilityInputs = {
    ...jvBaseTemplate,
    landPriceAud: jvRlv.rlvAud,
    putCallOptionEnabled: true,
    optionFeeAud: 0,
    landDepositPct: 0,
    notes: `${inputs.notes ? `${inputs.notes} | ` : ''}Land-Contribution JV: $0 upfront land cash, vendor paid $${jvRlv.rlvAud.toLocaleString('en-AU')} from settlement waterfall.`,
  };
  const jvCf = runCashflowModel(jvInputs);

  const landJv: VendorOfferPoint = {
    id: 'offer-land-jv',
    label: 'Land-Contribution JV ($0 Upfront)',
    shortLabel: 'Land JV',
    settlementMonth: exitSettleMonth,
    optionFeePct: 0,
    isLandJv: true,
    indifferenceLandPriceAud: jvRlv.rlvAud,
    deltaVsCashAud: jvRlv.rlvAud - cashBase,
    deltaVsAskAud: jvRlv.rlvAud - inputs.landPriceAud,
    peakEquityAud: jvCf.peakEquityAud,
    achievedIrrPct: jvCf.equityIrrPct,
    achievedMarginPct: jvCf.devMarginPct,
    termsNote: `Vendor contributes site ($0 upfront cash) and receives priority land payout from M${exitSettleMonth} settlements`,
    inputs: jvInputs,
  };

  const offers = [cashM2, stdM6, pcM12, pcM18, landJv];
  const maxPrice = Math.max(...offers.map((o) => o.indifferenceLandPriceAud));

  return {
    anchorMetric,
    anchorTargetPct,
    cashBaselineLandAud: cashBase,
    maxStructureUpliftAud: Math.max(0, maxPrice - cashBase),
    offers,
  };
}

/**
 * Formats a concise, zero-fluff commercial Vendor Counter-Offer Term Sheet for clipboard copy.
 */
export function formatVendorCounterOfferText(
  inputs: FeasibilityInputs,
  curve: VendorIndifferenceResult,
): string {
  const lines = [
    `VENDOR ACQUISITION OPTIONS — ${inputs.projectName.toUpperCase()} (${inputs.state})`,
    `Address: ${inputs.address || 'N/A'} | Hurdle Anchor: ${curve.anchorTargetPct.toFixed(1)}% ${curve.anchorMetric === 'irr' ? 'Equity IRR' : 'Dev Margin'}`,
    '',
    ...curve.offers.map((o, idx) => {
      const price = `$${Math.round(o.indifferenceLandPriceAud).toLocaleString('en-AU')}`;
      const uplift =
        idx === 0
          ? 'Baseline'
          : `${o.deltaVsCashAud >= 0 ? '+' : '-'}$${Math.round(Math.abs(o.deltaVsCashAud)).toLocaleString('en-AU')} vs Cash`;
      return `${idx + 1}. ${o.label}: ${price} (${uplift}) — ${o.termsNote}`;
    }),
    '',
    'Generated via Feaso.lab · Development Awareness. Lab (commercial pre-feasibility guidance; subject to formal DD and legal review).',
  ];
  return lines.join('\n');
}
