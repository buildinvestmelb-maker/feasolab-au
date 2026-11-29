import { runCashflowModel } from './cashflowEngine';
import { runLenderCreditAudit } from './lenderRadar';
import { solveResidualLandValue } from './solvers';
import type {
  AssetClass,
  CashflowResult,
  ExitMode,
  FeasibilityInputs,
  LenderMandate,
} from './types';

export interface RbaCurvePoint {
  month: number;
  label: string;
  baseBbsyPct: number;
  hawkishBbsyPct: number;
  dovishBbsyPct: number;
}

export interface RbaMacroSnapshot {
  asOfDate: string;
  provenance: 'live-rba-feed' | 'calibrated-au-curve';
  rbaCashRatePct: number;
  bbsy90DayPct: number;
  swap3YrPct: number;
  curve: RbaCurvePoint[];
}

export interface RateRegimeImpact {
  id: 'base' | 'hawkish' | 'dovish';
  label: string;
  avgBbsyPct: number;
  effectiveSeniorRatePct: number;
  totalFinanceAud: number;
  deltaFinanceVsBaseAud: number;
  devMarginPct: number;
  equityIrrPct: number | null;
  rlvAud: number;
}

export interface AustralianCreditDesk {
  id: string;
  name: string;
  category: 'Major Bank' | 'Tier-2 Bank' | 'Private Credit' | 'BTR Institutional' | 'Land Bridge';
  supportedExitModes: ExitMode[];
  supportedAssets: AssetClass[];
  marginOverBbsyBps: number;
  lineFeePct: number;
  establishmentFeePct: number;
  maxLtcPct: number;
  maxLvrPct: number;
  minPreSaleCoverPct: number;
  minEquityPctOfTdc: number;
  minDscrBtr: number;
  mezzanineCoFundPct: number;
  mezzanineRatePct: number;
  turnaroundWeeks: number;
  typicalTicketRange: string;
  notes: string;
}

export interface CreditDeskMatchResult {
  desk: AustralianCreditDesk;
  verdict: 'appetite' | 'conditional' | 'decline';
  allInRatePct: number;
  passCount: number;
  totalChecks: number;
  breachReasons: string[];
  projectedMarginPct: number;
  projectedEquityIrrPct: number | null;
  projectedPeakEquityAud: number;
  projectedPeakDebtAud: number;
  projectedFinanceAud: number;
  termSheetInputs: FeasibilityInputs;
}

export interface CreditMarketReport {
  macro: RbaMacroSnapshot;
  regimeImpacts: RateRegimeImpact[];
  deskMatches: CreditDeskMatchResult[];
  recommendedDeskId: string;
}

export function buildDefaultRbaMacroSnapshot(
  override?: Partial<Pick<RbaMacroSnapshot, 'rbaCashRatePct' | 'bbsy90DayPct' | 'swap3YrPct' | 'asOfDate' | 'provenance'>>,
): RbaMacroSnapshot {
  const rbaCashRatePct = override?.rbaCashRatePct ?? 4.1;
  const bbsy90DayPct = override?.bbsy90DayPct ?? Number((rbaCashRatePct + 0.12).toFixed(2));
  const swap3YrPct = override?.swap3YrPct ?? Number((rbaCashRatePct - 0.28).toFixed(2));

  const curve: RbaCurvePoint[] = [];
  for (let m = 0; m <= 36; m += 3) {
    // Gentle forward path converging from 90d BBSY toward 3yr swap
    const t = m / 36;
    const base = Number((bbsy90DayPct + (swap3YrPct - bbsy90DayPct) * Math.min(1, t * 1.15)).toFixed(2));
    const hawkish = Number((base + 0.35 + 0.65 * Math.min(1, t * 1.4)).toFixed(2));
    const dovish = Number(Math.max(2.25, base - 0.25 - 0.5 * Math.min(1, t * 1.3)).toFixed(2));
    curve.push({
      month: m,
      label: `M${m}`,
      baseBbsyPct: base,
      hawkishBbsyPct: hawkish,
      dovishBbsyPct: dovish,
    });
  }

  return {
    asOfDate: override?.asOfDate ?? new Date().toISOString().slice(0, 10),
    provenance: override?.provenance ?? 'calibrated-au-curve',
    rbaCashRatePct,
    bbsy90DayPct,
    swap3YrPct,
    curve,
  };
}

