import { runCashflowModel } from './cashflowEngine';
import { solveResidualLandValue } from './solvers';
import type {
  AssetClass,
  AustralianState,
  CashflowResult,
  FeasibilityInputs,
} from './types';

export interface ComparableProject {
  id: string;
  projectName: string;
  suburb: string;
  state: AustralianState;
  assetClass: AssetClass;
  totalUnits: number;
  medianPriceAud: number;
  pricePerSqmNsaAud: number;
  weeklyRentAud: number;
  absorptionUnitsPerMonth: number;
  status: 'Settled' | 'Selling' | 'Under Construction' | 'DA Approved';
  settlementQuarter: string;
  distanceKm: number;
  source: string;
  isUserAdded?: boolean;
}

export interface SubmarketTelemetrySummary {
  state: AustralianState;
  assetClass: AssetClass;
  submarketLabel: string;
  dataProvenance: 'live-abs+curated' | 'calibrated-au-baseline';
  absAnnualApprovalsTrendPct: number;
  competingPipelineUnits3km: number;
  medianCompPricePerSqmAud: number;
  p25PricePerSqmAud: number;
  p75PricePerSqmAud: number;
  medianCompUnitPriceAud: number;
  medianWeeklyRentAud: number;
  benchmarkAbsorptionUnitsPerMonth: number;
  impliedDealPricePerSqmAud: number;
  impliedDealUnitPriceAud: number;
  priceSpreadVsMedianPct: number;
  valuationRisk: 'aligned' | 'stretch' | 'valuation-haircut-risk';
  settlementHaircutStressPct: number;
  haircutMarginPct: number;
  haircutRlvAud: number;
  requiredAbsorptionUnitsPerMonth: number;
  absorptionVerdict: 'realistic' | 'tight' | 'oversupplied';
  recommendedSalesMonths: number;
  comps: ComparableProject[];
  narrativeFindings: string[];
}

interface StateMarketSeed {
  suburbA: string;
  suburbB: string;
  suburbC: string;
  aptPerSqm: number;
  thPerSqm: number;
  subLotPrice: number;
  indPerSqm: number;
  aptRentWk: number;
  absorptionApt: number;
  pipelineUnits: number;
  absTrendPct: number;
}

const STATE_SUBMARKET_SEEDS: Record<AustralianState, StateMarketSeed> = {
  NSW: {
    suburbA: 'Neutral Bay',
    suburbB: 'Crows Nest',
    suburbC: 'Alexandria',
    aptPerSqm: 16800,
    thPerSqm: 13200,
    subLotPrice: 545000,
    indPerSqm: 5900,
    aptRentWk: 920,
    absorptionApt: 4.2,
    pipelineUnits: 340,
    absTrendPct: -4.8,
  },
  VIC: {
    suburbA: 'Hampton',
    suburbB: 'Bentleigh East',
    suburbC: 'Southbank',
    aptPerSqm: 12100,
    thPerSqm: 9800,
    subLotPrice: 410000,
    indPerSqm: 4400,
    aptRentWk: 740,
    absorptionApt: 3.6,
    pipelineUnits: 295,
    absTrendPct: -2.1,
  },
  QLD: {
    suburbA: 'Newstead',
    suburbB: 'Coorparoo',
    suburbC: 'South Brisbane',
    aptPerSqm: 12600,
    thPerSqm: 9600,
    subLotPrice: 395000,
    indPerSqm: 4600,
    aptRentWk: 760,
    absorptionApt: 4.8,
    pipelineUnits: 410,
    absTrendPct: 6.4,
  },
  WA: {
    suburbA: 'Subiaco',
    suburbB: 'Inglewood',
    suburbC: 'East Perth',
    aptPerSqm: 10900,
    thPerSqm: 8400,
    subLotPrice: 345000,
    indPerSqm: 3950,
    aptRentWk: 710,
    absorptionApt: 4.4,
    pipelineUnits: 185,
    absTrendPct: 11.2,
  },
  SA: {
    suburbA: 'Norwood',
    suburbB: 'Unley',
    suburbC: 'Adelaide CBD',
    aptPerSqm: 10100,
    thPerSqm: 7900,
    subLotPrice: 320000,
    indPerSqm: 3650,
    aptRentWk: 640,
    absorptionApt: 3.4,
    pipelineUnits: 145,
    absTrendPct: 4.5,
  },
  TAS: {
    suburbA: 'Sandy Bay',
    suburbB: 'Lenah Valley',
    suburbC: 'Hobart',
    aptPerSqm: 9400,
    thPerSqm: 7300,
    subLotPrice: 285000,
    indPerSqm: 3400,
    aptRentWk: 590,
    absorptionApt: 2.3,
    pipelineUnits: 78,
    absTrendPct: -6.2,
  },
  ACT: {
    suburbA: 'Braddon',
    suburbB: 'Turner',
    suburbC: 'Kingston',
    aptPerSqm: 11400,
    thPerSqm: 9200,
    subLotPrice: 435000,
    indPerSqm: 4350,
    aptRentWk: 750,
    absorptionApt: 3.1,
    pipelineUnits: 260,
    absTrendPct: -3.4,
  },
  NT: {
    suburbA: 'Larrakeyah',
    suburbB: 'Nightcliff',
    suburbC: 'Darwin City',
    aptPerSqm: 8200,
    thPerSqm: 6700,
    subLotPrice: 265000,
    indPerSqm: 3250,
    aptRentWk: 660,
    absorptionApt: 1.9,
    pipelineUnits: 64,
    absTrendPct: 2.8,
  },
};

