import { beforeEach, describe, expect, it } from 'vitest';
import {
  __resetTestMemoryVault,
  deleteUserDeal,
  getPrivateDealById,
  listUserDeals,
  saveUserDealIdempotent,
  signUpAccount,
} from '../src/data/cloudDealStore';
import {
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

describe('Feaso Lab. DA — Private Data Wall, Idempotency & Safe Ingestion', () => {
  beforeEach(() => {
    __resetTestMemoryVault();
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
});
