import type {
  CashflowResult,
  CovenantSeverity,
  FeasibilityInputs,
  LenderAuditResult,
  LenderCovenantCheck,
  LenderMandate,
  LenderProfileId,
} from './types';

export const LENDER_MANDATE_PRESETS: Record<LenderProfileId, LenderMandate> = {
  big4: {
    profileId: 'big4',
    name: 'Major Bank (Big 4)',
    maxLtcPct: 65,
    maxLvrPct: 60,
    minPreSaleCoverPct: 100,
    minEquityPctOfTdc: 25,
    minDscrBtr: 1.35,
    minCostToCompleteBufferPct: 5,
    sunsetBufferMonths: 6,
  },
  'non-bank': {
    profileId: 'non-bank',
    name: 'Non-Bank / Private Credit',
    maxLtcPct: 75,
    maxLvrPct: 68,
    minPreSaleCoverPct: 50,
    minEquityPctOfTdc: 15,
    minDscrBtr: 1.15,
    minCostToCompleteBufferPct: 3.5,
    sunsetBufferMonths: 3,
  },
  custom: {
    profileId: 'custom',
    name: 'Custom Credit Mandate',
    maxLtcPct: 70,
    maxLvrPct: 65,
    minPreSaleCoverPct: 80,
    minEquityPctOfTdc: 20,
    minDscrBtr: 1.25,
    minCostToCompleteBufferPct: 5,
    sunsetBufferMonths: 4,
  },
};

function severityMaxCap(measured: number, limit: number, warnBand: number): CovenantSeverity {
  if (measured > limit + 0.05) return 'breach';
  if (measured > limit - warnBand) return 'warn';
  return 'pass';
}

function severityMinFloor(measured: number, floor: number, warnBand: number): CovenantSeverity {
  if (measured < floor - 0.05) return 'breach';
  if (measured < floor + warnBand) return 'warn';
  return 'pass';
}

/**
 * Evaluates live deal cashflow against Australian construction lender credit policies.
 */
