import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import {
  AUSTRALIAN_STATE_LIST,
  buildSensitivityMatrix,
  calculateAnnualLandTax,
  calculateHoldingCostClock,
  calculateStampDuty,
  calculateVicWindfallGainsTax,
  computeBreakEvenThresholds,
  createBtrTowerPreset,
  createQldSubdivisionPreset,
  createVicApartmentsPreset,
  createWaCommercialPreset,
  detectHiddenCostAlerts,
  generateDealRescueOptions,
  runCashflowModel,
  runLenderCreditAudit,
  runMonteCarloSimulation,
  runReverseSolveSuite,
  solveResidualLandValue,
} from '../src/engine';
import { buildLiveExcelWorkbookBuffer } from '../src/engines/export/excelWorkbook';
import { buildCreditPackPdfBlob } from '../src/engines/export/pdfPack';

describe('Feaso Lab. DA — Deterministic Australian Financial Engine', () => {
  it('computes distinct statutory stamp duty & land tax across all 8 AU states/territories', () => {
    const duties = AUSTRALIAN_STATE_LIST.map((st) => ({
      state: st,
      duty: calculateStampDuty(5_000_000, st, false).totalDutyAud,
      landTax: calculateAnnualLandTax(4_000_000, st).annualLandTaxAud,
    }));

    expect(duties).toHaveLength(8);
    // VIC > $2M steps to 6.5% marginal; NT has $0 land tax
    const vic = duties.find((d) => d.state === 'VIC')!;
    const nsw = duties.find((d) => d.state === 'NSW')!;
    const nt = duties.find((d) => d.state === 'NT')!;
    expect(vic.duty).toBeGreaterThan(nsw.duty);
    expect(nt.landTax).toBe(0);

    // SA commercial/industrial land duty exemption = $0
    expect(calculateStampDuty(5_000_000, 'SA', false, undefined, 'commercial-industrial').totalDutyAud).toBe(0);

    // VIC Windfall Gains Tax phase-in & 50% cap
    expect(calculateVicWindfallGainsTax(80_000)).toBe(0);
    expect(calculateVicWindfallGainsTax(500_000)).toBe(250_000);
    expect(calculateVicWindfallGainsTax(1_000_000)).toBe(500_000);
  });

  it('distinguishes ATO GST Margin Scheme, Full GST, and Residential BTR ITC Disallowance', () => {
    const base = createVicApartmentsPreset();
    const marginRes = runCashflowModel({ ...base, gstScheme: 'margin-scheme' });
    const fullRes = runCashflowModel({ ...base, gstScheme: 'full-gst' });

    // Margin Scheme reduces output GST by Original Land / 11
    expect(marginRes.gst.gstOnSalesAud).toBeLessThan(fullRes.gst.gstOnSalesAud);
    expect(marginRes.gst.marginVsFullDeltaAud).toBeCloseTo(base.landPriceAud / 11, 0);
    expect(marginRes.netProfitAud).toBeGreaterThan(fullRes.netProfitAud);

    // Residential BTR: input-taxed supply -> $0 ITCs and measurable non-recoverable GST drag
    const btr = createBtrTowerPreset();
    const btrRes = runCashflowModel(btr);
    expect(btrRes.gst.isResidentialBtrTrap).toBe(true);
    expect(btrRes.gst.inputTaxCreditsAud).toBe(0);
    expect(btrRes.gst.nonRecoverableGstDragAud).toBeGreaterThan(1_000_000);
    expect(btrRes.btr.yieldOnCostPct).toBeGreaterThan(3);
    expect(btrRes.btr.stabilisedTerminalValueAud).toBeGreaterThan(0);

    // Commercial BTR: taxable supply -> construction ITCs remain recoverable
    const commBtr = runCashflowModel({ ...createWaCommercialPreset(), exitMode: 'btr' });
    expect(commBtr.gst.isResidentialBtrTrap).toBe(false);
    expect(commBtr.gst.inputTaxCreditsAud).toBeGreaterThan(500_000);
  });

  it('converges Residual Land Value (RLV) so applying RLV reproduces Target Dev Margin accurately', () => {
    const base = createVicApartmentsPreset();
    const solved = solveResidualLandValue(base, {
      targetMetric: 'margin',
      targetMarginPct: 20,
    });
    expect(solved.feasible).toBe(true);
    expect(solved.converged).toBe(true);
    expect(solved.rlvAud).toBeGreaterThan(1_000_000);

    const recheck = runCashflowModel({
      ...base,
      landPriceAud: solved.rlvAud,
      originalLandCostOverrideAud: null,
    });
    expect(Math.abs(recheck.devMarginPct - 20)).toBeLessThan(0.15);
  });

  it('flags Lender Credit Covenant breaches when deal is over-leveraged or lacks pre-sales', () => {
    const base = createVicApartmentsPreset();
    const stressed = {
      ...base,
      preSaleCoverageInputPct: 0,
      contingencyPct: 1.5,
      capitalStack: {
        ...base.capitalStack,
        seniorMaxPct: 82,
        seniorMaxLvrPct: 78,
      },
    };
    const cf = runCashflowModel(stressed);
    const audit = runLenderCreditAudit(stressed, cf);
    expect(audit.verdict).toBe('breach');
    expect(audit.breachCount).toBeGreaterThanOrEqual(3);
    expect(audit.checks.find((c) => c.id === 'presale')?.severity).toBe('breach');
    expect(audit.checks.find((c) => c.id === 'contingency')?.severity).toBe('breach');
  });

  it('detects basement parking cost-cliff, holding delay clock, and ranks Deal Rescue levers', () => {
    const base = createVicApartmentsPreset();
    // Push car bays into shallow Level 2 basement overflow
    const cliffDeal = {
      ...base,
      grossAreaSqm: 1800,
      stages: [{ ...base.stages[0], carBays: 44, basementParking: true }],
    };
    const cf = runCashflowModel(cliffDeal);
    const clock = calculateHoldingCostClock(cliffDeal, cf);
    const alerts = detectHiddenCostAlerts(cliffDeal, cf, clock);
    const rescues = generateDealRescueOptions(cliffDeal, cf);

    expect(clock.dailyBurnAud).toBeGreaterThan(500);
    expect(alerts.some((a) => a.id === 'basement-cliff')).toBe(true);
    expect(rescues.length).toBeGreaterThanOrEqual(3);

    // Put & Call deferred settlement (with option fee credited at settlement) boosts Dev Margin and Equity IRR
    const putCall = rescues.find((r) => r.id === 'rescue-put-call');
    expect(putCall).toBeDefined();
    expect(putCall!.restructuredInputs.putCallOptionEnabled).toBe(true);
    expect(putCall!.deltaMarginPct).toBeGreaterThan(0);
    expect(putCall!.deltaEquityIrrPct).not.toBeNull();
    expect(putCall!.deltaEquityIrrPct!).toBeGreaterThan(0);
  });

  it('runs 5x5 sensitivity, break-even walk-away limits, and 2-stage subdivision Monte Carlo cleanly', () => {
    const qld = createQldSubdivisionPreset();
    const matrix = buildSensitivityMatrix(qld, 'cost-vs-revenue');
    expect(matrix.cells).toHaveLength(5);
    expect(matrix.cells[0]).toHaveLength(5);

    const be = computeBreakEvenThresholds(qld);
    expect(be.maxCostOverrunPct).not.toBeNull();
    expect(be.maxSalesDropPct).not.toBeNull();

    const mc = runMonteCarloSimulation({
      ...qld,
      monteCarlo: { ...qld.monteCarlo, iterations: 2000 },
    });
    expect(mc.iterations).toBe(2000);
    expect(mc.rlv.p10).toBeLessThanOrEqual(mc.rlv.p50);
    expect(mc.rlv.p50).toBeLessThanOrEqual(mc.rlv.p90);
    expect(mc.tornado.length).toBeGreaterThanOrEqual(4);
  });

  it('generates genuine live-formula .XLSX workbook and commercial .PDF credit pack', async () => {
    const base = createVicApartmentsPreset();
    const cf = runCashflowModel(base);
    const rs = runReverseSolveSuite(base);
    const audit = runLenderCreditAudit(base, cf);
    const sens = buildSensitivityMatrix(base, 'cost-vs-revenue');

    const pdfBlob = buildCreditPackPdfBlob({
      inputs: base,
      result: cf,
      reverseSolve: rs,
      lenderAudit: audit,
      sensitivity: sens,
      monteCarlo: null,
    });
    expect(pdfBlob.size).toBeGreaterThan(2000);

    const xlsxBuf = await buildLiveExcelWorkbookBuffer({
      inputs: base,
      result: cf,
      reverseSolve: rs,
      lenderAudit: audit,
      scenarios: [{ id: 's1', name: 'Base Case', tag: 'Primary', createdAt: new Date().toISOString(), inputs: base }],
    });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsxBuf);
    const execSheet = wb.getWorksheet('Executive Summary');
    expect(execSheet).toBeDefined();
    // Verify real live Excel formulas exist (not static pasted text)
    const grvCellVal = execSheet!.getCell('B5').value as { formula?: string };
    const marginCellVal = execSheet!.getCell('B10').value as { formula?: string };
    expect(grvCellVal.formula).toContain('SUM(');
    expect(marginCellVal.formula).toContain('IF(');
  });
});
