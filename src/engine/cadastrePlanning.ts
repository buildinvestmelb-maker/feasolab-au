import { calculateHoldingCostClock } from './dealRescue';
import { runCashflowModel } from './cashflowEngine';
import type { AustralianState, CashflowResult, FeasibilityInputs } from './types';

export interface PlanningZoneSpec {
  code: string;
  name: string;
  maxFsr: number;
  maxStoreys: number;
  maxSiteCoveragePct: number;
  typicalDaMonths: number;
  tribunalAppealMonths: number;
}

export type PlanningOverlayId =
  | 'heritage'
  | 'flood-lsio'
  | 'bushfire-bal29'
  | 'contamination-eao'
  | 'sewer-easement'
  | 'acoustic-rail';

export interface PlanningOverlayImpact {
  id: PlanningOverlayId;
  label: string;
  costImpactAud: number;
  delayMonths: number;
  yieldPenaltyPct: number;
  mitigationNote: string;
}

export interface SiteCadastreSnapshot {
  matched: boolean;
  state: AustralianState;
  authority: string;
  planningPortalUrl: string;
  tribunalName: string;
  parcelId: string;
  address: string;
  lga: string;
  tenure: string;
  areaSqm: number;
  lat: number;
  lng: number;
  zoneCode: string;
  provenance: 'live-state-cadastre' | 'osm-footprint' | 'calibrated-lookup';
  message?: string;
}

export interface SitePlanningIntelligence {
  snapshot: SiteCadastreSnapshot;
  availableZones: PlanningZoneSpec[];
  activeZone: PlanningZoneSpec;
  activeOverlays: PlanningOverlayId[];
  overlayImpacts: PlanningOverlayImpact[];
  totalOverlayCostAud: number;
  totalOverlayDelayMonths: number;
  delayHoldingHitAud: number;
  envelopeMaxGfaSqm: number;
  currentGfaSqm: number;
  fsrUsed: number;
  envelopeStatus: 'compliant' | 'over-envelope' | 'under-utilised';
  envelopeNote: string;
}

export interface StatePlanningProfile {
  authority: string;
  portalName: string;
  portalUrl: string;
  tribunalName: string;
  capitalLat: number;
  capitalLng: number;
  zones: PlanningZoneSpec[];
}

