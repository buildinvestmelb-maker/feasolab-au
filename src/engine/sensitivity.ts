import { runCashflowModel } from './cashflowEngine';
import { solveResidualLandValue } from './solvers';
import type {
  BreakEvenThresholds,
  FeasibilityInputs,
  SensitivityCell,
  SensitivityMatrixResult,
  TornadoDriver,
} from './types';

function applyCostDelta(inputs: FeasibilityInputs, deltaPct: number): FeasibilityInputs {
  const m = Math.max(0.25, 1 + deltaPct / 100);
  return {
    ...inputs,
    stages: inputs.stages.map((s) => ({
      ...s,
      constructionRatePerSqmAud: s.constructionRatePerSqmAud * m,
      carBayCostAud: s.carBayCostAud * m,
      roadCostPerMAud: s.roadCostPerMAud * m,
    })),
    earthworks: {
      ...inputs.earthworks,
      cutRatePerM3Aud: inputs.earthworks.cutRatePerM3Aud * m,
      fillRatePerM3Aud: inputs.earthworks.fillRatePerM3Aud * m,
      spoilDisposalRatePerM3Aud: inputs.earthworks.spoilDisposalRatePerM3Aud * m,
      retainingRatePerMAud: inputs.earthworks.retainingRatePerMAud * m,
      directBulkOverrideAud:
        inputs.earthworks.directBulkOverrideAud !== null
          ? inputs.earthworks.directBulkOverrideAud * m
          : null,
      directRetainingOverrideAud:
        inputs.earthworks.directRetainingOverrideAud !== null
          ? inputs.earthworks.directRetainingOverrideAud * m
          : null,
    },
  };
}

function applyRevenueDelta(inputs: FeasibilityInputs, deltaPct: number): FeasibilityInputs {
  const m = Math.max(0.25, 1 + deltaPct / 100);
  return {
    ...inputs,
    stages: inputs.stages.map((s) => ({
      ...s,
      avgSalePriceAud: s.avgSalePriceAud * m,
    })),
    btr: {
      ...inputs.btr,
      avgWeeklyRentPerUnitAud: inputs.btr.avgWeeklyRentPerUnitAud * m,
      commercialRentPerSqmAnnualAud: inputs.btr.commercialRentPerSqmAnnualAud * m,
    },
  };
}

function applyRateAndDelayDelta(
  inputs: FeasibilityInputs,
  rateBps: number,
  delayMonths: number,
): FeasibilityInputs {
  const shift = Math.round(delayMonths);
  return {
    ...inputs,
    capitalStack: {
      ...inputs.capitalStack,
      seniorInterestRatePct: Math.max(0, inputs.capitalStack.seniorInterestRatePct + rateBps / 100),
      mezzanineInterestRatePct: Math.max(
        0,
        inputs.capitalStack.mezzanineInterestRatePct + rateBps / 100,
      ),
    },
    stages: inputs.stages.map((s) => ({
      ...s,
      salesStartMonth: Math.max(0, s.salesStartMonth + shift),
      settlementLagMonths: Math.max(0, s.settlementLagMonths + Math.max(0, shift)),
    })),
    btr: {
      ...inputs.btr,
      leaseUpMonths: Math.max(1, inputs.btr.leaseUpMonths + shift),
    },
  };
}

/**
 * Generates an interactive 5x5 two-way sensitivity heat matrix.
 */
