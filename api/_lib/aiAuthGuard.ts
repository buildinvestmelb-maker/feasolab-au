export interface GuardApiReq {
  headers?: Record<string, string | string[] | undefined>;
}

export interface GuardApiRes {
  status: (code: number) => GuardApiRes;
  json: (payload: unknown) => void;
  setHeader: (name: string, value: string) => void;
}

export type AiGuardDenyReason =
  | 'ai_off'
  | 'auth_unconfigured'
  | 'auth_required'
  | 'quota_exceeded'
  | 'service_unavailable';

export type AiAvailabilityResult =
  | {
      enabled: true;
      supabaseUrl: string;
      serviceKey: string;
      dailyLimit: number;
    }
  | {
      enabled: false;
      status: 503;
      reason: 'ai_off' | 'auth_unconfigured';
    };

export type AiAuthGuardResult =
  | {
      allowed: true;
      mode: 'authenticated';
      userId: string;
      usageCount: number;
      dailyLimit: number;
    }
  | {
      allowed: false;
      status: 401 | 429 | 503;
      reason: AiGuardDenyReason;
    };

export interface GuardAiOptions {
  hasProviderKey?: boolean;
}

const APP_ID = 'feasolab-au';
const DEFAULT_DAILY_LIMIT = 25;

export const AI_OFF_ERROR =
  'AI is off. Deterministic feasibility, Monte Carlo, and exports remain available.';
export const AI_AUTH_UNCONFIGURED_ERROR =
  'AI is off until Lab Account sign-in is configured. Deterministic feasibility, Monte Carlo, and exports remain available.';
export const AUTH_REQUIRED_ERROR =
  'Sign in with your free Lab Account to use AI extraction and Deal Desk.';
export const QUOTA_EXCEEDED_ERROR =
  'You have reached today’s AI usage limit. Deterministic feasibility and Monte Carlo remain unlimited.';
export const SERVICE_UNAVAILABLE_ERROR =
  'AI account verification is temporarily unavailable. Deterministic feasibility remains fully available — please retry.';

function extractBearerToken(
  headers?: Record<string, string | string[] | undefined>,
): string {
  if (!headers) return '';
  const raw = headers.authorization ?? headers.Authorization;
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== 'string') return '';
  const match = value.trim().match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() ?? '';
}

export function hasAnyAiProviderKey(): boolean {
  return Boolean(
    process.env.OPENAI_API_KEY?.trim() ||
      process.env.ANTHROPIC_API_KEY?.trim() ||
      process.env.GEMINI_API_KEY?.trim(),
  );
}

export function getAiDailyLimit(): number {
  const raw = process.env.AI_DAILY_LIMIT;
  if (raw === undefined || raw.trim() === '') return DEFAULT_DAILY_LIMIT;
  const parsed = Number(raw.trim());
  if (!Number.isFinite(parsed)) return DEFAULT_DAILY_LIMIT;
  if (parsed <= 0) return 0;
  return Math.floor(parsed);
}

function getUtcDateString(): string {
  return new Date().toISOString().slice(0, 10);
}

function respondAiOff(res: GuardApiRes): AiAvailabilityResult {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.status(503).json({
    status: 'ai_off',
    aiOff: true,
    error: AI_OFF_ERROR,
  });
  return { enabled: false, status: 503, reason: 'ai_off' };
}

function respondAuthUnconfigured(res: GuardApiRes): AiAvailabilityResult {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.status(503).json({
    status: 'auth_unconfigured',
    authUnconfigured: true,
    error: AI_AUTH_UNCONFIGURED_ERROR,
  });
  return { enabled: false, status: 503, reason: 'auth_unconfigured' };
}

/**
 * Fail-closed pre-flight check for Feaso.lab AI endpoints:
 * 1. Checks provider key first — without one, returns `ai_off` without reading or writing `da_ai_usage_daily`.
 * 2. Treats `AI_DAILY_LIMIT=0` as `ai_off` without touching Supabase.
 * 3. Refuses when Supabase sign-in env vars are not configured instead of running unchecked.
 */
