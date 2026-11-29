import type {
  AssetClass,
  AustralianState,
  CashflowResult,
  FeasibilityInputs,
  QsBenchmarkCheck,
  QsRealityAudit,
} from './types';

/**
 * Regional construction cost indices (VIC Melbourne = 1.00 baseline,
 * aligned with 2025/2026 Rawlinsons / AIQS regional relativities).
 */
export const AU_STATE_COST_INDEX: Record<AustralianState, number> = {
  NSW: 1.07,
  VIC: 1.0,
  QLD: 0.98,
  WA: 1.02,
  SA: 0.95,
  TAS: 1.04,
  ACT: 1.08,
  NT: 1.16,
};

const BASE_VIC_BUILD_BANDS: Record<AssetClass, { low: number; high: number; label: string }> = {
  subdivision: { low: 450, high: 950, label: 'Civil lot servicing / roads' },
  townhouses: { low: 2950, high: 3950, label: 'Class 1a/2 medium-density townhouses' },
  apartments: { low: 3950, high: 5250, label: 'Mid-rise Class 2 apartments' },
  'mixed-use': { low: 4100, high: 5600, label: 'Mixed-use podium + residential' },
  'commercial-industrial': { low: 1450, high: 2450, label: 'Tilt-up industrial / commercial' },
};

/**
 * Deterministic Australian QS Cost-Reality & Margin-of-Safety Audit.
 * Catches optimistic fantasy underwriting before Investment Committee or lenders see it.
 */
