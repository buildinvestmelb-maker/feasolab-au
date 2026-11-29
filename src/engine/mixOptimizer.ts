import { runCashflowModel } from './cashflowEngine';
import { runLenderCreditAudit } from './lenderRadar';
import { solveResidualLandValue } from './solvers';
import type {
  AssetClass,
  FeasibilityInputs,
  MixArbitrageProposal,
  UnitMixItem,
} from './types';

/**
 * Computes basement level count from site area & total car bays (~36 m² gross plate/bay at 72% footprint).
 */
export function estimateBasementMetrics(grossSiteAreaSqm: number, totalCarBays: number, isBasement: boolean) {
  if (!isBasement || totalCarBays <= 0 || grossSiteAreaSqm <= 0) {
    return { baysPerLevel: 0, levels: 0, overflowBays: 0, cliffSavingsAud: 0 };
  }
  const usablePlateSqm = Math.max(300, grossSiteAreaSqm * 0.72);
  const baysPerLevel = Math.max(10, Math.floor(usablePlateSqm / 36));
  const levels = Math.ceil(totalCarBays / baysPerLevel);
  const overflowBays = levels >= 2 ? totalCarBays - (levels - 1) * baysPerLevel : 0;
  const cliffSavingsAud = overflowBays > 0 ? overflowBays * 68_000 + 380_000 : 0;
  return { baysPerLevel, levels, overflowBays, cliffSavingsAud };
}

/**
 * Generates a realistic Australian default typology mix matching Stage 1 metrics
 * whenever a deal doesn't yet have an explicit user-edited unitMix array.
 */
