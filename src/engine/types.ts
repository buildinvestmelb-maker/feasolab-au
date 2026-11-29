export type AustralianState =
  | 'NSW'
  | 'VIC'
  | 'QLD'
  | 'WA'
  | 'SA'
  | 'TAS'
  | 'ACT'
  | 'NT';

export type AssetClass =
  | 'subdivision'
  | 'townhouses'
  | 'apartments'
  | 'mixed-use'
  | 'commercial-industrial';

export type ExitMode = 'bts' | 'btr';

export type GstScheme = 'margin-scheme' | 'full-gst' | 'gst-free';

export type SCurveShape = 'standard' | 'front-loaded' | 'back-loaded';

export type DebtLimitType = 'LTC' | 'LVR';

export type GoalSeekTargetMetric = 'margin' | 'irr' | 'yoc';

export type LenderProfileId = 'big4' | 'non-bank' | 'custom';

export interface ProgressiveBracket {
  min: number;
  max: number | null;
  baseTax: number;
  marginalRate: number;
}

export interface StateStatutoryPreset {
  state: AustralianState;
  name: string;
  capital: string;
  revenueOffice: string;
  planningAuthority: string;
  dutyLabel: string;
  levyLabel: string;
  landTaxLabel: string;
  dutyBrackets: ProgressiveBracket[];
  foreignSurchargeRatePct: number;
  landTaxBrackets: ProgressiveBracket[];
  defaultLevyPerLotAud: number;
  defaultLevyPerUnitAud: number;
  defaultLevyPerCommercialSqmAud: number;
  defaultGaicPerHaAud: number;
  notes: string;
}

export interface StatutoryOverrides {
  customStampDutyRatePct: number | null;
  customForeignSurchargePct: number | null;
  customAnnualLandTaxRatePct: number | null;
  customInfrastructureLevyPerUnitAud: number | null;
  customInfrastructureLevyLumpSumAud: number | null;
  applyVicGaic: boolean;
  vicGaicPerHaAud: number | null;
  applyVicWgt: boolean;
  vicWgtUpliftAud: number;
  applyActLvc: boolean;
  actLvcPerUnitAud: number | null;
  absenteeOwnerSurcharge: boolean;
}

export interface StampDutyBreakdown {
  state: AustralianState;
  dutiableValueAud: number;
  baseDutyAud: number;
  foreignSurchargeAud: number;
  totalDutyAud: number;
  effectiveRatePct: number;
  usedCustomRate: boolean;
  explanation: string;
}

export interface LandTaxBreakdown {
  state: AustralianState;
  taxableLandValueAud: number;
  annualLandTaxAud: number;
  absenteeSurchargeAud: number;
  monthlyLandTaxAud: number;
  effectiveRatePct: number;
  usedCustomRate: boolean;
}

export interface InfrastructureLevyBreakdown {
  state: AustralianState;
  levyLabel: string;
  baseLevyAud: number;
  gaicAud: number;
  wgtAud: number;
  lvcAud: number;
  totalLevyAud: number;
  perUnitEffectiveAud: number;
  explanation: string;
}

export interface EarthworksInputs {
  cutM3: number;
  fillM3: number;
  netSpoilM3: number;
  cutRatePerM3Aud: number;
  fillRatePerM3Aud: number;
  spoilDisposalRatePerM3Aud: number;
  retainingWallLengthM: number;
  retainingRatePerMAud: number;
  directBulkOverrideAud: number | null;
  directRetainingOverrideAud: number | null;
}

export interface EnvironmentInputs {
  acousticUpgradeRequired: boolean;
  acousticAllowancePerUnitAud: number;
  bushfireAttackLevel:
    | 'BAL-LOW'
    | 'BAL-12.5'
    | 'BAL-19'
    | 'BAL-29'
    | 'BAL-40'
    | 'BAL-FZ';
  balAllowanceAud: number;
  floodOverlay: boolean;
  floodMitigationAllowanceAud: number;
}

export interface DevelopmentStage {
  id: string;
  name: string;
  startMonth: number;
  constructionMonths: number;
  salesStartMonth: number;
  salesMonths: number;
  settlementLagMonths: number;
  lotsOrUnits: number;
  gfaSqm: number;
  nsaSqm: number;
  carBays: number;
  basementParking: boolean;
  roadLengthM: number;
  constructionRatePerSqmAud: number;
  carBayCostAud: number;
  roadCostPerMAud: number;
  avgSalePriceAud: number;
  sCurveShape: SCurveShape;
}