export function buildSensitivityMatrix(
  inputs: FeasibilityInputs,
  mode: 'cost-vs-revenue' | 'rate-vs-delay' = 'cost-vs-revenue',
): SensitivityMatrixResult {
  if (mode === 'rate-vs-delay') {
    const rowDeltas = [-100, -50, 0, 100, 200]; // Interest bps
    const colDeltas = [-2, 0, 2, 4, 6]; // Delay months
    const cells: SensitivityCell[][] = rowDeltas.map((bps) =>
      colDeltas.map((delay) => {
        const mod = applyRateAndDelayDelta(inputs, bps, delay);
        const cf = runCashflowModel(mod);
        const rlv = solveResidualLandValue(mod, { maxIterations: 20, tolerancePct: 0.05 });
        return {
          rowDelta: bps,
          colDelta: delay,
          rlvAud: rlv.rlvAud,
          devMarginPct: cf.devMarginPct,
          equityIrrPct: cf.equityIrrPct,
          netProfitAud: cf.netProfitAud,
        };
      }),
    );
    return {
      mode,
      rowLabel: 'Interest Rate (bps)',
      colLabel: 'Programme Delay (mo)',
      rowDeltas,
      colDeltas,
      cells,
    };
  }

  const rowDeltas = [-10, -5, 0, 5, 10]; // Construction Cost %
  const colDeltas = [-10, -5, 0, 5, 10]; // Sales / Rent Revenue %
  const cells: SensitivityCell[][] = rowDeltas.map((cDelta) =>
    colDeltas.map((rDelta) => {
      const mod = applyRevenueDelta(applyCostDelta(inputs, cDelta), rDelta);
      const cf = runCashflowModel(mod);
      const rlv = solveResidualLandValue(mod, { maxIterations: 20, tolerancePct: 0.05 });
      return {
        rowDelta: cDelta,
        colDelta: rDelta,
        rlvAud: rlv.rlvAud,
        devMarginPct: cf.devMarginPct,
        equityIrrPct: cf.equityIrrPct,
        netProfitAud: cf.netProfitAud,
      };
    }),
  );

  return {
    mode,
    rowLabel: 'Build Cost (%)',
    colLabel: inputs.exitMode === 'btr' ? 'Rent Revenue (%)' : 'End Sales (%)',
    rowDeltas,
    colDeltas,
    cells,
  };
}

/**
 * Exact Walk-Away Break-Even Thresholds (where Net Profit hits $0 / Dev Margin = 0%).
 */
export function computeBreakEvenThresholds(inputs: FeasibilityInputs): BreakEvenThresholds {
  const baseProfit = runCashflowModel(inputs).netProfitAud;
  if (baseProfit <= 0) {
    return {
      maxCostOverrunPct: 0,
      maxSalesDropPct: 0,
      maxInterestRateRiseBps: 0,
      maxDelayMonths: 0,
    };
  }

  const bisectZero = (
    loStart: number,
    hiStart: number,
    evalProfit: (x: number) => number,
  ): number | null => {
    if (evalProfit(hiStart) > 0) return null;
    let lo = loStart;
    let hi = hiStart;
    for (let i = 0; i < 22; i++) {
      const mid = 0.5 * (lo + hi);
      if (evalProfit(mid) > 0) lo = mid;
      else hi = mid;
    }
    return 0.5 * (lo + hi);
  };

  const maxCostOverrunPct = bisectZero(0, 120, (pct) =>
    runCashflowModel(applyCostDelta(inputs, pct)).netProfitAud,
  );
  const maxSalesDropPct = bisectZero(0, 65, (pct) =>
    runCashflowModel(applyRevenueDelta(inputs, -pct)).netProfitAud,
  );
  const maxInterestRateRiseBps = bisectZero(0, 2000, (bps) =>
    runCashflowModel(applyRateAndDelayDelta(inputs, bps, 0)).netProfitAud,
  );

  let maxDelayMonths: number | null = null;
  for (let m = 1; m <= 36; m++) {
    if (runCashflowModel(applyRateAndDelayDelta(inputs, 0, m)).netProfitAud <= 0) {
      maxDelayMonths = m;
      break;
    }
  }

  return {
    maxCostOverrunPct:
      maxCostOverrunPct !== null ? Number(maxCostOverrunPct.toFixed(1)) : null,
    maxSalesDropPct:
      maxSalesDropPct !== null ? Number(maxSalesDropPct.toFixed(1)) : null,
    maxInterestRateRiseBps:
      maxInterestRateRiseBps !== null ? Math.round(maxInterestRateRiseBps) : null,
    maxDelayMonths,
  };
}

/**
 * Deterministic 1-way Deal-Breaker Tornado Drivers ranked by RLV spread ($).
 */
