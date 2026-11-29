import type { AssetClass, AustralianState, FeasibilityInputs } from './types';

export type VariationRootCause =
  | 'In-Ground / Rock & Latent Conditions'
  | 'Authority / DA / VCAT / LEC Delay'
  | 'Builder Cost Escalation / Re-Tender'
  | 'Scope Creep & Design Changes'
  | 'Market Pricing / Settlement Softening'
  | 'On Budget / Outperformed';

export interface PostMortemRecord {
  id: string;
  projectName: string;
  state: AustralianState;
  assetClass: AssetClass;
  builderTier: 'Tier-1' | 'Tier-2' | 'Tier-3';
  completedYear: number;
  budgetBuildCostAud: number;
  actualBuildCostAud: number;
  budgetMonths: number;
  actualMonths: number;
  budgetGrvAud: number;
  actualGrvAud: number;
  rootCause: VariationRootCause;
  notes: string;
  createdAt: string;
}

export interface CauseAttributionRow {
  cause: VariationRootCause;
  projectCount: number;
  avgCostOverrunPct: number;
  avgDelayMonths: number;
}

export interface FirmCalibrationSummary {
  sampleSize: number;
  meanCostOverrunPct: number;
  costOverrunStdDevPct: number;
  meanProgrammeSlipMonths: number;
  programmeSlipStdDevMonths: number;
  meanSalesVariancePct: number;
  salesVarianceStdDevPct: number;
  recommendedContingencyPct: number;
  calibratedMcCostVolPct: number;
  calibratedMcSaleVolPct: number;
  calibratedMcDelayVolMonths: number;
  causeAttribution: CauseAttributionRow[];
  summaryNote: string;
}

export function validatePostMortemInput(rec: Partial<PostMortemRecord>): string | null {
  const name = (rec.projectName ?? '').trim();
  if (name.length < 2) return 'Enter a completed project name (at least 2 characters).';
  if (!/[a-zA-Z0-9]/.test(name)) return 'Project name must contain letters or numbers.';
  if (!rec.budgetBuildCostAud || rec.budgetBuildCostAud <= 0) {
    return 'Feaso budget build cost must be greater than $0.';
  }
  if (!rec.actualBuildCostAud || rec.actualBuildCostAud <= 0) {
    return 'Actual build cost must be greater than $0.';
  }
  if (!rec.budgetMonths || rec.budgetMonths <= 0 || rec.budgetMonths > 84) {
    return 'Feaso programme months must be between 1 and 84.';
  }
  if (!rec.actualMonths || rec.actualMonths <= 0 || rec.actualMonths > 120) {
    return 'Actual programme months must be between 1 and 120.';
  }
  if (!rec.budgetGrvAud || rec.budgetGrvAud <= 0 || !rec.actualGrvAud || rec.actualGrvAud <= 0) {
    return 'Feaso and Actual GRV must be greater than $0.';
  }
  return null;
}

function stats(vals: number[]): { mean: number; std: number } {
  if (vals.length === 0) return { mean: 0, std: 0 };
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
  const variance = vals.reduce((a, b) => a + (b - mean) * (b - mean), 0) / vals.length;
  return { mean, std: Math.sqrt(variance) };
}

/**
 * Computes empirical firm-specific cost overrun, programme slippage, and sales variance
 * from completed projects to calibrate both active contingency and Monte Carlo volatility.
 */
