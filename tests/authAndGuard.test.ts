import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import authExchangeHandler from '../api/auth-exchange';
import aiDealDeskHandler from '../api/ai-deal-desk';
import aiExtractHandler from '../api/ai-extract';
import { guardAiRequest } from '../api/_lib/aiAuthGuard';
import {
  __resetTestMemoryVault,
  applySupabaseSession,
  signOutUser,
} from '../src/data/cloudDealStore';
import {
  createVicApartmentsPreset,
  runCashflowModel,
  runLenderCreditAudit,
} from '../src/engine';
import { executeDealDeskCommand } from '../src/engines/ai/dealDeskClient';
import { parseDealDocument } from '../src/engines/ingest/documentParser';

interface MockResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: unknown;
  status: (code: number) => MockResponse;
  json: (payload: unknown) => void;
  setHeader: (name: string, value: string) => void;
}

function createMockRes(): MockResponse {
  const res: MockResponse = {
    statusCode: 200,
    headers: {},
    body: undefined,
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(payload: unknown) {
      res.body = payload;
    },
    setHeader(name: string, value: string) {
      res.headers[name.toLowerCase()] = value;
    },
  };
  return res;
}

const ENV_KEYS = [
  'SUPABASE_URL',
  'VITE_SUPABASE_URL',
  'SUPABASE_ANON_KEY',
  'VITE_SUPABASE_ANON_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'AI_DAILY_LIMIT',
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'GEMINI_API_KEY',
] as const;

