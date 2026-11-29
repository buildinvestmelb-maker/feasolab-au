import { beforeEach, describe, expect, it } from 'vitest';
import {
  __resetTestMemoryVault,
  signUpAccount,
} from '../src/data/cloudDealStore';
import {
  __resetTestEnterpriseVault,
  deleteUserPostMortem,
  listUserPostMortems,
  listUserSubmarketComps,
  saveUserPostMortemIdempotent,
  saveUserSubmarketCompIdempotent,
} from '../src/data/enterpriseIntelStore';
import {
  applyPostMortemCalibrationToInputs,
  applySitePlanningToInputs,
  applySubmarketCompsToInputs,
  AU_STATE_PLANNING_REGISTRY,
  AUSTRALIAN_STATE_LIST,
  buildDefaultRbaMacroSnapshot,
  buildDemoPostMortemSeed,
  buildSampleAuPortfolioCandidates,
  buildSitePlanningIntelligence,
  computeFirmCalibration,
  createVicApartmentsPreset,
  evaluateSubmarketTelemetry,
  optimizePortfolioCapitalAllocation,
  runCashflowModel,
  runCreditMarketAnalysis,
  runLenderCreditAudit,
} from '../src/engine';
import { executeDealDeskCommand } from '../src/engines/ai/dealDeskClient';

