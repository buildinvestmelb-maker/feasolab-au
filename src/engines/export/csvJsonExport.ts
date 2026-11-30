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
  const payload = {
    projectId: inputs.projectId,
    name: inputs.projectName,
    updatedAt: new Date().toISOString(),
    location: {
      address: inputs.address,
      lga: inputs.lga,
      state: inputs.state,
    },
    geometry: {
      parcelId: inputs.parcelId,
      grossAreaSqm: inputs.grossAreaSqm,
      netDevelopableAreaSqm: inputs.netDevelopableAreaSqm,
    },
    massing: {
      dwellingYield: result.totalLotsOrUnits,
      grossFloorAreaSqm: result.totalGfaSqm,
      netSaleableAreaSqm: result.totalNsaSqm,
      storeys: inputs.storeys,
    },
    feasibility: {
      grossRealisationAud: Math.round(result.grossRealisationAud),
      totalDevelopmentCostAud: Math.round(result.totalDevelopmentCostAud),
      constructionCostPerSqmAud: Math.round(result.costPerSqmGfaAud),
      residualLandValueAud: Math.round(rlvAud),
      devMarginPct: Number(result.devMarginPct.toFixed(2)),
      equityIrrPct: result.equityIrrPct !== null ? Number(result.equityIrrPct.toFixed(2)) : null,
    },
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const safeName = inputs.projectName.replace(/[^a-zA-Z0-9-_]+/g, '_').slice(0, 60) || 'feaso_lab';
  triggerBlobDownload(blob, `${safeName}_SiteProject.json`);
}
