import { useCallback, useEffect, useRef } from 'react';
import {
  createAppActivityMessage,
  createAppFocusMessage,
  createAppReadyMessage,
  createNotifyMessage,
  createOpenAppMessage,
  createRequestAuthMessage,
} from '@development-awareness/lab-contract';
import {
  exchangeAuthHandoffCode,
  type FeasoUserSession,
} from '../data/cloudDealStore';
import type { CashflowResult, FeasibilityInputs } from '../engine/types';
import {
  setActivityBridgeOrigin,
  type ActivityMeta,
  type FeasoActivityEvent,
} from '../utils/activity';
import {
  APP_FOCUS_THROTTLE_MS,
  createWindowRateLimiter,
  isAllowedHostOrigin,
  logBridgeDrop,
  resolveInitialHostOrigin,
  setVerifiedHostOrigin,
  validateInboundHostMessage,
} from './originGuard';
import {
  APP_ID,
  APP_VERSION,
  FEASO_PUSH_FEASIBILITY_WHILE_DIVERGED,
  buildFeasoPatchMessage,
  buildFeasoSectionValues,
  formatPatchRejectedNotice,
  isFeasoDivergedFromOsProject,
  parseInboundHostMessage,
} from './protocol';
import type {
  CompanionAppId,
  FeasoOutboundMessage,
  OsPatchRejectedMessageV2,
  ProjectV2,
} from './types';

export {
  FEASO_PUSH_FEASIBILITY_WHILE_DIVERGED,
  formatPatchRejectedNotice,
};

export function isHostToChildMessage(data: unknown): boolean {
  return parseInboundHostMessage(data, 'validation', { error: () => {}, warn: () => {} }).ok;
}

export interface UseFeasoBridgeParams {
  inputs: FeasibilityInputs;
  result: CashflowResult;
  rlvAud: number;
  osProject?: ProjectV2 | null;
  userEditSeq?: number;
  pushWhileDiverged?: boolean;
  onInboundProject: (
    project: ProjectV2,
    sourceAppId?: string,
    opts?: { isInit?: boolean },
  ) => void;
  onBridgeModeChange: (embedded: boolean) => void;
  onThemeChange?: (theme: 'dark' | 'light') => void;
  onAuthSession?: (session: FeasoUserSession) => void;
  onAuthError?: (message: string) => void;
  onAuthSignOut?: () => void;
  onPatchRejected?: (rejection: OsPatchRejectedMessageV2) => void;
}

interface PendingFeasoPatchSnapshot {
  projectId: string;
  feasibilityHash: string;
  inputs: FeasibilityInputs;
  result: CashflowResult;
  rlvAud: number;
}

