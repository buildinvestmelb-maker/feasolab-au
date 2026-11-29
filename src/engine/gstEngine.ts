import type { AssetClass, ExitMode, GstCalculationResult, GstScheme } from './types';

/**
 * Pure Australian ATO GST Engine for Property Development Feasibility.
 *
 * Handles:
 * - Build-to-Sell (BTS):
 *   - 'margin-scheme' (Div 75): Output GST = max(0, Gross Sales - Original Land) / 11; ITC = Eligible Costs / 11
 *   - 'full-gst' (Div 9):       Output GST = Gross Sales / 11; ITC = Eligible Costs / 11
 *   - 'gst-free':               Output GST = $0; ITC = $0
 * - Build-to-Rent / Hold (BTR):
 *   - Residential BTR supply is input-taxed under ATO rules: rent carries $0 output GST,
 *     AND construction / soft cost Input Tax Credits (1/11th) are NOT recoverable (non-recoverable GST drag).
 *   - Commercial / Industrial Hold is a taxable supply: ITCs remain recoverable on construction outflows.
 */
export function calculateGstSummary(params: {
  scheme: GstScheme;
  exitMode: ExitMode;
  assetClass: AssetClass;
  grossSalesInclGstAud: number;
  originalLandCostAud: number;
  gstEligibleGrossCostsAud: number;
}): GstCalculationResult {
  const grossSales = Math.max(0, Number.isFinite(params.grossSalesInclGstAud) ? params.grossSalesInclGstAud : 0);
  const originalLand = Math.max(0, Number.isFinite(params.originalLandCostAud) ? params.originalLandCostAud : 0);
  const eligibleCosts = Math.max(0, Number.isFinite(params.gstEligibleGrossCostsAud) ? params.gstEligibleGrossCostsAud : 0);

  const isResidentialBtrTrap =
    params.exitMode === 'btr' && params.assetClass !== 'commercial-industrial';

  if (isResidentialBtrTrap) {
    const nonRecoverableGstDragAud = eligibleCosts / 11;
    return {
      scheme: params.scheme,
      isResidentialBtrTrap: true,
      grossSalesInclGstAud: grossSales,
      originalLandCostAud: originalLand,
      gstMarginBaseAud: 0,
      gstOnSalesAud: 0,
      gstEligibleGrossCostsAud: eligibleCosts,
      inputTaxCreditsAud: 0,
      nonRecoverableGstDragAud,
      netGstPayableAud: 0,
      netRealisationExclGstAud: grossSales,
      marginVsFullDeltaAud: 0,
      formulaDescription:
        'Residential BTR (Input-Taxed Supply): Output GST = $0; Construction ITCs ($' +
        Math.round(nonRecoverableGstDragAud).toLocaleString('en-AU') +
        ') non-recoverable',
    };
  }

  if (params.scheme === 'gst-free') {
    return {
      scheme: 'gst-free',
      isResidentialBtrTrap: false,
      grossSalesInclGstAud: grossSales,
      originalLandCostAud: originalLand,
      gstMarginBaseAud: 0,
      gstOnSalesAud: 0,
      gstEligibleGrossCostsAud: eligibleCosts,
      inputTaxCreditsAud: 0,
      nonRecoverableGstDragAud: 0,
      netGstPayableAud: 0,
      netRealisationExclGstAud: grossSales,
      marginVsFullDeltaAud: 0,
      formulaDescription: 'GST-Free / Exempt Supply: Output GST = $0; ITC = $0',
    };
  }

  const inputTaxCreditsAud = eligibleCosts / 11;

  // Commercial BTR: construction ITCs are recoverable; terminal value is ex-GST
  if (params.exitMode === 'btr') {
    return {
      scheme: params.scheme,
      isResidentialBtrTrap: false,
      grossSalesInclGstAud: grossSales,
      originalLandCostAud: originalLand,
      gstMarginBaseAud: 0,
      gstOnSalesAud: 0,
      gstEligibleGrossCostsAud: eligibleCosts,
      inputTaxCreditsAud,
      nonRecoverableGstDragAud: 0,
      netGstPayableAud: -inputTaxCreditsAud,
      netRealisationExclGstAud: grossSales,
      marginVsFullDeltaAud: 0,
      formulaDescription:
        'Commercial Hold (Taxable Supply): Construction ITCs (1/11th) fully recoverable; Terminal Value ex-GST',
    };
  }

  const marginGstOnSales = Math.max(0, grossSales - originalLand) / 11;
  const fullGstOnSales = grossSales / 11;
  // Positive number = cash saved under Margin Scheme vs Full GST
  const marginVsFullDeltaAud = fullGstOnSales - marginGstOnSales;

  if (params.scheme === 'margin-scheme') {
    const gstMarginBaseAud = Math.max(0, grossSales - originalLand);
    const gstOnSalesAud = marginGstOnSales;
    return {
      scheme: 'margin-scheme',
      isResidentialBtrTrap: false,
      grossSalesInclGstAud: grossSales,
      originalLandCostAud: originalLand,
      gstMarginBaseAud,
      gstOnSalesAud,
      gstEligibleGrossCostsAud: eligibleCosts,
      inputTaxCreditsAud,
      nonRecoverableGstDragAud: 0,
      netGstPayableAud: gstOnSalesAud - inputTaxCreditsAud,
      netRealisationExclGstAud: grossSales - gstOnSalesAud,
      marginVsFullDeltaAud,
      formulaDescription:
        'Margin Scheme (Div 75): Output GST = max(0, Gross Sales - Original Land) / 11; ITC = Eligible Costs / 11',
    };
  }

  const gstOnSalesAud = fullGstOnSales;
  return {
    scheme: 'full-gst',
    isResidentialBtrTrap: false,
    grossSalesInclGstAud: grossSales,
    originalLandCostAud: originalLand,
    gstMarginBaseAud: grossSales,
    gstOnSalesAud,
    gstEligibleGrossCostsAud: eligibleCosts,
    inputTaxCreditsAud,
    nonRecoverableGstDragAud: 0,
    netGstPayableAud: gstOnSalesAud - inputTaxCreditsAud,
    netRealisationExclGstAud: grossSales - gstOnSalesAud,
    marginVsFullDeltaAud,
    formulaDescription:
      'Full GST (Div 9): Output GST = Gross Sales / 11; ITC = Eligible Costs / 11',
  };
}

export function calculateMonthlyItc(
  scheme: GstScheme,
  exitMode: ExitMode,
  assetClass: AssetClass,
  gstEligibleGrossOutflowAud: number,
): number {
  if (gstEligibleGrossOutflowAud <= 0) return 0;
  if (exitMode === 'btr' && assetClass !== 'commercial-industrial') {
    // Residential BTR is input-taxed: no ITC refund
    return 0;
  }
  if (scheme === 'gst-free') return 0;
  return gstEligibleGrossOutflowAud / 11;
}