export interface BtrInputs {
  avgWeeklyRentPerUnitAud: number;
  commercialRentPerSqmAnnualAud: number;
  vacancyRatePct: number;
  opexRatioPct: number;
  stabilisedCapRatePct: number;
  leaseUpMonths: number;
  refinanceLvrPct: number;
  refinanceRatePct: number;
  mitConcessionEligible: boolean;
}

export interface CapitalStackInputs {
  seniorDebtEnabled: boolean;
  seniorLimitType: DebtLimitType;
  seniorMaxPct: number;
  seniorMaxLvrPct: number;
  seniorInterestRatePct: number;
  seniorEstablishmentFeePct: number;
  seniorLineFeePct: number;
  interestCapitalised: boolean;
  mezzanineEnabled: boolean;
  mezzanineMaxPct: number;
  mezzanineInterestRatePct: number;
  mezzanineEstablishmentFeePct: number;
  prefEquityEnabled: boolean;
  prefEquityAmountAud: number;
  prefEquityCouponPct: number;
  jvEnabled: boolean;
  developerEquitySharePct: number;
  preferredIrrHurdlePct: number;
  promoteSplitDeveloperPct: number;
}

export interface LenderMandate {
  profileId: LenderProfileId;
  name: string;
  maxLtcPct: number;
  maxLvrPct: number;
  minPreSaleCoverPct: number;
  minEquityPctOfTdc: number;
  minDscrBtr: number;
  minCostToCompleteBufferPct: number;
  sunsetBufferMonths: number;
}

export interface MonteCarloConfig {
  iterations: number;
  constructionCostVolPct: number;
  salePriceVolPct: number;
  interestRateVolBps: number;
  capRateVolBps: number;
  salesDelayVolMonths: number;
  seed: number;
}

export interface AssumptionProvenance {
  fieldKey: string;
  label: string;
  sourceFile: string;
  citation: string;
  extractedAt: string;
  valueSummary: string;
}

export interface EcosystemSyncLocks {
  siteAreaLocked: boolean;
  earthworksLocked: boolean;
  massingLocked: boolean;
  environmentLocked: boolean;
}

export interface FeasibilityInputs {
  projectId: string;
  projectName: string;
  address: string;
  lga: string;
  parcelId: string;
  notes: string;
  state: AustralianState;
  assetClass: AssetClass;
  exitMode: ExitMode;
  grossAreaSqm: number;
  netDevelopableAreaSqm: number;
  storeys: number;

  // Land Acquisition & Option Terms
  landPriceAud: number;
  landAcquisitionMonth: number;
  landDepositPct: number;
  landSettlementMonth: number;
  putCallOptionEnabled: boolean;
  optionFeeAud: number;
  landTaxableValuePct: number;
  legalAcquisitionFeesAud: number;

  // Statutory & GST
  gstScheme: GstScheme;
  originalLandCostOverrideAud: number | null;
  foreignPurchaser: boolean;
  statutoryOverrides: StatutoryOverrides;

  // Physical Site, Earthworks & Environment
  earthworks: EarthworksInputs;
  environment: EnvironmentInputs;

  // Soft, Selling, Presale & Holding
  professionalFeesPct: number;
  projectManagementPct: number;
  contingencyPct: number;
  daApprovalFeesAud: number;
  agentCommissionPct: number;
  marketingPct: number;
  sellingLegalPerUnitAud: number;
  ratesAndHoldingMonthlyAud: number;
  preSaleCoverageInputPct: number;
  sunsetClauseMonths: number;

  // Multi-Stage Schedule
  stages: DevelopmentStage[];
  horizonMonths: number;

  // BTR / Hold Parameters
  btr: BtrInputs;

  // Capital Stack & Lender Mandate
  capitalStack: CapitalStackInputs;
  lenderMandate: LenderMandate;

  // Goal-Seek Targets
  targetMetric: GoalSeekTargetMetric;
  targetMarginPct: number;
  targetIrrPct: number;
  targetYocPct: number;

  // Monte Carlo Config
  monteCarlo: MonteCarloConfig;

  // Optional granular typology product mix (auto-syncs into Stage 1 yield, NSA, GFA & car bays)
  unitMix?: UnitMixItem[];

