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

interface ExtractPayload {
  fileName?: string;
  segments?: Array<{ citation: string; text: string }>;
}

/**
 * Vercel Serverless Structured AI Document Extraction endpoint (/api/ai-extract).
 * Extracts commercial Australian property feasibility assumptions + verbatim page proof snippets
 * + contract/IM risk flags from browser-parsed PDF/XLSX/DOCX text segments.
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
    | ExtractPayload
    | undefined;
  const segments = Array.isArray(body?.segments) ? body.segments.slice(0, 28) : [];
  if (segments.length === 0) {
    res.status(400).json({ error: 'No parsed document text segments provided.' });
    return;
  }

  const guard = await guardAiRequest(req, res, { hasProviderKey });
  if (!guard.allowed) return;

  const packedText = segments
    .map((s) => `[${String(s.citation).slice(0, 32)}] ${String(s.text).slice(0, 1400)}`)
    .join('\n')
    .slice(0, 18_000);

  const systemPrompt = [
    'You extract Australian property development feasibility inputs from Information Memorandums, Contracts of Sale, QS Cost Plans, and Valuations.',
    'Return STRICT valid JSON only with shape: {"fields":[{"fieldKey":string,"value":number|string,"citation":string,"proofSnippet":string,"confidence":"high"|"medium"}],"riskFlags":[{"severity":"warn"|"breach"|"info","title":string,"citation":string,"snippet":string}]}.',
    'Allowed fieldKey values ONLY: projectName, address, state, landPriceAud, grossAreaSqm, landSettlementMonth, landDepositPct, putCallOptionEnabled, optionFeeAud, gstScheme, foreignPurchaser, lotsOrUnits, gfaSqm, nsaSqm, constructionRatePerSqmAud, avgSalePriceAud, carBays, contingencyPct, seniorInterestRatePct, sunsetClauseMonths, avgWeeklyRentPerUnitAud.',
    'For gstScheme return ONLY "margin-scheme", "full-gst", or "gst-free". For state return ONLY NSW|VIC|QLD|WA|SA|TAS|ACT|NT.',
    'NEVER guess or invent any value not explicitly stated in the text. Every field MUST include the exact citation label and a short verbatim proofSnippet (<= 110 chars).',
  ].join(' ');

  const userPrompt = `Document: ${String(body?.fileName ?? 'deal_doc').slice(0, 120)}\n\n${packedText}`;

  try {
    let rawJsonText = '';

    if (openAiKey) {
      const r = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${openAiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: process.env.AI_MODEL || 'gpt-4o-mini',
          temperature: 0,
          response_format: { type: 'json_object' },
          max_tokens: 1100,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
      });
      if (r.ok) {
        const data = (await r.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        rawJsonText = data.choices?.[0]?.message?.content?.trim() ?? '';
      }
    } else if (anthropicKey) {
      const r = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'x-api-key': anthropicKey,
          'anthropic-version': '2023-06-01',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: process.env.AI_MODEL || 'claude-3-5-sonnet-latest',
          max_tokens: 1100,
          system: systemPrompt,
          messages: [{ role: 'user', content: userPrompt }],
        }),
      });
      if (r.ok) {
        const data = (await r.json()) as { content?: Array<{ text?: string }> };
        rawJsonText = data.content?.[0]?.text?.trim() ?? '';
      }
    } else if (geminiKey) {
      const model = process.env.AI_MODEL || 'gemini-2.0-flash';
      const r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
            generationConfig: {
              temperature: 0,
              responseMimeType: 'application/json',
            },
          }),
        },
      );
      if (r.ok) {
        const data = (await r.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        rawJsonText = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ?? '';
      }
    }

    if (rawJsonText) {
      const cleaned = rawJsonText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
      const parsed = safeJsonParse(cleaned) as {
        fields?: unknown[];
        riskFlags?: unknown[];
      };
      if (Array.isArray(parsed?.fields)) {
        res.status(200).json({
          provider: 'cloud-ai',
          fields: parsed.fields.slice(0, 24),
          riskFlags: Array.isArray(parsed.riskFlags) ? parsed.riskFlags.slice(0, 10) : [],
        });
        return;
      }
    }
  } catch {
    // Graceful fallback to local deterministic parser without leaking error stack
  }

  res.status(200).json({ provider: 'local-parser', fields: [], riskFlags: [] });
}

function safeJsonParse(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}