export const AUSTRALIAN_CREDIT_DESKS: AustralianCreditDesk[] = [
  {
    id: 'big4-resi',
    name: 'Major Bank (Big 4) — Tier-1 Resi Dev',
    category: 'Major Bank',
    supportedExitModes: ['bts'],
    supportedAssets: ['apartments', 'townhouses', 'subdivision', 'mixed-use'],
    marginOverBbsyBps: 215,
    lineFeePct: 1.0,
    establishmentFeePct: 0.75,
    maxLtcPct: 65,
    maxLvrPct: 60,
    minPreSaleCoverPct: 100,
    minEquityPctOfTdc: 22,
    minDscrBtr: 1.4,
    mezzanineCoFundPct: 0,
    mezzanineRatePct: 0,
    turnaroundWeeks: 8,
    typicalTicketRange: '$8M – $120M',
    notes: 'Lowest cost of debt; requires 100% qualifying net pre-sale debt cover & Tier-1/2 fixed-price D&C builder.',
  },
  {
    id: 'big4-commercial',
    name: 'Major Bank — Commercial / Industrial Strata',
    category: 'Major Bank',
    supportedExitModes: ['bts', 'btr'],
    supportedAssets: ['commercial-industrial', 'mixed-use'],
    marginOverBbsyBps: 235,
    lineFeePct: 1.0,
    establishmentFeePct: 0.85,
    maxLtcPct: 65,
    maxLvrPct: 60,
    minPreSaleCoverPct: 65,
    minEquityPctOfTdc: 25,
    minDscrBtr: 1.45,
    mezzanineCoFundPct: 0,
    mezzanineRatePct: 0,
    turnaroundWeeks: 7,
    typicalTicketRange: '$5M – $85M',
    notes: 'Tailored to tilt-up industrial strata and commercial logistics with lower pre-sale / pre-lease hurdle.',
  },
  {
    id: 'tier2-domestic',
    name: 'Tier-2 Domestic Bank — Mid-Market Dev',
    category: 'Tier-2 Bank',
    supportedExitModes: ['bts'],
    supportedAssets: ['apartments', 'townhouses', 'subdivision', 'mixed-use', 'commercial-industrial'],
    marginOverBbsyBps: 275,
    lineFeePct: 1.15,
    establishmentFeePct: 1.0,
    maxLtcPct: 68,
    maxLvrPct: 65,
    minPreSaleCoverPct: 85,
    minEquityPctOfTdc: 20,
    minDscrBtr: 1.35,
    mezzanineCoFundPct: 0,
    mezzanineRatePct: 0,
    turnaroundWeeks: 6,
    typicalTicketRange: '$5M – $55M',
    notes: 'Pragmatic local credit committee; accepts 85% pre-sale cover and strong Tier-2/3 regional builders.',
  },
  {
    id: 'priv-credit-stretch',
    name: 'Institutional Private Credit — Senior Stretch',
    category: 'Private Credit',
    supportedExitModes: ['bts', 'btr'],
    supportedAssets: ['apartments', 'townhouses', 'subdivision', 'mixed-use', 'commercial-industrial'],
    marginOverBbsyBps: 455,
    lineFeePct: 1.35,
    establishmentFeePct: 1.5,
    maxLtcPct: 75,
    maxLvrPct: 68,
    minPreSaleCoverPct: 50,
    minEquityPctOfTdc: 15,
    minDscrBtr: 1.2,
    mezzanineCoFundPct: 0,
    mezzanineRatePct: 0,
    turnaroundWeeks: 3,
    typicalTicketRange: '$6M – $100M',
    notes: 'Cuts pre-sale threshold in half (50%) and boosts leverage to 75% LTC for faster site start & higher Equity IRR.',
  },
  {
    id: 'nonbank-zero-presale',
    name: 'Non-Bank — Fast-Track / Low Pre-Sale Construction',
    category: 'Private Credit',
    supportedExitModes: ['bts'],
    supportedAssets: ['apartments', 'townhouses', 'subdivision', 'mixed-use', 'commercial-industrial'],
    marginOverBbsyBps: 545,
    lineFeePct: 1.5,
    establishmentFeePct: 1.75,
    maxLtcPct: 78,
    maxLvrPct: 70,
    minPreSaleCoverPct: 20,
    minEquityPctOfTdc: 14,
    minDscrBtr: 1.15,
    mezzanineCoFundPct: 0,
    mezzanineRatePct: 0,
    turnaroundWeeks: 2,
    typicalTicketRange: '$4M – $65M',
    notes: 'Enables immediate construction start on boutique infill or completed-stock sales strategy with minimal pre-sales.',
  },
  {
    id: 'senior-plus-mezz',
    name: 'Non-Bank Senior + Mezzanine 80% LTC Stack',
    category: 'Private Credit',
    supportedExitModes: ['bts'],
    supportedAssets: ['apartments', 'townhouses', 'subdivision', 'mixed-use'],
    marginOverBbsyBps: 425,
    lineFeePct: 1.25,
    establishmentFeePct: 1.5,
    maxLtcPct: 80,
    maxLvrPct: 72,
    minPreSaleCoverPct: 60,
    minEquityPctOfTdc: 12,
    minDscrBtr: 1.2,
    mezzanineCoFundPct: 10,
    mezzanineRatePct: 14.5,
    turnaroundWeeks: 4,
    typicalTicketRange: '$10M – $90M',
    notes: 'Blended 70% senior + 10% mezzanine tranche minimising peak sponsor equity across multi-deal portfolios.',
  },
  {
    id: 'btr-const-to-perm',
    name: 'Institutional BTR Construction-to-Perm Debt',
    category: 'BTR Institutional',
    supportedExitModes: ['btr'],
    supportedAssets: ['apartments', 'mixed-use', 'townhouses'],
    marginOverBbsyBps: 245,
    lineFeePct: 1.0,
    establishmentFeePct: 0.9,
    maxLtcPct: 62,
    maxLvrPct: 60,
    minPreSaleCoverPct: 0,
    minEquityPctOfTdc: 25,
    minDscrBtr: 1.35,
    mezzanineCoFundPct: 0,
    mezzanineRatePct: 0,
    turnaroundWeeks: 7,
    typicalTicketRange: '$20M – $250M',
    notes: 'Zero pre-sales required; underwrites to stabilised Yield-on-Cost and 1.35x BTR takeout DSCR.',
  },
  {
    id: 'land-bridge',
    name: 'Private Credit — Land Bank / Pre-DA Bridge',
    category: 'Land Bridge',
    supportedExitModes: ['bts', 'btr'],
    supportedAssets: ['subdivision', 'apartments', 'townhouses', 'mixed-use', 'commercial-industrial'],
    marginOverBbsyBps: 435,
    lineFeePct: 1.25,
    establishmentFeePct: 1.5,
    maxLtcPct: 60,
    maxLvrPct: 55,
    minPreSaleCoverPct: 0,
    minEquityPctOfTdc: 30,
    minDscrBtr: 1.1,
    mezzanineCoFundPct: 0,
    mezzanineRatePct: 0,
    turnaroundWeeks: 2,
    typicalTicketRange: '$3M – $45M',
    notes: 'Short-term land settlement & DA uplift facility prior to construction takeout.',
  },
];