export function checkAiEnabled(
  res: GuardApiRes,
  hasProviderKey: boolean = hasAnyAiProviderKey(),
): AiAvailabilityResult {
  if (!hasProviderKey) {
    return respondAiOff(res);
  }

  const dailyLimit = getAiDailyLimit();
  if (dailyLimit <= 0) {
    return respondAiOff(res);
  }

  const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

  if (!supabaseUrl || !supabaseUrl.startsWith('https://') || !serviceKey) {
    return respondAuthUnconfigured(res);
  }

  return {
    enabled: true,
    supabaseUrl,
    serviceKey,
    dailyLimit,
  };
}

/**
 * Shared fail-closed server-side authentication & daily quota guard for Feaso.lab AI endpoints.
 * Always verifies provider availability, AI_DAILY_LIMIT > 0, Supabase config, Bearer JWT, and
 * per-user UTC daily quota in `public.da_ai_usage_daily` (app_id = 'feasolab-au').
 */
export async function guardAiRequest(
  req: GuardApiReq,
  res: GuardApiRes,
  options?: GuardAiOptions,
): Promise<AiAuthGuardResult> {
  const availability = checkAiEnabled(res, options?.hasProviderKey ?? hasAnyAiProviderKey());
  if (!availability.enabled) {
    return { allowed: false, status: availability.status, reason: availability.reason };
  }

  const { supabaseUrl, serviceKey, dailyLimit } = availability;

  const anonKey =
    (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY)?.trim() ||
    serviceKey;
  const token = extractBearerToken(req.headers);

  if (!token) {
    res.status(401).json({ error: AUTH_REQUIRED_ERROR, requiresAuth: true });
    return { allowed: false, status: 401, reason: 'auth_required' };
  }

  try {
    // 1. Verify active Supabase JWT server-side via Auth user endpoint
    const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
      method: 'GET',
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${token}`,
      },
    });

    if (userRes.status >= 500) {
      res.status(503).json({ error: SERVICE_UNAVAILABLE_ERROR });
      return { allowed: false, status: 503, reason: 'service_unavailable' };
    }

    if (!userRes.ok) {
      res.status(401).json({ error: AUTH_REQUIRED_ERROR, requiresAuth: true });
      return { allowed: false, status: 401, reason: 'auth_required' };
    }

    const userData = (await userRes.json().catch(() => ({}))) as { id?: string };
    const userId = typeof userData?.id === 'string' ? userData.id.trim() : '';
    if (!userId) {
      res.status(401).json({ error: AUTH_REQUIRED_ERROR, requiresAuth: true });
      return { allowed: false, status: 401, reason: 'auth_required' };
    }

    // 2. Check and increment per-user daily quota in da_ai_usage_daily
    const usageDate = getUtcDateString();
    const rowFilter =
      `user_id=eq.${encodeURIComponent(userId)}` +
      `&app_id=eq.${encodeURIComponent(APP_ID)}` +
      `&usage_date=eq.${encodeURIComponent(usageDate)}`;

    const lookupRes = await fetch(
      `${supabaseUrl}/rest/v1/da_ai_usage_daily?${rowFilter}&select=request_count&limit=1`,
      {
        method: 'GET',
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
        },
      },
    );

    if (!lookupRes.ok) {
      res.status(503).json({ error: SERVICE_UNAVAILABLE_ERROR });
      return { allowed: false, status: 503, reason: 'service_unavailable' };
    }

    const existingRows = (await lookupRes.json().catch(() => [])) as Array<{
      request_count?: number;
    }>;
    const hasRow = Array.isArray(existingRows) && existingRows.length > 0;
    const currentCount = hasRow ? Number(existingRows[0]?.request_count ?? 0) : 0;

    if (currentCount >= dailyLimit) {
      res.status(429).json({ error: QUOTA_EXCEEDED_ERROR, quotaExceeded: true });
      return { allowed: false, status: 429, reason: 'quota_exceeded' };
    }

    if (!hasRow) {
      const insertRes = await fetch(`${supabaseUrl}/rest/v1/da_ai_usage_daily`, {
        method: 'POST',
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          'Content-Type': 'application/json',
          Prefer: 'return=representation',
        },
        body: JSON.stringify({
          user_id: userId,
          app_id: APP_ID,
          usage_date: usageDate,
          request_count: 1,
        }),
      });

      if (insertRes.ok) {
        return {
          allowed: true,
          mode: 'authenticated',
          userId,
          usageCount: 1,
          dailyLimit,
        };
      }

      // Handle rare first-request race condition (409 unique violation) by falling through to PATCH
      if (insertRes.status !== 409) {
        res.status(503).json({ error: SERVICE_UNAVAILABLE_ERROR });
        return { allowed: false, status: 503, reason: 'service_unavailable' };
      }

      const retryLookup = await fetch(
        `${supabaseUrl}/rest/v1/da_ai_usage_daily?${rowFilter}&select=request_count&limit=1`,
        {
          method: 'GET',
          headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`,
          },
        },
      );
      if (!retryLookup.ok) {
        res.status(503).json({ error: SERVICE_UNAVAILABLE_ERROR });
        return { allowed: false, status: 503, reason: 'service_unavailable' };
      }
      const retryRows = (await retryLookup.json().catch(() => [])) as Array<{
        request_count?: number;
      }>;
      const retryCount = Number(retryRows[0]?.request_count ?? 1);
      if (retryCount >= dailyLimit) {
        res.status(429).json({ error: QUOTA_EXCEEDED_ERROR, quotaExceeded: true });
        return { allowed: false, status: 429, reason: 'quota_exceeded' };
      }
      const retryPatch = await fetch(
        `${supabaseUrl}/rest/v1/da_ai_usage_daily?${rowFilter}&request_count=lt.${dailyLimit}`,
        {
          method: 'PATCH',
          headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`,
            'Content-Type': 'application/json',
            Prefer: 'return=representation',
          },
          body: JSON.stringify({
            request_count: retryCount + 1,
            updated_at: new Date().toISOString(),
          }),
        },
      );
      if (!retryPatch.ok) {
        res.status(503).json({ error: SERVICE_UNAVAILABLE_ERROR });
        return { allowed: false, status: 503, reason: 'service_unavailable' };
      }
      const patchedRetry = (await retryPatch.json().catch(() => null)) as unknown;
      if (Array.isArray(patchedRetry) && patchedRetry.length === 0) {
        res.status(429).json({ error: QUOTA_EXCEEDED_ERROR, quotaExceeded: true });
        return { allowed: false, status: 429, reason: 'quota_exceeded' };
      }
      return {
        allowed: true,
        mode: 'authenticated',
        userId,
        usageCount: retryCount + 1,
        dailyLimit,
      };
    }

    const nextCount = currentCount + 1;
    const patchRes = await fetch(
      `${supabaseUrl}/rest/v1/da_ai_usage_daily?${rowFilter}&request_count=lt.${dailyLimit}`,
      {
        method: 'PATCH',
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          'Content-Type': 'application/json',
          Prefer: 'return=representation',
        },
        body: JSON.stringify({
          request_count: nextCount,
          updated_at: new Date().toISOString(),
        }),
      },
    );

    if (!patchRes.ok) {
      res.status(503).json({ error: SERVICE_UNAVAILABLE_ERROR });
      return { allowed: false, status: 503, reason: 'service_unavailable' };
    }

    const patchedRows = (await patchRes.json().catch(() => null)) as unknown;
    if (Array.isArray(patchedRows) && patchedRows.length === 0) {
      res.status(429).json({ error: QUOTA_EXCEEDED_ERROR, quotaExceeded: true });
      return { allowed: false, status: 429, reason: 'quota_exceeded' };
    }

    return {
      allowed: true,
      mode: 'authenticated',
      userId,
      usageCount: nextCount,
      dailyLimit,
    };
  } catch {
    res.status(503).json({ error: SERVICE_UNAVAILABLE_ERROR });
    return { allowed: false, status: 503, reason: 'service_unavailable' };
  }
}
