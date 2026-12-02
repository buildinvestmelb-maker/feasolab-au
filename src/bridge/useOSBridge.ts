import { useCallback, useEffect, useRef } from 'react';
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
import type {
  ChildToHostMessage,
  CompanionAppId,
  HostToChildMessage,
  SiteProject,
} from './types';

const APP_ID = 'feasolab-au' as const;

export function isHostToChildMessage(data: unknown): data is HostToChildMessage {
  if (!data || typeof data !== 'object') return false;
  const msg = data as Record<string, unknown>;
  if (msg.type === 'OS_THEME_SYNC') {
    return msg.theme === 'dark' || msg.theme === 'light';
  }
  if (msg.type === 'OS_AUTH_HANDOFF') {
    const code = typeof msg.handoffCode === 'string' ? msg.handoffCode.trim() : '';
    return code.length >= 32 && code.length <= 128 && !/\s/.test(code);
  }
  return (
    msg.type === 'OS_INIT' ||
    msg.type === 'OS_PROJECT_SYNC' ||
    msg.type === 'OS_RENDER_STATE' ||
    msg.type === 'OS_PAYLOAD'
  );
}

export interface UseFeasoBridgeParams {
  inputs: FeasibilityInputs;
  result: CashflowResult;
  rlvAud: number;
  onInboundProject: (project: SiteProject, sourceAppId?: string) => void;
  onBridgeModeChange: (embedded: boolean) => void;
  onThemeChange?: (theme: 'dark' | 'light') => void;
  onAuthSession?: (session: FeasoUserSession) => void;
  onAuthError?: (message: string) => void;
}