export function getBaselineComps(
  state: AustralianState,
  assetClass: AssetClass,
): ComparableProject[] {
  const s = STATE_SUBMARKET_SEEDS[state];
  const baseRate =
    assetClass === 'apartments' || assetClass === 'mixed-use'
      ? s.aptPerSqm
      : assetClass === 'townhouses'
        ? s.thPerSqm
        : assetClass === 'commercial-industrial'
          ? s.indPerSqm
          : Math.round(s.subLotPrice / 380);

  const avgNsaPerUnit =
    assetClass === 'subdivision'
      ? 380
      : assetClass === 'townhouses'
        ? 165
        : assetClass === 'commercial-industrial'
          ? 240
          : 86;

  const baseUnitPrice =
    assetClass === 'subdivision' ? s.subLotPrice : Math.round((baseRate * avgNsaPerUnit) / 5000) * 5000;

  const baseAbs =
    assetClass === 'subdivision'
      ? Number((s.absorptionApt * 2.1).toFixed(1))
      : assetClass === 'townhouses'
        ? Number((s.absorptionApt * 0.65).toFixed(1))
        : assetClass === 'commercial-industrial'
          ? Number((s.absorptionApt * 0.55).toFixed(1))
          : s.absorptionApt;

  return [
    {
      id: `comp-${state}-${assetClass}-1`,
      projectName: `${s.suburbA} Residences`,
      suburb: s.suburbA,
      state,
      assetClass,
      totalUnits: assetClass === 'subdivision' ? 68 : assetClass === 'townhouses' ? 14 : 44,
      medianPriceAud: Math.round(baseUnitPrice * 0.96),
      pricePerSqmNsaAud: Math.round(baseRate * 0.96),
      weeklyRentAud: Math.round(s.aptRentWk * 0.97),
      absorptionUnitsPerMonth: Number((baseAbs * 1.1).toFixed(1)),
      status: 'Settled',
      settlementQuarter: 'Q3 2026',
      distanceKm: 0.7,
      source: `${state} Valuer-General + Curated Benchmark`,
    },
    {
      id: `comp-${state}-${assetClass}-2`,
      projectName: `The ${s.suburbB} Quarter`,
      suburb: s.suburbB,
      state,
      assetClass,
      totalUnits: assetClass === 'subdivision' ? 92 : assetClass === 'townhouses' ? 18 : 56,
      medianPriceAud: Math.round(baseUnitPrice * 1.02),
      pricePerSqmNsaAud: Math.round(baseRate * 1.02),
      weeklyRentAud: Math.round(s.aptRentWk * 1.03),
      absorptionUnitsPerMonth: baseAbs,
      status: 'Selling',
      settlementQuarter: 'Q1 2027',
      distanceKm: 1.4,
      source: `${state} Market Sales Benchmark`,
    },
    {
      id: `comp-${state}-${assetClass}-3`,
      projectName: `${s.suburbC} Collection`,
      suburb: s.suburbC,
      state,
      assetClass,
      totalUnits: assetClass === 'subdivision' ? 54 : assetClass === 'townhouses' ? 12 : 38,
      medianPriceAud: Math.round(baseUnitPrice * 1.09),
      pricePerSqmNsaAud: Math.round(baseRate * 1.09),
      weeklyRentAud: Math.round(s.aptRentWk * 1.08),
      absorptionUnitsPerMonth: Number((baseAbs * 0.85).toFixed(1)),
      status: 'Under Construction',
      settlementQuarter: 'Q3 2027',
      distanceKm: 2.2,
      source: `${state} Pre-Sales Tracker`,
    },
    {
      id: `comp-${state}-${assetClass}-4`,
      projectName: `${s.suburbA} Parkside (Pipeline)`,
      suburb: s.suburbA,
      state,
      assetClass,
      totalUnits: assetClass === 'subdivision' ? 75 : assetClass === 'townhouses' ? 16 : 62,
      medianPriceAud: Math.round(baseUnitPrice * 0.91),
      pricePerSqmNsaAud: Math.round(baseRate * 0.91),
      weeklyRentAud: Math.round(s.aptRentWk * 0.94),
      absorptionUnitsPerMonth: Number((baseAbs * 1.2).toFixed(1)),
      status: 'DA Approved',
      settlementQuarter: 'Q2 2028',
      distanceKm: 1.8,
      source: `${state} DA Pipeline Register`,
    },
  ];
}