export function runQsRealityAudit(
  inputs: FeasibilityInputs,
  result: CashflowResult,
): QsRealityAudit {
  const idx = AU_STATE_COST_INDEX[inputs.state];
  const baseBand = BASE_VIC_BUILD_BANDS[inputs.assetClass];

  // Height & basement adjustment for multi-storey concrete structures
  const storeyFactor =
    inputs.assetClass === 'apartments' || inputs.assetClass === 'mixed-use'
      ? inputs.storeys >= 12
        ? 1.16
        : inputs.storeys >= 7
          ? 1.08
          : 1.0
      : 1.0;

  const expectedBuildLowPerSqm = Math.round((baseBand.low * idx * storeyFactor) / 50) * 50;
  const expectedBuildHighPerSqm = Math.round((baseBand.high * idx * storeyFactor) / 50) * 50;

  const avgBuildRate =
    result.totalGfaSqm > 0
      ? inputs.stages.reduce((s, st) => s + st.gfaSqm * st.constructionRatePerSqmAud, 0) /
        result.totalGfaSqm
      : 0;

  const checks: QsBenchmarkCheck[] = [];

  // 1. Construction Rate ($/m² GFA) Reality Check
  if (avgBuildRate > 0) {
    if (avgBuildRate < expectedBuildLowPerSqm * 0.9) {
      const gapPerSqm = expectedBuildLowPerSqm - avgBuildRate;
      const exposureAud = gapPerSqm * result.totalGfaSqm;
      const pctBelow = ((expectedBuildLowPerSqm - avgBuildRate) / expectedBuildLowPerSqm) * 100;
      checks.push({
        id: 'qs-build-rate',
        category: `${inputs.state} Build Rate ($/m² GFA)`,
        measuredLabel: `$${Math.round(avgBuildRate).toLocaleString('en-AU')}/m²`,
        benchmarkLabel: `$${expectedBuildLowPerSqm.toLocaleString('en-AU')}–$${expectedBuildHighPerSqm.toLocaleString('en-AU')}/m²`,
        status: 'breach',
        exposureAud: -exposureAud,
        detail: `${pctBelow.toFixed(0)}% below ${inputs.state} ${inputs.storeys}-storey QS floor — ~$${(exposureAud / 1e6).toFixed(2)}M potential build underestimation.`,
      });
    } else if (avgBuildRate < expectedBuildLowPerSqm) {
      const exposureAud = (expectedBuildLowPerSqm - avgBuildRate) * result.totalGfaSqm;
      checks.push({
        id: 'qs-build-rate',
        category: `${inputs.state} Build Rate ($/m² GFA)`,
        measuredLabel: `$${Math.round(avgBuildRate).toLocaleString('en-AU')}/m²`,
        benchmarkLabel: `$${expectedBuildLowPerSqm.toLocaleString('en-AU')}–$${expectedBuildHighPerSqm.toLocaleString('en-AU')}/m²`,
        status: 'warn',
        exposureAud: -exposureAud,
        detail: `Tight vs ${inputs.state} QS market band; requires fixed-price D&C builder tender confirmation.`,
      });
    } else if (avgBuildRate > expectedBuildHighPerSqm * 1.15) {
      checks.push({
        id: 'qs-build-rate',
        category: `${inputs.state} Build Rate ($/m² GFA)`,
        measuredLabel: `$${Math.round(avgBuildRate).toLocaleString('en-AU')}/m²`,
        benchmarkLabel: `$${expectedBuildLowPerSqm.toLocaleString('en-AU')}–$${expectedBuildHighPerSqm.toLocaleString('en-AU')}/m²`,
        status: 'warn',
        exposureAud: 0,
        detail: 'Above typical QS ceiling — check for double-counted basement, facades, or escalation.',
      });
    } else {
      checks.push({
        id: 'qs-build-rate',
        category: `${inputs.state} Build Rate ($/m² GFA)`,
        measuredLabel: `$${Math.round(avgBuildRate).toLocaleString('en-AU')}/m²`,
        benchmarkLabel: `$${expectedBuildLowPerSqm.toLocaleString('en-AU')}–$${expectedBuildHighPerSqm.toLocaleString('en-AU')}/m²`,
        status: 'ok',
        exposureAud: 0,
        detail: `Aligned with ${inputs.state} Rawlinsons/AIQS band (${baseBand.label}).`,
      });
    }
  }

  // 2. Basement Car Bay Cost Reality Check
  const basementStages = inputs.stages.filter((s) => s.basementParking && s.carBays > 0);
  if (basementStages.length > 0) {
    const totalBasementBays = basementStages.reduce((a, s) => a + s.carBays, 0);
    const avgBayCost =
      basementStages.reduce((a, s) => a + s.carBays * s.carBayCostAud, 0) /
      Math.max(1, totalBasementBays);
    const minBasementBay = Math.round((45_000 * idx) / 1000) * 1000;
    const maxBasementBay = Math.round((72_000 * idx) / 1000) * 1000;

    if (avgBayCost < minBasementBay * 0.88) {
      const gap = (minBasementBay - avgBayCost) * totalBasementBays;
      checks.push({
        id: 'qs-basement-bay',
        category: 'Basement Parking Rate',
        measuredLabel: `$${Math.round(avgBayCost).toLocaleString('en-AU')}/bay`,
        benchmarkLabel: `$${minBasementBay.toLocaleString('en-AU')}–$${maxBasementBay.toLocaleString('en-AU')}/bay`,
        status: 'breach',
        exposureAud: -gap,
        detail: `Underpriced for excavated shored basement in ${inputs.state}; ~$${Math.round(gap / 1000).toLocaleString('en-AU')}k shoring/dewatering gap.`,
      });
    } else {
      checks.push({
        id: 'qs-basement-bay',
        category: 'Basement Parking Rate',
        measuredLabel: `$${Math.round(avgBayCost).toLocaleString('en-AU')}/bay`,
        benchmarkLabel: `$${minBasementBay.toLocaleString('en-AU')}–$${maxBasementBay.toLocaleString('en-AU')}/bay`,
        status: avgBayCost < minBasementBay ? 'warn' : 'ok',
        exposureAud: 0,
        detail: 'Consistent with excavated concrete basement allowance.',
      });
    }
  }

  // 3. QS Contingency & Consultant Fees Guardrail
  const minCont = basementStages.length > 0 || inputs.storeys >= 4 ? 5.0 : 4.0;
  const minProf = inputs.assetClass === 'subdivision' ? 4.5 : 6.5;
  if (inputs.contingencyPct < minCont) {
    const shortfall =
      ((minCont - inputs.contingencyPct) / 100) *
      result.costBreakdown.buildingAndCivilConstructionGrossAud;
    checks.push({
      id: 'qs-contingency',
      category: 'Construction Contingency',
      measuredLabel: `${inputs.contingencyPct.toFixed(1)}%`,
      benchmarkLabel: `>= ${minCont.toFixed(1)}%`,
      status: 'breach',
      exposureAud: -shortfall,
      detail: `Below ${minCont}% lender/QS baseline for this risk tier (~$${Math.round(shortfall / 1000).toLocaleString('en-AU')}k under-buffered).`,
    });
  } else {
    checks.push({
      id: 'qs-contingency',
      category: 'Construction Contingency',
      measuredLabel: `${inputs.contingencyPct.toFixed(1)}%`,
      benchmarkLabel: `>= ${minCont.toFixed(1)}%`,
      status: 'ok',
      exposureAud: 0,
      detail: 'Adequate QS design & construction contingency buffer.',
    });
  }

  if (inputs.professionalFeesPct < minProf) {
    checks.push({
      id: 'qs-prof-fees',
      category: 'Consultant & Design Fees',
      measuredLabel: `${inputs.professionalFeesPct.toFixed(1)}%`,
      benchmarkLabel: `>= ${minProf.toFixed(1)}%`,
      status: 'warn',
      exposureAud:
        -((minProf - inputs.professionalFeesPct) / 100) *
        result.costBreakdown.buildingAndCivilConstructionGrossAud,
      detail: 'Low allowance for architect, structural, services, town planner, and certifier fees.',
    });
  }

  // 4. Floorplate Efficiency / BTR Opex Sanity Check
  if (
    (inputs.assetClass === 'apartments' || inputs.assetClass === 'mixed-use') &&
    result.efficiencyRatioPct > 90
  ) {
    checks.push({
      id: 'qs-efficiency-high',
      category: 'NSA / GFA Floorplate Efficiency',
      measuredLabel: `${result.efficiencyRatioPct.toFixed(1)}%`,
      benchmarkLabel: '78%–86%',
      status: 'breach',
      exposureAud: 0,
      detail:
        'Unrealistic >90% efficiency for multi-storey apartments (ignores lift cores, lobbies, fire stairs, and risers).',
    });
  }

  if (inputs.exitMode === 'btr' && inputs.assetClass !== 'commercial-industrial' && inputs.btr.opexRatioPct < 19) {
    checks.push({
      id: 'qs-btr-opex',
      category: 'Residential BTR Opex Ratio',
      measuredLabel: `${inputs.btr.opexRatioPct.toFixed(1)}%`,
      benchmarkLabel: '22%–28% EGI',
      status: 'warn',
      exposureAud: -((0.22 - inputs.btr.opexRatioPct / 100) * result.btr.effectiveGrossIncomeAud) / Math.max(0.02, inputs.btr.stabilisedCapRatePct / 100),
      detail: 'Optimistic residential BTR opex understates management, leasing, maintenance, and land tax.',
    });
  }

  // 5. Statutory / Foreign Surcharge Aggregation Trap
  if (inputs.foreignPurchaser && (inputs.state === 'NSW' || inputs.state === 'VIC' || inputs.state === 'QLD')) {
    checks.push({
      id: 'qs-foreign-tax',
      category: `${inputs.state} Foreign Acquirer Exposure`,
      measuredLabel: `$${Math.round(result.stampDuty.foreignSurchargeAud / 1000).toLocaleString('en-AU')}k duty`,
      benchmarkLabel: 'Exemption check',
      status: 'warn',
      exposureAud: -result.stampDuty.foreignSurchargeAud,
      detail:
        'Check developer exemption / Australian-based foreign developer relief before locking in full surcharge.',
    });
  }

  const breachCount = checks.filter((c) => c.status === 'breach').length;
  const warnCount = checks.filter((c) => c.status === 'warn').length;
  const overallStatus =
    breachCount > 0 ? 'unrealistic' : warnCount > 0 ? 'caution' : 'aligned';

  return {
    state: inputs.state,
    stateCostIndex: idx,
    expectedBuildLowPerSqm,
    expectedBuildHighPerSqm,
    overallStatus,
    riskCount: breachCount + warnCount,
    checks,
  };
}
