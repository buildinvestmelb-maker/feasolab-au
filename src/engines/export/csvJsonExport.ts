import type { CashflowResult, FeasibilityInputs } from '../../engine/types';
import { triggerBlobDownload } from './pdfPack';

export function buildMonthlyCashflowCsv(result: CashflowResult): string {
  const headers = [
    'Month',
    'Land_AUD',
    'StampDuty_AUD',
    'Earthworks_AUD',
    'Construction_AUD',
    'Environment_AUD',
    'Statutory_AUD',
    'SoftCosts_AUD',
    'Holding_AUD',
    'Selling_AUD',
    'GrossSales_AUD',
    'BtrNOI_AUD',
    'OutputGST_AUD',
    'ITC_Credit_AUD',
    'NetOperatingCF_AUD',
    'SeniorDraw_AUD',
    'SeniorRepay_AUD',
    'SeniorInterest_AUD',
    'SeniorBalance_AUD',
    'MezzDraw_AUD',
    'MezzInterest_AUD',
    'MezzBalance_AUD',
    'TotalDebtBalance_AUD',
    'EquityContribution_AUD',
    'EquityDistribution_AUD',
    'NetEquityCF_AUD',
  ];

  const lines = [headers.join(',')];
  for (const r of result.monthly) {
    lines.push(
      [
        r.label,
        Math.round(r.landAud),
        Math.round(r.stampDutyAud),
        Math.round(r.earthworksAud),
        Math.round(r.constructionAud),
        Math.round(r.environmentAud),
        Math.round(r.statutoryAud),
        Math.round(r.softCostsAud),
        Math.round(r.holdingAud),
        Math.round(r.sellingAud),
        Math.round(r.grossSalesAud),
        Math.round(r.btrNetOperatingIncomeAud),
        Math.round(r.outputGstAud),
        Math.round(r.itcCreditAud),
        Math.round(r.netOperatingCfAud),
        Math.round(r.seniorDrawAud),
        Math.round(r.seniorRepayAud),
        Math.round(r.seniorInterestAud),
        Math.round(r.seniorBalanceAud),
        Math.round(r.mezzDrawAud),
        Math.round(r.mezzInterestAud),
        Math.round(r.mezzBalanceAud),
        Math.round(r.totalDebtBalanceAud),
        Math.round(r.equityContributionAud),
        Math.round(r.equityDistributionAud),
        Math.round(r.netEquityCfAud),
      ].join(','),
    );
  }
  return lines.join('\n');
}

export function downloadMonthlyCashflowCsv(
  inputs: FeasibilityInputs,
  result: CashflowResult,
): void {
  const csv = buildMonthlyCashflowCsv(result);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const safeName = inputs.projectName.replace(/[^a-zA-Z0-9-_]+/g, '_').slice(0, 60) || 'feaso_lab';
  triggerBlobDownload(blob, `${safeName}_Monthly_Cashflow.csv`);
}

export function downloadSiteProjectJson(
  inputs: FeasibilityInputs,
  result: CashflowResult,
  rlvAud: number,
): void {
  const nowIso = new Date().toISOString();
  const buildRate = inputs.stages[0]?.constructionRatePerSqmAud;
  const payload = {
    identity: {
      id: inputs.projectId || 'da-feaso-export',
      name: inputs.projectName,
      owner: null,
      revision: 1,
      schemaVersion: 2 as const,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    site: {
      address: inputs.address || null,
      lga: inputs.lga || null,
      state: inputs.state,
      coordinates: null,
      mgaZone: null,
      lotPlan: inputs.parcelId || null,
      grossAreaSqm: inputs.grossAreaSqm > 0 ? inputs.grossAreaSqm : null,
      netAreaSqm:
        inputs.netDevelopableAreaSqm > 0 && inputs.netDevelopableAreaSqm <= inputs.grossAreaSqm
          ? inputs.netDevelopableAreaSqm
          : null,
    },
    environment: {
      bal: inputs.environment.bushfireAttackLevel,
      floodOverlay: inputs.environment.floodOverlay,
      windRegion: null,
      climateZone: null,
      solarHours: null,
    },
    terrain: {
      cutM3: Math.max(0, Math.round(inputs.earthworks.cutM3)),
      fillM3: Math.max(0, Math.round(inputs.earthworks.fillM3)),
      netBalanceM3: Math.round(inputs.earthworks.netSpoilM3),
      fflAhdM: null,
    },
    design: {
      yield: Math.max(0, Math.round(result.totalLotsOrUnits)),
      gfaSqm: Math.max(0, Math.round(result.totalGfaSqm)),
      nsaSqm: Math.max(0, Math.round(result.totalNsaSqm)),
      siteCoveragePct: null,
      heightM: null,
      storeys: Math.max(1, Math.round(inputs.storeys)),
      carBays: Math.max(0, Math.round(result.totalCarBays)),
      chosenOption: null,
    },
    feasibility: {
      grvAud: Math.round(result.grossRealisationAud),
      tdcAud: Math.round(result.totalDevelopmentCostAud),
      buildCostPerSqmAud:
        typeof buildRate === 'number' && Number.isFinite(buildRate) && buildRate >= 0
          ? Math.round(buildRate)
          : null,
      rlvAud: Math.round(rlvAud),
      marginPct: Number(result.devMarginPct.toFixed(2)),
    },
    documents: {
      items: [],
    },
    learning: {
      completedSkills: [],
    },
    provenance: {},
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const safeName = inputs.projectName.replace(/[^a-zA-Z0-9-_]+/g, '_').slice(0, 60) || 'feaso_lab';
  triggerBlobDownload(blob, `${safeName}_SiteProject.json`);
}
