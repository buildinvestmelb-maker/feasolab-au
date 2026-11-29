import {
  calculateAnnualLandTax,
  calculateInfrastructureLevy,
  calculateStampDuty,
} from './auStatutory';
import { calculateGstSummary, calculateMonthlyItc } from './gstEngine';
import type {
  BtrMetrics,
  CashflowResult,
  CostBreakdown,
  DevelopmentStage,
  FeasibilityInputs,
  JvWaterfallResult,
  MonthlyCashflowRow,
  SCurveShape,
} from './types';
import { MAX_HORIZON_MONTHS } from './validation';

/**
 * Computes normalized monthly S-curve weights summing strictly to 1.0.
 */
export function buildSCurveWeights(
  months: number,
  shape: SCurveShape = 'standard',
): number[] {
  const n = Math.max(1, Math.round(months));
  if (n === 1) return [1];

  const cdf = (t: number): number => {
    const x = Math.min(1, Math.max(0, t));
    if (shape === 'front-loaded') return 1 - Math.pow(1 - x, 2.2);
    if (shape === 'back-loaded') return Math.pow(x, 2.2);
    return 3 * x * x - 2 * x * x * x;
  };

  const weights: number[] = [];
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const w = Math.max(0, cdf((i + 1) / n) - cdf(i / n));
    weights.push(w);
    sum += w;
  }
  if (sum <= 0) return Array.from({ length: n }, () => 1 / n);
  return weights.map((w) => w / sum);
}

/**
 * Bracketed bisection monthly IRR solver returning annualised effective IRR (%).
 */
export function calculateAnnualisedIrr(monthlyCashflows: number[]): number | null {
  let hasPos = false;
  let hasNeg = false;
  let firstNonZero = -1;

  for (let i = 0; i < monthlyCashflows.length; i++) {
    const cf = monthlyCashflows[i];
    if (Math.abs(cf) > 1e-4 && firstNonZero === -1) firstNonZero = i;
    if (cf > 1e-4) hasPos = true;
    if (cf < -1e-4) hasNeg = true;
  }

  if (!hasPos || !hasNeg || firstNonZero === -1) return null;

  const trimmed = monthlyCashflows.slice(firstNonZero);
  const npv = (rate: number): number => {
    let total = 0;
    const base = 1 + rate;
    if (base <= 0) return Number.NaN;
    let discount = 1;
    for (let t = 0; t < trimmed.length; t++) {
      if (t > 0) discount *= base;
      total += trimmed[t] / discount;
    }
    return total;
  };

  const totalNet = trimmed.reduce((acc, v) => acc + v, 0);
  const posGrid = [0, 0.0025, 0.005, 0.01, 0.015, 0.02, 0.03, 0.05, 0.08, 0.12, 0.2, 0.35, 0.6, 1.0];
  const negGrid = [0, -0.005, -0.01, -0.02, -0.05, -0.1, -0.2, -0.3, -0.5];
  const searchOrder = totalNet >= 0 ? [posGrid, negGrid] : [negGrid, posGrid];

  let lo: number | null = null;
  let hi: number | null = null;
  let npvLo = 0;

  for (const grid of searchOrder) {
    for (let i = 0; i < grid.length - 1; i++) {
      const a = Math.min(grid[i], grid[i + 1]);
      const b = Math.max(grid[i], grid[i + 1]);
      const fa = npv(a);
      const fb = npv(b);
      if (!Number.isFinite(fa) || !Number.isFinite(fb)) continue;
      if (Math.abs(fa) < 1e-6) return (Math.pow(1 + a, 12) - 1) * 100;
      if (fa * fb <= 0) {
        lo = a;
        hi = b;
        npvLo = fa;
        break;
      }
    }
    if (lo !== null) break;
  }

  if (lo === null || hi === null) return null;

  let low = lo;
  let high = hi;

  for (let iter = 0; iter < 80; iter++) {
    const mid = 0.5 * (low + high);
    const fMid = npv(mid);
    if (!Number.isFinite(fMid)) break;
    if (Math.abs(fMid) < 1e-5 || Math.abs(high - low) < 1e-10) {
      low = mid;
      high = mid;
      break;
    }
    if (npvLo * fMid <= 0) {
      high = mid;
    } else {
      low = mid;
      npvLo = fMid;
    }
  }

  const monthlyRate = 0.5 * (low + high);
  const annualPct = (Math.pow(1 + monthlyRate, 12) - 1) * 100;
  return Number.isFinite(annualPct) ? annualPct : null;
}