export function computeFirmCalibration(records: PostMortemRecord[]): FirmCalibrationSummary {
  if (records.length === 0) {
    return {
      sampleSize: 0,
      meanCostOverrunPct: 0,
      costOverrunStdDevPct: 8,
      meanProgrammeSlipMonths: 0,
      programmeSlipStdDevMonths: 3,
      meanSalesVariancePct: 0,
      salesVarianceStdDevPct: 7,
      recommendedContingencyPct: 5.5,
      calibratedMcCostVolPct: 9,
      calibratedMcSaleVolPct: 8,
      calibratedMcDelayVolMonths: 3,
      causeAttribution: [],
      summaryNote: 'No completed projects logged yet. Add past projects or load demo actuals to calibrate underwriting to your firm history.',
    };
  }

  const costOverruns = records.map(
    (r) => ((r.actualBuildCostAud - r.budgetBuildCostAud) / Math.max(1, r.budgetBuildCostAud)) * 100,
  );
  const slips = records.map((r) => r.actualMonths - r.budgetMonths);
  const saleVars = records.map(
    (r) => ((r.actualGrvAud - r.budgetGrvAud) / Math.max(1, r.budgetGrvAud)) * 100,
  );

  const costSt = stats(costOverruns);
  const slipSt = stats(slips);
  const saleSt = stats(saleVars);

  const recommendedContingencyPct = Number(
    Math.min(18, Math.max(5, costSt.mean + 0.5 * costSt.std)).toFixed(1),
  );
  const calibratedMcCostVolPct = Number(
    Math.min(25, Math.max(6, Math.abs(costSt.mean) + Math.max(4, costSt.std * 1.4))).toFixed(1),
  );
  const calibratedMcSaleVolPct = Number(
    Math.min(20, Math.max(5, Math.abs(saleSt.mean) + Math.max(4, saleSt.std * 1.4))).toFixed(1),
  );
  const calibratedMcDelayVolMonths = Number(
    Math.min(12, Math.max(2, Math.max(0, slipSt.mean) + Math.max(1.5, slipSt.std))).toFixed(1),
  );

  const grouped = new Map<VariationRootCause, PostMortemRecord[]>();
  for (const r of records) {
    const arr = grouped.get(r.rootCause) ?? [];
    arr.push(r);
    grouped.set(r.rootCause, arr);
  }

  const causeAttribution: CauseAttributionRow[] = Array.from(grouped.entries())
    .map(([cause, list]) => ({
      cause,
      projectCount: list.length,
      avgCostOverrunPct: Number(
        (
          list.reduce(
            (acc, r) => acc + ((r.actualBuildCostAud - r.budgetBuildCostAud) / Math.max(1, r.budgetBuildCostAud)) * 100,
            0,
          ) / list.length
        ).toFixed(1),
      ),
      avgDelayMonths: Number(
        (list.reduce((acc, r) => acc + (r.actualMonths - r.budgetMonths), 0) / list.length).toFixed(1),
      ),
    }))
    .sort((a, b) => b.avgCostOverrunPct - a.avgCostOverrunPct);

  return {
    sampleSize: records.length,
    meanCostOverrunPct: Number(costSt.mean.toFixed(1)),
    costOverrunStdDevPct: Number(costSt.std.toFixed(1)),
    meanProgrammeSlipMonths: Number(slipSt.mean.toFixed(1)),
    programmeSlipStdDevMonths: Number(slipSt.std.toFixed(1)),
    meanSalesVariancePct: Number(saleSt.mean.toFixed(1)),
    salesVarianceStdDevPct: Number(saleSt.std.toFixed(1)),
    recommendedContingencyPct,
    calibratedMcCostVolPct,
    calibratedMcSaleVolPct,
    calibratedMcDelayVolMonths,
    causeAttribution,
    summaryNote: `Calibrated from ${records.length} completed AU projects: historical build overrun averages ${costSt.mean >= 0 ? '+' : ''}${costSt.mean.toFixed(1)}% (±${costSt.std.toFixed(1)}%), programme slip ${slipSt.mean >= 0 ? '+' : ''}${slipSt.mean.toFixed(1)} months.`,
  };
}

/**
 * Injects firm post-mortem actuals calibration directly into active FeasibilityInputs
 * (contingency buffer, programme delay allowance, and Monte Carlo volatility bands).
 */
