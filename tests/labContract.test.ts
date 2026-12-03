import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CURRENT_PROTOCOL_VERSION,
  PACKAGE_NAME,
  PACKAGE_VERSION,
  applyProjectPatch,
  createOsInitMessage,
  createOsPatchRejectedMessage,
  createOsProjectSyncMessage,
  getGoldenBaysideProject,
  getGoldenWoodleaProject,
  projectV2ToV1,
  validateChildToHostMessage,
  type OsPatchRejectedMessageV2,
  type ProjectV2,
} from '@development-awareness/lab-contract';
import { __resetOriginGuardForTests } from '../src/bridge/originGuard';
import {
  APP_ID,
  FEASO_PUSH_FEASIBILITY_WHILE_DIVERGED,
  formatPatchRejectedNotice,
  getFeasoWhatIfDivergences,
  isFeasoDivergedFromOsProject,
  parseInboundHostMessage,
} from '../src/bridge/protocol';
import { useOSBridge } from '../src/bridge/useOSBridge';
import { DealDropView } from '../src/components/DealDropView';
import {
  createVicApartmentsPreset,
  runCashflowModel,
  solveResidualLandValue,
} from '../src/engine';
import type { FeasibilityInputs } from '../src/engine/types';
import { useFeasoStore } from '../src/store/useFeasoStore';

const DESKTOP_ORIGIN = 'https://www.developmentawareness.com';
const EXPECTED_BUNDLE_SHA256 =
  '85f0d97aadaaf940e4df816254345c736f03b10ff4609bba18c10393c5043680';

function setReferrer(url: string): void {
  Object.defineProperty(document, 'referrer', {
    configurable: true,
    value: url,
  });
}