export function buildDefaultUnitMix(inputs: FeasibilityInputs): UnitMixItem[] {
  const s0 = inputs.stages[0];
  const totalUnits = Math.max(1, s0?.lotsOrUnits ?? 20);
  const avgPrice = Math.max(150_000, s0?.avgSalePriceAud ?? 950_000);
  const avgNsa = Math.max(35, Math.round((s0?.nsaSqm ?? totalUnits * 85) / totalUnits));
  const avgRent = Math.max(350, inputs.btr.avgWeeklyRentPerUnitAud || 820);
  const cls: AssetClass = inputs.assetClass;

  if (cls === 'subdivision') {
    const small = Math.max(1, Math.round(totalUnits * 0.3));
    const std = Math.max(1, Math.round(totalUnits * 0.5));
    const prem = Math.max(0, totalUnits - small - std);
    return [
      { id: 'lot-small', label: 'Compact Lot (260 m²)', count: small, avgNsaSqm: 260, salePriceAud: Math.round(avgPrice * 0.84), weeklyRentAud: Math.round(avgRent * 0.85), carBaysPerUnit: 0 },
      { id: 'lot-std', label: 'Standard Lot (375 m²)', count: std, avgNsaSqm: 375, salePriceAud: Math.round(avgPrice * 1.0), weeklyRentAud: avgRent, carBaysPerUnit: 0 },
      { id: 'lot-prem', label: 'Corner / Premium (500 m²)', count: prem, avgNsaSqm: 500, salePriceAud: Math.round(avgPrice * 1.24), weeklyRentAud: Math.round(avgRent * 1.15), carBaysPerUnit: 0 },
    ];
  }

  if (cls === 'townhouses') {
    const t2 = Math.max(1, Math.round(totalUnits * 0.25));
    const t3 = Math.max(1, Math.round(totalUnits * 0.5));
    const t4 = Math.max(0, totalUnits - t2 - t3);
    return [
      { id: 'th-2b', label: '2-Bed Townhouse', count: t2, avgNsaSqm: Math.round(avgNsa * 0.82), salePriceAud: Math.round(avgPrice * 0.82), weeklyRentAud: Math.round(avgRent * 0.82), carBaysPerUnit: 1 },
      { id: 'th-3b', label: '3-Bed Family Townhouse', count: t3, avgNsaSqm: avgNsa, salePriceAud: Math.round(avgPrice * 1.0), weeklyRentAud: avgRent, carBaysPerUnit: 2 },
      { id: 'th-4b', label: '4-Bed Streetfront Corner', count: t4, avgNsaSqm: Math.round(avgNsa * 1.22), salePriceAud: Math.round(avgPrice * 1.26), weeklyRentAud: Math.round(avgRent * 1.22), carBaysPerUnit: 2 },
    ];
  }

  if (cls === 'commercial-industrial') {
    const mini = Math.max(1, Math.round(totalUnits * 0.4));
    const std = Math.max(1, Math.round(totalUnits * 0.4));
    const show = Math.max(0, totalUnits - mini - std);
    return [
      { id: 'ind-mini', label: 'Strata Mini-Warehouse', count: mini, avgNsaSqm: Math.round(avgNsa * 0.65), salePriceAud: Math.round(avgPrice * 0.7), weeklyRentAud: Math.round(avgRent * 0.7), carBaysPerUnit: 2 },
      { id: 'ind-std', label: 'Mid-Bay Industrial', count: std, avgNsaSqm: avgNsa, salePriceAud: Math.round(avgPrice * 1.0), weeklyRentAud: avgRent, carBaysPerUnit: 3 },
      { id: 'ind-show', label: 'Showroom / Corner Office', count: show, avgNsaSqm: Math.round(avgNsa * 1.45), salePriceAud: Math.round(avgPrice * 1.52), weeklyRentAud: Math.round(avgRent * 1.5), carBaysPerUnit: 4 },
    ];
  }

  // Apartments & Mixed-Use
  const oneBed = Math.max(1, Math.round(totalUnits * 0.28));
  const twoBed = Math.max(1, Math.round(totalUnits * 0.46));
  const threeBed = Math.max(1, Math.round(totalUnits * 0.2));
  const pent = Math.max(0, totalUnits - oneBed - twoBed - threeBed);
  return [
    { id: 'apt-1b', label: '1-Bed Investor', count: oneBed, avgNsaSqm: 54, salePriceAud: Math.round(avgPrice * 0.64), weeklyRentAud: Math.round(avgRent * 0.72), carBaysPerUnit: 0.75 },
    { id: 'apt-2b', label: '2-Bed Standard', count: twoBed, avgNsaSqm: 82, salePriceAud: Math.round(avgPrice * 0.96), weeklyRentAud: Math.round(avgRent * 0.98), carBaysPerUnit: 1.25 },
    { id: 'apt-3b', label: '3-Bed Owner-Occ', count: threeBed, avgNsaSqm: 122, salePriceAud: Math.round(avgPrice * 1.44), weeklyRentAud: Math.round(avgRent * 1.38), carBaysPerUnit: 2.0 },
    { id: 'apt-ph', label: 'Penthouse / Sub-PH', count: pent, avgNsaSqm: 162, salePriceAud: Math.round(avgPrice * 2.05), weeklyRentAud: Math.round(avgRent * 1.85), carBaysPerUnit: 2.0 },
  ];
}

/**
 * Projects a UnitMixItem[] back cleanly into FeasibilityInputs Stage 1
 * (recalculating total units, NSA, GFA preserving floorplate efficiency, car bays, weighted sale price & rent).
 */