  // Citations & Ecosystem Sync State
  provenance: AssumptionProvenance[];
  syncLocks: EcosystemSyncLocks;
}

export interface GstCalculationResult {
  scheme: GstScheme;
  isResidentialBtrTrap: boolean;
  grossSalesInclGstAud: number;
  originalLandCostAud: number;
  gstMarginBaseAud: number;
  gstOnSalesAud: number;
  gstEligibleGrossCostsAud: number;
  inputTaxCreditsAud: number;
  nonRecoverableGstDragAud: number;
  netGstPayableAud: number;
  netRealisationExclGstAud: number;
  marginVsFullDeltaAud: number;
  formulaDescription: string;
}

export interface MonthlyCashflowRow {
  month: number;
  label: string;
  landAud: number;
  stampDutyAud: number;
  earthworksAud: number;
  constructionAud: number;
  environmentAud: number;
  statutoryAud: number;
  softCostsAud: number;
  holdingAud: number;
  sellingAud: number;
  grossSalesAud: number;
  btrNetOperatingIncomeAud: number;
  outputGstAud: number;
  itcCreditAud: number;
  netOperatingCfAud: number;
  seniorDrawAud: number;
  seniorRepayAud: number;
  seniorInterestAud: number;
  seniorLineFeeAud: number;
  seniorEstFeeAud: number;
  seniorBalanceAud: number;
  mezzDrawAud: number;
  mezzRepayAud: number;
  mezzInterestAud: number;
  mezzEstFeeAud: number;
  mezzBalanceAud: number;
  totalDebtBalanceAud: number;
  equityContributionAud: number;
  equityDistributionAud: number;
  netEquityCfAud: number;
  cumulativeUnleveredCfAud: number;
  cumulativeEquityCfAud: number;
}

export interface JvWaterfallResult {
  enabled: boolean;
  developerEquitySharePct: number;
  partnerEquitySharePct: number;
  preferredIrrHurdlePct: number;
  promoteSplitDeveloperPct: number;
  totalEquityContributedAud: number;
  totalEquityDistributedAud: number;
  developerContributionAud: number;
  partnerContributionAud: number;
  tier1DeveloperDistributionAud: number;
  tier1PartnerDistributionAud: number;
  tier2PromotePoolAud: number;
  tier2DeveloperPromoteAud: number;
  tier2PartnerResidualAud: number;
  developerTotalDistributionAud: number;
  partnerTotalDistributionAud: number;
  developerNetProfitAud: number;
  partnerNetProfitAud: number;
  developerIrrPct: number | null;
  partnerIrrPct: number | null;
  developerMoic: number;
  partnerMoic: number;
}

export interface BtrMetrics {
  enabled: boolean;
  grossAnnualRentAud: number;
  effectiveGrossIncomeAud: number;
  annualOpexAud: number;
  stabilisedNoiAud: number;
  stabilisedTerminalValueAud: number;
  yieldOnCostPct: number;
  valueSpreadBps: number;
  refinanceLoanAud: number;
  annualDebtServiceAud: number;
  stabilisedDscr: number;
  stabilisedIcr: number;
  equityLeftInDealAud: number;
}

export interface CostBreakdown {
  landPriceAud: number;
  optionFeeAud: number;
  stampDutyAud: number;
  legalAcquisitionAud: number;
  bulkEarthworksAud: number;
  spoilDisposalAud: number;
  retainingWallsAud: number;
  totalEarthworksGrossAud: number;
  buildingAndCivilConstructionGrossAud: number;
  carBaysGrossAud: number;
  roadsGrossAud: number;
  acousticAllowanceGrossAud: number;
  balAndFloodGrossAud: number;
  professionalFeesGrossAud: number;
  projectManagementGrossAud: number;
  contingencyGrossAud: number;
  daApprovalFeesAud: number;
  infrastructureLeviesAud: number;
  landTaxHoldingAud: number;
  ratesHoldingAud: number;
  agentCommissionGrossAud: number;
  marketingGrossAud: number;
  sellingLegalGrossAud: number;
  gstEligibleGrossCostsAud: number;
  inputTaxCreditsAud: number;
  nonRecoverableGstAud: number;
  seniorInterestAud: number;
  seniorLineFeesAud: number;
  seniorEstFeesAud: number;
  mezzInterestAud: number;
  mezzEstFeesAud: number;
  prefEquityCouponAud: number;
  totalFinanceCostsAud: number;
  totalDevelopmentCostAud: number;
}