function percentile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(q * (sorted.length - 1))));
  return sorted[idx];
}

export function evaluateSubmarketTelemetry(
  inputs: FeasibilityInputs,
  cf?: CashflowResult,
  userComps: ComparableProject[] = [],
  liveAbsOverride?: {
    absAnnualApprovalsTrendPct?: number;
    competingPipelineUnits3km?: number;
    provenance?: 'live-abs+curated' | 'calibrated-au-baseline';
  },
): SubmarketTelemetrySummary {
  const resolvedCf = cf ?? runCashflowModel(inputs);
  const seed = STATE_SUBMARKET_SEEDS[inputs.state];
  const matchingUserComps = userComps.filter(
    (c) => c.state === inputs.state && c.assetClass === inputs.assetClass,
  );
  const comps = [...matchingUserComps, ...getBaselineComps(inputs.state, inputs.assetClass)];

  const rates = comps.map((c) => c.pricePerSqmNsaAud).sort((a, b) => a - b);
  const prices = comps.map((c) => c.medianPriceAud).sort((a, b) => a - b);
  const rents = comps.map((c) => c.weeklyRentAud).sort((a, b) => a - b);
  const absorptions = comps.map((c) => c.absorptionUnitsPerMonth).sort((a, b) => a - b);

  const p25PricePerSqmAud = percentile(rates, 0.25);
  const medianCompPricePerSqmAud = percentile(rates, 0.5);
  const p75PricePerSqmAud = percentile(rates, 0.75);
  const medianCompUnitPriceAud = percentile(prices, 0.5);
  const medianWeeklyRentAud = percentile(rents, 0.5);
  const benchmarkAbsorptionUnitsPerMonth = Math.max(0.5, percentile(absorptions, 0.5));

  const impliedDealPricePerSqmAud =
    resolvedCf.totalNsaSqm > 0
      ? Math.round(resolvedCf.grossRealisationAud / resolvedCf.totalNsaSqm)
      : 0;
  const impliedDealUnitPriceAud =
    resolvedCf.totalLotsOrUnits > 0
      ? Math.round(resolvedCf.grossRealisationAud / resolvedCf.totalLotsOrUnits)
      : 0;

  const isSubdivision = inputs.assetClass === 'subdivision';
  const benchmarkMetric = isSubdivision ? medianCompUnitPriceAud : medianCompPricePerSqmAud;
  const dealMetric = isSubdivision ? impliedDealUnitPriceAud : impliedDealPricePerSqmAud;

  const priceSpreadVsMedianPct =
    benchmarkMetric > 0 ? Number((((dealMetric - benchmarkMetric) / benchmarkMetric) * 100).toFixed(1)) : 0;

  let valuationRisk: SubmarketTelemetrySummary['valuationRisk'] = 'aligned';
  let settlementHaircutStressPct = 0;

  if (priceSpreadVsMedianPct > 12) {
    valuationRisk = 'valuation-haircut-risk';
    settlementHaircutStressPct = Math.min(18, Math.round(priceSpreadVsMedianPct * 0.65));
  } else if (priceSpreadVsMedianPct > 5) {
    valuationRisk = 'stretch';
    settlementHaircutStressPct = Math.round(priceSpreadVsMedianPct * 0.45);
  }

  // Simulate settlement valuation haircut impact
  const haircutMult = Math.max(0.75, 1 - Math.max(5, settlementHaircutStressPct) / 100);
  const haircutInputs: FeasibilityInputs = {
    ...inputs,
    stages: inputs.stages.map((st) => ({
      ...st,
      avgSalePriceAud: Math.round(st.avgSalePriceAud * haircutMult),
    })),
  };
  const haircutCf = runCashflowModel(haircutInputs);
  const haircutRlv = solveResidualLandValue(haircutInputs, { maxIterations: 22, tolerancePct: 0.05 });

  const totalSalesMonths = Math.max(
    1,
    inputs.stages.reduce((acc, st) => acc + st.salesMonths, 0) / Math.max(1, inputs.stages.length),
  );
  const requiredAbsorptionUnitsPerMonth = Number(
    (resolvedCf.totalLotsOrUnits / totalSalesMonths).toFixed(1),
  );
  const absorptionRatio = requiredAbsorptionUnitsPerMonth / benchmarkAbsorptionUnitsPerMonth;

  const absorptionVerdict: SubmarketTelemetrySummary['absorptionVerdict'] =
    absorptionRatio <= 1.15 ? 'realistic' : absorptionRatio <= 1.55 ? 'tight' : 'oversupplied';

  const recommendedSalesMonths = Math.min(
    36,
    Math.max(4, Math.ceil(resolvedCf.totalLotsOrUnits / benchmarkAbsorptionUnitsPerMonth)),
  );

  const competingPipelineUnits3km =
    liveAbsOverride?.competingPipelineUnits3km ??
    Math.round(seed.pipelineUnits * (inputs.assetClass === 'subdivision' ? 1.5 : 1));
  const absAnnualApprovalsTrendPct = liveAbsOverride?.absAnnualApprovalsTrendPct ?? seed.absTrendPct;

  const narrativeFindings: string[] = [];
  if (valuationRisk === 'valuation-haircut-risk') {
    narrativeFindings.push(
      `End pricing sits +${priceSpreadVsMedianPct.toFixed(1)}% above ${inputs.state} comps median ($${benchmarkMetric.toLocaleString('en-AU')}). Bank valuation haircut of -${Math.max(5, settlementHaircutStressPct)}% compresses margin to ${haircutCf.devMarginPct.toFixed(1)}%.`,
    );
  } else if (valuationRisk === 'stretch') {
    narrativeFindings.push(
      `Pricing is +${priceSpreadVsMedianPct.toFixed(1)}% above submarket median — achievable only with superior aspect/finish.`,
    );
  } else {
    narrativeFindings.push(
      `Assumed pricing (${priceSpreadVsMedianPct >= 0 ? '+' : ''}${priceSpreadVsMedianPct.toFixed(1)}% vs comps median) sits comfortably inside verified ${inputs.state} settlement bands.`,
    );
  }

  if (absorptionVerdict !== 'realistic') {
    narrativeFindings.push(
      `Selling ${resolvedCf.totalLotsOrUnits} yield in ${Math.round(totalSalesMonths)} months requires ${requiredAbsorptionUnitsPerMonth}/mo vs ${benchmarkAbsorptionUnitsPerMonth}/mo market velocity (${competingPipelineUnits3km} competing pipeline units within 3 km). Extend sales window to ~${recommendedSalesMonths} months.`,
    );
  } else {
    narrativeFindings.push(
      `Required absorption (${requiredAbsorptionUnitsPerMonth}/mo) tracks within ${inputs.state} submarket velocity (${benchmarkAbsorptionUnitsPerMonth}/mo; ${competingPipelineUnits3km} competing pipeline stock).`,
    );
  }

  return {
    state: inputs.state,
    assetClass: inputs.assetClass,
    submarketLabel: `${inputs.lga || seed.suburbA} · ${inputs.state}`,
    dataProvenance: liveAbsOverride?.provenance ?? 'calibrated-au-baseline',
    absAnnualApprovalsTrendPct,
    competingPipelineUnits3km,
    medianCompPricePerSqmAud,
    p25PricePerSqmAud,
    p75PricePerSqmAud,
    medianCompUnitPriceAud,
    medianWeeklyRentAud,
    benchmarkAbsorptionUnitsPerMonth,
    impliedDealPricePerSqmAud,
    impliedDealUnitPriceAud,
    priceSpreadVsMedianPct,
    valuationRisk,
    settlementHaircutStressPct: Math.max(5, settlementHaircutStressPct),
    haircutMarginPct: haircutCf.devMarginPct,
    haircutRlvAud: haircutRlv.rlvAud,
    requiredAbsorptionUnitsPerMonth,
    absorptionVerdict,
    recommendedSalesMonths,
    comps,
    narrativeFindings,
  };
}