export function applyUnitMixToInputs(
  inputs: FeasibilityInputs,
  mix: UnitMixItem[],
  options?: { overrideCarBayCostAud?: number },
): FeasibilityInputs {
  const s0 = inputs.stages[0];
  if (!s0) return { ...inputs, unitMix: mix };

  const totalUnits = Math.max(
    1,
    mix.reduce((sum, item) => sum + Math.max(0, Math.round(item.count)), 0),
  );
  const totalNsa = Math.max(
    40,
    Math.round(mix.reduce((sum, item) => sum + Math.max(0, item.count) * Math.max(10, item.avgNsaSqm), 0)),
  );
  const totalSales = mix.reduce(
    (sum, item) => sum + Math.max(0, item.count) * Math.max(0, item.salePriceAud),
    0,
  );
  const totalWeeklyRent = mix.reduce(
    (sum, item) => sum + Math.max(0, item.count) * Math.max(0, item.weeklyRentAud),
    0,
  );
  const totalCarBays = Math.round(
    mix.reduce((sum, item) => sum + Math.max(0, item.count) * Math.max(0, item.carBaysPerUnit), 0),
  );

  // Preserve current efficiency ratio (clamped safely to 0.72..0.95 for built structures)
  const currentEff =
    inputs.assetClass === 'subdivision'
      ? 1
      : s0.gfaSqm > 0 && s0.nsaSqm > 0
        ? Math.min(0.92, Math.max(0.74, s0.nsaSqm / s0.gfaSqm))
        : 0.82;
  const nextGfa =
    inputs.assetClass === 'subdivision' ? s0.gfaSqm : Math.round(totalNsa / currentEff);

  const nextStages = inputs.stages.map((st, idx) =>
    idx === 0
      ? {
          ...st,
          lotsOrUnits: totalUnits,
          nsaSqm: totalNsa,
          gfaSqm: nextGfa,
          carBays: totalCarBays,
          avgSalePriceAud: Math.round(totalSales / totalUnits),
          carBayCostAud: options?.overrideCarBayCostAud ?? st.carBayCostAud,
        }
      : st,
  );

  return {
    ...inputs,
    unitMix: mix.map((m) => ({ ...m })),
    stages: nextStages,
    btr: {
      ...inputs.btr,
      avgWeeklyRentPerUnitAud: Math.round(totalWeeklyRent / totalUnits),
    },
  };
}

/**
 * Deterministic Product-Mix & Basement-Cliff Arbitrage Solver.
 * Solves concrete higher-RLV unit mixes inside the same physical building envelope,
 * explicitly checking when removing overflow bays eliminates an entire basement excavation level.
 */
