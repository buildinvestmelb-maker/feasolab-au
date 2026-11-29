import { createDefaultStatutoryOverrides } from './auStatutory';
import { LENDER_MANDATE_PRESETS } from './lenderRadar';
import { AU_STATE_COST_INDEX } from './qsBenchmarks';
import type { AssetClass, AustralianState, ExitMode, FeasibilityInputs } from './types';

export type TemplateFocusId =
  | 'apartments'
  | 'townhouses'
  | 'subdivision'
  | 'btr-tower'
  | 'mixed-use'
  | 'commercial-industrial';

export interface TemplateFocusMeta {
  id: TemplateFocusId;
  label: string;
  assetClass: AssetClass;
  exitMode: ExitMode;
  tagline: string;
}

export const TEMPLATE_FOCUSES: TemplateFocusMeta[] = [
  {
    id: 'apartments',
    label: 'Mid-Rise Apartments (BTS)',
    assetClass: 'apartments',
    exitMode: 'bts',
    tagline: '6-storey boutique apartment scheme · 2-level basement',
  },
  {
    id: 'townhouses',
    label: 'Townhouses / Duplex Infill',
    assetClass: 'townhouses',
    exitMode: 'bts',
    tagline: 'Torrens / freehold infill townhouses · at-grade garages',
  },
  {
    id: 'subdivision',
    label: 'Greenfield Land Subdivision',
    assetClass: 'subdivision',
    exitMode: 'bts',
    tagline: '2-stage capital-recycling residential land estate',
  },
  {
    id: 'btr-tower',
    label: 'Build-to-Rent (BTR) Tower',
    assetClass: 'mixed-use',
    exitMode: 'btr',
    tagline: 'Institutional hold · stabilised NOI & takeout refinance',
  },
  {
    id: 'mixed-use',
    label: 'Mixed-Use Retail + Residential',
    assetClass: 'mixed-use',
    exitMode: 'bts',
    tagline: 'Ground retail podium + upper residential apartments',
  },
  {
    id: 'commercial-industrial',
    label: 'Commercial / Industrial Strata',
    assetClass: 'commercial-industrial',
    exitMode: 'bts',
    tagline: 'Tilt-up strata logistics & showroom warehouse park',
  },
];

interface StateMarketProfile {
  metroSuburb: string;
  infillSuburb: string;
  growthSuburb: string;
  innerCitySuburb: string;
  industrialSuburb: string;
  metroLga: string;
  growthLga: string;
  parcelPrefix: string;
  priceIndex: number; // relative to VIC = 1.00
  rentIndex: number;
  landIndex: number;
}