export const AU_STATE_PLANNING_REGISTRY: Record<AustralianState, StatePlanningProfile> = {
  NSW: {
    authority: 'Spatial Services NSW (DCS) · ePlanning',
    portalName: 'NSW Planning Portal',
    portalUrl: 'https://www.planningportal.nsw.gov.au/spatialviewer/',
    tribunalName: 'NSW Land & Environment Court (LEC)',
    capitalLat: -33.8315,
    capitalLng: 151.2218,
    zones: [
      { code: 'R4', name: 'High Density Residential (R4)', maxFsr: 2.2, maxStoreys: 6, maxSiteCoveragePct: 60, typicalDaMonths: 9, tribunalAppealMonths: 7 },
      { code: 'MU1', name: 'Mixed Use (MU1 / B4)', maxFsr: 3.0, maxStoreys: 8, maxSiteCoveragePct: 70, typicalDaMonths: 10, tribunalAppealMonths: 8 },
      { code: 'R3', name: 'Medium Density Residential (R3)', maxFsr: 0.9, maxStoreys: 3, maxSiteCoveragePct: 50, typicalDaMonths: 6, tribunalAppealMonths: 5 },
      { code: 'R2', name: 'Low Density / Subdivision (R2)', maxFsr: 0.55, maxStoreys: 2, maxSiteCoveragePct: 45, typicalDaMonths: 7, tribunalAppealMonths: 5 },
      { code: 'E4', name: 'General Industrial (E4 / IN1)', maxFsr: 1.0, maxStoreys: 2, maxSiteCoveragePct: 65, typicalDaMonths: 5, tribunalAppealMonths: 4 },
    ],
  },
  VIC: {
    authority: 'Land Use Victoria (Vicmap WFS) · VicPlan',
    portalName: 'VicPlan MapShare',
    portalUrl: 'https://mapshare.vic.gov.au/vicplan/',
    tribunalName: 'VCAT Planning & Environment List',
    capitalLat: -37.9371,
    capitalLng: 145.0023,
    zones: [
      { code: 'RGZ1', name: 'Residential Growth Zone (RGZ)', maxFsr: 2.3, maxStoreys: 6, maxSiteCoveragePct: 65, typicalDaMonths: 8, tribunalAppealMonths: 6 },
      { code: 'ACZ1', name: 'Activity Centre / Mixed Use (ACZ/MUZ)', maxFsr: 3.4, maxStoreys: 10, maxSiteCoveragePct: 75, typicalDaMonths: 10, tribunalAppealMonths: 7 },
      { code: 'GRZ1', name: 'General Residential Zone (GRZ)', maxFsr: 0.95, maxStoreys: 3, maxSiteCoveragePct: 60, typicalDaMonths: 7, tribunalAppealMonths: 6 },
      { code: 'UGZ', name: 'Urban Growth Zone (UGZ / PSP)', maxFsr: 0.6, maxStoreys: 2, maxSiteCoveragePct: 55, typicalDaMonths: 8, tribunalAppealMonths: 5 },
      { code: 'IN1Z', name: 'Industrial 1 Zone (IN1Z)', maxFsr: 0.85, maxStoreys: 2, maxSiteCoveragePct: 65, typicalDaMonths: 5, tribunalAppealMonths: 4 },
    ],
  },
  QLD: {
    authority: 'QLD Dept of Resources (DCDB) · QSpatial',
    portalName: 'QLD Globe / City Plan',
    portalUrl: 'https://qldglobe.information.qld.gov.au/',
    tribunalName: 'QLD Planning & Environment Court',
    capitalLat: -27.4508,
    capitalLng: 153.0445,
    zones: [
      { code: 'HDR', name: 'High Density Residential (HDR)', maxFsr: 2.6, maxStoreys: 8, maxSiteCoveragePct: 65, typicalDaMonths: 6, tribunalAppealMonths: 5 },
      { code: 'MU1', name: 'Mixed Use Inner City (MU1)', maxFsr: 3.5, maxStoreys: 12, maxSiteCoveragePct: 75, typicalDaMonths: 7, tribunalAppealMonths: 6 },
      { code: 'LMR2', name: 'Low-Medium Density (LMR2/3)', maxFsr: 0.9, maxStoreys: 3, maxSiteCoveragePct: 55, typicalDaMonths: 5, tribunalAppealMonths: 4 },
      { code: 'ECZ', name: 'Emerging Community / Subdivision', maxFsr: 0.55, maxStoreys: 2, maxSiteCoveragePct: 50, typicalDaMonths: 7, tribunalAppealMonths: 5 },
      { code: 'IN2', name: 'General Industry (IN2)', maxFsr: 0.8, maxStoreys: 2, maxSiteCoveragePct: 65, typicalDaMonths: 4, tribunalAppealMonths: 3 },
    ],
  },
  WA: {
    authority: 'Landgate WA (SLIP) · PlanWA',
    portalName: 'PlanWA / R-Codes',
    portalUrl: 'https://catalogue.data.wa.gov.au/',
    tribunalName: 'WA State Administrative Tribunal (SAT)',
    capitalLat: -31.9489,
    capitalLng: 115.8235,
    zones: [
      { code: 'R-AC3', name: 'Activity Centre Residential (R-AC3)', maxFsr: 2.2, maxStoreys: 6, maxSiteCoveragePct: 65, typicalDaMonths: 6, tribunalAppealMonths: 5 },
      { code: 'R-AC1', name: 'Mixed Use High Density (R-AC1)', maxFsr: 3.2, maxStoreys: 10, maxSiteCoveragePct: 75, typicalDaMonths: 7, tribunalAppealMonths: 6 },
      { code: 'R40', name: 'Medium Density Infill (R40/R60)', maxFsr: 0.85, maxStoreys: 3, maxSiteCoveragePct: 55, typicalDaMonths: 5, tribunalAppealMonths: 4 },
      { code: 'UDZ', name: 'Urban Development Zone (Structure Plan)', maxFsr: 0.55, maxStoreys: 2, maxSiteCoveragePct: 50, typicalDaMonths: 6, tribunalAppealMonths: 4 },
      { code: 'GI', name: 'General Industry (GI)', maxFsr: 0.8, maxStoreys: 2, maxSiteCoveragePct: 65, typicalDaMonths: 4, tribunalAppealMonths: 3 },
    ],
  },
  SA: {
    authority: 'Location SA · PlanSA SAPPA',
    portalName: 'PlanSA Code Viewer',
    portalUrl: 'https://sappa.plan.sa.gov.au/',
    tribunalName: 'SA Environment, Resources & Dev Court',
    capitalLat: -34.9206,
    capitalLng: 138.6335,
    zones: [
      { code: 'UC', name: 'Urban Corridor (UC)', maxFsr: 2.2, maxStoreys: 6, maxSiteCoveragePct: 65, typicalDaMonths: 5, tribunalAppealMonths: 4 },
      { code: 'CC', name: 'Capital City / Mixed Use (CC)', maxFsr: 3.2, maxStoreys: 10, maxSiteCoveragePct: 75, typicalDaMonths: 6, tribunalAppealMonths: 5 },
      { code: 'GN', name: 'General Neighbourhood (GN)', maxFsr: 0.85, maxStoreys: 3, maxSiteCoveragePct: 55, typicalDaMonths: 4, tribunalAppealMonths: 3 },
      { code: 'MPN', name: 'Master Planned Neighbourhood', maxFsr: 0.55, maxStoreys: 2, maxSiteCoveragePct: 50, typicalDaMonths: 6, tribunalAppealMonths: 4 },
      { code: 'SE', name: 'Strategic Employment (SE)', maxFsr: 0.8, maxStoreys: 2, maxSiteCoveragePct: 65, typicalDaMonths: 4, tribunalAppealMonths: 3 },
    ],
  },
  TAS: {
    authority: 'Land Tasmania (theLIST) · PlanBuild',
    portalName: 'theLIST Spatial Map',
    portalUrl: 'https://maps.thelist.tas.gov.au/',
    tribunalName: 'TASCAT Resource & Planning Stream',
    capitalLat: -42.8981,
    capitalLng: 147.3264,
    zones: [
      { code: 'IRZ', name: 'Inner Residential Zone (IRZ)', maxFsr: 1.8, maxStoreys: 5, maxSiteCoveragePct: 60, typicalDaMonths: 6, tribunalAppealMonths: 5 },
      { code: 'UMZ', name: 'Urban Mixed Use (UMZ)', maxFsr: 2.4, maxStoreys: 7, maxSiteCoveragePct: 70, typicalDaMonths: 7, tribunalAppealMonths: 6 },
      { code: 'GRZ', name: 'General Residential Zone (GRZ)', maxFsr: 0.8, maxStoreys: 3, maxSiteCoveragePct: 50, typicalDaMonths: 5, tribunalAppealMonths: 4 },
      { code: 'FPZ', name: 'Future Urban / Subdivision', maxFsr: 0.5, maxStoreys: 2, maxSiteCoveragePct: 45, typicalDaMonths: 6, tribunalAppealMonths: 4 },
      { code: 'GI', name: 'General Industrial (GI)', maxFsr: 0.75, maxStoreys: 2, maxSiteCoveragePct: 60, typicalDaMonths: 4, tribunalAppealMonths: 3 },
    ],
  },
  ACT: {
    authority: 'ACT Government (ACTmapi) · Territory Plan',
    portalName: 'ACTmapi Cadastre & Zoning',
    portalUrl: 'https://actmapi.act.gov.au/',
    tribunalName: 'ACT Civil & Administrative Tribunal (ACAT)',
    capitalLat: -35.2725,
    capitalLng: 149.1329,
    zones: [
      { code: 'RZ5', name: 'High Density Residential (RZ5)', maxFsr: 2.3, maxStoreys: 6, maxSiteCoveragePct: 65, typicalDaMonths: 7, tribunalAppealMonths: 5 },
      { code: 'CZ2', name: 'Business / Mixed Use (CZ2/CZ5)', maxFsr: 3.0, maxStoreys: 9, maxSiteCoveragePct: 75, typicalDaMonths: 8, tribunalAppealMonths: 6 },
      { code: 'RZ3', name: 'Urban Residential Infill (RZ3/RZ4)', maxFsr: 0.9, maxStoreys: 3, maxSiteCoveragePct: 55, typicalDaMonths: 6, tribunalAppealMonths: 4 },
      { code: 'RZ1', name: 'Suburban Estate / Greenfield (RZ1)', maxFsr: 0.55, maxStoreys: 2, maxSiteCoveragePct: 50, typicalDaMonths: 7, tribunalAppealMonths: 5 },
      { code: 'IZ2', name: 'Industrial Mixed Use (IZ2)', maxFsr: 0.85, maxStoreys: 2, maxSiteCoveragePct: 65, typicalDaMonths: 5, tribunalAppealMonths: 3 },
    ],
  },
  NT: {
    authority: 'NT DEPWS Cadastre · NR Maps',
    portalName: 'NT Planning Scheme / ILIS',
    portalUrl: 'https://nrmaps.nt.gov.au/',
    tribunalName: 'NTCAT Planning Appeals',
    capitalLat: -12.4561,
    capitalLng: 130.8364,
    zones: [
      { code: 'HR', name: 'High Density Residential (HR)', maxFsr: 2.0, maxStoreys: 6, maxSiteCoveragePct: 60, typicalDaMonths: 5, tribunalAppealMonths: 4 },
      { code: 'CB', name: 'Central Business / Mixed Use (CB)', maxFsr: 2.8, maxStoreys: 8, maxSiteCoveragePct: 70, typicalDaMonths: 6, tribunalAppealMonths: 4 },
      { code: 'MR', name: 'Medium Density Residential (MR)', maxFsr: 0.85, maxStoreys: 3, maxSiteCoveragePct: 55, typicalDaMonths: 4, tribunalAppealMonths: 3 },
      { code: 'LR', name: 'Low Density / Land Estate (LR)', maxFsr: 0.5, maxStoreys: 2, maxSiteCoveragePct: 45, typicalDaMonths: 5, tribunalAppealMonths: 3 },
      { code: 'GI', name: 'General Industry (GI)', maxFsr: 0.8, maxStoreys: 2, maxSiteCoveragePct: 65, typicalDaMonths: 4, tribunalAppealMonths: 3 },
    ],
  },
};

