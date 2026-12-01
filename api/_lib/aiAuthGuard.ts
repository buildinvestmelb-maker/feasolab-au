export interface GuardApiReq {
  headers?: Record<string, string | string[] | undefined>;
}

export interface GuardApiRes {
  status: (code: number) => GuardApiRes;
  json: (payload: unknown) => void;
  setHeader: (name: string, value: string) => void;
}

export type AiAuthGuardResult =
  | {
      allowed: true;
      mode: 'unconfigured';
    }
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
    };

const APP_ID = 'feasolab-au';
const DEFAULT_DAILY_LIMIT = 25;

const AUTH_REQUIRED_ERROR =
  'Sign in with your free Lab Account to use AI extraction and Deal Desk.';
const QUOTA_EXCEEDED_ERROR =
  'You have reached today’s AI usage limit. Deterministic feasibility and Monte Carlo remain unlimited.';
const SERVICE_UNAVAILABLE_ERROR =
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

function getDailyLimit(): number {
  const parsed = Number(process.env.AI_DAILY_LIMIT || DEFAULT_DAILY_LIMIT);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_DAILY_LIMIT;
  return Math.floor(parsed);
}

function getUtcDateString(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Shared server-side authentication & daily quota guard for Feaso.lab AI endpoints.
 * - When SUPABASE_URL (or VITE_SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY are configured,
 *   verifies the caller's Supabase Bearer JWT and enforces a per-user daily quota in
 *   da_ai_usage_daily (scoped to app_id = 'feasolab-au', usage_date = UTC date).
 * - When Supabase env vars are not configured (e.g. local dev / unit tests), gracefully
 *   allows the request to proceed without breaking deterministic or local workflows.
 */
export async function guardAiRequest(
  req: GuardApiReq,
  res: GuardApiRes,
): Promise<AiAuthGuardResult> {
  const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL)
    ?.trim()
    .replace(/\/+$/, '');
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!supabaseUrl || !serviceKey) {
    return { allowed: true, mode: 'unconfigured' };
  }

  const anonKey =
    (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY)?.trim() ||
    serviceKey;
  const token = extractBearerToken(req.headers);

  if (!token) {
    res.status(401).json({ error: AUTH_REQUIRED_ERROR, requiresAuth: true });
    return { allowed: false, status: 401 };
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

    if (!userRes.ok) {
      res.status(401).json({ error: AUTH_REQUIRED_ERROR, requiresAuth: true });
      return { allowed: false, status: 401 };
    }

    const userData = (await userRes.json().catch(() => ({}))) as { id?: string };
    const userId = typeof userData?.id === 'string' ? userData.id.trim() : '';
    if (!userId) {
      res.status(401).json({ error: AUTH_REQUIRED_ERROR, requiresAuth: true });
      return { allowed: false, status: 401 };
    }

    // 2. Check and increment per-user daily quota in da_ai_usage_daily
    const dailyLimit = getDailyLimit();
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
      return { allowed: false, status: 503 };
    }

    const existingRows = (await lookupRes.json().catch(() => [])) as Array<{
      request_count?: number;
    }>;
    const hasRow = Array.isArray(existingRows) && existingRows.length > 0;
    const currentCount = hasRow ? Number(existingRows[0]?.request_count ?? 0) : 0;

    if (currentCount >= dailyLimit) {
      res.status(429).json({ error: QUOTA_EXCEEDED_ERROR, quotaExceeded: true });
      return { allowed: false, status: 429 };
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
        return { allowed: false, status: 503 };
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
        return { allowed: false, status: 503 };
      }
      const retryRows = (await retryLookup.json().catch(() => [])) as Array<{
        request_count?: number;
      }>;
      const retryCount = Number(retryRows[0]?.request_count ?? 1);
      if (retryCount >= dailyLimit) {
        res.status(429).json({ error: QUOTA_EXCEEDED_ERROR, quotaExceeded: true });
        return { allowed: false, status: 429 };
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
        return { allowed: false, status: 503 };
      }
      const patchedRetry = (await retryPatch.json().catch(() => null)) as unknown;
      if (Array.isArray(patchedRetry) && patchedRetry.length === 0) {
        res.status(429).json({ error: QUOTA_EXCEEDED_ERROR, quotaExceeded: true });
        return { allowed: false, status: 429 };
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
      return { allowed: false, status: 503 };
    }

    const patchedRows = (await patchRes.json().catch(() => null)) as unknown;
    if (Array.isArray(patchedRows) && patchedRows.length === 0) {
      res.status(429).json({ error: QUOTA_EXCEEDED_ERROR, quotaExceeded: true });
      return { allowed: false, status: 429 };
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
    return { allowed: false, status: 503 };
  }
}
