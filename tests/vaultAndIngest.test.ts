import { beforeEach, describe, expect, it } from 'vitest';
import {
  __resetTestMemoryVault,
  deleteUserDeal,
  getOrCreateLocalGuestSession,
  getPrivateDealById,
  listUserDeals,
  loadOrCreateActiveSession,
  saveUserDealIdempotent,
  signOutUser,
  signUpAccount,
} from '../src/data/cloudDealStore';
import {
  __resetTestEnterpriseVault,
  listUserPostMortems,
  listUserSubmarketComps,
  saveUserPostMortemIdempotent,
  saveUserSubmarketCompIdempotent,
} from '../src/data/enterpriseIntelStore';
import {
  buildDemoPostMortemSeed,
  createVicApartmentsPreset,
  runCashflowModel,
  runLenderCreditAudit,
  solveResidualLandValue,
  validateDealNameInput,
  validateEmailInput,
  validateNumericField,
  validateUploadFile,
} from '../src/engine';
import {
  applyAcceptedProposals,
  parseDealDocument,
} from '../src/engines/ingest/documentParser';
import {
  clearPersistedDraft,
  DRAFT_STORAGE_KEY,
  loadPersistedDraft,
  savePersistedDraft,
} from '../src/store/useFeasoStore';

describe('Feaso.lab — Private Data Wall, Idempotency & Safe Ingestion', () => {
  beforeEach(() => {
    __resetTestMemoryVault();
    __resetTestEnterpriseVault();
    signOutUser();
    clearPersistedDraft();
  });

  it('enforces strict single-execution idempotency on rapid concurrent saves', async () => {
    const user = await signUpAccount({
      email: 'dev1@feasolab.test',
      password: 'Password123',
      displayName: 'Dev Group One',
    });

    const base = createVicApartmentsPreset();
    const cf = runCashflowModel(base);
    const rlv = solveResidualLandValue(base);
    const audit = runLenderCreditAudit(base, cf);

    const payload = {
      id: '',
      name: 'Bayside Rapid Save Check',
      state: base.state,
      assetClass: base.assetClass,
      exitMode: base.exitMode,
      activeScenarioId: 'scen-base',
      scenarios: [
        {
          id: 'scen-base',
          name: 'Base Case',
          tag: 'Primary',
          createdAt: new Date().toISOString(),
          inputs: base,
        },
      ],
      summary: {
        grvAud: cf.grossRealisationAud,
        tdcAud: cf.totalDevelopmentCostAud,
        devMarginPct: cf.devMarginPct,
        equityIrrPct: cf.equityIrrPct,
        rlvAud: rlv.rlvAud,
        verdict: audit.verdict,
      },
    };

    const idemKey = 'rev-concurrent-1';
    const [r1, r2, r3] = await Promise.all([
      saveUserDealIdempotent(user, payload, idemKey),
      saveUserDealIdempotent(user, payload, idemKey),
      saveUserDealIdempotent(user, payload, idemKey),
    ]);

    expect(r1.id).toBe(r2.id);
    expect(r2.id).toBe(r3.id);

    const stored = await listUserDeals(user);
    expect(stored).toHaveLength(1);
  });

  it('blocks User B and unauthenticated requests from reading or deleting User A deals', async () => {
    const userA = await signUpAccount({
      email: 'alpha@feasolab.test',
      password: 'Password123',
      displayName: 'Alpha Holdings',
    });
    const userB = await signUpAccount({
      email: 'beta@feasolab.test',
      password: 'Password123',
      displayName: 'Beta Capital',
    });

    const base = createVicApartmentsPreset();
    const savedA = await saveUserDealIdempotent(
      userA,
      {
        id: '',
        name: 'Alpha Confidential Acquisition',
        state: base.state,
        assetClass: base.assetClass,
        exitMode: base.exitMode,
        activeScenarioId: 'scen-base',
        scenarios: [
          {
            id: 'scen-base',
            name: 'Base Case',
            tag: 'Primary',
            createdAt: new Date().toISOString(),
            inputs: base,
          },
        ],
        summary: {
          grvAud: 40_000_000,
          tdcAud: 32_000_000,
          devMarginPct: 22.5,
          equityIrrPct: 28.4,
          rlvAud: 7_500_000,
          verdict: 'bankable',
        },
      },
      'alpha-idem-1',
    );

    // Owner A can read
    const ownFetch = await getPrivateDealById(userA, savedA.id);
    expect(ownFetch?.name).toBe('Alpha Confidential Acquisition');

    // User B and null session strictly blocked
    expect(await getPrivateDealById(userB, savedA.id)).toBeNull();
    expect(await getPrivateDealById(null, savedA.id)).toBeNull();
    expect(await listUserDeals(userB)).toHaveLength(0);

    // User B cannot delete User A's deal
    await expect(deleteUserDeal(userB, savedA.id)).rejects.toThrow();
    expect(await getPrivateDealById(userA, savedA.id)).not.toBeNull();
  });

  it('rejects unsupported, empty, oversized, and malformed files while parsing valid CSV schedules with citations', async () => {
    const base = createVicApartmentsPreset();

    expect(validateUploadFile({ name: 'script.exe', size: 1200 })).not.toBeNull();
    expect(validateUploadFile({ name: 'empty.pdf', size: 0 })).not.toBeNull();
    expect(validateUploadFile({ name: 'huge.pdf', size: 30 * 1024 * 1024 })).not.toBeNull();

    // Malformed PDF signature fails calmly
    const badPdf = new File(['not a real pdf'], 'corrupt.pdf', { type: 'application/pdf' });
    await expect(parseDealDocument(badPdf, base)).rejects.toThrow(/valid PDF/i);

    // Valid CSV QS/IM schedule extracts cited assumptions, verbatim proofs, and DD risk flags cleanly
    const csvContent = [
      'Item,Value',
      'Location,240 Military Rd Neutral Bay NSW 2089',
      'Land Price,$9,200,000',
      'Site Area,2400 m2',
      'Proposed Yield,36 apartments',
      'GFA,4100 m2',
      'Construction Rate,$4,650 /m2',
      'Average Sale Price,$1,350,000',
      'Special Condition,Contract subject to Put and Call Option; Margin Scheme applies',
      'Environmental Note,Phase 1 site contamination remediation allowance required',
    ].join('\n');
    const csvFile = new File([csvContent], 'qs_schedule.csv', { type: 'text/csv' });
    const parsed = await parseDealDocument(csvFile, base);

    expect(parsed.proposals.length).toBeGreaterThanOrEqual(7);
    const landProp = parsed.proposals.find((p) => p.fieldKey === 'landPriceAud');
    expect(landProp?.proposedValue).toBe(9_200_000);
    expect(landProp?.citation).toContain('Row');
    expect(landProp?.proofSnippet).toContain('9,200,000');
    expect(parsed.proposals.some((p) => p.fieldKey === 'gstScheme' && p.proposedValue === 'margin-scheme')).toBe(true);
    expect(parsed.proposals.some((p) => p.fieldKey === 'putCallOptionEnabled')).toBe(true);
    expect(parsed.riskFlags.some((f) => f.id === 'flag-contamination')).toBe(true);

    const updated = applyAcceptedProposals(base, parsed.proposals);
    expect(updated.landPriceAud).toBe(9_200_000);
    expect(updated.state).toBe('NSW');
    expect(updated.putCallOptionEnabled).toBe(true);
    expect(updated.provenance.some((p) => p.sourceFile === 'qs_schedule.csv')).toBe(true);
  });

  it('validates form inputs strictly against invalid emails, negative values, and symbol-only junk', () => {
    expect(validateEmailInput('bad-email')).not.toBeNull();
    expect(validateEmailInput('analyst@firm.com.au')).toBeNull();
    expect(validateDealNameInput('   ')).not.toBeNull();
    expect(validateDealNameInput('!!!###$$$')).not.toBeNull();
    expect(validateDealNameInput('Bayside Project 01')).toBeNull();
    expect(validateNumericField('-100', { label: 'Land Price', min: 0, max: 1e9 }).error).not.toBeNull();
    expect(validateNumericField('abc', { label: 'Land Price', min: 0, max: 1e9 }).error).not.toBeNull();
    expect(validateNumericField('5000000', { label: 'Land Price', min: 0, max: 1e9 }).value).toBe(5000000);
  });

  it('auto-provisions local guest workspace and draft persistence without breaking strict private account isolation', async () => {
    const guest1 = loadOrCreateActiveSession();
    expect(guest1.isGuest).toBe(true);
    expect(guest1.provider).toBe('local-vault');
    expect(guest1.email).toBe('local@feaso.lab');
    expect(guest1.displayName).toBe('Local Workspace');
    expect(guest1.userId.startsWith('local-guest-')).toBe(true);

    // Stable across calls on the same browser
    const guest2 = getOrCreateLocalGuestSession();
    expect(guest2.userId).toBe(guest1.userId);

    const base = createVicApartmentsPreset();
    const guestDeal = await saveUserDealIdempotent(
      guest1,
      {
        id: '',
        name: 'Local Guest Concept Site',
        state: base.state,
        assetClass: base.assetClass,
        exitMode: base.exitMode,
        activeScenarioId: 'scen-base',
        scenarios: [
          {
            id: 'scen-base',
            name: 'Base Case',
            tag: 'Primary',
            createdAt: new Date().toISOString(),
            inputs: { ...base, projectName: 'Local Guest Concept Site' },
          },
        ],
        summary: {
          grvAud: 36_000_000,
          tdcAud: 29_500_000,
          devMarginPct: 22.0,
          equityIrrPct: 26.5,
          rlvAud: 6_400_000,
          verdict: 'bankable',
        },
      },
      'guest-idem-1',
    );

    // Guest can also persist post-mortems and submarket comps locally
    const pmSeed = buildDemoPostMortemSeed()[0];
    await saveUserPostMortemIdempotent(guest1, pmSeed, 'guest-pm-1');
    await saveUserSubmarketCompIdempotent(
      guest1,
      {
        projectName: 'Guest Local Comp',
        suburb: 'Hawthorn',
        state: 'VIC',
        assetClass: 'apartments',
        totalUnits: 18,
        medianPriceAud: 1_150_000,
        pricePerSqmNsaAud: 12_800,
        weeklyRentAud: 780,
        absorptionUnitsPerMonth: 2.2,
        status: 'Settled',
        settlementQuarter: 'Q2 2026',
        distanceKm: 0.7,
        source: 'Private',
      },
      'guest-comp-1',
    );

    // Create a private signed-in account and save a confidential deal
    const privateUser = await signUpAccount({
      email: 'private@feasolab.test',
      password: 'Password123',
      displayName: 'Private Syndicate',
    });
    const privateDeal = await saveUserDealIdempotent(
      privateUser,
      {
        id: '',
        name: 'Confidential Syndicate Deal',
        state: base.state,
        assetClass: base.assetClass,
        exitMode: base.exitMode,
        activeScenarioId: 'scen-base',
        scenarios: [
          {
            id: 'scen-base',
            name: 'Base Case',
            tag: 'Primary',
            createdAt: new Date().toISOString(),
            inputs: base,
          },
        ],
        summary: {
          grvAud: 52_000_000,
          tdcAud: 41_000_000,
          devMarginPct: 24.5,
          equityIrrPct: 29.1,
          rlvAud: 9_800_000,
          verdict: 'bankable',
        },
      },
      'private-idem-1',
    );

    // Strict two-way isolation between local guest workspace and private signed-in account
    expect((await listUserDeals(guest1)).map((d) => d.id)).toEqual([guestDeal.id]);
    expect((await listUserDeals(privateUser)).map((d) => d.id)).toEqual([privateDeal.id]);
    expect(await getPrivateDealById(guest1, privateDeal.id)).toBeNull();
    expect(await getPrivateDealById(privateUser, guestDeal.id)).toBeNull();
    expect(await getPrivateDealById(null, guestDeal.id)).toBeNull();
    expect(await getPrivateDealById(null, privateDeal.id)).toBeNull();
    await expect(deleteUserDeal(guest1, privateDeal.id)).rejects.toThrow();
    await expect(deleteUserDeal(privateUser, guestDeal.id)).rejects.toThrow();

    // Enterprise post-mortems and private comps stay strictly isolated too
    expect(await listUserPostMortems(guest1)).toHaveLength(1);
    expect(await listUserSubmarketComps(guest1)).toHaveLength(1);
    expect(await listUserPostMortems(privateUser)).toHaveLength(0);
    expect(await listUserSubmarketComps(privateUser)).toHaveLength(0);

    // Auto-saved draft survives reload for the owning workspace and refuses cross-owner load
    savePersistedDraft(guest1.userId, {
      dealId: guestDeal.id,
      activeScenarioId: 'scen-base',
      density: 'pro',
      scenarios: [
        {
          id: 'scen-base',
          name: 'Base Case',
          tag: 'Primary',
          createdAt: new Date().toISOString(),
          inputs: { ...base, projectName: 'Unsaved Draft Edit 42', landPriceAud: 6_750_000 },
        },
      ],
    });
    expect(window.localStorage.getItem(DRAFT_STORAGE_KEY)).toBeTruthy();

    const restoredForGuest = loadPersistedDraft(guest1.userId);
    expect(restoredForGuest?.scenarios[0]?.inputs.projectName).toBe('Unsaved Draft Edit 42');
    expect(restoredForGuest?.scenarios[0]?.inputs.landPriceAud).toBe(6_750_000);
    expect(restoredForGuest?.density).toBe('pro');

    // Private account MUST NOT read guest's draft and vice versa
    expect(loadPersistedDraft(privateUser.userId)).toBeNull();

    // Signing out drops back cleanly to local guest session
    signOutUser();
    const afterSignOut = loadOrCreateActiveSession();
    expect(afterSignOut.isGuest).toBe(true);
    expect(afterSignOut.userId).toBe(guest1.userId);
  });
});
