import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompanionAppId } from '../src/bridge/types';
import { isHostToChildMessage, useOSBridge } from '../src/bridge/useOSBridge';
import { createVicApartmentsPreset, runCashflowModel, solveResidualLandValue } from '../src/engine';
import { THEME_STORAGE_KEY, useFeasoStore } from '../src/store/useFeasoStore';

describe('Lab Computer OS Bridge — live theme sync and companion handoffs', () => {
  const originalParentDescriptor = Object.getOwnPropertyDescriptor(window, 'parent');
  const actEnv = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  let prevActEnv: boolean | undefined;

  beforeEach(() => {
    prevActEnv = actEnv.IS_REACT_ACT_ENVIRONMENT;
    actEnv.IS_REACT_ACT_ENVIRONMENT = true;
    window.localStorage.removeItem(THEME_STORAGE_KEY);
    document.documentElement.setAttribute('data-theme', 'dark');
    useFeasoStore.getState().setTheme('dark', true);
  });

  afterEach(() => {
    actEnv.IS_REACT_ACT_ENVIRONMENT = prevActEnv;
    if (originalParentDescriptor) {
      Object.defineProperty(window, 'parent', originalParentDescriptor);
    }
    vi.restoreAllMocks();
  });

  it('validates OS_THEME_SYNC messages in isHostToChildMessage', () => {
    expect(isHostToChildMessage({ type: 'OS_THEME_SYNC', theme: 'light' })).toBe(true);
    expect(isHostToChildMessage({ type: 'OS_THEME_SYNC', theme: 'dark' })).toBe(true);
    expect(isHostToChildMessage({ type: 'OS_THEME_SYNC', theme: 'sepia' })).toBe(false);
    expect(isHostToChildMessage({ type: 'OS_THEME_SYNC' })).toBe(false);
    expect(isHostToChildMessage({ type: 'OS_INIT', active: true, theme: 'light' })).toBe(true);
    expect(isHostToChildMessage({ type: 'UNKNOWN' })).toBe(false);
    expect(isHostToChildMessage(null)).toBe(false);
  });

  it('synchronizes Zustand state, data-theme attribute, and localStorage on OS_THEME_SYNC and posts companion handoffs', () => {
    const postMessage = vi.fn();
    Object.defineProperty(window, 'parent', {
      configurable: true,
      value: { postMessage },
    });

    const inputs = createVicApartmentsPreset();
    const result = runCashflowModel(inputs);
    const rlvAud = solveResidualLandValue(inputs).rlvAud;

    let openCompanion: ((target: CompanionAppId) => void) | null = null;
    const onInboundProject = vi.fn();
    const onBridgeModeChange = vi.fn();

    function BridgeHarness() {
      const { openCompanionApp } = useOSBridge({
        inputs,
        result,
        rlvAud,
        onInboundProject,
        onBridgeModeChange,
        onThemeChange: (nextTheme) => {
          useFeasoStore.getState().setTheme(nextTheme, true);
        },
      });
      openCompanion = openCompanionApp;
      return null;
    }

    const hostEl = document.createElement('div');
    document.body.appendChild(hostEl);
    const root = createRoot(hostEl);

    act(() => {
      root.render(createElement(BridgeHarness));
    });

    expect(onBridgeModeChange).toHaveBeenCalledWith(true);
    expect(postMessage).toHaveBeenCalledWith(
      { type: 'APP_READY', appId: 'feasolab-au', version: '1.0.0' },
      '*',
    );

    // Live theme switch: dark -> light via OS_THEME_SYNC
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: 'https://development-awareness-website.vercel.app',
          data: { type: 'OS_THEME_SYNC', theme: 'light' },
        }),
      );
    });

    expect(useFeasoStore.getState().theme).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');

    // Live theme switch: light -> dark via OS_THEME_SYNC
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: 'https://development-awareness-website.vercel.app',
          data: { type: 'OS_THEME_SYNC', theme: 'dark' },
        }),
      );
    });

    expect(useFeasoStore.getState().theme).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');

    // Companion handoffs including Academy.lab, Charter, and Mail
    const targets: CompanionAppId[] = [
      'property-ai-academy',
      'charter',
      'mail',
      'cutsheet-au',
      'homelab-au',
      'formgen-au',
      'enviro-sim-au',
    ];
    for (const target of targets) {
      postMessage.mockClear();
      act(() => {
        openCompanion?.(target);
      });
      expect(postMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'OPEN_APP',
          targetAppId: target,
          appId: target,
          sourceAppId: 'feasolab-au',
        }),
        'https://development-awareness-website.vercel.app',
      );
      expect(postMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'NOTIFY',
          level: 'info',
          title: `Handoff to ${target}`,
        }),
        'https://development-awareness-website.vercel.app',
      );
    }

    act(() => {
      root.unmount();
    });
    hostEl.remove();
  });
});