export function computeJvWaterfall(
  equityContributions: number[],
  equityDistributions: number[],
  inputs: FeasibilityInputs['capitalStack'],
): JvWaterfallResult {
  const devShare = Math.min(1, Math.max(0, inputs.developerEquitySharePct / 100));
  const partnerShare = 1 - devShare;
  const promoteDevShare = Math.min(1, Math.max(0, inputs.promoteSplitDeveloperPct / 100));
  const promotePartnerShare = 1 - promoteDevShare;
  const monthlyHurdleRate =
    Math.pow(1 + Math.max(0, inputs.preferredIrrHurdlePct) / 100, 1 / 12) - 1;

  let devPrefBal = 0;
  let partnerPrefBal = 0;
  let totalContributed = 0;
  let totalDistributed = 0;
  let devContribTotal = 0;
  let partnerContribTotal = 0;
  let tier1DevTotal = 0;
  let tier1PartnerTotal = 0;
  let tier2PoolTotal = 0;
  let tier2DevTotal = 0;
  let tier2PartnerTotal = 0;

  const devCashflows: number[] = [];
  const partnerCashflows: number[] = [];

  for (let m = 0; m < equityContributions.length; m++) {
    const contrib = Math.max(0, equityContributions[m] ?? 0);
    const dist = Math.max(0, equityDistributions[m] ?? 0);

    if (m > 0) {
      devPrefBal *= 1 + monthlyHurdleRate;
      partnerPrefBal *= 1 + monthlyHurdleRate;
    }

    const devC = contrib * devShare;
    const partnerC = contrib * partnerShare;
    devPrefBal += devC;
    partnerPrefBal += partnerC;
    totalContributed += contrib;
    devContribTotal += devC;
    partnerContribTotal += partnerC;

    let devD = 0;
    let partnerD = 0;

    if (dist > 0) {
      totalDistributed += dist;
      if (!inputs.jvEnabled) {
        devD = dist;
        tier1DevTotal += dist;
      } else {
        const tier1Need = devPrefBal + partnerPrefBal;
        const tier1Paid = Math.min(dist, tier1Need);

        if (tier1Paid > 0 && tier1Need > 0) {
          const devRatio = devPrefBal / tier1Need;
          const t1Dev = tier1Paid * devRatio;
          const t1Partner = tier1Paid - t1Dev;
          devPrefBal = Math.max(0, devPrefBal - t1Dev);
          partnerPrefBal = Math.max(0, partnerPrefBal - t1Partner);
          devD += t1Dev;
          partnerD += t1Partner;
          tier1DevTotal += t1Dev;
          tier1PartnerTotal += t1Partner;
        }

        const tier2Pool = Math.max(0, dist - tier1Paid);
        if (tier2Pool > 0) {
          const t2Dev = tier2Pool * promoteDevShare;
          const t2Partner = tier2Pool * promotePartnerShare;
          devD += t2Dev;
          partnerD += t2Partner;
          tier2PoolTotal += tier2Pool;
          tier2DevTotal += t2Dev;
          tier2PartnerTotal += t2Partner;
        }
      }
    }

    devCashflows.push(devD - (inputs.jvEnabled ? devC : contrib));
    partnerCashflows.push(partnerD - (inputs.jvEnabled ? partnerC : 0));
  }

  const actualDevContrib = inputs.jvEnabled ? devContribTotal : totalContributed;
  const actualPartnerContrib = inputs.jvEnabled ? partnerContribTotal : 0;
  const devTotalDist = tier1DevTotal + tier2DevTotal;
  const partnerTotalDist = inputs.jvEnabled ? tier1PartnerTotal + tier2PartnerTotal : 0;

  return {
    enabled: inputs.jvEnabled,
    developerEquitySharePct: inputs.jvEnabled ? inputs.developerEquitySharePct : 100,
    partnerEquitySharePct: inputs.jvEnabled ? 100 - inputs.developerEquitySharePct : 0,
    preferredIrrHurdlePct: inputs.preferredIrrHurdlePct,
    promoteSplitDeveloperPct: inputs.promoteSplitDeveloperPct,
    totalEquityContributedAud: totalContributed,
    totalEquityDistributedAud: totalDistributed,
    developerContributionAud: actualDevContrib,
    partnerContributionAud: actualPartnerContrib,
    tier1DeveloperDistributionAud: tier1DevTotal,
    tier1PartnerDistributionAud: tier1PartnerTotal,
    tier2PromotePoolAud: tier2PoolTotal,
    tier2DeveloperPromoteAud: tier2DevTotal,
    tier2PartnerResidualAud: tier2PartnerTotal,
    developerTotalDistributionAud: devTotalDist,
    partnerTotalDistributionAud: partnerTotalDist,
    developerNetProfitAud: devTotalDist - actualDevContrib,
    partnerNetProfitAud: partnerTotalDist - actualPartnerContrib,
    developerIrrPct: calculateAnnualisedIrr(devCashflows),
    partnerIrrPct: inputs.jvEnabled ? calculateAnnualisedIrr(partnerCashflows) : null,
    developerMoic: actualDevContrib > 0 ? devTotalDist / actualDevContrib : 0,
    partnerMoic: actualPartnerContrib > 0 ? partnerTotalDist / actualPartnerContrib : 0,
  };
}

function getStageHardConstruction(stage: DevelopmentStage) {
  const buildingAndCivil =
    Math.max(0, stage.gfaSqm) * Math.max(0, stage.constructionRatePerSqmAud);
  const carBays = Math.max(0, stage.carBays) * Math.max(0, stage.carBayCostAud);
  const roads = Math.max(0, stage.roadLengthM) * Math.max(0, stage.roadCostPerMAud);
  return {
    buildingAndCivil,
    carBays,
    roads,
    total: buildingAndCivil + carBays + roads,
  };
}

function computeRequiredHorizon(inputs: FeasibilityInputs): number {
  let maxMonth = Math.max(inputs.landAcquisitionMonth, inputs.landSettlementMonth, 5);
  for (const s of inputs.stages) {
    const buildEnd = s.startMonth + Math.max(1, s.constructionMonths) - 1;
    if (inputs.exitMode === 'btr') {
      const stabMonth = buildEnd + Math.max(1, Math.round(inputs.btr.leaseUpMonths));
      maxMonth = Math.max(maxMonth, stabMonth);
    } else {
      const settleEnd =
        s.salesStartMonth + s.settlementLagMonths + Math.max(1, s.salesMonths) - 1;
      maxMonth = Math.max(maxMonth, buildEnd, settleEnd);
    }
  }
  return Math.min(MAX_HORIZON_MONTHS, Math.max(6, Math.round(inputs.horizonMonths), maxMonth + 1));
}

function safePos(n: number): number {
  return Number.isFinite(n) ? Math.max(0, n) : 0;
}

/**
 * Pure deterministic Multi-Stage Monthly Australian Property Development Cashflow,
 * GST, Statutory, BTR/BTS, Capital Stack & JV Waterfall Engine (up to 84 months).
 */