describe('Feaso.lab @development-awareness/lab-contract v2 compliance (DA-17)', () => {
  const originalParentDescriptor = Object.getOwnPropertyDescriptor(window, 'parent');
  const originalReferrerDescriptor = Object.getOwnPropertyDescriptor(document, 'referrer');
  const actEnv = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  let prevActEnv: boolean | undefined;

  beforeEach(() => {
    prevActEnv = actEnv.IS_REACT_ACT_ENVIRONMENT;
    actEnv.IS_REACT_ACT_ENVIRONMENT = true;
    __resetOriginGuardForTests();
    setReferrer('');
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    actEnv.IS_REACT_ACT_ENVIRONMENT = prevActEnv;
    __resetOriginGuardForTests();
    if (originalParentDescriptor) {
      Object.defineProperty(window, 'parent', originalParentDescriptor);
    }
    if (originalReferrerDescriptor) {
      Object.defineProperty(document, 'referrer', originalReferrerDescriptor);
    } else {
      setReferrer('');
    }
  });

  it('verifies vendored lab-contract SHA-256 manifest, pinned bundle hash, and drift failure', () => {
    const vendorDir = path.resolve(process.cwd(), 'vendor/lab-contract');
    const manifestPath = path.join(vendorDir, 'manifest.sha256.json');
    const scriptPath = path.join(vendorDir, 'scripts/verify-manifest.mjs');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      packageVersion: string;
      bundleSha256: string;
    };

    const check = spawnSync(process.execPath, [scriptPath, '--check'], { encoding: 'utf8' });
    expect(check.status).toBe(0);
    expect(check.stdout).toContain('Contract manifest verified');
    expect(PACKAGE_NAME).toBe('@development-awareness/lab-contract');
    expect(PACKAGE_VERSION).toBe('2.0.0');
    expect(manifest.packageVersion).toBe('2.0.0');
    expect(manifest.bundleSha256).toBe(EXPECTED_BUNDLE_SHA256);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'feasolab-contract-drift-'));
    try {
      fs.cpSync(vendorDir, tmpDir, { recursive: true });
      fs.appendFileSync(path.join(tmpDir, 'src/schema.js'), '\n// drift\n', 'utf8');
      const driftCheck = spawnSync(
        process.execPath,
        [path.join(tmpDir, 'scripts/verify-manifest.mjs'), '--check'],
        { encoding: 'utf8' },
      );
      expect(driftCheck.status).toBe(1);
      expect(driftCheck.stderr).toContain('Modified vendored file: src/schema.js');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('Live Bugs 1 & 2 regressions: emits zero patch on mount/init/sync, maps buildCostPerSqmAud to stages[0].constructionRatePerSqmAud, honours own-app commit ack without optimistic advance, and retries stale_revision once', async () => {
    vi.useFakeTimers();
    const posted: Array<{ msg: Record<string, unknown>; targetOrigin: string }> = [];
    const mockParent = {
      postMessage: (msg: Record<string, unknown>, targetOrigin: string) => {
        posted.push({ msg, targetOrigin });
      },
    } as unknown as Window;

    Object.defineProperty(window, 'parent', { configurable: true, value: mockParent });
    setReferrer(`${DESKTOP_ORIGIN}/computer`);

    const bayside = getGoldenBaysideProject();
    const preset = createVicApartmentsPreset();
    // Inputs aligned with Bayside site + design (state, storeys, GFA) so live feasibility sync is active.
    const alignedInputs: FeasibilityInputs = {
      ...preset,
      projectId: bayside.identity.id,
      projectName: bayside.identity.name,
      state: bayside.site.state,
      storeys: bayside.design.storeys ?? preset.storeys,
      stages: [
        {
          ...preset.stages[0],
          gfaSqm: bayside.design.gfaSqm ?? preset.stages[0].gfaSqm,
          constructionRatePerSqmAud:
            bayside.feasibility.buildCostPerSqmAud ?? preset.stages[0].constructionRatePerSqmAud,
        },
      ],
    };
    expect(isFeasoDivergedFromOsProject(alignedInputs, bayside)).toBe(false);
    const baseResult = runCashflowModel(alignedInputs);
    const baseRlv = solveResidualLandValue(alignedInputs).rlvAud;

    const onInboundProject = vi.fn();
    const onPatchRejected = vi.fn<(r: OsPatchRejectedMessageV2) => void>();
    const onAuthSignOut = vi.fn();

    function Harness({
      inputs,
      osProject,
      editSeq,
    }: {
      inputs: FeasibilityInputs;
      osProject: ProjectV2 | null;
      editSeq: number;
    }) {
      const result = runCashflowModel(inputs);
      const rlvAud = solveResidualLandValue(inputs).rlvAud;
      useOSBridge({
        inputs,
        result,
        rlvAud,
        osProject,
        userEditSeq: editSeq,
        onInboundProject,
        onBridgeModeChange: () => {},
        onPatchRejected,
        onAuthSignOut,
      });
      return null;
    }

    const hostEl = document.createElement('div');
    document.body.appendChild(hostEl);
    const root = createRoot(hostEl);

    try {
      // Mount with editSeq = 0 -> APP_READY (2.0) only, ZERO PROJECT_PATCH
      await act(async () => {
        root.render(
          createElement(Harness, { inputs: alignedInputs, osProject: null, editSeq: 0 }),
        );
      });
      await act(async () => {
        vi.advanceTimersByTime(2_000);
      });
      expect(posted.filter((p) => p.msg.type === 'APP_READY')).toHaveLength(1);
      expect(posted.filter((p) => p.msg.type === 'PROJECT_PATCH')).toHaveLength(0);

      // Receive proactive 1.0 OS_INIT then canonical 2.0 OS_INIT (Bayside) -> still ZERO PROJECT_PATCH
      await act(async () => {
        window.dispatchEvent(
          new MessageEvent('message', {
            origin: DESKTOP_ORIGIN,
            source: mockParent,
            data: {
              protocolVersion: '1.0',
              type: 'OS_INIT',
              appId: APP_ID,
              windowId: 'W-01',
              active: true,
              theme: 'dark',
              project: projectV2ToV1(bayside),
            },
          }),
        );
        window.dispatchEvent(
          new MessageEvent('message', {
            origin: DESKTOP_ORIGIN,
            source: mockParent,
            data: createOsInitMessage({
              appId: APP_ID,
              windowId: 'W-01',
              active: true,
              theme: 'dark',
              project: bayside,
            }),
          }),
        );
      });
      await act(async () => {
        vi.advanceTimersByTime(2_000);
      });
      expect(onInboundProject).toHaveBeenCalledTimes(2);
      expect(posted.filter((p) => p.msg.type === 'PROJECT_PATCH')).toHaveLength(0);
      onInboundProject.mockClear();

      // Editing projectName alone (unowned identity) changes no feasibility metric -> ZERO PROJECT_PATCH
      const renamedInputs: FeasibilityInputs = {
        ...alignedInputs,
        projectName: 'Local What-If Rename Only',
      };
      await act(async () => {
        root.render(
          createElement(Harness, { inputs: renamedInputs, osProject: bayside, editSeq: 1 }),
        );
      });
      await act(async () => {
        vi.advanceTimersByTime(500);
      });
      expect(posted.filter((p) => p.msg.type === 'PROJECT_PATCH')).toHaveLength(0);

      // Edit #1: user changes typed build rate to $5,450/m² -> feasibility-only patch with baseRevision: 1
      const editedInputs1: FeasibilityInputs = {
        ...renamedInputs,
        stages: [{ ...renamedInputs.stages[0], constructionRatePerSqmAud: 5450 }],
      };
      const editedResult1 = runCashflowModel(editedInputs1);
      expect(Math.round(editedResult1.costPerSqmGfaAud)).not.toBe(5450);

      await act(async () => {
        root.render(
          createElement(Harness, { inputs: editedInputs1, osProject: bayside, editSeq: 2 }),
        );
      });
      await act(async () => {
        vi.advanceTimersByTime(350);
      });

      const patches1 = posted.filter((p) => p.msg.type === 'PROJECT_PATCH');
      expect(patches1).toHaveLength(1);
      const patchMsg1 = patches1[0].msg;
      expect(patchMsg1.protocolVersion).toBe(CURRENT_PROTOCOL_VERSION);
      expect(patchMsg1.projectId).toBe(bayside.identity.id);
      expect(patchMsg1.baseRevision).toBe(1);
      expect(validateChildToHostMessage(patchMsg1, { senderId: APP_ID }).ok).toBe(true);

      const patchBody = patchMsg1.patch as Record<string, unknown>;
      expect(Object.keys(patchBody).toSorted()).toEqual(['feasibility', 'provenance']);
      const feas = patchBody.feasibility as Record<string, unknown>;
      // Live Bug 2: buildCostPerSqmAud MUST be the typed build rate (5450), NEVER all-in costPerSqmGfaAud
      expect(feas.buildCostPerSqmAud).toBe(5450);
      expect(feas.buildCostPerSqmAud).not.toBe(Math.round(editedResult1.costPerSqmGfaAud));
      expect('equityIrrPct' in feas).toBe(false);

      // Applies cleanly to golden Bayside without touching identity, site, or design
      const applied = applyProjectPatch(bayside, patchBody, APP_ID, {
        baseRevision: 1,
        nowIso: '2026-12-02T00:00:00.000Z',
      });
      expect(applied.ok).toBe(true);
      if (!applied.ok) return;
      expect(applied.revision).toBe(2);
      expect(applied.project.feasibility.buildCostPerSqmAud).toBe(5450);
      expect(applied.project.identity.name).toBe(bayside.identity.name);
      expect(applied.project.site).toEqual(bayside.site);
      expect(applied.project.design).toEqual(bayside.design);

      // Own-app OS_PROJECT_SYNC commit ack updates known revision ONLY — no rehydration, no notice, no echo
      await act(async () => {
        window.dispatchEvent(
          new MessageEvent('message', {
            origin: DESKTOP_ORIGIN,
            source: mockParent,
            data: createOsProjectSyncMessage({
              sourceAppId: APP_ID,
              project: applied.project,
              revision: 2,
            }),
          }),
        );
      });
      await act(async () => {
        vi.advanceTimersByTime(500);
      });
      expect(onInboundProject).not.toHaveBeenCalled();
      expect(onPatchRejected).not.toHaveBeenCalled();
      expect(posted.filter((p) => p.msg.type === 'PROJECT_PATCH')).toHaveLength(1);

      // Edit #2: typed build rate -> 5950 sends baseRevision: 2 (from commit ack, NOT optimistic advance)
      const editedInputs2: FeasibilityInputs = {
        ...editedInputs1,
        stages: [{ ...editedInputs1.stages[0], constructionRatePerSqmAud: 5950 }],
      };
      await act(async () => {
        root.render(
          createElement(Harness, { inputs: editedInputs2, osProject: applied.project, editSeq: 3 }),
        );
      });
      await act(async () => {
        vi.advanceTimersByTime(350);
      });
      const patches2 = posted.filter((p) => p.msg.type === 'PROJECT_PATCH');
      expect(patches2).toHaveLength(2);
      expect(patches2[1].msg.baseRevision).toBe(2);
      expect(
        (patches2[1].msg.patch as { feasibility: { buildCostPerSqmAud: number } }).feasibility
          .buildCostPerSqmAud,
      ).toBe(5950);

      // Simulate stale_revision -> retries strictly ONCE with revision: 4
      await act(async () => {
        window.dispatchEvent(
          new MessageEvent('message', {
            origin: DESKTOP_ORIGIN,
            source: mockParent,
            data: createOsPatchRejectedMessage({
              projectId: bayside.identity.id,
              revision: 4,
              reason: 'stale_revision',
              rejectedPaths: ['identity.revision'],
            }),
          }),
        );
      });
      const patchesAfterRetry = posted.filter((p) => p.msg.type === 'PROJECT_PATCH');
      expect(patchesAfterRetry).toHaveLength(3);
      expect(patchesAfterRetry[2].msg.baseRevision).toBe(4);
      expect(onPatchRejected).not.toHaveBeenCalled();

      // Second stale_revision in a row must NOT retry again; notifies user cleanly
      await act(async () => {
        window.dispatchEvent(
          new MessageEvent('message', {
            origin: DESKTOP_ORIGIN,
            source: mockParent,
            data: createOsPatchRejectedMessage({
              projectId: bayside.identity.id,
              revision: 5,
              reason: 'stale_revision',
              rejectedPaths: ['identity.revision'],
            }),
          }),
        );
      });
      expect(posted.filter((p) => p.msg.type === 'PROJECT_PATCH')).toHaveLength(3);
      expect(onPatchRejected).toHaveBeenCalledTimes(1);

      // unauthorised_section must NEVER retry and produces calm Australian English notice
      await act(async () => {
        window.dispatchEvent(
          new MessageEvent('message', {
            origin: DESKTOP_ORIGIN,
            source: mockParent,
            data: createOsPatchRejectedMessage({
              projectId: bayside.identity.id,
              revision: 5,
              reason: 'unauthorised_section',
              rejectedPaths: ['design'],
            }),
          }),
        );
      });
      expect(posted.filter((p) => p.msg.type === 'PROJECT_PATCH')).toHaveLength(3);
      expect(onPatchRejected).toHaveBeenCalledTimes(2);
      const notice = formatPatchRejectedNotice(onPatchRejected.mock.calls[1][0]);
      expect(notice).toMatch(/feasibility section/i);
      expect(notice.includes('!')).toBe(false);

      // OS_AUTH_SIGN_OUT invokes sign-out callback cleanly
      await act(async () => {
        window.dispatchEvent(
          new MessageEvent('message', {
            origin: DESKTOP_ORIGIN,
            source: mockParent,
            data: { protocolVersion: '2.0', type: 'OS_AUTH_SIGN_OUT', appId: APP_ID },
          }),
        );
      });
      expect(onAuthSignOut).toHaveBeenCalledTimes(1);

      // Sanity check baseline vars
      expect(baseResult.totalGfaSqm).toBeGreaterThan(0);
      expect(typeof baseRlv).toBe('number');
    } finally {
      await act(async () => {
        root.unmount();
      });
      hostEl.remove();
    }
  });

  it('Q1 Option B what-if lifecycle: pauses pushes when GFA, storeys, or state diverge (0 patches); Push anyway sends strictly 1 feasibility-only patch; reset restores sync and resumes normal pushing', async () => {
    vi.useFakeTimers();
    expect(FEASO_PUSH_FEASIBILITY_WHILE_DIVERGED).toBe(false);

    const posted: Array<{ msg: Record<string, unknown>; targetOrigin: string }> = [];
    const mockParent = {
      postMessage: (msg: Record<string, unknown>, targetOrigin: string) => {
        posted.push({ msg, targetOrigin });
      },
    } as unknown as Window;

    Object.defineProperty(window, 'parent', { configurable: true, value: mockParent });
    setReferrer(`${DESKTOP_ORIGIN}/computer`);

    const bayside = getGoldenBaysideProject();
    const preset = createVicApartmentsPreset();
    const syncedInputs: FeasibilityInputs = {
      ...preset,
      projectId: bayside.identity.id,
      projectName: bayside.identity.name,
      state: bayside.site.state,
      storeys: bayside.design.storeys ?? 6,
      stages: [
        {
          ...preset.stages[0],
          gfaSqm: bayside.design.gfaSqm ?? 4480,
          constructionRatePerSqmAud: bayside.feasibility.buildCostPerSqmAud ?? 4350,
        },
      ],
    };

    let pushAnywayFn: (() => boolean) | null = null;

    function OptionBHarness({
      inputs,
      osProject,
      editSeq,
    }: {
      inputs: FeasibilityInputs;
      osProject: ProjectV2 | null;
      editSeq: number;
    }) {
      const result = runCashflowModel(inputs);
      const rlvAud = solveResidualLandValue(inputs).rlvAud;
      const bridge = useOSBridge({
        inputs,
        result,
        rlvAud,
        osProject,
        userEditSeq: editSeq,
        onInboundProject: () => {},
        onBridgeModeChange: () => {},
      });
      pushAnywayFn = bridge.pushFeasibilityNow;
      return null;
    }

    const hostEl = document.createElement('div');
    document.body.appendChild(hostEl);
    const root = createRoot(hostEl);

    try {
      await act(async () => {
        root.render(
          createElement(OptionBHarness, { inputs: syncedInputs, osProject: bayside, editSeq: 0 }),
        );
      });
      await act(async () => {
        window.dispatchEvent(
          new MessageEvent('message', {
            origin: DESKTOP_ORIGIN,
            source: mockParent,
            data: createOsInitMessage({
              appId: APP_ID,
              windowId: 'W-01',
              active: true,
              theme: 'dark',
              project: bayside,
            }),
          }),
        );
      });
      await act(async () => {
        vi.advanceTimersByTime(500);
      });
      expect(posted.filter((p) => p.msg.type === 'PROJECT_PATCH')).toHaveLength(0);

      // Path 1: Diverge GFA, storeys, and state separately -> ZERO automatic patches in every case
      const divergedGfa: FeasibilityInputs = {
        ...syncedInputs,
        stages: [{ ...syncedInputs.stages[0], gfaSqm: 7500, constructionRatePerSqmAud: 6100 }],
      };
      expect(isFeasoDivergedFromOsProject(divergedGfa, bayside)).toBe(true);
      await act(async () => {
        root.render(
          createElement(OptionBHarness, { inputs: divergedGfa, osProject: bayside, editSeq: 1 }),
        );
      });
      await act(async () => {
        vi.advanceTimersByTime(600);
      });
      expect(posted.filter((p) => p.msg.type === 'PROJECT_PATCH')).toHaveLength(0);

      const divergedStoreys: FeasibilityInputs = {
        ...syncedInputs,
        storeys: 10,
        stages: [{ ...syncedInputs.stages[0], constructionRatePerSqmAud: 6150 }],
      };
      expect(isFeasoDivergedFromOsProject(divergedStoreys, bayside)).toBe(true);
      await act(async () => {
        root.render(
          createElement(OptionBHarness, { inputs: divergedStoreys, osProject: bayside, editSeq: 2 }),
        );
      });
      await act(async () => {
        vi.advanceTimersByTime(600);
      });
      expect(posted.filter((p) => p.msg.type === 'PROJECT_PATCH')).toHaveLength(0);

      const divergedState: FeasibilityInputs = {
        ...syncedInputs,
        state: 'NSW',
        stages: [{ ...syncedInputs.stages[0], constructionRatePerSqmAud: 6200 }],
      };
      expect(isFeasoDivergedFromOsProject(divergedState, bayside)).toBe(true);
      await act(async () => {
        root.render(
          createElement(OptionBHarness, { inputs: divergedState, osProject: bayside, editSeq: 3 }),
        );
      });
      await act(async () => {
        vi.advanceTimersByTime(600);
      });
      expect(posted.filter((p) => p.msg.type === 'PROJECT_PATCH')).toHaveLength(0);

      // Path 2: Explicit "Push anyway" click while diverged -> strictly ONE feasibility-only patch
      expect(pushAnywayFn).not.toBeNull();
      let firstPush = false;
      let duplicatePush = true;
      await act(async () => {
        firstPush = pushAnywayFn!();
        // Rapid duplicate click while in flight for the identical snapshot must be ignored
        duplicatePush = pushAnywayFn!();
      });
      expect(firstPush).toBe(true);
      expect(duplicatePush).toBe(false);

      const afterPushAnyway = posted.filter((p) => p.msg.type === 'PROJECT_PATCH');
      expect(afterPushAnyway).toHaveLength(1);
      const manualPatchMsg = afterPushAnyway[0].msg;
      expect(manualPatchMsg.protocolVersion).toBe(CURRENT_PROTOCOL_VERSION);
      expect(manualPatchMsg.baseRevision).toBe(1);
      expect(validateChildToHostMessage(manualPatchMsg, { senderId: APP_ID }).ok).toBe(true);
      const manualPatchBody = manualPatchMsg.patch as Record<string, unknown>;
      expect(Object.keys(manualPatchBody).toSorted()).toEqual(['feasibility', 'provenance']);
      expect(
        (manualPatchBody.feasibility as { buildCostPerSqmAud: number }).buildCostPerSqmAud,
      ).toBe(6200);

      const appliedManual = applyProjectPatch(bayside, manualPatchBody, APP_ID, {
        baseRevision: 1,
        nowIso: '2026-12-02T01:00:00.000Z',
      });
      expect(appliedManual.ok).toBe(true);
      if (!appliedManual.ok) return;
      expect(appliedManual.project.site.state).toBe('VIC');
      expect(appliedManual.project.design.storeys).toBe(6);
      expect(appliedManual.project.design.gfaSqm).toBe(4480);

      // Desktop acks revision 2
      await act(async () => {
        window.dispatchEvent(
          new MessageEvent('message', {
            origin: DESKTOP_ORIGIN,
            source: mockParent,
            data: createOsProjectSyncMessage({
              sourceAppId: APP_ID,
              project: appliedManual.project,
              revision: 2,
            }),
          }),
        );
      });

      // Further edit while still diverged remains paused (still 1 patch total)
      const stillDiverged: FeasibilityInputs = {
        ...divergedState,
        stages: [{ ...divergedState.stages[0], constructionRatePerSqmAud: 6300 }],
      };
      await act(async () => {
        root.render(
          createElement(OptionBHarness, {
            inputs: stillDiverged,
            osProject: appliedManual.project,
            editSeq: 4,
          }),
        );
      });
      await act(async () => {
        vi.advanceTimersByTime(600);
      });
      expect(posted.filter((p) => p.msg.type === 'PROJECT_PATCH')).toHaveLength(1);

      // Path 3: Reset back to project values -> back in sync, normal pushing resumes automatically
      const resetBackToProject: FeasibilityInputs = {
        ...stillDiverged,
        state: appliedManual.project.site.state,
        storeys: appliedManual.project.design.storeys ?? 6,
        stages: [
          {
            ...stillDiverged.stages[0],
            gfaSqm: appliedManual.project.design.gfaSqm ?? 4480,
          },
        ],
      };
      expect(isFeasoDivergedFromOsProject(resetBackToProject, appliedManual.project)).toBe(false);
      await act(async () => {
        root.render(
          createElement(OptionBHarness, {
            inputs: resetBackToProject,
            osProject: appliedManual.project,
            editSeq: 4,
          }),
        );
      });
      await act(async () => {
        vi.advanceTimersByTime(350);
      });

      // Normal pushing resumed immediately with baseRevision: 2 and feasibility-only keys
      const afterResetResume = posted.filter((p) => p.msg.type === 'PROJECT_PATCH');
      expect(afterResetResume).toHaveLength(2);
      expect(afterResetResume[1].msg.baseRevision).toBe(2);
      const resumedBody = afterResetResume[1].msg.patch as Record<string, unknown>;
      expect(Object.keys(resumedBody).toSorted()).toEqual(['feasibility', 'provenance']);
      expect(
        (resumedBody.feasibility as { buildCostPerSqmAud: number }).buildCostPerSqmAud,
      ).toBe(6300);

      // Subsequent edit after reset continues pushing automatically once desktop acks revision 3
      const appliedResumed = applyProjectPatch(appliedManual.project, resumedBody, APP_ID, {
        baseRevision: 2,
        nowIso: '2026-12-02T01:05:00.000Z',
      });
      expect(appliedResumed.ok).toBe(true);
      if (!appliedResumed.ok) return;
      await act(async () => {
        window.dispatchEvent(
          new MessageEvent('message', {
            origin: DESKTOP_ORIGIN,
            source: mockParent,
            data: createOsProjectSyncMessage({
              sourceAppId: APP_ID,
              project: appliedResumed.project,
              revision: 3,
            }),
          }),
        );
      });

      const nextInSyncEdit: FeasibilityInputs = {
        ...resetBackToProject,
        stages: [{ ...resetBackToProject.stages[0], constructionRatePerSqmAud: 6450 }],
      };
      await act(async () => {
        root.render(
          createElement(OptionBHarness, {
            inputs: nextInSyncEdit,
            osProject: appliedResumed.project,
            editSeq: 5,
          }),
        );
      });
      await act(async () => {
        vi.advanceTimersByTime(350);
      });
      const afterNextEdit = posted.filter((p) => p.msg.type === 'PROJECT_PATCH');
      expect(afterNextEdit).toHaveLength(3);
      expect(afterNextEdit[2].msg.baseRevision).toBe(3);
      expect(
        (afterNextEdit[2].msg.patch as { feasibility: { buildCostPerSqmAud: number } }).feasibility
          .buildCostPerSqmAud,
      ).toBe(6450);
    } finally {
      await act(async () => {
        root.unmount();
      });
      hostEl.remove();
    }
  });

  it('hydrates Schema v2 store without bumping userEditSeq, detects what-if divergence, resets cleanly, and stays silent standalone', async () => {
    const bayside = getGoldenBaysideProject();
    const woodlea = getGoldenWoodleaProject();
    const store = useFeasoStore.getState();
    const seqBefore = store.userEditSeq;

    store.applyEcosystemSync(bayside, 'lab-os', { isInit: true });
    const afterInit = useFeasoStore.getState();
    expect(afterInit.userEditSeq).toBe(seqBefore);
    expect(afterInit.inputs.projectName).toBe(bayside.identity.name);
    expect(afterInit.inputs.state).toBe('VIC');
    expect(afterInit.inputs.stages[0].gfaSqm).toBe(4480);
    expect(afterInit.inputs.stages[0].constructionRatePerSqmAud).toBe(4350);
    expect(getFeasoWhatIfDivergences(afterInit.inputs, afterInit.osProject)).toEqual([]);

    // User makes a local what-if edit to storeys and GFA -> detected as diverged
    afterInit.updateInputs((d) => {
      d.storeys = 9;
      d.stages[0].gfaSqm = 6200;
      return d;
    });
    const afterDiverge = useFeasoStore.getState();
    expect(afterDiverge.userEditSeq).toBe(seqBefore + 1);
    const diffs = getFeasoWhatIfDivergences(afterDiverge.inputs, afterDiverge.osProject);
    expect(diffs.some((d) => d.includes('storeys'))).toBe(true);
    expect(diffs.some((d) => d.includes('GFA'))).toBe(true);

    // Reset to project restores unowned fields without bumping userEditSeq
    afterDiverge.resetUnownedInputsToOsProject();
    const afterReset = useFeasoStore.getState();
    expect(afterReset.userEditSeq).toBe(seqBefore + 1);
    expect(afterReset.inputs.storeys).toBe(6);
    expect(afterReset.inputs.stages[0].gfaSqm).toBe(4480);
    expect(getFeasoWhatIfDivergences(afterReset.inputs, afterReset.osProject)).toEqual([]);

    // Unsupported protocol versions (3.0, 0.9, malformed) drop with exact error log
    const errors: string[] = [];
    const logger = { error: (line: string) => errors.push(line) };
    for (const bad of ['3.0', '0.9', 'v2.0-beta']) {
      const res = parseInboundHostMessage(
        { protocolVersion: bad, type: 'OS_THEME_SYNC', theme: 'light' },
        DESKTOP_ORIGIN,
        logger,
      );
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.reason).toBe('unsupported_protocol_version');
        expect(res.logLine).toContain('supported=2.x,1.x');
        expect(res.logLine).toContain('app=feasolab-au');
      }
    }
    expect(errors).toHaveLength(3);

    // 2.1 additive fields accepted
    const additiveRes = parseInboundHostMessage(
      {
        ...createOsInitMessage({
          appId: APP_ID,
          windowId: 'W-01',
          active: true,
          theme: 'light',
          project: woodlea,
        }),
        protocolVersion: '2.1',
        extraDesktopFlag: true,
      },
      DESKTOP_ORIGIN,
      logger,
    );
    expect(additiveRes.ok).toBe(true);

    // Standalone mode: window.parent === window -> embedded = false, zero errors
    Object.defineProperty(window, 'parent', { configurable: true, value: window });
    const modes: boolean[] = [];
    const inputs = createVicApartmentsPreset();
    const result = runCashflowModel(inputs);
    const rlvAud = solveResidualLandValue(inputs).rlvAud;
    function StandaloneHarness() {
      useOSBridge({
        inputs,
        result,
        rlvAud,
        userEditSeq: 1,
        onInboundProject: () => {},
        onBridgeModeChange: (embedded) => modes.push(embedded),
      });
      return null;
    }
    const el = document.createElement('div');
    document.body.appendChild(el);
    const root = createRoot(el);
    await act(async () => {
      root.render(createElement(StandaloneHarness));
    });
    expect(modes).toEqual([false]);
    await act(async () => {
      root.unmount();
    });
    el.remove();
  });

  it('DealDropView displays "Local what-if, not saved to the project" with Reset to project and Push anyway controls when diverged', async () => {
    const bayside = getGoldenBaysideProject();
    const store = useFeasoStore.getState();
    store.setEmbeddedInOS(true);
    store.applyEcosystemSync(bayside, 'lab-os', { isInit: true });
    useFeasoStore.getState().updateInputs((d) => {
      d.storeys = 9;
      d.stages[0].gfaSqm = 6200;
      return d;
    });

    const onPushFeasibilityAnyway = vi.fn(() => true);
    const onNotice = vi.fn();

    const hostEl = document.createElement('div');
    document.body.appendChild(hostEl);
    const root = createRoot(hostEl);

    try {
      await act(async () => {
        root.render(
          createElement(DealDropView, {
            onOpenCompanion: () => {},
            onPushFeasibilityAnyway,
            onOpenIntel: () => {},
            onNotice,
            onRequestAuth: () => {},
          }),
        );
      });

      expect(hostEl.textContent).toContain('Local what-if, not saved to the project');
      const buttons = Array.from(hostEl.querySelectorAll('button'));
      const pushBtn = buttons.find((b) => b.textContent?.trim() === 'Push anyway');
      const resetBtn = buttons.find((b) => b.textContent?.trim() === 'Reset to project');
      expect(pushBtn).toBeDefined();
      expect(resetBtn).toBeDefined();

      // Explicit click on Push anyway fires strictly once and disables against rapid double-click
      await act(async () => {
        pushBtn!.click();
        pushBtn!.click();
      });
      expect(onPushFeasibilityAnyway).toHaveBeenCalledTimes(1);
      expect(pushBtn!.disabled).toBe(true);

      // Clicking Reset to project restores Bayside values and clears the diverged banner
      await act(async () => {
        resetBtn!.click();
      });
      expect(hostEl.textContent).not.toContain('Local what-if, not saved to the project');
      expect(hostEl.textContent).toContain('Project mirror');
      expect(useFeasoStore.getState().inputs.storeys).toBe(6);
      expect(useFeasoStore.getState().inputs.stages[0].gfaSqm).toBe(4480);
    } finally {
      await act(async () => {
        root.unmount();
      });
      hostEl.remove();
      useFeasoStore.getState().setEmbeddedInOS(false);
    }
  });
});