const STATE_MARKET_PROFILES: Record<AustralianState, StateMarketProfile> = {
  NSW: {
    metroSuburb: '240 Military Rd, Neutral Bay NSW 2089',
    infillSuburb: '112 Ramsay St, Haberfield NSW 2045',
    growthSuburb: '185 Fifteenth Ave, Austral NSW 2179',
    innerCitySuburb: '88 Botany Rd, Alexandria NSW 2015',
    industrialSuburb: '44 Newton Rd, Wetherill Park NSW 2164',
    metroLga: 'North Sydney Council',
    growthLga: 'Liverpool City Council',
    parcelPrefix: 'Lot 14 DP',
    priceIndex: 1.28,
    rentIndex: 1.22,
    landIndex: 1.32,
  },
  VIC: {
    metroSuburb: '48 Nepean Hwy, Hampton VIC 3188',
    infillSuburb: '74 Hawthorn Rd, Caulfield North VIC 3161',
    growthSuburb: '210 Thompsons Rd, Clyde North VIC 3978',
    innerCitySuburb: '92 Kavanagh St, Southbank VIC 3006',
    industrialSuburb: '155 Boundary Rd, Truganina VIC 3029',
    metroLga: 'Bayside City Council',
    growthLga: 'City of Casey',
    parcelPrefix: 'SPI 1\\TP',
    priceIndex: 1.0,
    rentIndex: 1.0,
    landIndex: 1.0,
  },
  QLD: {
    metroSuburb: '62 Commercial Rd, Newstead QLD 4006',
    infillSuburb: '38 Old Cleveland Rd, Coorparoo QLD 4151',
    growthSuburb: '84 Caboolture River Rd, Morayfield QLD 4506',
    innerCitySuburb: '140 Merivale St, South Brisbane QLD 4101',
    industrialSuburb: '95 Lytton Rd, Hemmant QLD 4174',
    metroLga: 'Brisbane City Council',
    growthLga: 'City of Moreton Bay',
    parcelPrefix: 'Lot 2 RP',
    priceIndex: 0.96,
    rentIndex: 0.98,
    landIndex: 0.94,
  },
  WA: {
    metroSuburb: '310 Rokeby Rd, Subiaco WA 6008',
    infillSuburb: '52 Beaufort St, Inglewood WA 6052',
    growthSuburb: '120 Marmion Ave, Alkimos WA 6038',
    innerCitySuburb: '188 Adelaide Tce, East Perth WA 6004',
    industrialSuburb: '215 Orrong Rd, Welshpool WA 6106',
    metroLga: 'City of Subiaco',
    growthLga: 'City of Wanneroo',
    parcelPrefix: 'CT 2190/',
    priceIndex: 0.88,
    rentIndex: 0.94,
    landIndex: 0.84,
  },
  SA: {
    metroSuburb: '145 The Parade, Norwood SA 5067',
    infillSuburb: '82 Unley Rd, Unley SA 5061',
    growthSuburb: '410 Port Wakefield Rd, Buckland Park SA 5120',
    innerCitySuburb: '118 Franklin St, Adelaide SA 5000',
    industrialSuburb: '64 Grand Junction Rd, Wingfield SA 5013',
    metroLga: 'City of Norwood Payneham & St Peters',
    growthLga: 'City of Playford',
    parcelPrefix: 'CT 6104/',
    priceIndex: 0.82,
    rentIndex: 0.84,
    landIndex: 0.78,
  },
  TAS: {
    metroSuburb: '214 Sandy Bay Rd, Sandy Bay TAS 7005',
    infillSuburb: '45 Augusta Rd, Lenah Valley TAS 7008',
    growthSuburb: '90 Channel Hwy, Huntingfield TAS 7055',
    innerCitySuburb: '72 Macquarie St, Hobart TAS 7000',
    industrialSuburb: '28 Kennedy Dr, Cambridge TAS 7170',
    metroLga: 'City of Hobart',
    growthLga: 'Kingborough Council',
    parcelPrefix: 'FR 14820/',
    priceIndex: 0.78,
    rentIndex: 0.8,
    landIndex: 0.72,
  },
  ACT: {
    metroSuburb: '44 Lonsdale St, Braddon ACT 2612',
    infillSuburb: '19 Mugga Way, Red Hill ACT 2603',
    growthSuburb: '15 John Gorton Dr, Whitlam ACT 2611',
    innerCitySuburb: '220 Northbourne Ave, Turner ACT 2612',
    industrialSuburb: '68 Gladstone St, Fyshwick ACT 2609',
    metroLga: 'ACT Territory Planning Authority',
    growthLga: 'Molonglo Valley / SLA',
    parcelPrefix: 'Block 12 Sec',
    priceIndex: 0.98,
    rentIndex: 1.02,
    landIndex: 0.96,
  },
  NT: {
    metroSuburb: '34 Marina Blvd, Larrakeyah NT 0820',
    infillSuburb: '18 Progress Dr, Nightcliff NT 0810',
    growthSuburb: '55 Zuccoli Pde, Zuccoli NT 0832',
    innerCitySuburb: '78 Mitchell St, Darwin City NT 0800',
    industrialSuburb: '42 Coonawarra Rd, Winnellie NT 0820',
    metroLga: 'City of Darwin',
    growthLga: 'City of Palmerston',
    parcelPrefix: 'Lot 8814 Town',
    priceIndex: 0.72,
    rentIndex: 0.88,
    landIndex: 0.65,
  },
};

function roundK(n: number, step = 10_000): number {
  return Math.max(step, Math.round(n / step) * step);
}

function baseSyncLocks() {
  return {
    siteAreaLocked: false,
    earthworksLocked: false,
    massingLocked: false,
    environmentLocked: false,
  };
}

/**
 * Generates an authentic, regionally calibrated Australian development feasibility
 * for any of the 8 Australian states/territories x 6 commercial focuses (48 templates).
 */
