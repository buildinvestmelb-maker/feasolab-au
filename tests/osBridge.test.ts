import fs from 'node:fs';
import path from 'node:path';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  __resetOriginGuardForTests,
  __setBridgeEnvOverrideForTests,
  buildFrameAncestorsCsp,
  isAllowedHostOrigin,
  parseExtraOrigins,
} from '../src/bridge/originGuard';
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

const DESKTOP_ORIGIN_WWW = 'https://www.developmentawareness.com';
const DESKTOP_ORIGIN_APEX = 'https://developmentawareness.com';

function setReferrer(url: string): void {
  Object.defineProperty(document, 'referrer', {
    configurable: true,
    value: url,
  });
}

describe('Lab Computer OS Bridge — live theme sync, SSO handoff, activity, and companion handoffs', () => {
  const originalParentDescriptor = Object.getOwnPropertyDescriptor(window, 'parent');
  const originalReferrerDescriptor = Object.getOwnPropertyDescriptor(document, 'referrer');
  const originalSendBeaconDescriptor = Object.getOwnPropertyDescriptor(navigator, 'sendBeacon');
  const actEnv = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  let prevActEnv: boolean | undefined;

  beforeEach(() => {
    prevActEnv = actEnv.IS_REACT_ACT_ENVIRONMENT;
    actEnv.IS_REACT_ACT_ENVIRONMENT = true;
    __resetTestMemoryVault();
    __resetActivityForTests();
    __resetOriginGuardForTests();
    setReferrer('');
    signOutUser();
    window.sessionStorage.clear();
    window.localStorage.removeItem(THEME_STORAGE_KEY);
    document.documentElement.setAttribute('data-theme', 'dark');
    useFeasoStore.getState().setTheme('dark', true);
  });

  afterEach(() => {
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

  it('synchronizes theme, companion handoffs, REQUEST_AUTH, and OS_AUTH_HANDOFF SSO session strictly with exact desktop origins', async () => {
    const postMessage = vi.fn();
    const mockParent = { postMessage } as unknown as Window;
    Object.defineProperty(window, 'parent', {
      configurable: true,
      value: mockParent,
    });
    setReferrer(`${DESKTOP_ORIGIN_WWW}/computer`);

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
      { protocolVersion: '2.0', type: 'APP_READY', appId: 'feasolab-au', appVersion: '1.0.0' },
      DESKTOP_ORIGIN_WWW,
    );

    // Live theme switch: dark -> light via OS_THEME_SYNC from exact desktop origin
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: DESKTOP_ORIGIN_WWW,
          source: mockParent,
          data: { protocolVersion: '2.0', type: 'OS_THEME_SYNC', theme: 'light' },
        }),
      );
    });

    expect(useFeasoStore.getState().theme).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');

    // Live theme switch: light -> dark via apex desktop origin
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: DESKTOP_ORIGIN_APEX,
          source: mockParent,
          data: { protocolVersion: '2.0', type: 'OS_THEME_SYNC', theme: 'dark' },
        }),
      );
    });

    expect(useFeasoStore.getState().theme).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');

    // Outgoing REQUEST_AUTH to exact verified desktop origin
    postMessage.mockClear();
    act(() => {
      triggerRequestAuth?.('Sign in with your free Lab Account to use AI extraction and Deal Desk.');
    });
    expect(postMessage).toHaveBeenCalledWith(
      {
        protocolVersion: '2.0',
        type: 'REQUEST_AUTH',
        appId: 'feasolab-au',
        reason: 'Sign in with your free Lab Account to use AI extraction and Deal Desk.',
      },
      DESKTOP_ORIGIN_APEX,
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
        protocolVersion: '2.0',
        type: 'APP_ACTIVITY',
        appId: 'feasolab-au',
        event: 'deal_saved',
        target: 'cloud',
        meta: { storage: 'cloud', state: 'VIC' },
      },
      DESKTOP_ORIGIN_APEX,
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
          origin: DESKTOP_ORIGIN_APEX,
          source: mockParent,
          data: { type: 'OS_AUTH_HANDOFF', handoffCode },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: DESKTOP_ORIGIN_APEX,
          source: mockParent,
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

    // Companion handoffs using strictly canonical OpenAppTargetId values
    const targets: CompanionAppId[] = [
      'property-ai-academy',
      'charter',
      'mail',
      'cutsheet-au',
      'homelab-au',
      'signcraft',
      'site-hub',
    ];
    for (const target of targets) {
      postMessage.mockClear();
      act(() => {
        openCompanion?.(target);
      });
      expect(postMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          protocolVersion: '2.0',
          type: 'OPEN_APP',
          targetAppId: target,
          sourceAppId: 'feasolab-au',
          context: expect.objectContaining({ fromApp: 'feasolab-au', state: 'VIC' }),
        }),
        DESKTOP_ORIGIN_APEX,
      );
      expect(postMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          protocolVersion: '2.0',
          type: 'NOTIFY',
          level: 'info',
          title: `Handoff to ${target}`,
        }),
        DESKTOP_ORIGIN_APEX,
      );
    }

    act(() => {
      root.unmount();
    });
    hostEl.remove();
  });

  it('sends nothing to an untrusted framing page, drops oversized/flooded messages with logging, and supports referrer-stripped OS_INIT', async () => {
    vi.useFakeTimers();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const postMessage = vi.fn();
    const mockParent = { postMessage } as unknown as Window;
    Object.defineProperty(window, 'parent', {
      configurable: true,
      value: mockParent,
    });
    setReferrer('https://evil.example/frame');

    const inputs = createVicApartmentsPreset();
    const result = runCashflowModel(inputs);
    const rlvAud = solveResidualLandValue(inputs).rlvAud;

    const onInboundProject = vi.fn();
    const onThemeChange = vi.fn();
    let triggerAuth: ((reason?: string) => void) | null = null;

    function Harness() {
      const { requestAuth } = useOSBridge({
        inputs,
        result,
        rlvAud,
        onInboundProject,
        onBridgeModeChange: () => {},
        onThemeChange,
      });
      triggerAuth = requestAuth;
      return null;
    }

    const hostEl = document.createElement('div');
    document.body.appendChild(hostEl);
    const root = createRoot(hostEl);

    try {
      act(() => {
        root.render(createElement(Harness));
        vi.advanceTimersByTime(500);
        triggerAuth?.('should not send');
        emitActivity('deal_saved', 'cloud');
      });

      // Untrusted parent receives NOTHING (no APP_READY, no PROJECT_PATCH, no REQUEST_AUTH, no APP_ACTIVITY)
      expect(postMessage).not.toHaveBeenCalled();

      // Messages from untrusted origins (including vercel.app) are dropped and logged, never applied
      act(() => {
        window.dispatchEvent(
          new MessageEvent('message', {
            origin: 'https://evil.example',
            source: mockParent,
            data: { type: 'OS_THEME_SYNC', theme: 'light' },
          }),
        );
        window.dispatchEvent(
          new MessageEvent('message', {
            origin: 'https://development-awareness-website.vercel.app',
            source: mockParent,
            data: { type: 'OS_THEME_SYNC', theme: 'light' },
          }),
        );
      });
      expect(onThemeChange).not.toHaveBeenCalled();
      expect(postMessage).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalled();

      // Even if referrer was stripped, valid OS_INIT from exact desktop completes handshake once
      warnSpy.mockClear();
      act(() => {
        window.dispatchEvent(
          new MessageEvent('message', {
            origin: DESKTOP_ORIGIN_WWW,
            source: mockParent,
            data: { type: 'OS_INIT', theme: 'light', active: true },
          }),
        );
      });
      expect(onThemeChange).toHaveBeenCalledWith('light');
      expect(postMessage).toHaveBeenCalledWith(
        { protocolVersion: '2.0', type: 'APP_READY', appId: 'feasolab-au', appVersion: '1.0.0' },
        DESKTOP_ORIGIN_WWW,
      );

      // Oversized message (> 64 KiB) from allowed origin is dropped and logged, never applied
      onInboundProject.mockClear();
      warnSpy.mockClear();
      act(() => {
        window.dispatchEvent(
          new MessageEvent('message', {
            origin: DESKTOP_ORIGIN_WWW,
            source: mockParent,
            data: {
              type: 'OS_PROJECT_SYNC',
              sourceAppId: 'homelab-au',
              project: { id: 'p1', name: 'x'.repeat(70_000), location: { state: 'VIC' } },
            },
          }),
        );
      });
      expect(onInboundProject).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(
        '[os-bridge] dropped message:',
        'payload_too_large',
        expect.objectContaining({ origin: DESKTOP_ORIGIN_WWW }),
      );

      // Flood (> 30 messages within 1000 ms) is dropped and logged, never applied
      onThemeChange.mockClear();
      warnSpy.mockClear();
      vi.advanceTimersByTime(1_100);
      act(() => {
        for (let i = 0; i < 35; i += 1) {
          window.dispatchEvent(
            new MessageEvent('message', {
              origin: DESKTOP_ORIGIN_WWW,
              source: mockParent,
              data: { type: 'OS_THEME_SYNC', theme: i % 2 === 0 ? 'light' : 'dark' },
            }),
          );
        }
      });
      expect(onThemeChange).toHaveBeenCalledTimes(30);
      expect(warnSpy).toHaveBeenCalledWith(
        '[os-bridge] dropped message:',
        'rate_limit_exceeded',
        expect.objectContaining({ origin: DESKTOP_ORIGIN_WWW, limit: 30 }),
      );
    } finally {
      act(() => {
        root.unmount();
      });
      hostEl.remove();
      vi.useRealTimers();
    }
  });

  it('ignores VITE_BRIDGE_EXTRA_ORIGINS in Vercel production and keeps vercel.json CSP aligned with originGuard', () => {
    __setBridgeEnvOverrideForTests({
      extraOriginsRaw: 'http://127.0.0.1:3000,https://*.vercel.app,*',
      vercelEnv: 'preview',
    });
    expect(parseExtraOrigins()).toEqual(['http://127.0.0.1:3000']);
    expect(isAllowedHostOrigin('http://127.0.0.1:3000')).toBe(true);
    expect(isAllowedHostOrigin('https://anything.vercel.app')).toBe(false);
    expect(buildFrameAncestorsCsp()).toBe(
      "frame-ancestors 'self' https://www.developmentawareness.com https://developmentawareness.com http://127.0.0.1:3000",
    );

    // Defence in depth: Vercel production always ignores extra origins
    __setBridgeEnvOverrideForTests({
      extraOriginsRaw: 'http://127.0.0.1:3000',
      vercelEnv: 'production',
    });
    expect(parseExtraOrigins()).toEqual([]);
    expect(isAllowedHostOrigin('http://127.0.0.1:3000')).toBe(false);
    const prodCsp = buildFrameAncestorsCsp();
    expect(prodCsp).toBe(
      "frame-ancestors 'self' https://www.developmentawareness.com https://developmentawareness.com",
    );

    const vercelConfig = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'vercel.json'), 'utf8'),
    ) as { headers: Array<{ headers: Array<{ key: string; value: string }> }> };
    const cspHeader = vercelConfig.headers
      .flatMap((h) => h.headers)
      .find((h) => h.key === 'Content-Security-Policy');
    expect(cspHeader?.value).toBe(prodCsp);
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