export function applyPostMortemCalibrationToInputs(
  inputs: FeasibilityInputs,
  cal: FirmCalibrationSummary,
): FeasibilityInputs {
  if (cal.sampleSize === 0) return inputs;
  const extraMonths = Math.max(0, Math.round(cal.meanProgrammeSlipMonths));
  return {
    ...inputs,
    contingencyPct: Math.max(inputs.contingencyPct, cal.recommendedContingencyPct),
    stages: inputs.stages.map((st, idx) =>
      idx === 0
        ? {
            ...st,
            constructionMonths: Math.min(48, st.constructionMonths + Math.round(extraMonths * 0.6)),
            settlementLagMonths: Math.min(12, st.settlementLagMonths + Math.round(extraMonths * 0.4)),
          }
        : st,
    ),
    monteCarlo: {
      ...inputs.monteCarlo,
      constructionCostVolPct: cal.calibratedMcCostVolPct,
      salePriceVolPct: cal.calibratedMcSaleVolPct,
      salesDelayVolMonths: cal.calibratedMcDelayVolMonths,
    },
    provenance: [
      ...inputs.provenance.filter((p) => p.fieldKey !== 'contingencyPct'),
      {
        fieldKey: 'contingencyPct',
        label: 'Firm Post-Mortem Calibration',
        sourceFile: `Private Actuals Loop (${cal.sampleSize} projects)`,
        citation: `Mean build overrun +${cal.meanCostOverrunPct}% · slip +${cal.meanProgrammeSlipMonths}m`,
        extractedAt: new Date().toISOString(),
        valueSummary: `${cal.recommendedContingencyPct}% contingency · ±${cal.calibratedMcCostVolPct}% MC`,
      },
    ],
  };
}

export function buildDemoPostMortemSeed(): Omit<PostMortemRecord, 'id' | 'createdAt'>[] {
  return [
    {
      projectName: 'Brighton East 28 Apartments',
      state: 'VIC',
      assetClass: 'apartments',
      builderTier: 'Tier-2',
      completedYear: 2025,
      budgetBuildCostAud: 16_200_000,
      actualBuildCostAud: 17_650_000,
      budgetMonths: 22,
      actualMonths: 26,
      budgetGrvAud: 34_800_000,
      actualGrvAud: 35_400_000,
      rootCause: 'In-Ground / Rock & Latent Conditions',
      notes: 'Basalt rock shelf in Basement Level 2 required hydraulic hammering & extra dewatering.',
    },
    {
      projectName: 'Crows Nest 16 Townhouses',
      state: 'NSW',
      assetClass: 'townhouses',
      builderTier: 'Tier-2',
      completedYear: 2025,
      budgetBuildCostAud: 11_400_000,
      actualBuildCostAud: 12_180_000,
      budgetMonths: 18,
      actualMonths: 23,
      budgetGrvAud: 27_200_000,
      actualGrvAud: 28_600_000,
      rootCause: 'Authority / DA / VCAT / LEC Delay',
      notes: 'Section 4.55 modification + Sydney Water mains encasement added 5 months carry.',
    },
    {
      projectName: 'Newstead Boutique 44 Apartments',
      state: 'QLD',
      assetClass: 'apartments',
      builderTier: 'Tier-1',
      completedYear: 2026,
      budgetBuildCostAud: 24_500_000,
      actualBuildCostAud: 26_700_000,
      budgetMonths: 24,
      actualMonths: 27,
      budgetGrvAud: 49_000_000,
      actualGrvAud: 51_900_000,
      rootCause: 'Builder Cost Escalation / Re-Tender',
      notes: 'Trade labour escalation in SEQ pre-Olympics corridor offset by strong end-sale uplift.',
    },
    {
      projectName: 'Truganina Industrial Strata Park',
      state: 'VIC',
      assetClass: 'commercial-industrial',
      builderTier: 'Tier-2',
      completedYear: 2026,
      budgetBuildCostAud: 9_800_000,
      actualBuildCostAud: 9_950_000,
      budgetMonths: 14,
      actualMonths: 15,
      budgetGrvAud: 18_400_000,
      actualGrvAud: 18_950_000,
      rootCause: 'On Budget / Outperformed',
      notes: 'Clean tilt-up warehouse build; settled 1.5% above feaso cost with +3% strata uplift.',
    },
  ];
}