export function runCashflowModel(inputs: FeasibilityInputs): CashflowResult {
  const horizon = computeRequiredHorizon(inputs);
  const clampMonth = (m: number): number =>
    Math.min(horizon - 1, Math.max(0, Math.round(Number.isFinite(m) ? m : 0)));

  // 1. Aggregate stages
  let totalLotsOrUnits = 0;
  let totalGfaSqm = 0;
  let totalNsaSqm = 0;
  let totalCarBays = 0;
  let totalRoadLengthM = 0;
  let btsGrossSalesAud = 0;
  let buildingAndCivilConstructionGrossAud = 0;
  let carBaysGrossAud = 0;
  let roadsGrossAud = 0;
  let earliestBuildMonth = horizon - 1;
  let latestBuildMonth = 0;

  for (const stage of inputs.stages) {
    const units = safePos(stage.lotsOrUnits);
    totalLotsOrUnits += units;
    totalGfaSqm += safePos(stage.gfaSqm);
    totalNsaSqm += safePos(stage.nsaSqm);
    totalCarBays += safePos(stage.carBays);
    totalRoadLengthM += safePos(stage.roadLengthM);
    btsGrossSalesAud += units * safePos(stage.avgSalePriceAud);

    const hc = getStageHardConstruction(stage);
    buildingAndCivilConstructionGrossAud += hc.buildingAndCivil;
    carBaysGrossAud += hc.carBays;
    roadsGrossAud += hc.roads;

    earliestBuildMonth = Math.min(earliestBuildMonth, clampMonth(stage.startMonth));
    latestBuildMonth = Math.max(
      latestBuildMonth,
      clampMonth(stage.startMonth + Math.max(1, Math.round(stage.constructionMonths)) - 1),
    );
  }

  if (inputs.stages.length === 0) {
    earliestBuildMonth = clampMonth(inputs.landSettlementMonth);
    latestBuildMonth = clampMonth(inputs.landSettlementMonth + 12);
  }

  // 2. BTR / Hold revenue & terminal valuation
  const isBtr = inputs.exitMode === 'btr';
  const grossAnnualRentAud = isBtr
    ? inputs.assetClass === 'commercial-industrial'
      ? Math.max(totalNsaSqm, totalGfaSqm * 0.85) * safePos(inputs.btr.commercialRentPerSqmAnnualAud)
      : totalLotsOrUnits * safePos(inputs.btr.avgWeeklyRentPerUnitAud) * 52
    : 0;
  const vacancyFrac = Math.min(0.5, safePos(inputs.btr.vacancyRatePct) / 100);
  const opexFrac = Math.min(0.75, safePos(inputs.btr.opexRatioPct) / 100);
  const effectiveGrossIncomeAud = grossAnnualRentAud * (1 - vacancyFrac);
  const annualOpexAud = effectiveGrossIncomeAud * opexFrac;
  const stabilisedNoiAud = Math.max(0, effectiveGrossIncomeAud - annualOpexAud);
  const capRateDec = Math.max(0.01, safePos(inputs.btr.stabilisedCapRatePct) / 100);
  const stabilisedTerminalValueAud = isBtr ? stabilisedNoiAud / capRateDec : 0;

  const grossRealisationAud = isBtr ? stabilisedTerminalValueAud : btsGrossSalesAud;

  // 3. Statutory calculations
  const landPriceAud = safePos(inputs.landPriceAud);
  const optionFeeAud = inputs.putCallOptionEnabled ? safePos(inputs.optionFeeAud) : 0;
  const stampDuty = calculateStampDuty(
    landPriceAud,
    inputs.state,
    inputs.foreignPurchaser,
    inputs.statutoryOverrides,
    inputs.assetClass,
  );
  const taxableLandValue = landPriceAud * (safePos(inputs.landTaxableValuePct) / 100);
  const landTax = calculateAnnualLandTax(
    taxableLandValue,
    inputs.state,
    inputs.statutoryOverrides,
  );
  const infrastructureLevy = calculateInfrastructureLevy(
    inputs.state,
    totalLotsOrUnits,
    safePos(inputs.grossAreaSqm),
    totalGfaSqm,
    inputs.assetClass,
    inputs.statutoryOverrides,
  );

  // 4. Site, Earthworks & Environment gross costs
  const ew = inputs.earthworks;
  const bulkEarthworksAud =
    ew.directBulkOverrideAud !== null && Number.isFinite(ew.directBulkOverrideAud)
      ? safePos(ew.directBulkOverrideAud)
      : safePos(ew.cutM3) * safePos(ew.cutRatePerM3Aud) +
        safePos(ew.fillM3) * safePos(ew.fillRatePerM3Aud);

  const spoilDisposalAud =
    ew.directBulkOverrideAud !== null && Number.isFinite(ew.directBulkOverrideAud)
      ? 0
      : Math.abs(Number.isFinite(ew.netSpoilM3) ? ew.netSpoilM3 : 0) *
        safePos(ew.spoilDisposalRatePerM3Aud);

  const retainingWallsAud =
    ew.directRetainingOverrideAud !== null && Number.isFinite(ew.directRetainingOverrideAud)
      ? safePos(ew.directRetainingOverrideAud)
      : safePos(ew.retainingWallLengthM) * safePos(ew.retainingRatePerMAud);

  const totalEarthworksGrossAud =
    bulkEarthworksAud + spoilDisposalAud + retainingWallsAud;

  const acousticAllowanceGrossAud = inputs.environment.acousticUpgradeRequired
    ? totalLotsOrUnits * safePos(inputs.environment.acousticAllowancePerUnitAud)
    : 0;
  const balAndFloodGrossAud =
    safePos(inputs.environment.balAllowanceAud) +
    (inputs.environment.floodOverlay
      ? safePos(inputs.environment.floodMitigationAllowanceAud)
      : 0);

  const totalHardConstructionGrossAud =
    buildingAndCivilConstructionGrossAud + carBaysGrossAud + roadsGrossAud;
  const totalSiteAndBuildGrossAud =
    totalHardConstructionGrossAud +
    totalEarthworksGrossAud +
    acousticAllowanceGrossAud +
    balAndFloodGrossAud;

  // 5. Soft & Selling gross costs
  const professionalFeesGrossAud =
    totalSiteAndBuildGrossAud * (safePos(inputs.professionalFeesPct) / 100);
  const projectManagementGrossAud =
    totalSiteAndBuildGrossAud * (safePos(inputs.projectManagementPct) / 100);
  const contingencyGrossAud =
    totalSiteAndBuildGrossAud * (safePos(inputs.contingencyPct) / 100);

  const agentCommissionGrossAud = isBtr
    ? 0
    : grossRealisationAud * (safePos(inputs.agentCommissionPct) / 100);
  const marketingGrossAud = isBtr
    ? grossAnnualRentAud * 0.08
    : grossRealisationAud * (safePos(inputs.marketingPct) / 100);
  const sellingLegalGrossAud = isBtr
    ? Math.min(120000, totalLotsOrUnits * 450)
    : totalLotsOrUnits * safePos(inputs.sellingLegalPerUnitAud);

  const legalAcquisitionAud = safePos(inputs.legalAcquisitionFeesAud);
  const daApprovalFeesAud = safePos(inputs.daApprovalFeesAud);

  // 6. Monthly operating arrays
  const mLand = new Float64Array(horizon);
  const mStampDuty = new Float64Array(horizon);
  const mEarthworks = new Float64Array(horizon);
  const mConstruction = new Float64Array(horizon);
  const mEnvironment = new Float64Array(horizon);
  const mStatutory = new Float64Array(horizon);
  const mSoftCosts = new Float64Array(horizon);
  const mHolding = new Float64Array(horizon);
  const mSelling = new Float64Array(horizon);
  const mGrossSales = new Float64Array(horizon);
  const mBtrNoi = new Float64Array(horizon);
  const mUnitsSettled = new Float64Array(horizon);
  const mGstEligibleGross = new Float64Array(horizon);

  const acqM = clampMonth(inputs.landAcquisitionMonth);
  const settleM = clampMonth(Math.max(inputs.landAcquisitionMonth, inputs.landSettlementMonth));
  const depositFrac = Math.min(1, safePos(inputs.landDepositPct) / 100);
  const depositAud = landPriceAud * depositFrac;
  const landBalanceAud = landPriceAud - depositAud;

  // Put & Call Option credits option fee toward purchase price at settlement (standard AU option deed)
  if (inputs.putCallOptionEnabled) {
    const creditedOption = Math.min(landPriceAud, optionFeeAud);
    mLand[acqM] += creditedOption;
    mLand[settleM] += Math.max(0, landPriceAud - creditedOption) + legalAcquisitionAud;
  } else {
    mLand[acqM] += depositAud;
    mLand[settleM] += landBalanceAud + legalAcquisitionAud;
  }
  mStampDuty[settleM] += stampDuty.totalDutyAud;

  // DA / Approval fees at acquisition + 1 month
  mStatutory[clampMonth(Math.min(settleM, acqM + 1))] += daApprovalFeesAud;

  // Earthworks front-loaded over first 4 months from earliest build start
  const ewDuration = Math.min(4, Math.max(1, latestBuildMonth - earliestBuildMonth + 1));
  const ewWeights = buildSCurveWeights(ewDuration, 'front-loaded');
  for (let i = 0; i < ewDuration; i++) {
    const idx = clampMonth(earliestBuildMonth + i);
    const amt = totalEarthworksGrossAud * ewWeights[i];
    mEarthworks[idx] += amt;
    mGstEligibleGross[idx] += amt;
  }

  for (const stage of inputs.stages) {
    const hc = getStageHardConstruction(stage);
    const buildLen = Math.max(1, Math.round(stage.constructionMonths));
    const weights = buildSCurveWeights(buildLen, stage.sCurveShape);
    const stageUnitShare =
      totalLotsOrUnits > 0 ? safePos(stage.lotsOrUnits) / totalLotsOrUnits : 0;
    const stageEnvGross =
      (acousticAllowanceGrossAud + balAndFloodGrossAud) * stageUnitShare;

    for (let i = 0; i < buildLen; i++) {
      const idx = clampMonth(stage.startMonth + i);
      const cAmt = hc.total * weights[i];
      const envAmt = stageEnvGross * weights[i];
      mConstruction[idx] += cAmt;
      mEnvironment[idx] += envAmt;
      mGstEligibleGross[idx] += cAmt + envAmt;
    }

    const pcMonth = clampMonth(stage.startMonth + buildLen - 1);
    mStatutory[pcMonth] += infrastructureLevy.totalLevyAud * stageUnitShare;

    if (!isBtr) {
      const salesLen = Math.max(1, Math.round(stage.salesMonths));
      const firstSettleM = stage.salesStartMonth + stage.settlementLagMonths;
      const stageGrossSales = safePos(stage.lotsOrUnits) * safePos(stage.avgSalePriceAud);
      const stageCommission = stageGrossSales * (safePos(inputs.agentCommissionPct) / 100);
      const stageSellingLegal = safePos(stage.lotsOrUnits) * safePos(inputs.sellingLegalPerUnitAud);
      const stageMarketing = stageGrossSales * (safePos(inputs.marketingPct) / 100);

      const launchStart = clampMonth(stage.salesStartMonth);
      const launchLen = Math.max(1, Math.min(salesLen, 4));
      for (let i = 0; i < launchLen; i++) {
        const idx = clampMonth(launchStart + i);
        const mkt = (stageMarketing * 0.5) / launchLen;
        mSelling[idx] += mkt;
        mGstEligibleGross[idx] += mkt;
      }

      for (let i = 0; i < salesLen; i++) {
        const idx = clampMonth(firstSettleM + i);
        const salesAmt = stageGrossSales / salesLen;
        const unitsAmt = safePos(stage.lotsOrUnits) / salesLen;
        const commAmt = stageCommission / salesLen;
        const legAmt = stageSellingLegal / salesLen;
        const mktAmt = (stageMarketing * 0.5) / salesLen;
        mGrossSales[idx] += salesAmt;
        mUnitsSettled[idx] += unitsAmt;
        mSelling[idx] += commAmt + legAmt + mktAmt;
        mGstEligibleGross[idx] += commAmt + legAmt + mktAmt;
      }
    }
  }

  // BTR lease-up NOI & terminal stabilised valuation at end of lease-up
  let btrExitMonth = latestBuildMonth;
  if (isBtr) {
    const leaseUpMonths = Math.max(1, Math.round(inputs.btr.leaseUpMonths));
    const leaseStart = clampMonth(latestBuildMonth + 1);
    btrExitMonth = clampMonth(latestBuildMonth + leaseUpMonths);

    const leaseMktMonthly = (marketingGrossAud + sellingLegalGrossAud) / leaseUpMonths;
    for (let i = 0; i < leaseUpMonths; i++) {
      const idx = clampMonth(leaseStart + i);
      const occupancyRamp = (i + 1) / leaseUpMonths;
      mBtrNoi[idx] += (stabilisedNoiAud / 12) * occupancyRamp;
      mSelling[idx] += leaseMktMonthly;
      mGstEligibleGross[idx] += leaseMktMonthly;
    }
    mGrossSales[btrExitMonth] += stabilisedTerminalValueAud;
  }

  // Professional fees (40% pre-construction, 60% during build)
  const preBuildStart = acqM;
  const preBuildEnd = Math.max(acqM, earliestBuildMonth);
  const preBuildLen = preBuildEnd - preBuildStart + 1;
  for (let m = preBuildStart; m <= preBuildEnd; m++) {
    const amt = (professionalFeesGrossAud * 0.4) / preBuildLen;
    mSoftCosts[m] += amt;
    mGstEligibleGross[m] += amt;
  }

  let buildSum = 0;
  for (let m = 0; m < horizon; m++) {
    buildSum += mConstruction[m] + mEarthworks[m] + mEnvironment[m];
  }
  const activeBuildSpan = Math.max(1, latestBuildMonth - earliestBuildMonth + 1);
  const buildDependentSoft =
    professionalFeesGrossAud * 0.6 + projectManagementGrossAud + contingencyGrossAud;

  for (let m = 0; m < horizon; m++) {
    let w = 0;
    if (buildSum > 0) {
      w = (mConstruction[m] + mEarthworks[m] + mEnvironment[m]) / buildSum;
    } else if (m >= earliestBuildMonth && m <= latestBuildMonth) {
      w = 1 / activeBuildSpan;
    }
    if (w > 0) {
      const amt = buildDependentSoft * w;
      mSoftCosts[m] += amt;
      mGstEligibleGross[m] += amt;
    }
  }

  // Holding costs from land settlement until final settlement / BTR stabilisation
  let lastActivityMonth = isBtr ? btrExitMonth : latestBuildMonth;
  if (!isBtr) {
    for (let m = horizon - 1; m >= 0; m--) {
      if (mGrossSales[m] > 0) {
        lastActivityMonth = m;
        break;
      }
    }
  }

  let landTaxHoldingAud = 0;
  let ratesHoldingAud = 0;
  let cumUnitsSettled = 0;

  for (let m = settleM; m <= lastActivityMonth; m++) {
    const unsoldRatio =
      !isBtr && totalLotsOrUnits > 0
        ? Math.max(0, 1 - cumUnitsSettled / totalLotsOrUnits)
        : 1;
    const lt = landTax.monthlyLandTaxAud * unsoldRatio;
    const rates = safePos(inputs.ratesAndHoldingMonthlyAud) * unsoldRatio;
    mHolding[m] += lt + rates;
    landTaxHoldingAud += lt;
    ratesHoldingAud += rates;
    cumUnitsSettled += mUnitsSettled[m];
  }

  // 7. GST Calculation
  let gstEligibleGrossCostsAud = 0;
  for (let m = 0; m < horizon; m++) {
    gstEligibleGrossCostsAud += mGstEligibleGross[m];
  }
  const originalLandCostAud =
    inputs.originalLandCostOverrideAud !== null &&
    Number.isFinite(inputs.originalLandCostOverrideAud)
      ? safePos(inputs.originalLandCostOverrideAud)
      : landPriceAud;

  const gst = calculateGstSummary({
    scheme: inputs.gstScheme,
    exitMode: inputs.exitMode,
    assetClass: inputs.assetClass,
    grossSalesInclGstAud: grossRealisationAud,
    originalLandCostAud,
    gstEligibleGrossCostsAud,
  });

  const mOutputGst = new Float64Array(horizon);
  const mItcCredit = new Float64Array(horizon);
  const mNetOperatingCf = new Float64Array(horizon);

  let unleveredNetCostsAud = 0;
  let totalBtrLeaseUpNoiAud = 0;
  let peakCumulativeDeficit = 0;
  let runningUnlevered = 0;

  for (let m = 0; m < horizon; m++) {
    const itc = calculateMonthlyItc(
      inputs.gstScheme,
      inputs.exitMode,
      inputs.assetClass,
      mGstEligibleGross[m],
    );
    const outGst =
      !isBtr && grossRealisationAud > 0
        ? gst.gstOnSalesAud * (mGrossSales[m] / grossRealisationAud)
        : 0;

    mItcCredit[m] = itc;
    mOutputGst[m] = outGst;

    const grossOutflow =
      mLand[m] +
      mStampDuty[m] +
      mEarthworks[m] +
      mConstruction[m] +
      mEnvironment[m] +
      mStatutory[m] +
      mSoftCosts[m] +
      mHolding[m] +
      mSelling[m];

    const netOutflow = grossOutflow - itc;
    const netInflow = mGrossSales[m] - outGst + mBtrNoi[m];
    unleveredNetCostsAud += netOutflow;
    totalBtrLeaseUpNoiAud += mBtrNoi[m];

    const opCf = netInflow - netOutflow;
    mNetOperatingCf[m] = opCf;
    runningUnlevered += opCf;
    if (-runningUnlevered > peakCumulativeDeficit) {
      peakCumulativeDeficit = -runningUnlevered;
    }
  }

  // 8. Capital Stack & Debt Engine (4-pass fixed-point LTC/LVR dual-cap convergence)
  const cs = inputs.capitalStack;
  const seniorMonthlyRate = safePos(cs.seniorInterestRatePct) / 100 / 12;
  const seniorLineMonthlyRate = safePos(cs.seniorLineFeePct) / 100 / 12;
  const seniorEstRate = safePos(cs.seniorEstablishmentFeePct) / 100;
  const mezzMonthlyRate = safePos(cs.mezzanineInterestRatePct) / 100 / 12;
  const mezzEstRate = safePos(cs.mezzanineEstablishmentFeePct) / 100;
  const prefEquityAmt = cs.prefEquityEnabled ? safePos(cs.prefEquityAmountAud) : 0;
  const prefEquityMonthlyRate = safePos(cs.prefEquityCouponPct) / 100 / 12;

  let estimatedTdc = unleveredNetCostsAud;
  let seniorFacilityLimitAud = 0;
  let mezzFacilityLimitAud = 0;

  let finalRows: MonthlyCashflowRow[] = [];
  let peakDebtAud = 0;
  let peakSeniorDebtAud = 0;
  let peakMezzDebtAud = 0;
  let peakEquityAud = 0;
  let seniorInterestTotal = 0;
  let seniorLineFeesTotal = 0;
  let seniorEstFeesTotal = 0;
  let mezzInterestTotal = 0;
  let mezzEstFeesTotal = 0;
  let prefEquityCouponTotal = 0;

  for (let pass = 0; pass < 4; pass++) {
    if (cs.seniorDebtEnabled) {
      const ltcCap = estimatedTdc * (safePos(cs.seniorMaxPct) / 100);
      const lvrCap = gst.netRealisationExclGstAud * (safePos(cs.seniorMaxLvrPct || cs.seniorMaxPct) / 100);
      seniorFacilityLimitAud =
        cs.seniorLimitType === 'LTC' ? Math.min(ltcCap, lvrCap > 0 ? lvrCap : ltcCap) : lvrCap;
    } else {
      seniorFacilityLimitAud = 0;
    }

    mezzFacilityLimitAud = cs.mezzanineEnabled
      ? estimatedTdc * (safePos(cs.mezzanineMaxPct) / 100)
      : 0;

    const estimatedPeakNeed = Math.max(peakCumulativeDeficit, unleveredNetCostsAud * 0.35);
    const initialEquityCommitment = Math.max(
      0,
      estimatedTdc - seniorFacilityLimitAud - mezzFacilityLimitAud,
      estimatedPeakNeed - seniorFacilityLimitAud - mezzFacilityLimitAud,
    );
    let remainingEquityCommitment = initialEquityCommitment;

    let seniorBal = 0;
    let mezzBal = 0;
    let prefBal = 0;
    let seniorActivated = false;
    let mezzActivated = false;
    let cumUnlevered = 0;
    let cumEquity = 0;

    peakDebtAud = 0;
    peakSeniorDebtAud = 0;
    peakMezzDebtAud = 0;
    peakEquityAud = 0;
    seniorInterestTotal = 0;
    seniorLineFeesTotal = 0;
    seniorEstFeesTotal = 0;
    mezzInterestTotal = 0;
    mezzEstFeesTotal = 0;
    prefEquityCouponTotal = 0;

    const rows: MonthlyCashflowRow[] = [];

    for (let m = 0; m < horizon; m++) {
      const opCf = mNetOperatingCf[m];
      cumUnlevered += opCf;

      const seniorInterest = seniorBal * seniorMonthlyRate;
      const seniorLineFee =
        seniorActivated && seniorFacilityLimitAud > 0
          ? Math.max(0, seniorFacilityLimitAud - seniorBal) * seniorLineMonthlyRate
          : 0;
      const mezzInterest = mezzBal * mezzMonthlyRate;
      const prefCoupon = prefBal * prefEquityMonthlyRate;
      let seniorEstFee = 0;
      let mezzEstFee = 0;

      let seniorDraw = 0;
      let seniorRepay = 0;
      let mezzDraw = 0;
      let mezzRepay = 0;
      let equityContrib = 0;
      let equityDist = 0;

      if (prefCoupon > 0) {
        prefBal += prefCoupon;
        prefEquityCouponTotal += prefCoupon;
      }

      if (cs.interestCapitalised) {
        const seniorCapRoom = Math.max(0, seniorFacilityLimitAud - seniorBal);
        const seniorFinCharge = seniorInterest + seniorLineFee;
        const seniorCapAmt = Math.min(seniorFinCharge, seniorCapRoom);
        seniorBal += seniorCapAmt;
        equityContrib += seniorFinCharge - seniorCapAmt;

        const mezzCapRoom = Math.max(0, mezzFacilityLimitAud - mezzBal);
        const mezzCapAmt = Math.min(mezzInterest, mezzCapRoom);
        mezzBal += mezzCapAmt;
        equityContrib += mezzInterest - mezzCapAmt;
      } else {
        equityContrib += seniorInterest + seniorLineFee + mezzInterest;
      }

      if (opCf < 0) {
        let shortfall = -opCf;

        // 1. Equity-in-first commitment (splitting out preferred equity if enabled)
        if (remainingEquityCommitment > 0 && shortfall > 0) {
          const eqUsed = Math.min(shortfall, remainingEquityCommitment);
          if (prefEquityAmt > 0 && prefBal < prefEquityAmt) {
            const prefTake = Math.min(eqUsed, prefEquityAmt - prefBal);
            prefBal += prefTake;
            equityContrib += eqUsed - prefTake;
          } else {
            equityContrib += eqUsed;
          }
          remainingEquityCommitment -= eqUsed;
          shortfall -= eqUsed;
        }

        // 2. Mezzanine draw
        if (shortfall > 0 && cs.mezzanineEnabled && mezzFacilityLimitAud > 0) {
          if (!mezzActivated) {
            mezzActivated = true;
            mezzEstFee = mezzFacilityLimitAud * mezzEstRate;
            if (cs.interestCapitalised) {
              const room = Math.max(0, mezzFacilityLimitAud - mezzBal);
              const cap = Math.min(mezzEstFee, room);
              mezzBal += cap;
              equityContrib += mezzEstFee - cap;
            } else {
              equityContrib += mezzEstFee;
            }
          }
          const mezzRoom = Math.max(0, mezzFacilityLimitAud - mezzBal);
          const mDraw = Math.min(shortfall, mezzRoom);
          mezzDraw += mDraw;
          mezzBal += mDraw;
          shortfall -= mDraw;
        }

        // 3. Senior debt draw
        if (shortfall > 0 && cs.seniorDebtEnabled && seniorFacilityLimitAud > 0) {
          if (!seniorActivated) {
            seniorActivated = true;
            seniorEstFee = seniorFacilityLimitAud * seniorEstRate;
            if (cs.interestCapitalised) {
              const room = Math.max(0, seniorFacilityLimitAud - seniorBal);
              const cap = Math.min(seniorEstFee, room);
              seniorBal += cap;
              equityContrib += seniorEstFee - cap;
            } else {
              equityContrib += seniorEstFee;
            }
          }
          const seniorRoom = Math.max(0, seniorFacilityLimitAud - seniorBal);
          const sDraw = Math.min(shortfall, seniorRoom);
          seniorDraw += sDraw;
          seniorBal += sDraw;
          shortfall -= sDraw;
        }

        if (shortfall > 0) {
          equityContrib += shortfall;
        }
      } else if (opCf > 0) {
        let surplus = opCf;

        if (seniorBal > 0 && surplus > 0) {
          const sRepay = Math.min(surplus, seniorBal);
          seniorRepay += sRepay;
          seniorBal -= sRepay;
          surplus -= sRepay;
        }
        if (mezzBal > 0 && surplus > 0) {
          const mRepay = Math.min(surplus, mezzBal);
          mezzRepay += mRepay;
          mezzBal -= mRepay;
          surplus -= mRepay;
        }
        if (prefBal > 0 && surplus > 0) {
          const pRepay = Math.min(surplus, prefBal);
          prefBal -= pRepay;
          surplus -= pRepay;
        }
        if (surplus > 0) {
          equityDist += surplus;
        }
      }

      if (m === horizon - 1) {
        if (seniorBal > 1e-6) {
          seniorRepay += seniorBal;
          equityContrib += seniorBal;
          seniorBal = 0;
        }
        if (mezzBal > 1e-6) {
          mezzRepay += mezzBal;
          equityContrib += mezzBal;
          mezzBal = 0;
        }
        if (prefBal > 1e-6) {
          equityContrib += prefBal;
          prefBal = 0;
        }
      }

      if (equityContrib > 0 && equityDist > 0) {
        if (equityDist >= equityContrib) {
          equityDist -= equityContrib;
          equityContrib = 0;
        } else {
          equityContrib -= equityDist;
          equityDist = 0;
        }
      }

      const netEquityCf = equityDist - equityContrib;
      cumEquity += netEquityCf;

      const totalDebt = seniorBal + mezzBal;
      if (totalDebt > peakDebtAud) peakDebtAud = totalDebt;
      if (seniorBal > peakSeniorDebtAud) peakSeniorDebtAud = seniorBal;
      if (mezzBal > peakMezzDebtAud) peakMezzDebtAud = mezzBal;
      if (-cumEquity > peakEquityAud) peakEquityAud = -cumEquity;

      seniorInterestTotal += seniorInterest;
      seniorLineFeesTotal += seniorLineFee;
      seniorEstFeesTotal += seniorEstFee;
      mezzInterestTotal += mezzInterest;
      mezzEstFeesTotal += mezzEstFee;

      rows.push({
        month: m,
        label: `M${m}`,
        landAud: mLand[m],
        stampDutyAud: mStampDuty[m],
        earthworksAud: mEarthworks[m],
        constructionAud: mConstruction[m],
        environmentAud: mEnvironment[m],
        statutoryAud: mStatutory[m],
        softCostsAud: mSoftCosts[m],
        holdingAud: mHolding[m],
        sellingAud: mSelling[m],
        grossSalesAud: mGrossSales[m],
        btrNetOperatingIncomeAud: mBtrNoi[m],
        outputGstAud: mOutputGst[m],
        itcCreditAud: mItcCredit[m],
        netOperatingCfAud: opCf,
        seniorDrawAud: seniorDraw,
        seniorRepayAud: seniorRepay,
        seniorInterestAud: seniorInterest,
        seniorLineFeeAud: seniorLineFee,
        seniorEstFeeAud: seniorEstFee,
        seniorBalanceAud: seniorBal,
        mezzDrawAud: mezzDraw,
        mezzRepayAud: mezzRepay,
        mezzInterestAud: mezzInterest,
        mezzEstFeeAud: mezzEstFee,
        mezzBalanceAud: mezzBal,
        totalDebtBalanceAud: totalDebt,
        equityContributionAud: equityContrib,
        equityDistributionAud: equityDist,
        netEquityCfAud: netEquityCf,
        cumulativeUnleveredCfAud: cumUnlevered,
        cumulativeEquityCfAud: cumEquity,
      });
    }

    const totalFin =
      seniorInterestTotal +
      seniorLineFeesTotal +
      seniorEstFeesTotal +
      mezzInterestTotal +
      mezzEstFeesTotal +
      prefEquityCouponTotal;
    const nextTdc = unleveredNetCostsAud + totalFin;
    finalRows = rows;

    if (Math.abs(nextTdc - estimatedTdc) < 1) {
      estimatedTdc = nextTdc;
      break;
    }
    estimatedTdc = nextTdc;
  }

  const totalFinanceCostsAud =
    seniorInterestTotal +
    seniorLineFeesTotal +
    seniorEstFeesTotal +
    mezzInterestTotal +
    mezzEstFeesTotal +
    prefEquityCouponTotal;

  const totalDevelopmentCostAud = unleveredNetCostsAud + totalFinanceCostsAud;
  const netRealisationAud = gst.netRealisationExclGstAud + totalBtrLeaseUpNoiAud;
  const netProfitAud = netRealisationAud - totalDevelopmentCostAud;
  const devMarginPct =
    totalDevelopmentCostAud > 0 ? (netProfitAud / totalDevelopmentCostAud) * 100 : 0;
  const profitOnGrvPct =
    netRealisationAud > 0 ? (netProfitAud / netRealisationAud) * 100 : 0;

  const unleveredSeries = finalRows.map((r) => r.netOperatingCfAud);
  const equitySeries = finalRows.map((r) => r.netEquityCfAud);
  const projectIrrPct = calculateAnnualisedIrr(unleveredSeries);
  const equityIrrPct = calculateAnnualisedIrr(equitySeries);

  const jvWaterfall = computeJvWaterfall(
    finalRows.map((r) => r.equityContributionAud),
    finalRows.map((r) => r.equityDistributionAud),
    inputs.capitalStack,
  );

  // BTR stabilised debt service & yield metrics
  const yieldOnCostPct =
    isBtr && totalDevelopmentCostAud > 0
      ? (stabilisedNoiAud / totalDevelopmentCostAud) * 100
      : 0;
  const valueSpreadBps = isBtr
    ? Math.round((yieldOnCostPct - safePos(inputs.btr.stabilisedCapRatePct)) * 100)
    : 0;
  const refinanceLoanAud = isBtr
    ? stabilisedTerminalValueAud * (safePos(inputs.btr.refinanceLvrPct) / 100)
    : 0;
  const refiRateDec = Math.max(0.005, safePos(inputs.btr.refinanceRatePct) / 100);
  // Interest-only + 1% amortisation proxy for DSCR, IO for ICR
  const annualInterestOnlyAud = refinanceLoanAud * refiRateDec;
  const annualDebtServiceAud = refinanceLoanAud * (refiRateDec + 0.01);
  const stabilisedIcr =
    annualInterestOnlyAud > 0 ? stabilisedNoiAud / annualInterestOnlyAud : 0;
  const stabilisedDscr =
    annualDebtServiceAud > 0 ? stabilisedNoiAud / annualDebtServiceAud : 0;
  const equityLeftInDealAud = isBtr
    ? Math.max(0, totalDevelopmentCostAud - refinanceLoanAud)
    : 0;

  const btr: BtrMetrics = {
    enabled: isBtr,
    grossAnnualRentAud,
    effectiveGrossIncomeAud,
    annualOpexAud,
    stabilisedNoiAud,
    stabilisedTerminalValueAud,
    yieldOnCostPct,
    valueSpreadBps,
    refinanceLoanAud,
    annualDebtServiceAud,
    stabilisedDscr,
    stabilisedIcr,
    equityLeftInDealAud,
  };

  const costBreakdown: CostBreakdown = {
    landPriceAud,
    optionFeeAud,
    stampDutyAud: stampDuty.totalDutyAud,
    legalAcquisitionAud,
    bulkEarthworksAud,
    spoilDisposalAud,
    retainingWallsAud,
    totalEarthworksGrossAud,
    buildingAndCivilConstructionGrossAud,
    carBaysGrossAud,
    roadsGrossAud,
    acousticAllowanceGrossAud,
    balAndFloodGrossAud,
    professionalFeesGrossAud,
    projectManagementGrossAud,
    contingencyGrossAud,
    daApprovalFeesAud,
    infrastructureLeviesAud: infrastructureLevy.totalLevyAud,
    landTaxHoldingAud,
    ratesHoldingAud,
    agentCommissionGrossAud,
    marketingGrossAud,
    sellingLegalGrossAud,
    gstEligibleGrossCostsAud,
    inputTaxCreditsAud: gst.inputTaxCreditsAud,
    nonRecoverableGstAud: gst.nonRecoverableGstDragAud,
    seniorInterestAud: seniorInterestTotal,
    seniorLineFeesAud: seniorLineFeesTotal,
    seniorEstFeesAud: seniorEstFeesTotal,
    mezzInterestAud: mezzInterestTotal,
    mezzEstFeesAud: mezzEstFeesTotal,
    prefEquityCouponAud: prefEquityCouponTotal,
    totalFinanceCostsAud,
    totalDevelopmentCostAud,
  };

  return {
    horizonMonths: horizon,
    totalLotsOrUnits,
    totalGfaSqm,
    totalNsaSqm,
    efficiencyRatioPct: totalGfaSqm > 0 ? (totalNsaSqm / totalGfaSqm) * 100 : 0,
    totalCarBays,
    totalRoadLengthM,
    grossRealisationAud,
    netRealisationAud,
    totalDevelopmentCostAud,
    netProfitAud,
    devMarginPct,
    profitOnGrvPct,
    costPerSqmGfaAud: totalGfaSqm > 0 ? totalDevelopmentCostAud / totalGfaSqm : 0,
    revenuePerSqmNsaAud: totalNsaSqm > 0 ? grossRealisationAud / totalNsaSqm : 0,
    projectIrrPct,
    equityIrrPct,
    peakDebtAud,
    peakSeniorDebtAud,
    peakMezzDebtAud,
    peakEquityAud,
    seniorFacilityLimitAud,
    mezzFacilityLimitAud,
    peakLtcPct: totalDevelopmentCostAud > 0 ? (peakDebtAud / totalDevelopmentCostAud) * 100 : 0,
    peakLvrPct: gst.netRealisationExclGstAud > 0 ? (peakDebtAud / gst.netRealisationExclGstAud) * 100 : 0,
    gst,
    stampDuty,
    landTax,
    infrastructureLevy,
    costBreakdown,
    btr,
    jvWaterfall,
    monthly: finalRows,
  };
}