export function generateMixArbitrageProposals(inputs: FeasibilityInputs): MixArbitrageProposal[] {
  const s0 = inputs.stages[0];
  if (!s0) return [];

  const currentMix =
    inputs.unitMix && inputs.unitMix.length > 0 ? inputs.unitMix : buildDefaultUnitMix(inputs);
  const baseInputs = applyUnitMixToInputs(inputs, currentMix);
  const baseCf = runCashflowModel(baseInputs);
  const baseRlv = solveResidualLandValue(baseInputs, { maxIterations: 26, tolerancePct: 0.03 });
  const baseBasement = estimateBasementMetrics(
    baseInputs.grossAreaSqm,
    baseCf.totalCarBays,
    s0.basementParking,
  );

  const envelopeNsa = Math.max(200, baseCf.totalNsaSqm);
  const proposals: MixArbitrageProposal[] = [];

  const evaluateCandidate = (
    id: string,
    title: string,
    tag: string,
    summary: string,
    candMix: UnitMixItem[],
    carBayCostOverride?: number,
  ) => {
    const nextInputs = applyUnitMixToInputs(baseInputs, candMix, {
      overrideCarBayCostAud: carBayCostOverride,
    });
    const cf = runCashflowModel(nextInputs);
    const rlv = solveResidualLandValue(nextInputs, { maxIterations: 26, tolerancePct: 0.03 });
    const audit = runLenderCreditAudit(nextInputs, cf);
    const afterBase = estimateBasementMetrics(
      nextInputs.grossAreaSqm,
      cf.totalCarBays,
      s0.basementParking,
    );

    proposals.push({
      id,
      title,
      tag,
      summary,
      mix: candMix,
      totalUnits: cf.totalLotsOrUnits,
      totalNsaSqm: cf.totalNsaSqm,
      totalCarBays: cf.totalCarBays,
      basementLevelsBefore: baseBasement.levels,
      basementLevelsAfter: afterBase.levels,
      newRlvAud: rlv.rlvAud,
      deltaRlvAud: rlv.rlvAud - baseRlv.rlvAud,
      newMarginPct: cf.devMarginPct,
      deltaMarginPct: cf.devMarginPct - baseCf.devMarginPct,
      newPreSaleCoverPct: audit.netPreSaleCoverPct,
      restructuredInputs: nextInputs,
    });
  };

  // Strategy 1: Owner-Occupier Premium Pivot (shift floorplate toward higher-$/m² larger stock)
  if (currentMix.length >= 3) {
    const first = currentMix[0];
    const mid = currentMix[1];
    const high = currentMix[2];
    const top = currentMix[3];

    const ownerOccMix = currentMix.map((m) => ({ ...m }));
    const cutLow = Math.max(1, Math.round(first.count * 0.65));
    const freedNsa = cutLow * first.avgNsaSqm;
    ownerOccMix[0].count = Math.max(0, first.count - cutLow);
    const addHigh = Math.max(1, Math.round((freedNsa * 0.72) / high.avgNsaSqm));
    ownerOccMix[2].count = high.count + addHigh;
    if (top) {
      const remNsa = Math.max(0, freedNsa - addHigh * high.avgNsaSqm);
      ownerOccMix[3].count = top.count + Math.round(remNsa / top.avgNsaSqm);
    } else {
      ownerOccMix[1].count = Math.max(1, mid.count);
    }

    evaluateCandidate(
      'mix-owner-occ',
      'Owner-Occupier 3-Bed / Premium Pivot',
      '$/m² Uplift',
      'Reallocate low-margin compact stock into larger owner-occupier product inside the same GFA envelope to lift $/m² NSA and reduce statutory per-unit levies.',
      ownerOccMix,
    );
  }

  // Strategy 2: Basement-Cliff Eliminator (drop 1 full excavation level by capping car bays inside single/lower plate)
  if (s0.basementParking && baseBasement.levels >= 2 && baseBasement.baysPerLevel > 0) {
    const targetMaxBays = (baseBasement.levels - 1) * baseBasement.baysPerLevel;
    const scaleRatio = Math.max(0.55, Math.min(0.95, targetMaxBays / Math.max(1, baseCf.totalCarBays)));
    // Reduce car bay ratio on smaller 1-bed/2-bed units (transit-oriented parking waiver / unbundled bays)
    // and slightly rebalance mix so total car bays fit strictly inside Basement Level (N-1)
    const cliffMix = currentMix.map((m, idx) => ({
      ...m,
      carBaysPerUnit:
        idx === 0
          ? Number(Math.max(0, m.carBaysPerUnit * 0.35).toFixed(2))
          : idx === 1
            ? Number(Math.max(0.5, m.carBaysPerUnit * scaleRatio).toFixed(2))
            : Number(Math.max(1.0, m.carBaysPerUnit * Math.min(1, scaleRatio + 0.08)).toFixed(2)),
    }));
    // Dropping from B2 to B1 lowers average shoring/dewatering bay cost by ~22%
    const shallowBayCost = Math.round(s0.carBayCostAud * 0.78);
    evaluateCandidate(
      'mix-basement-cliff',
      `Eliminate Basement Level ${baseBasement.levels} (Fit <= ${targetMaxBays} Bays)`,
      'Basement Cliff',
      `Unbundle compact-unit bays and cap parking at ${targetMaxBays} bays to eliminate Basement Level ${baseBasement.levels} excavation, shoring, and dewatering (~22% lower $/bay).`,
      cliffMix,
      shallowBayCost,
    );
  }

  // Strategy 3: Pre-Sale Velocity & Yield Maximiser (higher count of liquid mid-tier units)
  if (currentMix.length >= 3) {
    const velMix = currentMix.map((m) => ({ ...m }));
    const targetMidNsa = envelopeNsa * 0.62;
    const midCount = Math.max(2, Math.round(targetMidNsa / velMix[1].avgNsaSqm));
    const remNsa = Math.max(velMix[0].avgNsaSqm, envelopeNsa - midCount * velMix[1].avgNsaSqm);
    velMix[1].count = midCount;
    velMix[0].count = Math.max(1, Math.round((remNsa * 0.45) / velMix[0].avgNsaSqm));
    velMix[2].count = Math.max(1, Math.round((remNsa * 0.55) / velMix[2].avgNsaSqm));
    if (velMix[3]) velMix[3].count = Math.min(velMix[3].count, 2);

    evaluateCandidate(
      'mix-presale-velocity',
      'Core Mid-Tier Pre-Sale Velocity Mix',
      'Bankability',
      'Concentrate 62% of floorplate in fastest-absorbing core product to de-risk lender pre-sale cover and shorten settlement tail.',
      velMix,
    );
  }

  return proposals.sort((a, b) => b.deltaRlvAud - a.deltaRlvAud);
}