export function inferDefaultZoneCode(inputs: FeasibilityInputs): string {
  const zones = AU_STATE_PLANNING_REGISTRY[inputs.state].zones;
  if (inputs.assetClass === 'mixed-use') return zones[1].code;
  if (inputs.assetClass === 'townhouses') return zones[2].code;
  if (inputs.assetClass === 'subdivision') return zones[3].code;
  if (inputs.assetClass === 'commercial-industrial') return zones[4].code;
  return zones[0].code;
}

export function inferOverlaysFromInputs(inputs: FeasibilityInputs): PlanningOverlayId[] {
  const out: PlanningOverlayId[] = [];
  if (inputs.environment.floodOverlay) out.push('flood-lsio');
  if (inputs.environment.acousticUpgradeRequired) out.push('acoustic-rail');
  if (
    inputs.environment.bushfireAttackLevel !== 'BAL-LOW' &&
    inputs.environment.bushfireAttackLevel !== 'BAL-12.5'
  ) {
    out.push('bushfire-bal29');
  }
  const notesLower = (inputs.notes || '').toLowerCase();
  if (notesLower.includes('heritage')) out.push('heritage');
  if (notesLower.includes('easement')) out.push('sewer-easement');
  if (notesLower.includes('contaminat') || notesLower.includes('eao')) out.push('contamination-eao');
  return out;
}

