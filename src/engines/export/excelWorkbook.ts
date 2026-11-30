import ExcelJS from 'exceljs';
import { runCashflowModel } from '../../engine/cashflowEngine';
import { runLenderCreditAudit } from '../../engine/lenderRadar';
import { solveResidualLandValue } from '../../engine/solvers';
import type {
  CashflowResult,
  DealScenario,
  FeasibilityInputs,
  LenderAuditResult,
  ReverseSolveSuite,
} from '../../engine/types';
import { COMMERCIAL_DISCLAIMER, triggerBlobDownload } from './pdfPack';

/**
 * Generates a commercial 5-sheet Excel (.XLSX) workbook containing LIVE Excel formulas
 * (SUM, MAX, cross-sheet references, Margin %, Net Profit, and Monthly Totals) so analysts
 * and lenders can audit and tweak cells offline in Microsoft Excel.
 */
export async function buildLiveExcelWorkbookBuffer(params: {
  inputs: FeasibilityInputs;
  result: CashflowResult;
  reverseSolve: ReverseSolveSuite;
  lenderAudit: LenderAuditResult;
  scenarios: DealScenario[];
}): Promise<ArrayBuffer> {
  const { inputs, result, reverseSolve, lenderAudit, scenarios } = params;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Feaso.lab — Development Awareness. Lab';
  wb.created = new Date();

  const headerFill: ExcelJS.Fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF0A0A0C' },
  };
  const headerFont: Partial<ExcelJS.Font> = {
    name: 'Calibri',
    size: 10,
    bold: true,
    color: { argb: 'FFFAFAFA' },
  };
  const moneyFmt = '$#,##0;($#,##0);"-"';
  const pctFmt = '0.0%';

  // ------------------------------------------------------------------
  // Sheet 1: Executive Summary (linked via live formulas to Monthly Cashflow)
  // ------------------------------------------------------------------
  const wsExec = wb.addWorksheet('Executive Summary');
  wsExec.columns = [
    { width: 34 },
    { width: 20 },
    { width: 28 },
    { width: 32 },
  ];

  wsExec.addRow(['FEASO.LAB — EXECUTIVE FEASIBILITY SUMMARY · DEVELOPMENT AWARENESS. LAB']);
  wsExec.getRow(1).font = { bold: true, size: 13, color: { argb: 'FF09090B' } };
  wsExec.addRow([
    `${inputs.projectName} | ${inputs.state} · ${inputs.assetClass} · ${inputs.exitMode.toUpperCase()}`,
    '',
    'Generated',
    new Date().toISOString().slice(0, 10),
  ]);
  wsExec.addRow([]);

  const execHeader = wsExec.addRow(['Metric', 'Value', 'Live Formula / Basis', 'Credit / Deal Status']);
  execHeader.eachCell((c) => {
    c.fill = headerFill;
    c.font = headerFont;
  });

  const lastMonthRow = 2 + result.monthly.length; // Monthly Cashflow starts at row 3

  wsExec.addRow([
    'Gross Realisation (Incl. GST / Terminal)',
    { formula: `SUM('Monthly Cashflow'!K3:K${lastMonthRow})`, result: Math.round(result.grossRealisationAud) },
    'SUM Monthly Gross Sales',
    `${result.totalLotsOrUnits} yield · ${result.totalNsaSqm.toLocaleString('en-AU')} m² NSA`,
  ]);
  wsExec.getCell('B5').numFmt = moneyFmt;

  wsExec.addRow([
    'Less: Output GST Payable',
    { formula: `SUM('Monthly Cashflow'!M3:M${lastMonthRow})`, result: Math.round(result.gst.gstOnSalesAud) },
    'ATO GST Schedule',
    inputs.gstScheme,
  ]);
  wsExec.getCell('B6').numFmt = moneyFmt;

  wsExec.addRow([
    'Net Realisation (ex-GST + BTR Lease-Up)',
    { formula: `B5-B6+SUM('Monthly Cashflow'!L3:L${lastMonthRow})`, result: Math.round(result.netRealisationAud) },
    'GRV - Output GST + BTR NOI',
    inputs.exitMode.toUpperCase(),
  ]);
  wsExec.getCell('B7').numFmt = moneyFmt;

  wsExec.addRow([
    'Total Development Cost (ex-GST + Finance)',
    { formula: `SUM('Capital Stack & Tax'!B4:B10)`, result: Math.round(result.totalDevelopmentCostAud) },
    'SUM Cost & Finance Schedule',
    `$${Math.round(result.costPerSqmGfaAud).toLocaleString('en-AU')}/m² GFA`,
  ]);
  wsExec.getCell('B8').numFmt = moneyFmt;

  wsExec.addRow([
    'Net Development Profit',
    { formula: 'B7-B8', result: Math.round(result.netProfitAud) },
    'Net Realisation - TDC',
    result.netProfitAud >= 0 ? 'POSITIVE' : 'LOSS',
  ]);
  wsExec.getCell('B9').numFmt = moneyFmt;

  wsExec.addRow([
    'Development Margin (on Cost)',
    { formula: 'IF(B8>0,B9/B8,0)', result: result.devMarginPct / 100 },
    'Net Profit / TDC',
    `Target ${inputs.targetMarginPct}%`,
  ]);
  wsExec.getCell('B10').numFmt = pctFmt;

  wsExec.addRow([
    'Equity IRR (Annualised)',
    result.equityIrrPct !== null ? result.equityIrrPct / 100 : 0,
    'Monthly Levered Equity Cashflow',
    `Project IRR ${result.projectIrrPct !== null ? `${result.projectIrrPct.toFixed(1)}%` : 'N/A'}`,
  ]);
  wsExec.getCell('B11').numFmt = pctFmt;

  wsExec.addRow([
    'Peak Debt Exposure',
    { formula: `MAX('Monthly Cashflow'!U3:U${lastMonthRow})`, result: Math.round(result.peakDebtAud) },
    'MAX Monthly Debt Balance',
    `LTC ${result.peakLtcPct.toFixed(1)}% · LVR ${result.peakLvrPct.toFixed(1)}%`,
  ]);
  wsExec.getCell('B12').numFmt = moneyFmt;

  wsExec.addRow([
    'Peak Developer Equity Required',
    Math.round(result.peakEquityAud),
    'MAX Cumulative Equity Outflow',
    `Lender Verdict: ${lenderAudit.verdict.toUpperCase()}`,
  ]);
  wsExec.getCell('B13').numFmt = moneyFmt;

  wsExec.addRow([
    `Residual Land Value (RLV @ ${reverseSolve.rlv.targetValuePct}% ${reverseSolve.rlv.targetMetric.toUpperCase()})`,
    reverseSolve.rlv.rlvAud,
    'Iterative Secant/Bisection Solver',
    `Δ vs Ask: ${reverseSolve.rlv.deltaVsCurrentLandAud >= 0 ? '+' : ''}$${Math.round(reverseSolve.rlv.deltaVsCurrentLandAud).toLocaleString('en-AU')}`,
  ]);
  wsExec.getCell('B14').numFmt = moneyFmt;

  wsExec.addRow([]);
  wsExec.addRow([COMMERCIAL_DISCLAIMER]);
  wsExec.getCell('A16').font = { italic: true, size: 9, color: { argb: 'FF475569' } };

  // ------------------------------------------------------------------
  // Sheet 2: Assumptions & Citations
  // ------------------------------------------------------------------
  const wsAssump = wb.addWorksheet('Assumptions');
  wsAssump.columns = [{ width: 32 }, { width: 22 }, { width: 42 }];
  const aHead = wsAssump.addRow(['Input Parameter', 'Value', 'Notes / Provenance']);
  aHead.eachCell((c) => {
    c.fill = headerFill;
    c.font = headerFont;
  });

  const assumpRows: Array<[string, string | number, string]> = [
    ['Deal Name', inputs.projectName, inputs.address],
    ['Jurisdiction', inputs.state, inputs.lga],
    ['Asset Class', inputs.assetClass, `Exit Mode: ${inputs.exitMode.toUpperCase()}`],
    ['Gross Site Area (m²)', inputs.grossAreaSqm, `NDA: ${inputs.netDevelopableAreaSqm} m²`],
    ['Land Acquisition Price', inputs.landPriceAud, inputs.putCallOptionEnabled ? `Put & Call Option (Settle M${inputs.landSettlementMonth})` : `Deposit ${inputs.landDepositPct}%, Settle M${inputs.landSettlementMonth}`],
    ['GST Scheme', inputs.gstScheme, result.gst.formulaDescription],
    ['Senior Interest Rate (%)', inputs.capitalStack.seniorInterestRatePct / 100, `Cap: ${inputs.capitalStack.seniorMaxPct}% ${inputs.capitalStack.seniorLimitType}`],
    ['Professional Fees (%)', inputs.professionalFeesPct / 100, `PM ${inputs.projectManagementPct}% | Contingency ${inputs.contingencyPct}%`],
    ['Pre-Sale Coverage (%)', inputs.preSaleCoverageInputPct / 100, `Mandate: ${lenderAudit.profileName}`],
    ['Project Horizon (Months)', result.horizonMonths, `${inputs.stages.length} delivery stage(s)`],
  ];
  assumpRows.forEach((r) => wsAssump.addRow(r));
  wsAssump.getCell('B6').numFmt = moneyFmt;
  wsAssump.getCell('B8').numFmt = pctFmt;
  wsAssump.getCell('B9').numFmt = pctFmt;
  wsAssump.getCell('B10').numFmt = pctFmt;

  if (inputs.provenance.length > 0) {
    wsAssump.addRow([]);
    const pHead = wsAssump.addRow(['Extracted Field', 'Source Document', 'Page / Cell Citation']);
    pHead.eachCell((c) => {
      c.fill = headerFill;
      c.font = headerFont;
    });
    for (const p of inputs.provenance) {
      wsAssump.addRow([p.label, p.sourceFile, `${p.citation} (${p.valueSummary})`]);
    }
  }

  // ------------------------------------------------------------------
  // Sheet 3: Monthly Cashflow (Live Row & Column Formulas)
  // ------------------------------------------------------------------
  const wsCf = wb.addWorksheet('Monthly Cashflow');
  const cfHeaders = [
    'Month',
    'Land',
    'Stamp Duty',
    'Earthworks',
    'Construction',
    'Environment',
    'Statutory',
    'Soft Costs',
    'Holding',
    'Selling',
    'Gross Sales',
    'BTR NOI',
    'Output GST',
    'GST ITC Credit',
    'Net Operating CF',
    'Senior Draw',
    'Senior Repay',
    'Senior Interest',
    'Mezz Draw',
    'Mezz Interest',
    'Total Debt Bal',
    'Net Equity CF',
  ];
  wsCf.columns = cfHeaders.map((_, i) => ({ width: i === 0 ? 10 : 15 }));
  wsCf.addRow([`Monthly Cashflow Ledger (${result.horizonMonths} months) — AUD`]);
  const cfHRow = wsCf.addRow(cfHeaders);
  cfHRow.eachCell((c) => {
    c.fill = headerFill;
    c.font = headerFont;
  });

  result.monthly.forEach((row, idx) => {
    const excelRow = idx + 3;
    const added = wsCf.addRow([
      row.label,
      Math.round(row.landAud),
      Math.round(row.stampDutyAud),
      Math.round(row.earthworksAud),
      Math.round(row.constructionAud),
      Math.round(row.environmentAud),
      Math.round(row.statutoryAud),
      Math.round(row.softCostsAud),
      Math.round(row.holdingAud),
      Math.round(row.sellingAud),
      Math.round(row.grossSalesAud),
      Math.round(row.btrNetOperatingIncomeAud),
      Math.round(row.outputGstAud),
      Math.round(row.itcCreditAud),
      {
        formula: `K${excelRow}+L${excelRow}-M${excelRow}+N${excelRow}-SUM(B${excelRow}:J${excelRow})`,
        result: Math.round(row.netOperatingCfAud),
      },
      Math.round(row.seniorDrawAud),
      Math.round(row.seniorRepayAud),
      Math.round(row.seniorInterestAud),
      Math.round(row.mezzDrawAud),
      Math.round(row.mezzInterestAud),
      Math.round(row.totalDebtBalanceAud),
      Math.round(row.netEquityCfAud),
    ]);
    for (let col = 2; col <= 22; col++) {
      added.getCell(col).numFmt = moneyFmt;
    }
  });

  const totalsRowIdx = result.monthly.length + 3;
  const totalsValues: Array<string | { formula: string }> = ['TOTAL'];
  for (let col = 2; col <= 22; col++) {
    const colLetter = wsCf.getColumn(col).letter;
    totalsValues.push(
      col === 21
        ? { formula: `MAX(${colLetter}3:${colLetter}${totalsRowIdx - 1})` }
        : { formula: `SUM(${colLetter}3:${colLetter}${totalsRowIdx - 1})` },
    );
  }
  const tRow = wsCf.addRow(totalsValues);
  tRow.font = { bold: true };
  for (let col = 2; col <= 22; col++) {
    tRow.getCell(col).numFmt = moneyFmt;
  }

  // ------------------------------------------------------------------
  // Sheet 4: Capital Stack & Statutory Tax
  // ------------------------------------------------------------------
  const wsTax = wb.addWorksheet('Capital Stack & Tax');
  wsTax.columns = [{ width: 36 }, { width: 20 }, { width: 42 }];
  wsTax.addRow(['Cost, Statutory & Finance Reconciliation']);
  wsTax.addRow([]);
  const taxHead = wsTax.addRow(['Component', 'Net Amount (AUD)', 'Statutory / Facility Basis']);
  taxHead.eachCell((c) => {
    c.fill = headerFill;
    c.font = headerFont;
  });

  const cb = result.costBreakdown;
  const taxRows: Array<[string, number, string]> = [
    ['Land Price & Option Terms', Math.round(cb.landPriceAud), inputs.putCallOptionEnabled ? `${inputs.state} Put & Call (Option Fee Credited)` : `${inputs.state} Acquisition`],
    ['Stamp Duty & Acquisition Legal', Math.round(cb.stampDutyAud + cb.legalAcquisitionAud), result.stampDuty.explanation],
    ['Hard Construction, Parking, Roads & Civil', Math.round(cb.buildingAndCivilConstructionGrossAud + cb.carBaysGrossAud + cb.roadsGrossAud + cb.totalEarthworksGrossAud), `${result.totalGfaSqm} m² GFA`],
    ['Professional, PM, Contingency & Env.', Math.round(cb.professionalFeesGrossAud + cb.projectManagementGrossAud + cb.contingencyGrossAud + cb.acousticAllowanceGrossAud + cb.balAndFloodGrossAud), `Cont ${inputs.contingencyPct}%`],
    ['Statutory Levies, DA & Holding Costs', Math.round(cb.infrastructureLeviesAud + cb.daApprovalFeesAud + cb.landTaxHoldingAud + cb.ratesHoldingAud), result.infrastructureLevy.explanation],
    ['Selling Costs Net of GST ITC Credits', Math.round(cb.agentCommissionGrossAud + cb.marketingGrossAud + cb.sellingLegalGrossAud - cb.inputTaxCreditsAud), `ITCs: $${Math.round(cb.inputTaxCreditsAud).toLocaleString('en-AU')}`],
    ['Total Finance & Capitalised Interest', Math.round(cb.totalFinanceCostsAud), `Senior ${inputs.capitalStack.seniorInterestRatePct}% | Mezz ${inputs.capitalStack.mezzanineEnabled ? `${inputs.capitalStack.mezzanineInterestRatePct}%` : 'Off'}`],
  ];
  taxRows.forEach((r) => {
    const row = wsTax.addRow(r);
    row.getCell(2).numFmt = moneyFmt;
  });
  const tdcSumRow = wsTax.addRow([
    'TOTAL DEVELOPMENT COST (TDC)',
    { formula: 'SUM(B4:B10)', result: Math.round(cb.totalDevelopmentCostAud) },
    'Reconciles to Executive Summary',
  ]);
  tdcSumRow.font = { bold: true };
  tdcSumRow.getCell(2).numFmt = moneyFmt;

  // ------------------------------------------------------------------
  // Sheet 5: Scenario Comparison Arena
  // ------------------------------------------------------------------
  const wsScen = wb.addWorksheet('Scenario Comparison');
  wsScen.columns = [
    { width: 26 },
    { width: 14 },
    { width: 16 },
    { width: 16 },
    { width: 14 },
    { width: 14 },
    { width: 16 },
    { width: 16 },
    { width: 14 },
  ];
  const sHead = wsScen.addRow([
    'Scenario',
    'Exit / State',
    'GRV (AUD)',
    'TDC (AUD)',
    'Dev Margin',
    'Equity IRR',
    'Peak Equity',
    'Max Land RLV',
    'Verdict',
  ]);
  sHead.eachCell((c) => {
    c.fill = headerFill;
    c.font = headerFont;
  });

  for (const sc of scenarios) {
    const scRes = runCashflowModel(sc.inputs);
    const scRlv = solveResidualLandValue(sc.inputs, { maxIterations: 24, tolerancePct: 0.03 });
    const scAudit = runLenderCreditAudit(sc.inputs, scRes);
    const row = wsScen.addRow([
      sc.name,
      `${sc.inputs.exitMode.toUpperCase()} / ${sc.inputs.state}`,
      Math.round(scRes.grossRealisationAud),
      Math.round(scRes.totalDevelopmentCostAud),
      scRes.devMarginPct / 100,
      scRes.equityIrrPct !== null ? scRes.equityIrrPct / 100 : 0,
      Math.round(scRes.peakEquityAud),
      scRlv.rlvAud,
      scAudit.verdict.toUpperCase(),
    ]);
    row.getCell(3).numFmt = moneyFmt;
    row.getCell(4).numFmt = moneyFmt;
    row.getCell(5).numFmt = pctFmt;
    row.getCell(6).numFmt = pctFmt;
    row.getCell(7).numFmt = moneyFmt;
    row.getCell(8).numFmt = moneyFmt;
  }

  return wb.xlsx.writeBuffer();
}

export async function downloadLiveExcelWorkbook(
  params: Parameters<typeof buildLiveExcelWorkbookBuffer>[0],
): Promise<void> {
  const buf = await buildLiveExcelWorkbookBuffer(params);
  const blob = new Blob([buf], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const safeName =
    params.inputs.projectName.replace(/[^a-zA-Z0-9-_]+/g, '_').slice(0, 60) || 'feasolab_deal';
  triggerBlobDownload(blob, `${safeName}_Live_Feasibility.xlsx`);
}