describe('Feaso Lab. DA v2.0 — Enterprise Palantir Layer B Intelligence', () => {
  beforeEach(() => {
    __resetTestMemoryVault();
    __resetTestEnterpriseVault();
  });

  it('covers all 8 Australian jurisdictions in Site & Planning Graph and prices overlays accurately', () => {
    for (const st of AUSTRALIAN_STATE_LIST) {
      const reg = AU_STATE_PLANNING_REGISTRY[st];
      expect(reg.zones.length).toBeGreaterThanOrEqual(5);
      expect(reg.portalUrl.startsWith('https://')).toBe(true);
      expect(reg.tribunalName.length).toBeGreaterThan(3);
    }

    const base = createVicApartmentsPreset();
    const intel = buildSitePlanningIntelligence(
      base,
      'RGZ1',
      ['heritage', 'flood-lsio', 'bushfire-bal29'],
    );
    expect(intel.totalOverlayCostAud).toBeGreaterThan(300_000);
    expect(intel.totalOverlayDelayMonths).toBeGreaterThanOrEqual(6);
    expect(intel.delayHoldingHitAud).toBeGreaterThan(0);

    const applied = applySitePlanningToInputs(base, intel);
    expect(applied.environment.floodOverlay).toBe(true);
    expect(applied.environment.bushfireAttackLevel).toBe('BAL-29');
    expect(applied.provenance.some((p) => p.fieldKey === 'grossAreaSqm')).toBe(true);
  });

  it('flags settlement valuation haircut risk and unrealistic absorption velocity in Submarket Comps', () => {
    const base = createVicApartmentsPreset();
    // Push assumed sale prices 30% above market and compress sales window to 3 months
    const stretched = {
      ...base,
      stages: base.stages.map((s) => ({
        ...s,
        avgSalePriceAud: Math.round(s.avgSalePriceAud * 1.35),
        salesMonths: 3,
      })),
    };
    const sub = evaluateSubmarketTelemetry(stretched);
    expect(sub.valuationRisk).toBe('valuation-haircut-risk');
    expect(sub.absorptionVerdict).toBe('oversupplied');
    expect(sub.haircutMarginPct).toBeLessThan(runCashflowModel(stretched).devMarginPct);

    const synced = applySubmarketCompsToInputs(stretched, sub);
    expect(synced.stages[0].salesMonths).toBeGreaterThanOrEqual(8);
    expect(synced.provenance.some((p) => p.fieldKey === 'stage0.avgSalePriceAud')).toBe(true);
  });

  it('models 3-regime RBA/BBSY forward curve carry and ranks all 8 AU institutional credit desks', () => {
    const base = createVicApartmentsPreset();
    const macro = buildDefaultRbaMacroSnapshot({
      rbaCashRatePct: 4.1,
      bbsy90DayPct: 4.22,
      swap3YrPct: 3.84,
    });
    const report = runCreditMarketAnalysis(base, macro);
    expect(report.deskMatches.length).toBe(8);
    expect(report.regimeImpacts.length).toBe(3);

    const [baseRegime, hawkish, dovish] = report.regimeImpacts;
    expect(hawkish.totalFinanceAud).toBeGreaterThan(baseRegime.totalFinanceAud);
    expect(baseRegime.totalFinanceAud).toBeGreaterThan(dovish.totalFinanceAud);

    for (const m of report.deskMatches) {
      expect(Number.isFinite(m.allInRatePct)).toBe(true);
      expect(Number.isFinite(m.projectedPeakEquityAud)).toBe(true);
      expect(Number.isFinite(m.projectedMarginPct)).toBe(true);
    }
  });

  it('optimises multi-deal cross-state portfolio allocation strictly within House Equity Pool', () => {
    const candidates = buildSampleAuPortfolioCandidates();
    expect(candidates.length).toBe(5);

    const poolAud = 22_000_000;
    const alloc = optimizePortfolioCapitalAllocation(candidates, {
      availableEquityPoolAud: poolAud,
      minPortfolioMarginPct: 12,
      maxSingleStateSharePct: 65,
      allowStaggeredStarts: true,
    });

    expect(alloc.fundedCount).toBeGreaterThanOrEqual(2);
    expect(alloc.peakPortfolioEquityAud).toBeLessThanOrEqual(poolAud + 1);
    expect(alloc.aggregateNetProfitAud).toBeGreaterThan(5_000_000);
    expect(alloc.monthlySeries.length).toBeGreaterThan(12);
    for (const row of alloc.stateConcentration) {
      expect(row.breachesCap).toBe(false);
    }
  });

  it('enforces strict Private Data Wall and idempotency on Post-Mortem Actuals & Private Comps', async () => {
    const userA = await signUpAccount({ displayName: 'Alpha Dev', email: 'alpha@enterprise.au', password: 'Password123' });
    const userB = await signUpAccount({ displayName: 'Beta Dev', email: 'beta@enterprise.au', password: 'Password123' });

    const seed = buildDemoPostMortemSeed();
    // Concurrent duplicate saves with identical idempotency key -> strictly 1 record
    const [r1, r2] = await Promise.all([
      saveUserPostMortemIdempotent(userA, seed[0], 'idem-pm-1'),
      saveUserPostMortemIdempotent(userA, seed[0], 'idem-pm-1'),
    ]);
    expect(r1.id).toBe(r2.id);

    for (let i = 1; i < seed.length; i++) {
      await saveUserPostMortemIdempotent(userA, seed[i], `idem-pm-${i + 1}`);
    }

    await saveUserSubmarketCompIdempotent(
      userA,
      {
        projectName: 'Secret Private Comp',
        suburb: 'Brighton',
        state: 'VIC',
        assetClass: 'apartments',
        totalUnits: 24,
        medianPriceAud: 1_350_000,
        pricePerSqmNsaAud: 14_200,
        weeklyRentAud: 890,
        absorptionUnitsPerMonth: 2.8,
        status: 'Settled',
        settlementQuarter: 'Q3 2026',
        distanceKm: 0.5,
        source: 'Private',
      },
      'idem-comp-1',
    );

    const aPms = await listUserPostMortems(userA);
    const bPms = await listUserPostMortems(userB);
    expect(aPms.length).toBe(4);
    expect(bPms.length).toBe(0);

    const bComps = await listUserSubmarketComps(userB);
    expect(bComps.length).toBe(0);

    // User B cannot delete User A's post-mortem record
    await deleteUserPostMortem(userB, r1.id);
    expect((await listUserPostMortems(userA)).length).toBe(4);

    // Calibrate active model from User A's 4 completed projects
    const cal = computeFirmCalibration(aPms);
    expect(cal.sampleSize).toBe(4);
    expect(cal.meanCostOverrunPct).toBeGreaterThan(5);
    expect(cal.meanProgrammeSlipMonths).toBeGreaterThan(2);

    const base = createVicApartmentsPreset();
    const calibrated = applyPostMortemCalibrationToInputs(base, cal);
    expect(calibrated.contingencyPct).toBeGreaterThanOrEqual(cal.recommendedContingencyPct);
    expect(calibrated.monteCarlo.constructionCostVolPct).toBe(cal.calibratedMcCostVolPct);
  });

  it('executes Layer B AI Command Desk prompts deterministically (credit desk, comps, overlays)', async () => {
    const base = createVicApartmentsPreset();
    const cf = runCashflowModel(base);
    const audit = runLenderCreditAudit(base, cf);

    const deskCard = await executeDealDeskCommand({
      prompt: 'Match best AU credit desk & term sheet',
      inputs: base,
      result: cf,
      lenderAudit: audit,
    });
    expect(deskCard.headline).toContain('Best AU Credit Match');
    expect(deskCard.proposedInputs).toBeDefined();

    const compsCard = await executeDealDeskCommand({
      prompt: 'Sync submarket comps & absorption velocity',
      inputs: base,
      result: cf,
      lenderAudit: audit,
    });
    expect(compsCard.headline).toContain('Submarket Comps');
    expect(compsCard.proposedInputs).toBeDefined();

    const siteCard = await executeDealDeskCommand({
      prompt: 'Audit site overlays & planning envelope',
      inputs: base,
      result: cf,
      lenderAudit: audit,
    });
    expect(siteCard.headline).toContain('Site Planning Envelope');
  });
});