export function evaluateOverlayImpacts(
  inputs: FeasibilityInputs,
  activeOverlays: PlanningOverlayId[],
): PlanningOverlayImpact[] {
  const totalUnits = Math.max(1, inputs.stages.reduce((acc, s) => acc + s.lotsOrUnits, 0));
  const totalGfa = Math.max(200, inputs.stages.reduce((acc, s) => acc + s.gfaSqm, 0));
  const siteSqm = Math.max(200, inputs.grossAreaSqm);

  const catalog: Record<PlanningOverlayId, PlanningOverlayImpact> = {
    heritage: {
      id: 'heritage',
      label: 'Heritage Overlay / Facade Retention',
      costImpactAud: Math.round(Math.min(1_200_000, Math.max(140_000, totalGfa * 110))),
      delayMonths: 4,
      yieldPenaltyPct: 6,
      mitigationNote: 'Facade shoring, heritage architect sign-off, and upper-level setback articulation.',
    },
    'flood-lsio': {
      id: 'flood-lsio',
      label: 'Flood / LSIO (1% AEP Overland Flow)',
      costImpactAud: Math.round(Math.max(120_000, siteSqm * 95)),
      delayMonths: 2,
      yieldPenaltyPct: 4,
      mitigationNote: 'Finished floor level lift (+600mm freeboard), basement flood barriers & OSD tanking.',
    },
    'bushfire-bal29': {
      id: 'bushfire-bal29',
      label: 'Bushfire Prone (BAL-29 / AS 3959)',
      costImpactAud: Math.round(totalUnits * 18_500),
      delayMonths: 2,
      yieldPenaltyPct: 2,
      mitigationNote: 'Non-combustible facade glazing, ember-guarded eaves, and static water tank compliance.',
    },
    'contamination-eao': {
      id: 'contamination-eao',
      label: 'Environmental Audit / Soil Remediation (EAO)',
      costImpactAud: Math.round(Math.max(180_000, siteSqm * 145)),
      delayMonths: 4,
      yieldPenaltyPct: 0,
      mitigationNote: 'Category B/C contaminated spoil EPA tip fees + independent environmental auditor sign-off.',
    },
    'sewer-easement': {
      id: 'sewer-easement',
      label: 'Water / Sewer Asset Easement Diversion',
      costImpactAud: Math.round(Math.max(95_000, siteSqm * 48)),
      delayMonths: 2,
      yieldPenaltyPct: 5,
      mitigationNote: 'Build-over-easement piering or authority main relocation before bulk excavation.',
    },
    'acoustic-rail': {
      id: 'acoustic-rail',
      label: 'Acoustic / Arterial Corridor Glazing',
      costImpactAud: Math.round(totalUnits * 11_500),
      delayMonths: 1,
      yieldPenaltyPct: 0,
      mitigationNote: 'Double-glazed acoustic facade suite & mechanical fresh-air attenuation.',
    },
  };

  return activeOverlays.map((id) => catalog[id]);
}