function buildDeskInputs(
  inputs: FeasibilityInputs,
  desk: AustralianCreditDesk,
  bbsy90DayPct: number,
): FeasibilityInputs {
  const seniorRatePct = Number((bbsy90DayPct + desk.marginOverBbsyBps / 100).toFixed(2));
  const seniorPct = desk.mezzanineCoFundPct > 0 ? Math.max(55, desk.maxLtcPct - desk.mezzanineCoFundPct) : desk.maxLtcPct;
  const mandate: LenderMandate = {
    profileId: desk.category === 'Major Bank' ? 'big4' : desk.category === 'Private Credit' ? 'non-bank' : 'custom',
    name: desk.name,
    maxLtcPct: desk.maxLtcPct,
    maxLvrPct: desk.maxLvrPct,
    minPreSaleCoverPct: desk.minPreSaleCoverPct,
    minEquityPctOfTdc: desk.minEquityPctOfTdc,
    minDscrBtr: desk.minDscrBtr,
    minCostToCompleteBufferPct: desk.category === 'Major Bank' ? 5.0 : 4.0,
    sunsetBufferMonths: desk.category === 'Major Bank' ? 4 : 3,
  };

  return {
    ...inputs,
    capitalStack: {
      ...inputs.capitalStack,
      seniorDebtEnabled: true,
      seniorMaxPct: seniorPct,
      seniorMaxLvrPct: desk.maxLvrPct,
      seniorInterestRatePct: seniorRatePct,
      seniorLineFeePct: desk.lineFeePct,
      seniorEstablishmentFeePct: desk.establishmentFeePct,
      mezzanineEnabled: desk.mezzanineCoFundPct > 0,
      mezzanineMaxPct: desk.mezzanineCoFundPct,
      mezzanineInterestRatePct: desk.mezzanineRatePct || inputs.capitalStack.mezzanineInterestRatePct,
    },
    lenderMandate: mandate,
  };
}