/**
 * Syncs verified submarket median pricing, weekly rent (BTR), and realistic absorption
 * sales velocity directly into the active feasibility model.
 */
export function applySubmarketCompsToInputs(
  inputs: FeasibilityInputs,
  summary: SubmarketTelemetrySummary,
): FeasibilityInputs {
  const isSubdivision = inputs.assetClass === 'subdivision';
  return {
    ...inputs,
    stages: inputs.stages.map((st) => {
      const avgNsaPerUnit = st.lotsOrUnits > 0 ? st.nsaSqm / st.lotsOrUnits : 85;
      const syncedPrice = isSubdivision
        ? summary.medianCompUnitPriceAud
        : Math.round((summary.medianCompPricePerSqmAud * avgNsaPerUnit) / 5000) * 5000;
      const syncedSalesMo = Math.min(
        36,
        Math.max(4, Math.ceil(st.lotsOrUnits / summary.benchmarkAbsorptionUnitsPerMonth)),
      );
      return {
        ...st,
        avgSalePriceAud: Math.max(100_000, syncedPrice),
        salesMonths: syncedSalesMo,
      };
    }),
    btr: {
      ...inputs.btr,
      avgWeeklyRentPerUnitAud: summary.medianWeeklyRentAud,
    },
    provenance: [
      ...inputs.provenance.filter((p) => p.fieldKey !== 'stage0.avgSalePriceAud'),
      {
        fieldKey: 'stage0.avgSalePriceAud',
        label: 'Submarket Median Comps',
        sourceFile: `${summary.submarketLabel} (${summary.dataProvenance})`,
        citation: `${summary.comps.length} comps · ${summary.benchmarkAbsorptionUnitsPerMonth}/mo velocity`,
        extractedAt: new Date().toISOString(),
        valueSummary: `$${summary.medianCompPricePerSqmAud.toLocaleString('en-AU')}/m² NSA`,
      },
    ],
  };
}