export function buildSitePlanningIntelligence(
  inputs: FeasibilityInputs,
  activeZoneCode: string,
  activeOverlays: PlanningOverlayId[],
  liveSnapshot?: SiteCadastreSnapshot | null,
  cf?: CashflowResult,
): SitePlanningIntelligence {
  const resolvedCf = cf ?? runCashflowModel(inputs);
  const reg = AU_STATE_PLANNING_REGISTRY[inputs.state];
  const activeZone =
    reg.zones.find((z) => z.code === activeZoneCode) ??
    reg.zones.find((z) => z.code === inferDefaultZoneCode(inputs)) ??
    reg.zones[0];

  const snapshot: SiteCadastreSnapshot = liveSnapshot ?? {
    matched: true,
    state: inputs.state,
    authority: reg.authority,
    planningPortalUrl: reg.portalUrl,
    tribunalName: reg.tribunalName,
    parcelId: inputs.parcelId || `${inputs.state} Title Parcel`,
    address: inputs.address,
    lga: inputs.lga,
    tenure: inputs.state === 'ACT' ? 'ACT Crown Lease Block' : 'Torrens Freehold Lot',
    areaSqm: inputs.grossAreaSqm,
    lat: reg.capitalLat,
    lng: reg.capitalLng,
    zoneCode: activeZone.code,
    provenance: 'calibrated-lookup',
  };

  const overlayImpacts = evaluateOverlayImpacts(inputs, activeOverlays);
  const totalOverlayCostAud = overlayImpacts.reduce((acc, o) => acc + o.costImpactAud, 0);
  const totalOverlayDelayMonths = Math.min(
    14,
    overlayImpacts.reduce((acc, o) => acc + o.delayMonths, 0),
  );

  const clock = calculateHoldingCostClock(inputs, resolvedCf);
  const delayHoldingHitAud = Math.round(clock.totalMonthlyBurnAud * totalOverlayDelayMonths);

  const envelopeMaxGfaSqm = Math.round(snapshot.areaSqm * activeZone.maxFsr);
  const currentGfaSqm = resolvedCf.totalGfaSqm;
  const fsrUsed = snapshot.areaSqm > 0 ? Number((currentGfaSqm / snapshot.areaSqm).toFixed(2)) : 0;

  let envelopeStatus: SitePlanningIntelligence['envelopeStatus'] = 'compliant';
  let envelopeNote = `Proposed FSR ${fsrUsed}:1 sits cleanly within ${activeZone.code} (${activeZone.maxFsr}:1 max, ${activeZone.maxStoreys} storeys).`;

  if (inputs.assetClass !== 'subdivision') {
    if (currentGfaSqm > envelopeMaxGfaSqm * 1.05 || inputs.storeys > activeZone.maxStoreys) {
      envelopeStatus = 'over-envelope';
      envelopeNote = `Exceeds ${activeZone.code} control (${fsrUsed}:1 vs ${activeZone.maxFsr}:1 max or ${inputs.storeys} vs ${activeZone.maxStoreys} storeys) — triggers ${reg.tribunalName} appeal risk (+${activeZone.tribunalAppealMonths}m).`;
    } else if (currentGfaSqm < envelopeMaxGfaSqm * 0.65) {
      envelopeStatus = 'under-utilised';
      envelopeNote = `Site uses only ${Math.round((currentGfaSqm / Math.max(1, envelopeMaxGfaSqm)) * 100)}% of ${activeZone.code} GFA envelope (${(envelopeMaxGfaSqm - currentGfaSqm).toLocaleString('en-AU')} m² unbuilt upside).`;
    }
  }

  return {
    snapshot,
    availableZones: reg.zones,
    activeZone,
    activeOverlays,
    overlayImpacts,
    totalOverlayCostAud,
    totalOverlayDelayMonths,
    delayHoldingHitAud,
    envelopeMaxGfaSqm,
    currentGfaSqm,
    fsrUsed,
    envelopeStatus,
    envelopeNote,
  };
}