export function useOSBridge({
  inputs,
  result,
  rlvAud,
  osProject = null,
  userEditSeq = 0,
  pushWhileDiverged = FEASO_PUSH_FEASIBILITY_WHILE_DIVERGED,
  onInboundProject,
  onBridgeModeChange,
  onThemeChange,
  onAuthSession,
  onAuthError,
  onAuthSignOut,
  onPatchRejected,
}: UseFeasoBridgeParams) {
  const hostOriginRef = useRef<string | null>(null);
  const readySentRef = useRef<boolean>(false);
  const lastFocusSentAtRef = useRef<number>(0);

  // Authoritative revision tracking: never optimistically advance revision on send.
  const osProjectIdRef = useRef<string | null>(null);
  const osRevisionRef = useRef<number | null>(null);
  const lastSentEditSeqRef = useRef<number>(0);
  const lastFeasibilityHashRef = useRef<string>('');
  const pendingPatchRef = useRef<PendingFeasoPatchSnapshot | null>(null);
  const staleRetryCountRef = useRef<number>(0);

  const feasibilitySnapshot = buildFeasoSectionValues(inputs, result, rlvAud);
  const feasibilityHash = JSON.stringify(feasibilitySnapshot);
  const latestFeasibilityHashRef = useRef<string>(feasibilityHash);
  latestFeasibilityHashRef.current = feasibilityHash;
  const latestUserEditSeqRef = useRef<number>(userEditSeq);
  latestUserEditSeqRef.current = userEditSeq;

  const onInboundProjectRef = useRef(onInboundProject);
  onInboundProjectRef.current = onInboundProject;
  const onBridgeModeChangeRef = useRef(onBridgeModeChange);
  onBridgeModeChangeRef.current = onBridgeModeChange;
  const onThemeChangeRef = useRef(onThemeChange);
  onThemeChangeRef.current = onThemeChange;
  const onAuthSessionRef = useRef(onAuthSession);
  onAuthSessionRef.current = onAuthSession;
  const onAuthErrorRef = useRef(onAuthError);
  onAuthErrorRef.current = onAuthError;
  const onAuthSignOutRef = useRef(onAuthSignOut);
  onAuthSignOutRef.current = onAuthSignOut;
  const onPatchRejectedRef = useRef(onPatchRejected);
  onPatchRejectedRef.current = onPatchRejected;

  const postToParent = useCallback((message: FeasoOutboundMessage): boolean => {
    if (typeof window === 'undefined' || !window.parent || window.parent === window) {
      return false;
    }
    const targetOrigin = hostOriginRef.current;
    if (!targetOrigin || !isAllowedHostOrigin(targetOrigin)) {
      return false;
    }
    try {
      window.parent.postMessage(message, targetOrigin);
      return true;
    } catch {
      return false;
    }
  }, []);

  useEffect(() => {
    const embedded = typeof window !== 'undefined' && window.parent !== window;
    onBridgeModeChangeRef.current(embedded);
    if (!embedded) return;

    const initialOrigin = resolveInitialHostOrigin();
    if (initialOrigin) {
      hostOriginRef.current = initialOrigin;
      setVerifiedHostOrigin(initialOrigin);
      setActivityBridgeOrigin(initialOrigin);
    } else {
      hostOriginRef.current = null;
    }
    readySentRef.current = false;

    const rateLimiter = createWindowRateLimiter();
    let cancelled = false;

    const onPointerDown = () => {
      const now = Date.now();
      if (now - lastFocusSentAtRef.current < APP_FOCUS_THROTTLE_MS) return;
      lastFocusSentAtRef.current = now;
      postToParent(createAppFocusMessage({ appId: APP_ID }));
    };

    const onMessage = (event: MessageEvent) => {
      const verdict = validateInboundHostMessage({ event, rateLimiter });
      if (!verdict.ok) {
        if (!verdict.silent) {
          logBridgeDrop(verdict.reason, verdict.detail);
        }
        return;
      }

      const parsed = parseInboundHostMessage(verdict.data, verdict.origin);
      if (!parsed.ok) {
        if (parsed.reason !== 'unsupported_protocol_version') {
          logBridgeDrop(parsed.reason, { origin: verdict.origin });
        }
        return;
      }

      hostOriginRef.current = verdict.origin;
      setVerifiedHostOrigin(verdict.origin);
      setActivityBridgeOrigin(verdict.origin);

      const msg = parsed.message;
      if (msg.type === 'OS_INIT') {
        if (!readySentRef.current) {
          readySentRef.current = postToParent(
            createAppReadyMessage({ appId: APP_ID, appVersion: APP_VERSION }),
          );
        }
        if (msg.theme) {
          onThemeChangeRef.current?.(msg.theme);
        }
        if (msg.project) {
          osProjectIdRef.current = msg.project.identity.id;
          osRevisionRef.current = msg.project.identity.revision;
          pendingPatchRef.current = null;
          staleRetryCountRef.current = 0;
          lastSentEditSeqRef.current = latestUserEditSeqRef.current;
          lastFeasibilityHashRef.current = latestFeasibilityHashRef.current;
          onInboundProjectRef.current(msg.project, 'lab-os', { isInit: true });
        }
      } else if (msg.type === 'OS_THEME_SYNC') {
        onThemeChangeRef.current?.(msg.theme);
      } else if (msg.type === 'OS_PROJECT_SYNC') {
        if (msg.sourceAppId === APP_ID || msg.sourceAppId === 'feaso-os') {
          // Commit ack from desktop for our own patch: update known revision only.
          // No rehydration of local inputs, no notice, and no outbound patch.
          const ackRev = msg.revision ?? msg.project?.identity.revision ?? null;
          if (ackRev !== null) {
            osRevisionRef.current = ackRev;
          }
          if (msg.project) {
            osProjectIdRef.current = msg.project.identity.id;
          }
          pendingPatchRef.current = null;
          staleRetryCountRef.current = 0;
          return;
        }
        if (msg.project) {
          const switchedProject = osProjectIdRef.current !== msg.project.identity.id;
          osProjectIdRef.current = msg.project.identity.id;
          osRevisionRef.current = msg.revision ?? msg.project.identity.revision;
          if (switchedProject) {
            pendingPatchRef.current = null;
            staleRetryCountRef.current = 0;
            lastSentEditSeqRef.current = latestUserEditSeqRef.current;
          }
          lastFeasibilityHashRef.current = latestFeasibilityHashRef.current;
          onInboundProjectRef.current(msg.project, msg.sourceAppId ?? 'lab-os', { isInit: false });
        } else if (msg.revision !== null) {
          osRevisionRef.current = msg.revision;
        }
      } else if (msg.type === 'OS_AUTH_HANDOFF') {
        void exchangeAuthHandoffCode(msg.handoffCode)
          .then((activatedSession) => {
            if (!cancelled) {
              onAuthSessionRef.current?.(activatedSession);
            }
          })
          .catch((err: unknown) => {
            if (!cancelled) {
              onAuthErrorRef.current?.(
                err instanceof Error
                  ? err.message
                  : 'Could not complete Lab Account sign-in. Your local workspace remains active.',
              );
            }
          });
      } else if (msg.type === 'OS_AUTH_SIGN_OUT') {
        onAuthSignOutRef.current?.();
      } else if (msg.type === 'OS_PATCH_REJECTED') {
        const rej = msg.message;
        osRevisionRef.current = rej.revision;
        const pending = pendingPatchRef.current;

        if (rej.reason === 'stale_revision' && pending && staleRetryCountRef.current < 1) {
          staleRetryCountRef.current = 1;
          const retryMsg = buildFeasoPatchMessage({
            projectId: pending.projectId,
            inputs: pending.inputs,
            result: pending.result,
            rlvAud: pending.rlvAud,
            baseRevision: rej.revision,
          });
          if (retryMsg && postToParent(retryMsg)) {
            return;
          }
        }

        pendingPatchRef.current = null;
        staleRetryCountRef.current = 0;
        onPatchRejectedRef.current?.(rej);
      }
    };

    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('message', onMessage);
    if (hostOriginRef.current) {
      readySentRef.current = postToParent(
        createAppReadyMessage({ appId: APP_ID, appVersion: APP_VERSION }),
      );
    }

    return () => {
      cancelled = true;
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('message', onMessage);
    };
  }, [postToParent]);

  // Keep baseline feasibility hash aligned with non-user states (mount / OS_INIT / OS_PROJECT_SYNC)
  // so edits to unowned fields like projectName alone emit ZERO PROJECT_PATCH.
  useEffect(() => {
    if (userEditSeq <= 0 || userEditSeq === lastSentEditSeqRef.current) {
      lastFeasibilityHashRef.current = feasibilityHash;
      return;
    }

    if (feasibilityHash === lastFeasibilityHashRef.current) {
      lastSentEditSeqRef.current = userEditSeq;
      return;
    }

    if (!pushWhileDiverged && isFeasoDivergedFromOsProject(inputs, osProject)) {
      return;
    }

    const timer = window.setTimeout(() => {
      const projectId = osProjectIdRef.current;
      if (!projectId) return;

      const patchMsg = buildFeasoPatchMessage({
        projectId,
        inputs,
        result,
        rlvAud,
        ...(osRevisionRef.current !== null ? { baseRevision: osRevisionRef.current } : {}),
      });
      if (!patchMsg) return;

      lastSentEditSeqRef.current = userEditSeq;
      lastFeasibilityHashRef.current = feasibilityHash;
      pendingPatchRef.current = { projectId, feasibilityHash, inputs, result, rlvAud };
      staleRetryCountRef.current = 0;
      postToParent(patchMsg);
    }, 280);

    return () => window.clearTimeout(timer);
  }, [
    feasibilityHash,
    inputs,
    osProject,
    postToParent,
    pushWhileDiverged,
    result,
    rlvAud,
    userEditSeq,
  ]);

  // Explicit one-shot push for the "Push anyway" button when local GFA/storeys/state diverge.
  // Always emits strictly a feasibility-only Schema v2 patch (never design, site, or identity).
  const pushFeasibilityNow = useCallback((): boolean => {
    const projectId = osProjectIdRef.current;
    if (!projectId) return false;
    if (
      pendingPatchRef.current &&
      pendingPatchRef.current.projectId === projectId &&
      pendingPatchRef.current.feasibilityHash === feasibilityHash
    ) {
      return false;
    }

    const patchMsg = buildFeasoPatchMessage({
      projectId,
      inputs,
      result,
      rlvAud,
      ...(osRevisionRef.current !== null ? { baseRevision: osRevisionRef.current } : {}),
    });
    if (!patchMsg) return false;

    lastSentEditSeqRef.current = userEditSeq;
    lastFeasibilityHashRef.current = feasibilityHash;
    pendingPatchRef.current = { projectId, feasibilityHash, inputs, result, rlvAud };
    staleRetryCountRef.current = 0;
    return postToParent(patchMsg);
  }, [feasibilityHash, inputs, postToParent, result, rlvAud, userEditSeq]);

  const openCompanionApp = useCallback(
    (targetAppId: CompanionAppId) => {
      postToParent(
        createOpenAppMessage({
          targetAppId,
          sourceAppId: APP_ID,
          context: {
            fromApp: APP_ID,
            state: inputs.state,
            rlvAud: Math.round(rlvAud),
            devMarginPct: Number(result.devMarginPct.toFixed(1)),
          },
        }),
      );
      postToParent(
        createNotifyMessage({
          level: 'info',
          title: `Handoff to ${targetAppId}`,
          message: `Opened ${targetAppId} for ${inputs.projectName} (${result.devMarginPct.toFixed(1)}% margin, RLV $${Math.round(rlvAud).toLocaleString('en-AU')}).`,
        }),
      );
    },
    [inputs.projectName, inputs.state, postToParent, result.devMarginPct, rlvAud],
  );

  const requestAuth = useCallback(
    (reason?: string) => {
      const cleaned = typeof reason === 'string' ? reason.trim().slice(0, 120) : '';
      postToParent(
        createRequestAuthMessage({
          appId: APP_ID,
          ...(cleaned ? { reason: cleaned } : {}),
        }),
      );
    },
    [postToParent],
  );

  const postActivity = useCallback(
    (event: FeasoActivityEvent, target?: string, meta?: ActivityMeta) => {
      postToParent(
        createAppActivityMessage({
          appId: APP_ID,
          event,
          ...(target && target.trim() ? { target: target.trim().slice(0, 80) } : {}),
          ...(meta && Object.keys(meta).length > 0 ? { meta } : {}),
        }),
      );
    },
    [postToParent],
  );

  return { openCompanionApp, requestAuth, postActivity, pushFeasibilityNow };
}
