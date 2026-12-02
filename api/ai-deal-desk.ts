import { checkAiEnabled, guardAiRequest } from './_lib/aiAuthGuard.js';

interface ApiReq {
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
  body?: unknown;
}

interface ApiRes {
  status: (code: number) => ApiRes;
  json: (payload: unknown) => void;
  setHeader: (name: string, value: string) => void;
}

interface DealDeskPayload {
  prompt?: string;
  summary?: Record<string, unknown>;
}

/**
 * Vercel Serverless AI Deal Desk endpoint.
 * Secrets (OPENAI_API_KEY / ANTHROPIC_API_KEY / GEMINI_API_KEY) remain strictly server-side.
 * Fails closed: checks provider keys, AI_DAILY_LIMIT=0, and Supabase sign-in config before
 * reading or writing public.da_ai_usage_daily.
 */
export default async function handler(req: ApiReq, res: ApiRes): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed.' });
    return;
  }

  const openAiKey = process.env.OPENAI_API_KEY?.trim();
  const anthropicKey = process.env.ANTHROPIC_API_KEY?.trim();
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const hasProviderKey = Boolean(openAiKey || anthropicKey || geminiKey);

  const availability = checkAiEnabled(res, hasProviderKey);
  if (!availability.enabled) return;

  const body = (typeof req.body === 'string' ? safeJsonParse(req.body) : req.body) as
    | DealDeskPayload
    | undefined;
  const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
  if (!prompt || prompt.length > 1000) {
    res.status(400).json({ error: 'Enter a valid deal command under 1,000 characters.' });
    return;
  }

  const guard = await guardAiRequest(req, res, { hasProviderKey });
  if (!guard.allowed) return;

  const systemPrompt = [
    'You are Feaso.lab (Development Awareness. Lab), a commercial Australian property development underwriting desk.',
    'Write ONE crisp commercial credit or structuring takeaway sentence (maximum 28 words) grounded strictly in the provided deterministic numbers.',
    'Never invent numbers, never recalculate arithmetic, never write greetings, hype, or filler copy.',
  ].join(' ');

  const userContent = `Deterministic Underwriting Summary:\n${JSON.stringify(body?.summary ?? {})}\n\nCommand:\n${prompt}`;

  try {
    if (openAiKey) {
      const r = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${openAiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: process.env.AI_MODEL || 'gpt-4o-mini',
          temperature: 0.15,
          max_tokens: 90,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userContent },
          ],
        }),
      });
      if (r.ok) {
        const data = (await r.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const note = data.choices?.[0]?.message?.content?.trim();
        if (note) {
          res.status(200).json({ provider: 'cloud-ai', note });
          return;
        }
      }
    }

    if (anthropicKey) {
      const r = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'x-api-key': anthropicKey,
          'anthropic-version': '2023-06-01',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: process.env.AI_MODEL || 'claude-3-5-sonnet-latest',
          max_tokens: 90,
          system: systemPrompt,
          messages: [{ role: 'user', content: userContent }],
        }),
      });
      if (r.ok) {
        const data = (await r.json()) as { content?: Array<{ text?: string }> };
        const note = data.content?.[0]?.text?.trim();
        if (note) {
          res.status(200).json({ provider: 'cloud-ai', note });
          return;
        }
      }
    }

    if (geminiKey) {
      const model = process.env.AI_MODEL || 'gemini-2.0-flash';
      const r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: 'user', parts: [{ text: userContent }] }],
          }),
        },
      );
      if (r.ok) {
        const data = (await r.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const note = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
        if (note) {
          res.status(200).json({ provider: 'cloud-ai', note });
          return;
        }
      }
    }
  } catch {
    // Graceful fallback — never leak stack traces or keys
  }

  res.status(200).json({ provider: 'deterministic-solver', note: '' });
}

function safeJsonParse(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}
