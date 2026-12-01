import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompanionAppId } from '../src/bridge/types';
import { isHostToChildMessage, useOSBridge } from '../src/bridge/useOSBridge';
import {
  __resetTestMemoryVault,
  loadActiveSession,
  signOutUser,
  type FeasoUserSession,
} from '../src/data/cloudDealStore';
import { createVicApartmentsPreset, runCashflowModel, solveResidualLandValue } from '../src/engine';
import { THEME_STORAGE_KEY, useFeasoStore } from '../src/store/useFeasoStore';
import {
  __resetActivityForTests,
  ACTIVITY_ENDPOINT,
  emitActivity,
  extractSafeFileExtension,
} from '../src/utils/activity';

describe('Lab Computer OS Bridge — live theme sync, SSO handoff, activity, and companion handoffs', () => {
  const originalParentDescriptor = Object.getOwnPropertyDescriptor(window, 'parent');
  const originalSendBeaconDescriptor = Object.getOwnPropertyDescriptor(navigator, 'sendBeacon');
  const actEnv = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  let prevActEnv: boolean | undefined;

  beforeEach(() => {
    prevActEnv = actEnv.IS_REACT_ACT_ENVIRONMENT;
    actEnv.IS_REACT_ACT_ENVIRONMENT = true;
    __resetTestMemoryVault();
    __resetActivityForTests();
    signOutUser();
    window.sessionStorage.clear();
    window.localStorage.removeItem(THEME_STORAGE_KEY);
    document.documentElement.setAttribute('data-theme', 'dark');
    useFeasoStore.getState().setTheme('dark', true);
  });

  afterEach(() => {
    actEnv.IS_REACT_ACT_ENVIRONMENT = prevActEnv;
    if (originalParentDescriptor) {
      Object.defineProperty(window, 'parent', originalParentDescriptor);
    }
    if (originalSendBeaconDescriptor) {
      Object.defineProperty(navigator, 'sendBeacon', originalSendBeaconDescriptor);
    } else {
      Reflect.deleteProperty(navigator as unknown as Record<string, unknown>, 'sendBeacon');
    }
    vi.restoreAllMocks();
  });

  it('validates OS_THEME_SYNC and OS_AUTH_HANDOFF messages in isHostToChildMessage', () => {
    expect(isHostToChildMessage({ type: 'OS_THEME_SYNC', theme: 'light' })).toBe(true);
    expect(isHostToChildMessage({ type: 'OS_THEME_SYNC', theme: 'dark' })).toBe(true);
    expect(isHostToChildMessage({ type: 'OS_THEME_SYNC', theme: 'sepia' })).toBe(false);
    expect(isHostToChildMessage({ type: 'OS_THEME_SYNC' })).toBe(false);
    expect(
      isHostToChildMessage({ type: 'OS_AUTH_HANDOFF', handoffCode: 'a'.repeat(48) }),
    ).toBe(true);
    expect(isHostToChildMessage({ type: 'OS_AUTH_HANDOFF', handoffCode: 'short' })).toBe(false);
    expect(
      isHostToChildMessage({ type: 'OS_AUTH_HANDOFF', handoffCode: `${'a'.repeat(20)} ${'b'.repeat(20)}` }),
    ).toBe(false);
    expect(isHostToChildMessage({ type: 'OS_INIT', active: true, theme: 'light' })).toBe(true);
    expect(isHostToChildMessage({ type: 'UNKNOWN' })).toBe(false);
    expect(isHostToChildMessage(null)).toBe(false);
  });

  it('synchronizes theme, companion handoffs, REQUEST_AUTH, and OS_AUTH_HANDOFF SSO session seamlessly', async () => {
    const postMessage = vi.fn();
    Object.defineProperty(window, 'parent', {
      configurable: true,
      value: { postMessage },
    });

    const inputs = createVicApartmentsPreset();
    const result = runCashflowModel(inputs);
    const rlvAud = solveResidualLandValue(inputs).rlvAud;

    let openCompanion: ((target: CompanionAppId) => void) | null = null;
    let triggerRequestAuth: ((reason?: string) => void) | null = null;
    const onInboundProject = vi.fn();
    const onBridgeModeChange = vi.fn();
    const onAuthSession = vi.fn<(s: FeasoUserSession) => void>();

    function BridgeHarness() {
      const { openCompanionApp, requestAuth } = useOSBridge({
        inputs,
        result,
        rlvAud,
        onInboundProject,
        onBridgeModeChange,
        onThemeChange: (nextTheme) => {
          useFeasoStore.getState().setTheme(nextTheme, true);
        },
        onAuthSession,
      });
      openCompanion = openCompanionApp;
      triggerRequestAuth = requestAuth;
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

    // Outgoing REQUEST_AUTH to Lab OS host
    postMessage.mockClear();
    act(() => {
      triggerRequestAuth?.('Sign in with your free Lab Account to use AI extraction and Deal Desk.');
    });
    expect(postMessage).toHaveBeenCalledWith(
      {
        type: 'REQUEST_AUTH',
        appId: 'feasolab-au',
        reason: 'Sign in with your free Lab Account to use AI extraction and Deal Desk.',
      },
      'https://development-awareness-website.vercel.app',
    );

    // Embedded emitActivity relays APP_ACTIVITY and strips PII keys
    postMessage.mockClear();
    emitActivity('deal_saved', 'cloud', {
      storage: 'cloud',
      state: 'VIC',
      email: 'must-not-leak@example.com',
      dealName: 'Confidential Tower',
    });
    expect(postMessage).toHaveBeenCalledWith(
      {
        type: 'APP_ACTIVITY',
        appId: 'feasolab-au',
        event: 'deal_saved',
        target: 'cloud',
        meta: { storage: 'cloud', state: 'VIC' },
      },
      'https://development-awareness-website.vercel.app',
    );

    // Incoming OS_AUTH_HANDOFF consumes code via /api/auth-exchange strictly once and activates Cloud Vault
    const handoffCode = 'sso_handoff_token_0123456789abcdef0123456789abcd';
    const exchangeFetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          access_token: 'sso-access-token',
          refresh_token: 'sso-refresh-token',
          user: { id: 'usr-sso-1', email: 'builder@da-lab.au', display_name: 'Lab Builder' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    await act(async () => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: 'https://development-awareness-website.vercel.app',
          data: { type: 'OS_AUTH_HANDOFF', handoffCode },
        }),
      );
      // Rapid duplicate message with same code must not double-exchange
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: 'https://development-awareness-website.vercel.app',
          data: { type: 'OS_AUTH_HANDOFF', handoffCode },
        }),
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(exchangeFetch).toHaveBeenCalledTimes(1);
    expect(exchangeFetch).toHaveBeenCalledWith(
      '/api/auth-exchange',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ handoffCode }),
      }),
    );
    expect(onAuthSession).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'usr-sso-1',
        email: 'builder@da-lab.au',
        provider: 'supabase',
        accessToken: 'sso-access-token',
        refreshToken: 'sso-refresh-token',
        isGuest: false,
      }),
    );
    expect(loadActiveSession()?.accessToken).toBe('sso-access-token');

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

  it('sends standalone zero-PII activity via navigator.sendBeacon with anonymous sessionStorage UUID', () => {
    Object.defineProperty(window, 'parent', {
      configurable: true,
      value: window,
    });
    const beaconMock = vi.fn().mockReturnValue(true);
    Object.defineProperty(navigator, 'sendBeacon', {
      configurable: true,
      value: beaconMock,
    });

    const ext = extractSafeFileExtension('Confidential_Client_IM_2026.PDF');
    expect(ext).toBe('pdf');

    emitActivity('document_ingested', ext, {
      ext,
      fileName: 'Confidential_Client_IM_2026.PDF',
      email: 'hidden@company.com.au',
    });

    expect(beaconMock).toHaveBeenCalledTimes(1);
    const [url, rawBody] = beaconMock.mock.calls[0] as [string, string];
    expect(url).toBe(ACTIVITY_ENDPOINT);
    const parsed = JSON.parse(rawBody) as Record<string, unknown>;
    expect(parsed.source).toBe('feaso');
    expect(parsed.event).toBe('document_ingested');
    expect(parsed.target).toBe('pdf');
    expect(typeof parsed.sessionId).toBe('string');
    expect((parsed.sessionId as string).length).toBeGreaterThanOrEqual(32);
    expect(parsed.meta).toEqual({ ext: 'pdf' });
    expect(rawBody).not.toContain('Confidential_Client_IM_2026');
    expect(rawBody).not.toContain('hidden@company.com.au');
  });
});
