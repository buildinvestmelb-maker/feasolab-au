import { createHash } from 'node:crypto';

export interface AuthExchangeReq {
  method?: string;
  body?: unknown;
}

export interface AuthExchangeRes {
  status: (code: number) => AuthExchangeRes;
  json: (payload: unknown) => void;
  setHeader: (name: string, value: string) => void;
}

interface ExchangeBody {
  handoffCode?: unknown;
}

interface HandoffRow {
  email?: string;
  user_email?: string;
  user_id?: string;
}

interface GenerateLinkResponse {
  hashed_token?: string;
  properties?: {
    hashed_token?: string;
  };
}

interface VerifyResponse {
  access_token?: string;
  refresh_token?: string;
  user?: {
    id?: string;
    email?: string;
    user_metadata?: {
      display_name?: string;
      full_name?: string;
    };
  };
}

function safeJsonParse(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

/**
 * Vercel Serverless Single-Use OS Bridge SSO Exchange endpoint (/api/auth-exchange).
 * Atomically consumes a short-lived handoff code from da_auth_handoffs for feasolab-au
 * and mints a Supabase user session via generate_link + verify.
 * Never logs or echoes tokens, service keys, or raw server traces.
 */
export default async function handler(
  req: AuthExchangeReq,
  res: AuthExchangeRes,
): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed.' });
    return;
  }

  const body = (typeof req.body === 'string' ? safeJsonParse(req.body) : req.body) as
    | ExchangeBody
    | undefined;
  const rawCode = typeof body?.handoffCode === 'string' ? body.handoffCode.trim() : '';

  if (
    !rawCode ||
    rawCode.length < 32 ||
    rawCode.length > 128 ||
    /\s/.test(rawCode)
  ) {
    res.status(400).json({ error: 'Invalid handoff code.' });
    return;
  }

  const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL)
    ?.trim()
    .replace(/\/+$/, '');
  const anonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY)?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!supabaseUrl || !anonKey || !serviceKey) {
    res.status(503).json({ error: 'Cloud sign-in is not configured yet.' });
    return;
  }

  const codeHash = createHash('sha256').update(rawCode).digest('hex');
  const nowIso = new Date().toISOString();

  try {
    // 1. Atomically consume the single-use handoff code scoped to feasolab-au
    const consumeUrl =
      `${supabaseUrl}/rest/v1/da_auth_handoffs` +
      `?code_hash=eq.${codeHash}` +
      `&target_app_id=eq.feasolab-au` +
      `&consumed_at=is.null` +
      `&expires_at=gt.${encodeURIComponent(nowIso)}`;

    const consumeRes = await fetch(consumeUrl, {
      method: 'PATCH',
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
      },
      body: JSON.stringify({ consumed_at: nowIso }),
    });

    if (!consumeRes.ok) {
      res.status(503).json({ error: 'Cloud sign-in is temporarily unavailable. Please retry.' });
      return;
    }

    const rows = (await consumeRes.json().catch(() => [])) as HandoffRow[];
    if (!Array.isArray(rows) || rows.length === 0) {
      res.status(401).json({ error: 'Handoff code expired or already used.' });
      return;
    }

    const row = rows[0];
    const email = (row.email || row.user_email || '').trim().toLowerCase();
    if (!email) {
      res.status(401).json({ error: 'Handoff code expired or already used.' });
      return;
    }

    // 2. Mint single-use magiclink token hash via Supabase Auth Admin API
    const linkRes = await fetch(`${supabaseUrl}/auth/v1/admin/generate_link`, {
      method: 'POST',
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        type: 'magiclink',
        email,
      }),
    });

    if (!linkRes.ok) {
      res.status(502).json({ error: 'Could not complete sign-in handoff. Please retry.' });
      return;
    }

    const linkData = (await linkRes.json().catch(() => ({}))) as GenerateLinkResponse;
    const hashedToken = linkData.hashed_token || linkData.properties?.hashed_token;
    if (!hashedToken) {
      res.status(502).json({ error: 'Could not complete sign-in handoff. Please retry.' });
      return;
    }

    // 3. Exchange token_hash for user access_token & refresh_token using anon key
    const verifyRes = await fetch(`${supabaseUrl}/auth/v1/verify`, {
      method: 'POST',
      headers: {
        apikey: anonKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        type: 'magiclink',
        token_hash: hashedToken,
      }),
    });

    if (!verifyRes.ok) {
      res.status(401).json({ error: 'Could not verify sign-in handoff. Please retry.' });
      return;
    }

    const verifyData = (await verifyRes.json().catch(() => ({}))) as VerifyResponse;
    const accessToken = verifyData.access_token;
    const refreshToken = verifyData.refresh_token;
    const userId = verifyData.user?.id || row.user_id;
    const userEmail = verifyData.user?.email || email;

    if (!accessToken || !refreshToken || !userId) {
      res.status(502).json({ error: 'Could not verify sign-in handoff. Please retry.' });
      return;
    }

    const displayName =
      verifyData.user?.user_metadata?.display_name ||
      verifyData.user?.user_metadata?.full_name ||
      undefined;

    res.status(200).json({
      ok: true,
      access_token: accessToken,
      refresh_token: refreshToken,
      user: {
        id: userId,
        email: userEmail,
        ...(displayName ? { display_name: displayName } : {}),
      },
    });
  } catch {
    res.status(503).json({ error: 'Cloud sign-in is temporarily unavailable. Please retry.' });
  }
}