export interface CashflowResult {
  horizonMonths: number;
  totalLotsOrUnits: number;
  totalGfaSqm: number;
  totalNsaSqm: number;
  efficiencyRatioPct: number;
  totalCarBays: number;
  totalRoadLengthM: number;
  grossRealisationAud: number;
  netRealisationAud: number;
  totalDevelopmentCostAud: number;
  netProfitAud: number;
  devMarginPct: number;
  profitOnGrvPct: number;
  costPerSqmGfaAud: number;
  revenuePerSqmNsaAud: number;
  projectIrrPct: number | null;
  equityIrrPct: number | null;
  peakDebtAud: number;
  peakSeniorDebtAud: number;
  peakMezzDebtAud: number;
  peakEquityAud: number;
  seniorFacilityLimitAud: number;
  mezzFacilityLimitAud: number;
  peakLtcPct: number;
  peakLvrPct: number;
  gst: GstCalculationResult;
  stampDuty: StampDutyBreakdown;
  landTax: LandTaxBreakdown;
  infrastructureLevy: InfrastructureLevyBreakdown;
  costBreakdown: CostBreakdown;
  btr: BtrMetrics;
  jvWaterfall: JvWaterfallResult;
  monthly: MonthlyCashflowRow[];
}

export interface RlvResult {
  targetMetric: GoalSeekTargetMetric;
  targetValuePct: number;
  rlvAud: number;
  rlvPerSqmGrossAud: number;
  rlvPerSqmNdaAud: number;
  rlvPerLotOrUnitAud: number;
  achievedMarginPct: number;
  achievedIrrPct: number | null;
  achievedYocPct: number;
  stampDutyAtRlvAud: number;
  deltaVsCurrentLandAud: number;
  iterations: number;
  converged: boolean;
  feasible: boolean;
}

export interface ReverseSolveSuite {
  rlv: RlvResult;
  requiredSalePricePerUnitAud: number;
  requiredSaleRatePerSqmNsaAud: number;
  saleRateDeltaPct: number;
  maxBuildRatePerSqmAud: number;
  buildRateDeltaPct: number;
  requiredBtrWeeklyRentAud: number;
  btrRentDeltaPct: number;
}

export type CovenantSeverity = 'pass' | 'warn' | 'breach';

export interface LenderCovenantCheck {
  id: string;
  label: string;
  measuredLabel: string;
  requiredLabel: string;
  measuredValue: number;
  requiredValue: number;
  severity: CovenantSeverity;
  detail: string;
}

export interface LenderAuditResult {
  profileId: LenderProfileId;
  profileName: string;
  verdict: 'bankable' | 'conditional' | 'breach';
  breachCount: number;
  warnCount: number;
  passCount: number;
  netPreSaleCoverPct: number;
  requiredPreSaleUnits: number;
  checks: LenderCovenantCheck[];
}

export interface HoldingCostClock {
  monthlyInterestBurnAud: number;
  monthlyLandTaxAud: number;
  monthlyRatesAud: number;
  monthlyEscalationDriftAud: number;
  totalMonthlyBurnAud: number;
  dailyBurnAud: number;
  sixMonthDelayProfitHitAud: number;
}

export interface HiddenCostAlert {
  id: string;
  severity: 'info' | 'warn' | 'breach';
  title: string;
  metric: string;
  impactAud: number;
  detail: string;
}

export interface DealRescueOption {
  id: string;
  title: string;
  leverTag: string;
  summary: string;
  newMarginPct: number;
  deltaMarginPct: number;
  newEquityIrrPct: number | null;
  deltaEquityIrrPct: number | null;
  newPeakEquityAud: number;
  deltaPeakEquityAud: number;
  newVerdict: 'bankable' | 'conditional' | 'breach';
  restructuredInputs: FeasibilityInputs;
}

export interface SensitivityCell {
  rowDelta: number;
  colDelta: number;
  rlvAud: number;
  devMarginPct: number;
  equityIrrPct: number | null;
  netProfitAud: number;
}

export interface SensitivityMatrixResult {
  mode: 'cost-vs-revenue' | 'rate-vs-delay';
  rowLabel: string;
  colLabel: string;
  rowDeltas: number[];
  colDeltas: number[];
  cells: SensitivityCell[][];
}