export function useOSBridge({
  inputs,
  result,
  rlvAud,
  onInboundProject,
  onBridgeModeChange,
  onThemeChange,
  onAuthSession,
  onAuthError,
}: UseFeasoBridgeParams) {
  const hostOriginRef = useRef<string | null>(null);
  const readySentRef = useRef<boolean>(false);
  const lastFocusSentAtRef = useRef<number>(0);
  const lastPatchHashRef = useRef<string>('');

  const postToParent = useCallback((message: ChildToHostMessage): boolean => {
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
    onBridgeModeChange(embedded);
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
      postToParent({ type: 'APP_FOCUS', appId: APP_ID });
    };

    const onMessage = (event: MessageEvent) => {
      const verdict = validateInboundHostMessage({ event, rateLimiter });
      if (!verdict.ok) {
        if (!verdict.silent) {
          logBridgeDrop(verdict.reason, verdict.detail);
        }
        return;
      }
      if (!isHostToChildMessage(verdict.data)) {
        logBridgeDrop('invalid_message_type', { origin: verdict.origin });
        return;
      }

      hostOriginRef.current = verdict.origin;
      setVerifiedHostOrigin(verdict.origin);
      setActivityBridgeOrigin(verdict.origin);

      const msg = verdict.data;
      if (msg.type === 'OS_INIT') {
        if (!readySentRef.current) {
          readySentRef.current = postToParent({ type: 'APP_READY', appId: APP_ID, version: '1.0.0' });
        }
        if (msg.theme === 'dark' || msg.theme === 'light') {
          onThemeChange?.(msg.theme);
        }
        if (msg.project) {
          onInboundProject(msg.project, 'devaware-os');
        }
      } else if (msg.type === 'OS_THEME_SYNC') {
        if (msg.theme === 'dark' || msg.theme === 'light') {
          onThemeChange?.(msg.theme);
        }
      } else if (msg.type === 'OS_PROJECT_SYNC') {
        if (msg.sourceAppId !== APP_ID && msg.sourceAppId !== 'feaso-os' && msg.project) {
          onInboundProject(msg.project, msg.sourceAppId);
        }
      } else if (msg.type === 'OS_AUTH_HANDOFF') {
        void exchangeAuthHandoffCode(msg.handoffCode)
          .then((activatedSession) => {
            if (!cancelled) {
              onAuthSession?.(activatedSession);
            }
          })
          .catch((err: unknown) => {
            if (!cancelled) {
              onAuthError?.(
                err instanceof Error
                  ? err.message
                  : 'Could not complete Lab Account sign-in. Your local workspace remains active.',
              );
            }
          });
      }
    };

    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('message', onMessage);
    if (hostOriginRef.current) {
      readySentRef.current = postToParent({ type: 'APP_READY', appId: APP_ID, version: '1.0.0' });
    }

    return () => {
      cancelled = true;
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('message', onMessage);
    };
  }, [onAuthError, onAuthSession, onBridgeModeChange, onInboundProject, onThemeChange, postToParent]);

  // Debounced outbound PROJECT_PATCH pushing live feasibility truth back to devaware-os
  useEffect(() => {
    const patch = {
      name: inputs.projectName,
      location: {
        address: inputs.address,
        lga: inputs.lga,
        state: inputs.state,
      },
      geometry: {
        parcelId: inputs.parcelId,
        grossAreaSqm: inputs.grossAreaSqm,
        netDevelopableAreaSqm: inputs.netDevelopableAreaSqm,
      },
      massing: {
        dwellingYield: result.totalLotsOrUnits,
        grossFloorAreaSqm: result.totalGfaSqm,
        netSaleableAreaSqm: result.totalNsaSqm,
        storeys: inputs.storeys,
        carBays: result.totalCarBays,
      },
      feasibility: {
        grossRealisationAud: Math.round(result.grossRealisationAud),
        totalDevelopmentCostAud: Math.round(result.totalDevelopmentCostAud),
        constructionCostPerSqmAud: Math.round(result.costPerSqmGfaAud),
        residualLandValueAud: Math.round(rlvAud),
        devMarginPct: Number(result.devMarginPct.toFixed(2)),
        equityIrrPct: result.equityIrrPct !== null ? Number(result.equityIrrPct.toFixed(2)) : null,
      },
    };

    const hash = JSON.stringify(patch);
    if (hash === lastPatchHashRef.current) return;

    const timer = window.setTimeout(() => {
      lastPatchHashRef.current = hash;
      postToParent({ type: 'PROJECT_PATCH', patch, sourceAppId: APP_ID });
    }, 280);

    return () => window.clearTimeout(timer);
  }, [inputs, postToParent, result, rlvAud]);

  const openCompanionApp = useCallback(
    (targetAppId: CompanionAppId) => {
      postToParent({
        type: 'OPEN_APP',
        targetAppId,
        appId: targetAppId,
        sourceAppId: APP_ID,
        payload: {
          fromApp: APP_ID,
          state: inputs.state,
          rlvAud: Math.round(rlvAud),
          devMarginPct: Number(result.devMarginPct.toFixed(1)),
        },
      });
      postToParent({
        type: 'NOTIFY',
        level: 'info',
        title: `Handoff to ${targetAppId}`,
        message: `Synced ${inputs.projectName} (${result.devMarginPct.toFixed(1)}% margin, RLV $${Math.round(rlvAud).toLocaleString('en-AU')}).`,
      });
    },
    [inputs.projectName, inputs.state, postToParent, result.devMarginPct, rlvAud],
  );

  const requestAuth = useCallback(
    (reason?: string) => {
      postToParent({
        type: 'REQUEST_AUTH',
        appId: APP_ID,
        ...(reason ? { reason } : {}),
      });
    },
    [postToParent],
  );

  const postActivity = useCallback(
    (event: FeasoActivityEvent, target?: string, meta?: ActivityMeta) => {
      postToParent({
        type: 'APP_ACTIVITY',
        appId: APP_ID,
        event,
        ...(target ? { target } : {}),
        ...(meta ? { meta } : {}),
      });
    },
    [postToParent],
  );

  return { openCompanionApp, requestAuth, postActivity };
}
