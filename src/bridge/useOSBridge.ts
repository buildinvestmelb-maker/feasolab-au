import { useCallback, useEffect, useRef } from 'react';
import type { CashflowResult, FeasibilityInputs } from '../engine/types';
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
}

export function useOSBridge({
  inputs,
  result,
  rlvAud,
  onInboundProject,
  onBridgeModeChange,
  onThemeChange,
}: UseFeasoBridgeParams) {
  const hostOriginRef = useRef<string>('*');
  const lastPatchHashRef = useRef<string>('');

  const postToParent = useCallback((message: ChildToHostMessage) => {
    if (typeof window === 'undefined' || !window.parent || window.parent === window) return;
    try {
      window.parent.postMessage(message, hostOriginRef.current || '*');
    } catch {
      try {
        window.parent.postMessage(message, '*');
      } catch {
        // Standalone no-op
      }
    }
  }, []);

  useEffect(() => {
    const embedded = typeof window !== 'undefined' && window.parent !== window;
    onBridgeModeChange(embedded);

    const onPointerDown = () => {
      postToParent({ type: 'APP_FOCUS', appId: APP_ID });
    };

    const onMessage = (event: MessageEvent) => {
      if (!isHostToChildMessage(event.data)) return;
      if (event.origin && event.origin !== 'null') {
        hostOriginRef.current = event.origin;
      }
      const msg = event.data;
      if (msg.type === 'OS_INIT') {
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
      }
    };

    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('message', onMessage);
    postToParent({ type: 'APP_READY', appId: APP_ID, version: '1.0.0' });

    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('message', onMessage);
    };
  }, [onBridgeModeChange, onInboundProject, onThemeChange, postToParent]);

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

  return { openCompanionApp };
}