/**
 * Applies verified cadastre parcel area, LGA, overlays, and DA delay allowances directly into FeasibilityInputs.
 */
export function applySitePlanningToInputs(
  inputs: FeasibilityInputs,
  intel: SitePlanningIntelligence,
): FeasibilityInputs {
  const hasFlood = intel.activeOverlays.includes('flood-lsio');
  const hasBal = intel.activeOverlays.includes('bushfire-bal29');
  const hasAcoustic = intel.activeOverlays.includes('acoustic-rail');
  const extraSiteWorksAud = intel.overlayImpacts
    .filter((o) => o.id === 'heritage' || o.id === 'contamination-eao' || o.id === 'sewer-easement')
    .reduce((acc, o) => acc + o.costImpactAud, 0);

  const floodCost = intel.overlayImpacts.find((o) => o.id === 'flood-lsio')?.costImpactAud ?? 0;
  const balCost = intel.overlayImpacts.find((o) => o.id === 'bushfire-bal29')?.costImpactAud ?? 0;
  const acousticCost = intel.overlayImpacts.find((o) => o.id === 'acoustic-rail')?.costImpactAud ?? 0;
  const totalUnits = Math.max(1, inputs.stages.reduce((acc, s) => acc + s.lotsOrUnits, 0));

  const extraDaMonths =
    intel.totalOverlayDelayMonths +
    (intel.envelopeStatus === 'over-envelope' ? intel.activeZone.tribunalAppealMonths : 0);
  const targetStartMonth = Math.min(24, Math.max(inputs.stages[0]?.startMonth ?? 6, intel.activeZone.typicalDaMonths + Math.round(extraDaMonths * 0.5)));

  const areaChanged = intel.snapshot.areaSqm >= 100 && intel.snapshot.areaSqm !== inputs.grossAreaSqm;
  const grossAreaSqm = areaChanged ? intel.snapshot.areaSqm : inputs.grossAreaSqm;
  const ndaRatio = inputs.grossAreaSqm > 0 ? inputs.netDevelopableAreaSqm / inputs.grossAreaSqm : 0.9;

  return {
    ...inputs,
    state: intel.snapshot.state,
    address: intel.snapshot.address || inputs.address,
    lga: intel.snapshot.lga || inputs.lga,
    parcelId: intel.snapshot.parcelId || inputs.parcelId,
    grossAreaSqm,
    netDevelopableAreaSqm: Math.round(grossAreaSqm * Math.min(1, Math.max(0.65, ndaRatio))),
    environment: {
      ...inputs.environment,
      floodOverlay: hasFlood,
      floodMitigationAllowanceAud: floodCost,
      bushfireAttackLevel: hasBal ? 'BAL-29' : 'BAL-LOW',
      balAllowanceAud: balCost,
      acousticUpgradeRequired: hasAcoustic,
      acousticAllowancePerUnitAud: hasAcoustic ? Math.round(acousticCost / totalUnits) : 0,
    },
    earthworks: {
      ...inputs.earthworks,
      directBulkOverrideAud:
        extraSiteWorksAud > 0
          ? (inputs.earthworks.directBulkOverrideAud ?? 250_000) + extraSiteWorksAud
          : inputs.earthworks.directBulkOverrideAud,
    },
    stages: inputs.stages.map((st, idx) =>
      idx === 0
        ? { ...st, startMonth: targetStartMonth, salesStartMonth: Math.max(1, targetStartMonth - 2) }
        : st,
    ),
    provenance: [
      ...inputs.provenance.filter((p) => p.fieldKey !== 'grossAreaSqm'),
      {
        fieldKey: 'grossAreaSqm',
        label: 'Verified Cadastre & Overlays',
        sourceFile: intel.snapshot.authority,
        citation: `${intel.snapshot.parcelId} · Zone ${intel.activeZone.code}`,
        extractedAt: new Date().toISOString(),
        valueSummary: `${grossAreaSqm.toLocaleString('en-AU')} m² · ${intel.activeOverlays.length} overlays`,
      },
    ],
  };
}