export interface BreakEvenThresholds {
  maxCostOverrunPct: number | null;
  maxSalesDropPct: number | null;
  maxInterestRateRiseBps: number | null;
  maxDelayMonths: number | null;
}

export interface TornadoDriver {
  id: string;
  label: string;
  unitLabel: string;
  lowInputLabel: string;
  highInputLabel: string;
  baseRlvAud: number;
  lowRlvAud: number;
  highRlvAud: number;
  downsideDeltaAud: number;
  upsideDeltaAud: number;
  spreadAud: number;
}

export interface HistogramBucket {
  binStartAud: number;
  binEndAud: number;
  binMidAud: number;
  label: string;
  count: number;
  frequencyPct: number;
}

export interface PercentileStats {
  p10: number;
  p50: number;
  p90: number;
  mean: number;
  stdDev: number;
  min: number;
  max: number;
}

export interface MonteCarloResult {
  iterations: number;
  elapsedMs: number;
  rlv: PercentileStats;
  devMarginPct: PercentileStats;
  equityIrrPct: PercentileStats;
  probMeetsTargetMarginPct: number;
  probPositiveProfitPct: number;
  probLossPct: number;
  probCovenantBreachPct: number;
  rlvHistogram: HistogramBucket[];
  tornado: TornadoDriver[];
}

export interface ExtractedFieldProposal {
  id: string;
  fieldKey: string;
  label: string;
  currentDisplay: string;
  proposedDisplay: string;
  proposedValue: string | number;
  sourceFile: string;
  citation: string;
  proofSnippet?: string;
  confidence: 'high' | 'medium';
  accepted: boolean;
}

export interface ExtractedRiskFlag {
  id: string;
  severity: 'warn' | 'breach' | 'info';
  title: string;
  citation: string;
  snippet: string;
}

export interface UnitMixItem {
  id: string;
  label: string;
  count: number;
  avgNsaSqm: number;
  salePriceAud: number;
  weeklyRentAud: number;
  carBaysPerUnit: number;
}

export interface VendorOfferPoint {
  id: string;
  label: string;
  shortLabel: string;
  settlementMonth: number;
  optionFeePct: number;
  isLandJv: boolean;
  indifferenceLandPriceAud: number;
  deltaVsCashAud: number;
  deltaVsAskAud: number;
  peakEquityAud: number;
  achievedIrrPct: number | null;
  achievedMarginPct: number;
  termsNote: string;
  inputs: FeasibilityInputs;
}

export interface VendorIndifferenceResult {
  anchorMetric: 'irr' | 'margin';
  anchorTargetPct: number;
  cashBaselineLandAud: number;
  maxStructureUpliftAud: number;
  offers: VendorOfferPoint[];
}

export interface MixArbitrageProposal {
  id: string;
  title: string;
  tag: string;
  summary: string;
  mix: UnitMixItem[];
  totalUnits: number;
  totalNsaSqm: number;
  totalCarBays: number;
  basementLevelsBefore: number;
  basementLevelsAfter: number;
  newRlvAud: number;
  deltaRlvAud: number;
  newMarginPct: number;
  deltaMarginPct: number;
  newPreSaleCoverPct: number;
  restructuredInputs: FeasibilityInputs;
}

export interface QsBenchmarkCheck {
  id: string;
  category: string;
  measuredLabel: string;
  benchmarkLabel: string;
  status: 'ok' | 'warn' | 'breach';
  exposureAud: number;
  detail: string;
}

export interface QsRealityAudit {
  state: AustralianState;
  stateCostIndex: number;
  expectedBuildLowPerSqm: number;
  expectedBuildHighPerSqm: number;
  overallStatus: 'aligned' | 'caution' | 'unrealistic';
  riskCount: number;
  checks: QsBenchmarkCheck[];
}

export interface DealScenario {
  id: string;
  name: string;
  tag: string;
  createdAt: string;
  inputs: FeasibilityInputs;
}

export interface SavedDealRecord {
  id: string;
  ownerId: string;
  idempotencyKey?: string;
  name: string;
  state: AustralianState;
  assetClass: AssetClass;
  exitMode: ExitMode;
  activeScenarioId: string;
  scenarios: DealScenario[];
  summary: {
    grvAud: number;
    tdcAud: number;
    devMarginPct: number;
    equityIrrPct: number | null;
    rlvAud: number;
    verdict: 'bankable' | 'conditional' | 'breach';
  };
  createdAt: string;
  updatedAt: string;
}