describe('Vercel API — /api/auth-exchange single-use OS Bridge SSO', () => {
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const k of ENV_KEYS) {
      savedEnv[k] = process.env[k];
      delete process.env[k];
    }
  });

  afterEach(() => {
    for (const k of ENV_KEYS) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
    vi.restoreAllMocks();
  });

  it('rejects non-POST methods with 405 and no-store header', async () => {
    const res = createMockRes();
    await authExchangeHandler({ method: 'GET' }, res);
    expect(res.statusCode).toBe(405);
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('rejects missing, short, oversized, or whitespace-containing handoffCode with 400', async () => {
    const cases = [
      {},
      { handoffCode: '' },
      { handoffCode: 'too-short-code' },
      { handoffCode: 'a'.repeat(129) },
      { handoffCode: `${'a'.repeat(20)} ${'b'.repeat(20)}` },
      { handoffCode: 1234567890123456 },
    ];
    for (const body of cases) {
      const res = createMockRes();
      await authExchangeHandler({ method: 'POST', body }, res);
      expect(res.statusCode).toBe(400);
      expect(res.body).toEqual({ error: 'Invalid handoff code.' });
    }
  });

  it('returns calm 503 when Supabase environment variables are not configured', async () => {
    const res = createMockRes();
    await authExchangeHandler(
      { method: 'POST', body: { handoffCode: 'a'.repeat(48) } },
      res,
    );
    expect(res.statusCode).toBe(503);
    expect(res.body).toEqual({ error: 'Cloud sign-in is not configured yet.' });
  });

  it('atomically consumes a valid handoff code and returns tokens + user with Cache-Control: no-store', async () => {
    process.env.SUPABASE_URL = 'https://example-lab.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'anon-key-test';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test';

    const handoffCode = 'handoff_valid_code_0123456789abcdef0123456789abcd';
    const expectedHash = createHash('sha256').update(handoffCode).digest('hex');

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/rest/v1/da_auth_handoffs')) {
        expect(init?.method).toBe('PATCH');
        expect(url).toContain(`code_hash=eq.${expectedHash}`);
        expect(url).toContain('target_app_id=eq.feasolab-au');
        expect(url).toContain('consumed_at=is.null');
        expect(url).toContain('expires_at=gt.');
        const headers = init?.headers as Record<string, string>;
        expect(headers.apikey).toBe('service-role-test');
        expect(headers.Authorization).toBe('Bearer service-role-test');
        expect(headers.Prefer).toBe('return=representation');
        return new Response(
          JSON.stringify([{ email: 'analyst@da-lab.au', user_id: 'usr-123' }]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/auth/v1/admin/generate_link')) {
        expect(init?.method).toBe('POST');
        return new Response(
          JSON.stringify({ properties: { hashed_token: 'hashed_magic_tok_99' } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/auth/v1/verify')) {
        expect(init?.method).toBe('POST');
        const headers = init?.headers as Record<string, string>;
        expect(headers.apikey).toBe('anon-key-test');
        const parsed = JSON.parse(String(init?.body)) as Record<string, string>;
        expect(parsed).toEqual({
          type: 'magiclink',
          token_hash: 'hashed_magic_tok_99',
        });
        return new Response(
          JSON.stringify({
            access_token: 'supa-access-jwt',
            refresh_token: 'supa-refresh-jwt',
            user: { id: 'usr-123', email: 'analyst@da-lab.au' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const res = createMockRes();
    await authExchangeHandler({ method: 'POST', body: { handoffCode } }, res);

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toEqual({
      ok: true,
      access_token: 'supa-access-jwt',
      refresh_token: 'supa-refresh-jwt',
      user: { id: 'usr-123', email: 'analyst@da-lab.au' },
    });
  });

  it('returns 401 when handoff code is replayed or expired (empty atomic PATCH result)', async () => {
    process.env.SUPABASE_URL = 'https://example-lab.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'anon-key-test';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test';

    let consumed = false;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/rest/v1/da_auth_handoffs')) {
        if (!consumed) {
          consumed = true;
          return new Response(JSON.stringify([{ email: 'replay@da-lab.au' }]), {
            status: 200,
          });
        }
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.endsWith('/auth/v1/admin/generate_link')) {
        return new Response(JSON.stringify({ hashed_token: 'tok-once' }), { status: 200 });
      }
      if (url.endsWith('/auth/v1/verify')) {
        return new Response(
          JSON.stringify({
            access_token: 'jwt-1',
            refresh_token: 'ref-1',
            user: { id: 'u-1', email: 'replay@da-lab.au' },
          }),
          { status: 200 },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const code = 'single_use_code_abcdefghijklmnopqrstuvwxyz123456';
    const first = createMockRes();
    await authExchangeHandler({ method: 'POST', body: { handoffCode: code } }, first);
    expect(first.statusCode).toBe(200);

    const replay = createMockRes();
    await authExchangeHandler({ method: 'POST', body: { handoffCode: code } }, replay);
    expect(replay.statusCode).toBe(401);
    expect(replay.body).toEqual({ error: 'Handoff code expired or already used.' });
  });
});

describe('Vercel API — api/_lib/aiAuthGuard & AI endpoint wiring', () => {
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const k of ENV_KEYS) {
      savedEnv[k] = process.env[k];
      delete process.env[k];
    }
    __resetTestMemoryVault();
    signOutUser();
  });

  afterEach(() => {
    for (const k of ENV_KEYS) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
    vi.restoreAllMocks();
  });

  it('gracefully passes through when Supabase env vars are not configured', async () => {
    const res = createMockRes();
    const result = await guardAiRequest({ headers: {} }, res);
    expect(result).toEqual({ allowed: true, mode: 'unconfigured' });
    expect(res.body).toBeUndefined();
  });

  it('returns 401 with requiresAuth: true when Authorization Bearer header is missing or invalid', async () => {
    process.env.SUPABASE_URL = 'https://example-lab.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'anon-key-test';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test';

    const missingRes = createMockRes();
    const missingGuard = await guardAiRequest({ headers: {} }, missingRes);
    expect(missingGuard).toEqual({ allowed: false, status: 401 });
    expect(missingRes.statusCode).toBe(401);
    expect(missingRes.body).toEqual({
      error: 'Sign in with your free Lab Account to use AI extraction and Deal Desk.',
      requiresAuth: true,
    });

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ message: 'Invalid JWT' }), { status: 401 }),
    );
    const badRes = createMockRes();
    const badGuard = await guardAiRequest(
      { headers: { authorization: 'Bearer bad.jwt.token' } },
      badRes,
    );
    expect(badGuard).toEqual({ allowed: false, status: 401 });
    expect(badRes.statusCode).toBe(401);
    expect(badRes.body).toEqual({
      error: 'Sign in with your free Lab Account to use AI extraction and Deal Desk.',
      requiresAuth: true,
    });
  });

  it('returns 429 with quotaExceeded: true when user reaches AI_DAILY_LIMIT', async () => {
    process.env.SUPABASE_URL = 'https://example-lab.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'anon-key-test';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test';
    process.env.AI_DAILY_LIMIT = '10';

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/v1/user')) {
        return new Response(JSON.stringify({ id: 'user-quota-1' }), { status: 200 });
      }
      if (url.includes('/rest/v1/da_ai_usage_daily')) {
        return new Response(JSON.stringify([{ request_count: 10 }]), { status: 200 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const res = createMockRes();
    const result = await guardAiRequest(
      { headers: { authorization: 'Bearer valid-jwt' } },
      res,
    );
    expect(result).toEqual({ allowed: false, status: 429 });
    expect(res.statusCode).toBe(429);
    expect(res.body).toEqual({
      error:
        'You have reached today’s AI usage limit. Deterministic feasibility and Monte Carlo remain unlimited.',
      quotaExceeded: true,
    });
  });

  it('allows authenticated requests under limit and increments da_ai_usage_daily', async () => {
    process.env.SUPABASE_URL = 'https://example-lab.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'anon-key-test';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test';
    process.env.AI_DAILY_LIMIT = '25';

    let patchedBody: Record<string, unknown> | null = null;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/v1/user')) {
        return new Response(JSON.stringify({ id: 'user-ok-1' }), { status: 200 });
      }
      if (url.includes('/rest/v1/da_ai_usage_daily') && init?.method === 'GET') {
        expect(url).toContain('user_id=eq.user-ok-1');
        expect(url).toContain('app_id=eq.feasolab-au');
        return new Response(JSON.stringify([{ request_count: 4 }]), { status: 200 });
      }
      if (url.includes('/rest/v1/da_ai_usage_daily') && init?.method === 'PATCH') {
        patchedBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        return new Response(JSON.stringify([{ request_count: 5 }]), { status: 200 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const res = createMockRes();
    const result = await guardAiRequest(
      { headers: { Authorization: 'Bearer valid-jwt' } },
      res,
    );
    expect(result).toEqual({
      allowed: true,
      mode: 'authenticated',
      userId: 'user-ok-1',
      usageCount: 5,
      dailyLimit: 25,
    });
    expect(patchedBody).toEqual(
      expect.objectContaining({
        request_count: 5,
        updated_at: expect.any(String),
      }),
    );
  });

  it('enforces auth guard inside both /api/ai-extract and /api/ai-deal-desk handlers', async () => {
    process.env.SUPABASE_URL = 'https://example-lab.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'anon-key-test';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test';

    const extractRes = createMockRes();
    await aiExtractHandler(
      {
        method: 'POST',
        headers: {},
        body: { fileName: 'im.pdf', segments: [{ citation: 'Page 1', text: 'Land $5m' }] },
      },
      extractRes,
    );
    expect(extractRes.statusCode).toBe(401);
    expect((extractRes.body as { requiresAuth?: boolean }).requiresAuth).toBe(true);

    const deskRes = createMockRes();
    await aiDealDeskHandler(
      {
        method: 'POST',
        headers: {},
        body: { prompt: 'Build compound optimal blueprint', summary: {} },
      },
      deskRes,
    );
    expect(deskRes.statusCode).toBe(401);
    expect((deskRes.body as { requiresAuth?: boolean }).requiresAuth).toBe(true);
  });

  it('passes active Supabase access token from client AI calls and flags 401 requiresAuth cleanly', async () => {
    const inputs = createVicApartmentsPreset();
    const cf = runCashflowModel(inputs);
    const audit = runLenderCreditAudit(inputs, cf);

    // 1. Unauthenticated -> 401 requiresAuth surfaced while deterministic output stays intact
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: 'Sign in with your free Lab Account to use AI extraction and Deal Desk.',
          requiresAuth: true,
        }),
        { status: 401, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const unauthCard = await executeDealDeskCommand({
      prompt: 'Build compound optimal blueprint',
      inputs,
      result: cf,
      lenderAudit: audit,
    });
    expect(unauthCard.requiresAuth).toBe(true);
    expect(unauthCard.bullets.length).toBeGreaterThan(0);

    // 2. Signed in with Supabase session -> Authorization Bearer header sent on /api/ai-extract
    applySupabaseSession({
      access_token: 'supa-bearer-123',
      refresh_token: 'supa-refresh-123',
      user: { id: 'u-99', email: 'dev@feaso.au' },
    });

    let capturedAuthHeader: string | undefined;
    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(async (_url, init) => {
      const headers = init?.headers as Record<string, string>;
      capturedAuthHeader = headers?.Authorization;
      return new Response(
        JSON.stringify({
          error:
            'You have reached today’s AI usage limit. Deterministic feasibility and Monte Carlo remain unlimited.',
          quotaExceeded: true,
        }),
        { status: 429, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const csvFile = new File(['Item,Value\nLand Price,$6,200,000'], 'sample.csv', {
      type: 'text/csv',
    });
    const parsed = await parseDealDocument(csvFile, inputs);
    expect(capturedAuthHeader).toBe('Bearer supa-bearer-123');
    expect(parsed.aiQuotaExceeded).toBe(true);
    expect(parsed.proposals.some((p) => p.fieldKey === 'landPriceAud')).toBe(true);
  });
});