export function buildStateFocusTemplate(
  state: AustralianState,
  focusId: TemplateFocusId,
): FeasibilityInputs {
  const mkt = STATE_MARKET_PROFILES[state];
  const costIdx = AU_STATE_COST_INDEX[state];
  const parcelNum = `${state === 'VIC' ? '849201' : state === 'NSW' ? '748219' : '44201'}`;

  const base: FeasibilityInputs = {
    projectId: `tpl-${state.toLowerCase()}-${focusId}`,
    projectName: '',
    address: mkt.metroSuburb,
    lga: mkt.metroLga,
    parcelId: `${mkt.parcelPrefix} ${parcelNum}`,
    notes: '',
    state,
    assetClass: 'apartments',
    exitMode: 'bts',
    grossAreaSqm: 2150,
    netDevelopableAreaSqm: 1950,
    storeys: 6,
    landPriceAud: roundK(7_250_000 * mkt.landIndex, 50_000),
    landAcquisitionMonth: 0,
    landDepositPct: 10,
    landSettlementMonth: 6,
    putCallOptionEnabled: false,
    optionFeeAud: roundK(350_000 * mkt.landIndex, 10_000),
    landTaxableValuePct: 78,
    legalAcquisitionFeesAud: 45_000,
    gstScheme: 'margin-scheme',
    originalLandCostOverrideAud: null,
    foreignPurchaser: false,
    statutoryOverrides: createDefaultStatutoryOverrides(),
    earthworks: {
      cutM3: 6400,
      fillM3: 400,
      netSpoilM3: 6000,
      cutRatePerM3Aud: Math.round(48 * costIdx),
      fillRatePerM3Aud: Math.round(28 * costIdx),
      spoilDisposalRatePerM3Aud: Math.round(55 * costIdx),
      retainingWallLengthM: 165,
      retainingRatePerMAud: Math.round(1850 * costIdx),
      directBulkOverrideAud: null,
      directRetainingOverrideAud: null,
    },
    environment: {
      acousticUpgradeRequired: true,
      acousticAllowancePerUnitAud: 4800,
      bushfireAttackLevel: 'BAL-LOW',
      balAllowanceAud: 0,
      floodOverlay: false,
      floodMitigationAllowanceAud: 0,
    },
    professionalFeesPct: 8.5,
    projectManagementPct: 2.5,
    contingencyPct: 5.5,
    daApprovalFeesAud: 85_000,
    agentCommissionPct: 2.2,
    marketingPct: 1.5,
    sellingLegalPerUnitAud: 2400,
    ratesAndHoldingMonthlyAud: 6200,
    preSaleCoverageInputPct: 68,
    sunsetClauseMonths: 38,
    stages: [],
    horizonMonths: 36,
    btr: {
      avgWeeklyRentPerUnitAud: Math.round(890 * mkt.rentIndex),
      commercialRentPerSqmAnnualAud: Math.round(450 * mkt.rentIndex),
      vacancyRatePct: 3.5,
      opexRatioPct: 24,
      stabilisedCapRatePct: 4.65,
      leaseUpMonths: 6,
      refinanceLvrPct: 62,
      refinanceRatePct: 6.1,
      mitConcessionEligible: true,
    },
    capitalStack: {
      seniorDebtEnabled: true,
      seniorLimitType: 'LTC',
      seniorMaxPct: 65,
      seniorMaxLvrPct: 60,
      seniorInterestRatePct: 8.35,
      seniorEstablishmentFeePct: 1.25,
      seniorLineFeePct: 1.1,
      interestCapitalised: true,
      mezzanineEnabled: false,
      mezzanineMaxPct: 10,
      mezzanineInterestRatePct: 14.5,
      mezzanineEstablishmentFeePct: 2.0,
      prefEquityEnabled: false,
      prefEquityAmountAud: 0,
      prefEquityCouponPct: 15,
      jvEnabled: true,
      developerEquitySharePct: 30,
      preferredIrrHurdlePct: 15,
      promoteSplitDeveloperPct: 50,
    },
    lenderMandate: { ...LENDER_MANDATE_PRESETS.big4 },
    targetMetric: 'margin',
    targetMarginPct: 20,
    targetIrrPct: 22,
    targetYocPct: 6.0,
    monteCarlo: {
      iterations: 10000,
      constructionCostVolPct: 8,
      salePriceVolPct: 7,
      interestRateVolBps: 125,
      capRateVolBps: 50,
      salesDelayVolMonths: 3,
      seed: 202604,
    },
    provenance: [],
    syncLocks: baseSyncLocks(),
  };

  if (focusId === 'apartments') {
    const cityTag = state === 'VIC' ? 'Bayside' : mkt.metroSuburb.split(',')[1]?.trim().split(' ')[0] || state;
    return {
      ...base,
      projectName: `${cityTag} Mid-Rise Apartments (${state})`,
      address: mkt.metroSuburb,
      notes: '6-storey boutique apartment scheme with 2-level basement.',
      assetClass: 'apartments',
      exitMode: 'bts',
      stages: [
        {
          id: 'stage-1',
          name: 'Stage 1 — Main Tower',
          startMonth: 8,
          constructionMonths: 18,
          salesStartMonth: 4,
          salesMonths: 6,
          settlementLagMonths: 22,
          lotsOrUnits: 42,
          gfaSqm: 4480,
          nsaSqm: 3680,
          carBays: 54,
          basementParking: true,
          roadLengthM: 0,
          constructionRatePerSqmAud: Math.round((4350 * costIdx) / 50) * 50,
          carBayCostAud: Math.round((52_000 * costIdx) / 1000) * 1000,
          roadCostPerMAud: 0,
          avgSalePriceAud: roundK(1_045_000 * mkt.priceIndex, 5000),
          sCurveShape: 'standard',
        },
      ],
    };
  }

  if (focusId === 'townhouses') {
    const subTag = mkt.infillSuburb.split(',')[1]?.trim().split(' ')[0] || state;
    return {
      ...base,
      projectName: `${subTag} Architectural Townhouses (${state})`,
      address: mkt.infillSuburb,
      notes: '12 Torrens / freehold 3-bedroom townhouses with at-grade garages.',
      assetClass: 'townhouses',
      exitMode: 'bts',
      grossAreaSqm: 2650,
      netDevelopableAreaSqm: 2650,
      storeys: 3,
      landPriceAud: roundK(5_100_000 * mkt.landIndex, 50_000),
      landSettlementMonth: 4,
      earthworks: {
        ...base.earthworks,
        cutM3: 950,
        fillM3: 300,
        netSpoilM3: 650,
        retainingWallLengthM: 75,
        retainingRatePerMAud: Math.round(950 * costIdx),
      },
      environment: { ...base.environment, acousticUpgradeRequired: false },
      horizonMonths: 28,
      sunsetClauseMonths: 32,
      preSaleCoverageInputPct: 75,
      stages: [
        {
          id: 'stage-1',
          name: 'Stage 1 — 12 Townhouses',
          startMonth: 6,
          constructionMonths: 14,
          salesStartMonth: 5,
          salesMonths: 4,
          settlementLagMonths: 15,
          lotsOrUnits: 12,
          gfaSqm: 2340,
          nsaSqm: 2100,
          carBays: 24,
          basementParking: false,
          roadLengthM: 65,
          constructionRatePerSqmAud: Math.round((3350 * costIdx) / 50) * 50,
          carBayCostAud: 16_000,
          roadCostPerMAud: 1800,
          avgSalePriceAud: roundK(1_520_000 * mkt.priceIndex, 10_000),
          sCurveShape: 'standard',
        },
      ],
    };
  }

  if (focusId === 'subdivision') {
    const subTag = mkt.growthSuburb.split(',')[1]?.trim().split(' ')[0] || state;
    return {
      ...base,
      projectName: `${subTag} Greenfield Land Estate (${state})`,
      address: mkt.growthSuburb,
      lga: mkt.growthLga,
      notes: '56-lot residential land subdivision delivered over 2 capital-recycling stages.',
      assetClass: 'subdivision',
      exitMode: 'bts',
      grossAreaSqm: 38_500,
      netDevelopableAreaSqm: 26_400,
      storeys: 1,
      landPriceAud: roundK(7_100_000 * mkt.landIndex, 50_000),
      statutoryOverrides: {
        ...createDefaultStatutoryOverrides(),
        applyVicGaic: state === 'VIC',
      },
      earthworks: {
        ...base.earthworks,
        cutM3: 18_000,
        fillM3: 14_500,
        netSpoilM3: 3500,
        cutRatePerM3Aud: Math.round(22 * costIdx),
        fillRatePerM3Aud: Math.round(18 * costIdx),
        spoilDisposalRatePerM3Aud: Math.round(32 * costIdx),
        retainingWallLengthM: 320,
        retainingRatePerMAud: Math.round(820 * costIdx),
      },
      environment: {
        ...base.environment,
        acousticUpgradeRequired: false,
        bushfireAttackLevel: 'BAL-12.5',
        balAllowanceAud: 85_000,
      },
      horizonMonths: 32,
      sunsetClauseMonths: 36,
      preSaleCoverageInputPct: 80,
      stages: [
        {
          id: 'stage-1',
          name: 'Stage 1 — 28 Lots',
          startMonth: 7,
          constructionMonths: 8,
          salesStartMonth: 5,
          salesMonths: 4,
          settlementLagMonths: 10,
          lotsOrUnits: 28,
          gfaSqm: 28 * 95,
          nsaSqm: 13_200,
          carBays: 0,
          basementParking: false,
          roadLengthM: 420,
          constructionRatePerSqmAud: Math.round((620 * costIdx) / 10) * 10,
          carBayCostAud: 0,
          roadCostPerMAud: Math.round(3400 * costIdx),
          avgSalePriceAud: roundK(415_000 * mkt.priceIndex, 5000),
          sCurveShape: 'front-loaded',
        },
        {
          id: 'stage-2',
          name: 'Stage 2 — 28 Lots',
          startMonth: 13,
          constructionMonths: 8,
          salesStartMonth: 12,
          salesMonths: 4,
          settlementLagMonths: 10,
          lotsOrUnits: 28,
          gfaSqm: 28 * 95,
          nsaSqm: 13_200,
          carBays: 0,
          basementParking: false,
          roadLengthM: 390,
          constructionRatePerSqmAud: Math.round((635 * costIdx) / 10) * 10,
          carBayCostAud: 0,
          roadCostPerMAud: Math.round(3450 * costIdx),
          avgSalePriceAud: roundK(428_000 * mkt.priceIndex, 5000),
          sCurveShape: 'standard',
        },
      ],
    };
  }

  if (focusId === 'btr-tower') {
    const subTag = mkt.innerCitySuburb.split(',')[1]?.trim().split(' ')[0] || state;
    return {
      ...base,
      projectName: `${subTag} Institutional BTR Tower (${state})`,
      address: mkt.innerCitySuburb,
      notes: '110-apartment Build-to-Rent hold with stabilised NOI takeout valuation.',
      assetClass: 'mixed-use',
      exitMode: 'btr',
      grossAreaSqm: 1850,
      netDevelopableAreaSqm: 1850,
      storeys: 14,
      landPriceAud: roundK(9_800_000 * mkt.landIndex, 50_000),
      horizonMonths: 40,
      targetMetric: 'yoc',
      targetYocPct: 5.75,
      btr: {
        avgWeeklyRentPerUnitAud: Math.round(865 * mkt.rentIndex),
        commercialRentPerSqmAnnualAud: Math.round(520 * mkt.rentIndex),
        vacancyRatePct: 3.0,
        opexRatioPct: 22,
        stabilisedCapRatePct: 4.5,
        leaseUpMonths: 6,
        refinanceLvrPct: 62,
        refinanceRatePct: 5.95,
        mitConcessionEligible: true,
      },
      stages: [
        {
          id: 'stage-1',
          name: 'Stage 1 — BTR Core',
          startMonth: 7,
          constructionMonths: 22,
          salesStartMonth: 28,
          salesMonths: 6,
          settlementLagMonths: 2,
          lotsOrUnits: 110,
          gfaSqm: 9680,
          nsaSqm: 7850,
          carBays: 66,
          basementParking: true,
          roadLengthM: 0,
          constructionRatePerSqmAud: Math.round((4750 * costIdx) / 50) * 50,
          carBayCostAud: Math.round((56_000 * costIdx) / 1000) * 1000,
          roadCostPerMAud: 0,
          avgSalePriceAud: roundK(790_000 * mkt.priceIndex, 5000),
          sCurveShape: 'standard',
        },
      ],
    };
  }

  if (focusId === 'mixed-use') {
    const subTag = mkt.innerCitySuburb.split(',')[1]?.trim().split(' ')[0] || state;
    return {
      ...base,
      projectName: `${subTag} Mixed-Use Podium & Living (${state})`,
      address: mkt.innerCitySuburb,
      notes: 'Ground-floor retail/commercial podium + 54 mid-rise apartments above.',
      assetClass: 'mixed-use',
      exitMode: 'bts',
      grossAreaSqm: 2600,
      netDevelopableAreaSqm: 2450,
      storeys: 8,
      landPriceAud: roundK(8_900_000 * mkt.landIndex, 50_000),
      horizonMonths: 38,
      sunsetClauseMonths: 42,
      preSaleCoverageInputPct: 72,
      stages: [
        {
          id: 'stage-1',
          name: 'Stage 1 — Podium & Residential',
          startMonth: 8,
          constructionMonths: 20,
          salesStartMonth: 5,
          salesMonths: 6,
          settlementLagMonths: 23,
          lotsOrUnits: 54,
          gfaSqm: 6100,
          nsaSqm: 5050,
          carBays: 72,
          basementParking: true,
          roadLengthM: 0,
          constructionRatePerSqmAud: Math.round((4600 * costIdx) / 50) * 50,
          carBayCostAud: Math.round((54_000 * costIdx) / 1000) * 1000,
          roadCostPerMAud: 0,
          avgSalePriceAud: roundK(1_090_000 * mkt.priceIndex, 5000),
          sCurveShape: 'standard',
        },
      ],
    };
  }

  // commercial-industrial
  const subTag = mkt.industrialSuburb.split(',')[1]?.trim().split(' ')[0] || state;
  return {
    ...base,
    projectName: `${subTag} Logistics & Strata Park (${state})`,
    address: mkt.industrialSuburb,
    notes: '14 tilt-up commercial/industrial warehouse units (BTS or Hold capable).',
    assetClass: 'commercial-industrial',
    exitMode: 'bts',
    grossAreaSqm: 11_200,
    netDevelopableAreaSqm: 10_400,
    storeys: 2,
    landPriceAud: roundK(5_450_000 * mkt.landIndex, 50_000),
    landSettlementMonth: 3,
    gstScheme: 'full-gst',
    earthworks: {
      ...base.earthworks,
      cutM3: 2400,
      fillM3: 1800,
      netSpoilM3: 600,
      retainingWallLengthM: 90,
      retainingRatePerMAud: Math.round(780 * costIdx),
    },
    environment: { ...base.environment, acousticUpgradeRequired: false },
    btr: {
      ...base.btr,
      commercialRentPerSqmAnnualAud: Math.round(235 * mkt.rentIndex),
      vacancyRatePct: 4,
      opexRatioPct: 16,
      stabilisedCapRatePct: 5.75,
      leaseUpMonths: 5,
    },
    horizonMonths: 26,
    sunsetClauseMonths: 32,
    preSaleCoverageInputPct: 65,
    stages: [
      {
        id: 'stage-1',
        name: 'Stage 1 — Industrial Park',
        startMonth: 5,
        constructionMonths: 12,
        salesStartMonth: 4,
        salesMonths: 5,
        settlementLagMonths: 13,
        lotsOrUnits: 14,
        gfaSqm: 6160,
        nsaSqm: 5850,
        carBays: 42,
        basementParking: false,
        roadLengthM: 180,
        constructionRatePerSqmAud: Math.round((1780 * costIdx) / 50) * 50,
        carBayCostAud: 6500,
        roadCostPerMAud: Math.round(1650 * costIdx),
        avgSalePriceAud: roundK(1_720_000 * mkt.priceIndex, 10_000),
        sCurveShape: 'standard',
      },
    ],
  };
}

// Backward-compatible named preset builders used across unit tests and default boot
export function createVicApartmentsPreset(): FeasibilityInputs {
  return buildStateFocusTemplate('VIC', 'apartments');
}
export function createNswTownhousesPreset(): FeasibilityInputs {
  return buildStateFocusTemplate('NSW', 'townhouses');
}
export function createQldSubdivisionPreset(): FeasibilityInputs {
  return buildStateFocusTemplate('QLD', 'subdivision');
}
export function createWaCommercialPreset(): FeasibilityInputs {
  return buildStateFocusTemplate('WA', 'commercial-industrial');
}
export function createBtrTowerPreset(): FeasibilityInputs {
  return buildStateFocusTemplate('VIC', 'btr-tower');
}