export function buildTornadoSensitivity(inputs: FeasibilityInputs): TornadoDriver[] {
  const baseRlv = solveResidualLandValue(inputs, {
    maxIterations: 28,
    tolerancePct: 0.02,
  }).rlvAud;

  const costVol = Math.max(2, inputs.monteCarlo.constructionCostVolPct);
  const priceVol = Math.max(2, inputs.monteCarlo.salePriceVolPct);
  const rateBps = Math.max(50, inputs.monteCarlo.interestRateVolBps);
  const delayMo = Math.max(1, Math.round(inputs.monteCarlo.salesDelayVolMonths));

  const specs: Array<{
    id: string;
    label: string;
    unitLabel: string;
    lowInputLabel: string;
    highInputLabel: string;
    lowInputs: FeasibilityInputs;
    highInputs: FeasibilityInputs;
  }> = [
    {
      id: 'sales',
      label: inputs.exitMode === 'btr' ? 'Stabilised Rent' : 'End Sale Price',
      unitLabel: `±${priceVol}%`,
      lowInputLabel: `-${priceVol}%`,
      highInputLabel: `+${priceVol}%`,
      lowInputs: applyRevenueDelta(inputs, -priceVol),
      highInputs: applyRevenueDelta(inputs, priceVol),
    },
    {
      id: 'construction',
      label: 'Construction & Civil Cost',
      unitLabel: `±${costVol}%`,
      lowInputLabel: `+${costVol}%`,
      highInputLabel: `-${costVol}%`,
      lowInputs: applyCostDelta(inputs, costVol),
      highInputs: applyCostDelta(inputs, -costVol),
    },
    {
      id: 'interest',
      label: 'Senior & Mezz Interest Rate',
      unitLabel: `±${rateBps} bps`,
      lowInputLabel: `+${rateBps} bps`,
      highInputLabel: `-${rateBps} bps`,
      lowInputs: applyRateAndDelayDelta(inputs, rateBps, 0),
      highInputs: applyRateAndDelayDelta(inputs, -rateBps, 0),
    },
    {
      id: 'delay',
      label: 'Approval / Sales Timing',
      unitLabel: `±${delayMo} mo`,
      lowInputLabel: `+${delayMo} mo delay`,
      highInputLabel: `-${delayMo} mo faster`,
      lowInputs: applyRateAndDelayDelta(inputs, 0, delayMo),
      highInputs: applyRateAndDelayDelta(inputs, 0, -delayMo),
    },
  ];

  if (inputs.exitMode === 'btr') {
    const capVolBps = Math.max(25, inputs.monteCarlo.capRateVolBps);
    specs.push({
      id: 'cap-rate',
      label: 'Exit Cap Rate (BTR)',
      unitLabel: `±${capVolBps} bps`,
      lowInputLabel: `+${capVolBps} bps`,
      highInputLabel: `-${capVolBps} bps`,
      lowInputs: {
        ...inputs,
        btr: { ...inputs.btr, stabilisedCapRatePct: inputs.btr.stabilisedCapRatePct + capVolBps / 100 },
      },
      highInputs: {
        ...inputs,
        btr: {
          ...inputs.btr,
          stabilisedCapRatePct: Math.max(1.5, inputs.btr.stabilisedCapRatePct - capVolBps / 100),
        },
      },
    });
  }

  return specs
    .map((sp) => {
      const lowRlv = solveResidualLandValue(sp.lowInputs, {
        maxIterations: 24,
        tolerancePct: 0.04,
      }).rlvAud;
      const highRlv = solveResidualLandValue(sp.highInputs, {
        maxIterations: 24,
        tolerancePct: 0.04,
      }).rlvAud;
      return {
        id: sp.id,
        label: sp.label,
        unitLabel: sp.unitLabel,
        lowInputLabel: sp.lowInputLabel,
        highInputLabel: sp.highInputLabel,
        baseRlvAud: baseRlv,
        lowRlvAud: lowRlv,
        highRlvAud: highRlv,
        downsideDeltaAud: lowRlv - baseRlv,
        upsideDeltaAud: highRlv - baseRlv,
        spreadAud: Math.abs(highRlv - lowRlv),
      };
    })
    .sort((a, b) => b.spreadAud - a.spreadAud);
}