export function runLenderCreditAudit(
  inputs: FeasibilityInputs,
  result: CashflowResult,
): LenderAuditResult {
  const m = inputs.lenderMandate;
  const checks: LenderCovenantCheck[] = [];

  // 1. Peak Debt LTC %
  const ltcSev = severityMaxCap(result.peakLtcPct, m.maxLtcPct, 2.5);
  checks.push({
    id: 'ltc',
    label: 'Peak Debt LTC',
    measuredLabel: `${result.peakLtcPct.toFixed(1)}%`,
    requiredLabel: `<= ${m.maxLtcPct.toFixed(0)}%`,
    measuredValue: result.peakLtcPct,
    requiredValue: m.maxLtcPct,
    severity: ltcSev,
    detail:
      ltcSev === 'breach'
        ? `Peak debt exceeds ${m.name} LTC cap by ${(result.peakLtcPct - m.maxLtcPct).toFixed(1)}%.`
        : 'Total debt sits inside maximum Loan-to-Cost ceiling.',
  });

  // 2. Peak Debt LVR % (on Net Realisation / Terminal Value ex-GST)
  const lvrSev = severityMaxCap(result.peakLvrPct, m.maxLvrPct, 2.5);
  checks.push({
    id: 'lvr',
    label: 'Peak Debt LVR (ex-GST)',
    measuredLabel: `${result.peakLvrPct.toFixed(1)}%`,
    requiredLabel: `<= ${m.maxLvrPct.toFixed(0)}%`,
    measuredValue: result.peakLvrPct,
    requiredValue: m.maxLvrPct,
    severity: lvrSev,
    detail:
      lvrSev === 'breach'
        ? `Peak debt exceeds LVR ceiling by ${(result.peakLvrPct - m.maxLvrPct).toFixed(1)}%.`
        : 'End-value LVR headroom satisfies credit policy.',
  });

  // 3. Net Pre-Sale Senior Debt Cover (BTS) OR Stabilised DSCR (BTR)
  const sellingCostRatio =
    inputs.exitMode === 'bts'
      ? Math.max(0, (inputs.agentCommissionPct + inputs.marketingPct) / 100)
      : 0;
  const netSalesPoolForPreSale =
    result.gst.netRealisationExclGstAud * Math.max(0.5, 1 - sellingCostRatio);
  const preSaleFraction = Math.min(1, Math.max(0, inputs.preSaleCoverageInputPct / 100));
  const netPreSalesAud = netSalesPoolForPreSale * preSaleFraction;
  const netPreSaleCoverPct =
    result.peakSeniorDebtAud > 1
      ? (netPreSalesAud / result.peakSeniorDebtAud) * 100
      : 100;

  const avgNetSalePerUnit =
    result.totalLotsOrUnits > 0 ? netSalesPoolForPreSale / result.totalLotsOrUnits : 0;
  const requiredPreSaleUnits =
    inputs.exitMode === 'bts' && avgNetSalePerUnit > 0 && result.peakSeniorDebtAud > 0
      ? Math.min(
          result.totalLotsOrUnits,
          Math.ceil(
            (result.peakSeniorDebtAud * (m.minPreSaleCoverPct / 100)) / avgNetSalePerUnit,
          ),
        )
      : 0;

  if (inputs.exitMode === 'bts') {
    const psSev =
      result.peakSeniorDebtAud <= 1
        ? 'pass'
        : severityMinFloor(netPreSaleCoverPct, m.minPreSaleCoverPct, 5);
    checks.push({
      id: 'presale',
      label: 'Net Pre-Sale Debt Cover',
      measuredLabel: `${netPreSaleCoverPct.toFixed(0)}%`,
      requiredLabel: `>= ${m.minPreSaleCoverPct.toFixed(0)}%`,
      measuredValue: netPreSaleCoverPct,
      requiredValue: m.minPreSaleCoverPct,
      severity: psSev,
      detail:
        psSev === 'breach'
          ? `Need ${requiredPreSaleUnits} qualifying net pre-sales to satisfy ${m.minPreSaleCoverPct}% senior debt cover.`
          : `Qualifying pre-sales cover ${netPreSaleCoverPct.toFixed(0)}% of peak senior facility.`,
    });
  } else {
    const dscrSev = severityMinFloor(result.btr.stabilisedDscr, m.minDscrBtr, 0.1);
    checks.push({
      id: 'dscr',
      label: 'Stabilised BTR DSCR',
      measuredLabel: `${result.btr.stabilisedDscr.toFixed(2)}x`,
      requiredLabel: `>= ${m.minDscrBtr.toFixed(2)}x`,
      measuredValue: result.btr.stabilisedDscr,
      requiredValue: m.minDscrBtr,
      severity: dscrSev,
      detail:
        dscrSev === 'breach'
          ? `Stabilised NOI falls short of ${m.minDscrBtr.toFixed(2)}x takeout debt service cover.`
          : `Stabilised ICR ${result.btr.stabilisedIcr.toFixed(2)}x / DSCR ${result.btr.stabilisedDscr.toFixed(2)}x supports refinance takeout.`,
    });
  }

  // 4. Developer Equity-In-First % of TDC
  const equityPctOfTdc =
    result.totalDevelopmentCostAud > 0
      ? (result.peakEquityAud / result.totalDevelopmentCostAud) * 100
      : 0;
  const eqSev = severityMinFloor(equityPctOfTdc, m.minEquityPctOfTdc, 2);
  checks.push({
    id: 'equity-first',
    label: 'Developer Equity-In-First',
    measuredLabel: `${equityPctOfTdc.toFixed(1)}% TDC`,
    requiredLabel: `>= ${m.minEquityPctOfTdc.toFixed(0)}% TDC`,
    measuredValue: equityPctOfTdc,
    requiredValue: m.minEquityPctOfTdc,
    severity: eqSev,
    detail:
      eqSev === 'breach'
        ? 'Contributed equity sits below minimum skin-in-the-game policy.'
        : 'Equity commitment meets upfront lender contribution floor.',
  });

  // 5. Cost-to-Complete Contingency Buffer
  const contSev = severityMinFloor(inputs.contingencyPct, m.minCostToCompleteBufferPct, 0.75);
  checks.push({
    id: 'contingency',
    label: 'Cost-to-Complete Buffer',
    measuredLabel: `${inputs.contingencyPct.toFixed(1)}%`,
    requiredLabel: `>= ${m.minCostToCompleteBufferPct.toFixed(1)}%`,
    measuredValue: inputs.contingencyPct,
    requiredValue: m.minCostToCompleteBufferPct,
    severity: contSev,
    detail:
      contSev === 'breach'
        ? 'QS contingency falls below lender Cost-to-Complete floor.'
        : 'Construction contingency satisfies QS credit buffer.',
  });

  // 6. Programme / Sunset Clause Headroom (BTS) or Yield Spread (BTR)
  if (inputs.exitMode === 'bts') {
    const latestSettle = inputs.stages.reduce(
      (maxM, s) => Math.max(maxM, s.salesStartMonth + s.settlementLagMonths + s.salesMonths),
      12,
    );
    const sunsetHeadroom = inputs.sunsetClauseMonths - latestSettle;
    const sunSev = severityMinFloor(sunsetHeadroom, m.sunsetBufferMonths, 2);
    checks.push({
      id: 'sunset',
      label: 'Sunset Clause Headroom',
      measuredLabel: `${sunsetHeadroom >= 0 ? '+' : ''}${sunsetHeadroom} mo`,
      requiredLabel: `>= +${m.sunsetBufferMonths} mo`,
      measuredValue: sunsetHeadroom,
      requiredValue: m.sunsetBufferMonths,
      severity: sunSev,
      detail:
        sunSev === 'breach'
          ? 'Programme risks tripping pre-sale sunset clauses on minor authority or build delays.'
          : 'Adequate buffer between final settlement and contract sunset date.',
    });
  } else {
    const spreadBps = result.btr.valueSpreadBps;
    const spSev = severityMinFloor(spreadBps, 100, 35);
    checks.push({
      id: 'yoc-spread',
      label: 'YoC vs Cap Rate Spread',
      measuredLabel: `${spreadBps >= 0 ? '+' : ''}${spreadBps} bps`,
      requiredLabel: '>= +100 bps',
      measuredValue: spreadBps,
      requiredValue: 100,
      severity: spSev,
      detail:
        spSev === 'breach'
          ? 'Development yield spread over exit cap rate is too thin for takeout valuation risk.'
          : 'Healthy development yield spread supports institutional refinance.',
    });
  }

  // 7. Commercial Viability Floor (Positive Margin >= 12% for Big 4, >= 10% Non-Bank)
  const minMargin = m.profileId === 'big4' ? 15 : 10;
  const marginSev = severityMinFloor(result.devMarginPct, minMargin, 2.5);
  checks.push({
    id: 'margin-floor',
    label: 'Credit Margin Buffer',
    measuredLabel: `${result.devMarginPct.toFixed(1)}%`,
    requiredLabel: `>= ${minMargin}%`,
    measuredValue: result.devMarginPct,
    requiredValue: minMargin,
    severity: marginSev,
    detail:
      marginSev === 'breach'
        ? `Dev Margin sits below ${minMargin}% credit committee minimum.`
        : 'Development margin provides sufficient profit buffer against cost drift.',
  });

  const breachCount = checks.filter((c) => c.severity === 'breach').length;
  const warnCount = checks.filter((c) => c.severity === 'warn').length;
  const passCount = checks.filter((c) => c.severity === 'pass').length;

  const verdict =
    breachCount > 0 ? 'breach' : warnCount > 0 ? 'conditional' : 'bankable';

  return {
    profileId: m.profileId,
    profileName: m.name,
    verdict,
    breachCount,
    warnCount,
    passCount,
    netPreSaleCoverPct,
    requiredPreSaleUnits,
    checks,
  };
}