export function runCreditMarketAnalysis(
  inputs: FeasibilityInputs,
  macro: RbaMacroSnapshot,
  baseCf?: CashflowResult,
): CreditMarketReport {
  const resolvedBaseCf = baseCf ?? runCashflowModel(inputs);
  const currentMarginOverBbsy = Math.max(
    1.5,
    inputs.capitalStack.seniorInterestRatePct - macro.bbsy90DayPct,
  );

  const avgOf = (key: 'baseBbsyPct' | 'hawkishBbsyPct' | 'dovishBbsyPct') =>
    Number(
      (
        macro.curve.reduce((acc, p) => acc + p[key], 0) / Math.max(1, macro.curve.length)
      ).toFixed(2),
    );

  const regimes: Array<{ id: RateRegimeImpact['id']; label: string; bbsy: number }> = [
    { id: 'base', label: 'Market Forward Curve (Base)', bbsy: avgOf('baseBbsyPct') },
    { id: 'hawkish', label: 'Sticky Inflation (+100 bps Hawkish)', bbsy: avgOf('hawkishBbsyPct') },
    { id: 'dovish', label: 'RBA Easing Cycle (-75 bps Dovish)', bbsy: avgOf('dovishBbsyPct') },
  ];

  const regimeImpacts: RateRegimeImpact[] = regimes.map((reg) => {
    const effRate = Number((reg.bbsy + currentMarginOverBbsy).toFixed(2));
    const shifted: FeasibilityInputs = {
      ...inputs,
      capitalStack: {
        ...inputs.capitalStack,
        seniorInterestRatePct: effRate,
      },
    };
    const cf = runCashflowModel(shifted);
    const rlv = solveResidualLandValue(shifted, { maxIterations: 20, tolerancePct: 0.05 });
    return {
      id: reg.id,
      label: reg.label,
      avgBbsyPct: reg.bbsy,
      effectiveSeniorRatePct: effRate,
      totalFinanceAud: cf.costBreakdown.totalFinanceCostsAud,
      deltaFinanceVsBaseAud: cf.costBreakdown.totalFinanceCostsAud - resolvedBaseCf.costBreakdown.totalFinanceCostsAud,
      devMarginPct: cf.devMarginPct,
      equityIrrPct: cf.equityIrrPct,
      rlvAud: rlv.rlvAud,
    };
  });

  const deskMatches: CreditDeskMatchResult[] = AUSTRALIAN_CREDIT_DESKS.map((desk) => {
    const termSheetInputs = buildDeskInputs(inputs, desk, macro.bbsy90DayPct);
    const cf = runCashflowModel(termSheetInputs);
    const audit = runLenderCreditAudit(termSheetInputs, cf);

    const breachReasons = audit.checks
      .filter((c) => c.severity === 'breach')
      .map((c) => `${c.label}: ${c.measuredLabel} vs ${c.requiredLabel}`);

    if (!desk.supportedExitModes.includes(inputs.exitMode)) {
      breachReasons.unshift(`Exit mode ${inputs.exitMode.toUpperCase()} outside desk mandate`);
    }
    if (!desk.supportedAssets.includes(inputs.assetClass)) {
      breachReasons.unshift(`Asset class ${inputs.assetClass} outside desk mandate`);
    }

    const verdict: CreditDeskMatchResult['verdict'] =
      breachReasons.length === 0
        ? 'appetite'
        : breachReasons.length === 1 && desk.supportedExitModes.includes(inputs.exitMode)
          ? 'conditional'
          : 'decline';

    const allInRatePct = Number(
      (macro.bbsy90DayPct + desk.marginOverBbsyBps / 100 + desk.lineFeePct).toFixed(2),
    );

    return {
      desk,
      verdict,
      allInRatePct,
      passCount: audit.passCount,
      totalChecks: audit.checks.length,
      breachReasons,
      projectedMarginPct: cf.devMarginPct,
      projectedEquityIrrPct: cf.equityIrrPct,
      projectedPeakEquityAud: cf.peakEquityAud,
      projectedPeakDebtAud: cf.peakDebtAud,
      projectedFinanceAud: cf.costBreakdown.totalFinanceCostsAud,
      termSheetInputs,
    };
  }).sort((a, b) => {
    const rank = { appetite: 0, conditional: 1, decline: 2 };
    if (rank[a.verdict] !== rank[b.verdict]) return rank[a.verdict] - rank[b.verdict];
    return (b.projectedEquityIrrPct ?? -100) - (a.projectedEquityIrrPct ?? -100);
  });

  return {
    macro,
    regimeImpacts,
    deskMatches,
    recommendedDeskId: deskMatches[0]?.desk.id ?? 'priv-credit-stretch',
  };
}
