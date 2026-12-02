import ExcelJS from 'exceljs';
import { strFromU8, unzipSync } from 'fflate';
import { getActiveAccessToken } from '../../data/cloudDealStore';
import type {
  AustralianState,
  ExtractedFieldProposal,
  ExtractedRiskFlag,
  FeasibilityInputs,
  GstScheme,
} from '../../engine/types';
import { validateUploadFile } from '../../engine/validation';

export interface DocumentParseResult {
  fileName: string;
  fileType: string;
  provider: 'cloud-ai+proof' | 'local-parser+proof';
  pagesOrSheets: number;
  proposals: ExtractedFieldProposal[];
  riskFlags: ExtractedRiskFlag[];
  excerpt: string;
  aiOff?: boolean;
  aiAuthRequired?: boolean;
  aiQuotaExceeded?: boolean;
  aiNotice?: string;
}

interface TextSegment {
  citation: string;
  text: string;
}

function formatAud(val: number): string {
  return `$${Math.round(val).toLocaleString('en-AU')}`;
}

function parseAustralianMoney(raw: string): number | null {
  const clean = raw.replace(/[$,\s]/g, '').toLowerCase();
  const match = clean.match(/^(\d+(?:\.\d+)?)(m|k)?$/);
  if (!match) return null;
  const base = Number(match[1]);
  if (!Number.isFinite(base)) return null;
  if (match[2] === 'm') return Math.round(base * 1_000_000);
  if (match[2] === 'k') return Math.round(base * 1_000);
  return Math.round(base);
}

function buildSnippet(text: string, matchIndex: number, matchLen: number): string {
  const start = Math.max(0, matchIndex - 28);
  const end = Math.min(text.length, matchIndex + matchLen + 48);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < text.length ? '…' : '';
  return `${prefix}${text.slice(start, end).trim()}${suffix}`;
}

async function readFileAsArrayBuffer(file: File): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === 'function') return file.arrayBuffer();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(new Error(`Could not read "${file.name}".`));
    reader.readAsArrayBuffer(file);
  });
}

async function readFileAsText(file: File): Promise<string> {
  if (typeof file.text === 'function') return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error(`Could not read "${file.name}".`));
    reader.readAsText(file);
  });
}

async function extractPdfSegments(file: File): Promise<TextSegment[]> {
  const buf = await readFileAsArrayBuffer(file);
  const header = new TextDecoder().decode(new Uint8Array(buf.slice(0, 8)));
  if (!header.startsWith('%PDF')) {
    throw new Error(
      `"${file.name}" does not have a valid PDF signature. Upload an uncorrupted PDF document.`,
    );
  }

  try {
    const pdfjs = await import('pdfjs-dist');
    const doc = await pdfjs.getDocument({
      data: new Uint8Array(buf),
      useWorkerFetch: false,
      isEvalSupported: false,
      disableFontFace: true,
    }).promise;

    const segments: TextSegment[] = [];
    const maxPages = Math.min(doc.numPages, 30);
    for (let p = 1; p <= maxPages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      const text = content.items
        .map((item) => ('str' in item ? item.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (text) segments.push({ citation: `Page ${p}`, text });
    }
    if (segments.length === 0) {
      throw new Error(
        `"${file.name}" contains no readable text (it may be a flat scanned image PDF).`,
      );
    }
    return segments;
  } catch (err) {
    const rawText = new TextDecoder('latin1').decode(new Uint8Array(buf));
    const matches = Array.from(rawText.matchAll(/\(([^()]{3,200})\)\s*Tj/g))
      .map((m) => m[1])
      .join(' ')
      .trim();
    if (matches.length > 20) {
      return [{ citation: 'Page 1', text: matches }];
    }
    if (err instanceof Error && err.message.includes(file.name)) throw err;
    throw new Error(
      `Could not parse "${file.name}". Ensure the PDF is unlocked and not corrupted.`,
    );
  }
}

async function extractSpreadsheetSegments(file: File): Promise<TextSegment[]> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.csv')) {
    const text = (await readFileAsText(file)).trim();
    if (!text) throw new Error(`"${file.name}" is empty and contains no rows to parse.`);
    return text
      .split(/\r?\n/)
      .slice(0, 250)
      .map((line, idx) => ({ citation: `Row ${idx + 1}`, text: line.trim() }))
      .filter((s) => s.text.length > 0);
  }

  const buf = await readFileAsArrayBuffer(file);
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buf);
  } catch {
    throw new Error(
      `Could not read "${file.name}" as a valid Excel (.xlsx) workbook. Re-save as .xlsx or .csv and retry.`,
    );
  }

  const segments: TextSegment[] = [];
  workbook.eachSheet((sheet) => {
    sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber > 200) return;
      const cells: string[] = [];
      row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
        const val = cell.text?.trim() || String(cell.value ?? '').trim();
        if (val) {
          const colLetter = sheet.getColumn(colNumber).letter || `C${colNumber}`;
          cells.push(`[${colLetter}${rowNumber}] ${val}`);
        }
      });
      if (cells.length > 0) {
        segments.push({ citation: `${sheet.name}!R${rowNumber}`, text: cells.join(' | ') });
      }
    });
  });

  if (segments.length === 0) throw new Error(`"${file.name}" has no populated worksheet cells.`);
  return segments;
}

async function extractDocxSegments(file: File): Promise<TextSegment[]> {
  const buf = new Uint8Array(await readFileAsArrayBuffer(file));
  try {
    const files = unzipSync(buf);
    const docXmlBytes = files['word/document.xml'];
    if (!docXmlBytes) {
      throw new Error(`"${file.name}" is missing document content (word/document.xml).`);
    }
    const xml = strFromU8(docXmlBytes);
    const paragraphs = xml
      .split(/<\/w:p>/)
      .map((p) => p.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())
      .filter((p) => p.length > 2);
    if (paragraphs.length === 0) {
      throw new Error(`"${file.name}" contains no readable text paragraphs.`);
    }
    return paragraphs.slice(0, 200).map((text, idx) => ({ citation: `Paragraph ${idx + 1}`, text }));
  } catch (err) {
    if (err instanceof Error && err.message.includes(file.name)) throw err;
    throw new Error(`Could not unpack "${file.name}" as a valid .docx file.`);
  }
}

async function extractJsonProposals(
  file: File,
  current: FeasibilityInputs,
): Promise<DocumentParseResult> {
  const raw = (await readFileAsText(file)).trim();
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw new Error(`"${file.name}" is not valid JSON.`);
  }

  const proposals: ExtractedFieldProposal[] = [];
  const pushProp = (
    fieldKey: string,
    label: string,
    currentDisplay: string,
    proposedValue: string | number,
    proposedDisplay: string,
    citation: string,
  ) => {
    proposals.push({
      id: `prop-${fieldKey}-${proposals.length}`,
      fieldKey,
      label,
      currentDisplay,
      proposedDisplay,
      proposedValue,
      sourceFile: file.name,
      citation,
      proofSnippet: `${citation} = ${proposedDisplay}`,
      confidence: 'high',
      accepted: true,
    });
  };

  if (typeof parsed.name === 'string' && parsed.name.trim()) {
    pushProp('projectName', 'Deal Name', current.projectName, parsed.name.trim(), parsed.name.trim(), 'JSON $.name');
  }
  const loc = parsed.location as Record<string, unknown> | undefined;
  if (loc && typeof loc.state === 'string' && ['NSW', 'VIC', 'QLD', 'WA', 'SA', 'TAS', 'ACT', 'NT'].includes(loc.state)) {
    pushProp('state', 'State / Jurisdiction', current.state, loc.state, loc.state, 'JSON $.location.state');
  }
  if (loc && typeof loc.address === 'string' && loc.address.trim()) {
    pushProp('address', 'Site Address', current.address, loc.address.trim(), loc.address.trim(), 'JSON $.location.address');
  }
  const geom = parsed.geometry as Record<string, unknown> | undefined;
  if (geom && typeof geom.grossAreaSqm === 'number' && geom.grossAreaSqm > 0) {
    pushProp(
      'grossAreaSqm',
      'Gross Site Area (m²)',
      `${current.grossAreaSqm.toLocaleString('en-AU')} m²`,
      Math.round(geom.grossAreaSqm),
      `${Math.round(geom.grossAreaSqm).toLocaleString('en-AU')} m²`,
      'JSON $.geometry.grossAreaSqm',
    );
  }
  const mass = parsed.massing as Record<string, unknown> | undefined;
  if (mass && typeof mass.dwellingYield === 'number' && mass.dwellingYield >= 1) {
    pushProp('lotsOrUnits', 'Yield (Lots / Units)', `${current.stages[0]?.lotsOrUnits ?? 0}`, Math.round(mass.dwellingYield), `${Math.round(mass.dwellingYield)} units`, 'JSON $.massing.dwellingYield');
  }
  if (mass && typeof mass.grossFloorAreaSqm === 'number' && mass.grossFloorAreaSqm > 0) {
    pushProp('gfaSqm', 'Gross Floor Area (m²)', `${current.stages[0]?.gfaSqm ?? 0} m²`, Math.round(mass.grossFloorAreaSqm), `${Math.round(mass.grossFloorAreaSqm).toLocaleString('en-AU')} m²`, 'JSON $.massing.grossFloorAreaSqm');
  }
  const feas = parsed.feasibility as Record<string, unknown> | undefined;
  if (feas && typeof feas.constructionCostPerSqmAud === 'number' && feas.constructionCostPerSqmAud > 0) {
    pushProp('constructionRatePerSqmAud', 'Build Rate ($/m² GFA)', formatAud(current.stages[0]?.constructionRatePerSqmAud ?? 0), Math.round(feas.constructionCostPerSqmAud), `${formatAud(feas.constructionCostPerSqmAud)}/m²`, 'JSON $.feasibility.constructionCostPerSqmAud');
  }

  if (proposals.length === 0) {
    throw new Error(`No recognised SiteProject or feasibility fields found inside "${file.name}".`);
  }

  return {
    fileName: file.name,
    fileType: 'JSON',
    provider: 'local-parser+proof',
    pagesOrSheets: 1,
    proposals,
    riskFlags: [],
    excerpt: raw.slice(0, 280),
  };
}

function formatFieldMeta(fieldKey: string, value: string | number, current: FeasibilityInputs): {
  label: string;
  currentDisplay: string;
  proposedDisplay: string;
} | null {
  const stage0 = current.stages[0];
  switch (fieldKey) {
    case 'projectName':
      return { label: 'Deal Name', currentDisplay: current.projectName, proposedDisplay: String(value) };
    case 'address':
      return { label: 'Site Address', currentDisplay: current.address, proposedDisplay: String(value) };
    case 'state':
      return { label: 'State / Jurisdiction', currentDisplay: current.state, proposedDisplay: String(value) };
    case 'landPriceAud':
      return { label: 'Land Acquisition Price', currentDisplay: formatAud(current.landPriceAud), proposedDisplay: formatAud(Number(value)) };
    case 'grossAreaSqm':
      return { label: 'Gross Site Area (m²)', currentDisplay: `${current.grossAreaSqm.toLocaleString('en-AU')} m²`, proposedDisplay: `${Math.round(Number(value)).toLocaleString('en-AU')} m²` };
    case 'landSettlementMonth':
      return { label: 'Land Settlement Month', currentDisplay: `M${current.landSettlementMonth}`, proposedDisplay: `M${Math.round(Number(value))}` };
    case 'landDepositPct':
      return { label: 'Land Deposit %', currentDisplay: `${current.landDepositPct}%`, proposedDisplay: `${Number(value)}%` };
    case 'gstScheme':
      return { label: 'ATO GST Regime', currentDisplay: current.gstScheme, proposedDisplay: String(value) };
    case 'putCallOptionEnabled':
      return { label: 'Put & Call Option', currentDisplay: current.putCallOptionEnabled ? 'Enabled' : 'Off', proposedDisplay: Number(value) || value === 'true' ? 'Enabled' : 'Off' };
    case 'optionFeeAud':
      return { label: 'Option Fee (M0)', currentDisplay: formatAud(current.optionFeeAud), proposedDisplay: formatAud(Number(value)) };
    case 'lotsOrUnits':
      return { label: 'Yield (Lots / Units)', currentDisplay: `${stage0?.lotsOrUnits ?? 0}`, proposedDisplay: `${Math.round(Number(value))} lots/units` };
    case 'gfaSqm':
      return { label: 'Gross Floor Area (GFA)', currentDisplay: `${stage0?.gfaSqm.toLocaleString('en-AU') ?? 0} m²`, proposedDisplay: `${Math.round(Number(value)).toLocaleString('en-AU')} m²` };
    case 'nsaSqm':
      return { label: 'Net Saleable Area (NSA)', currentDisplay: `${stage0?.nsaSqm.toLocaleString('en-AU') ?? 0} m²`, proposedDisplay: `${Math.round(Number(value)).toLocaleString('en-AU')} m²` };
    case 'constructionRatePerSqmAud':
      return { label: 'Build Rate ($/m² GFA)', currentDisplay: `${formatAud(stage0?.constructionRatePerSqmAud ?? 0)}/m²`, proposedDisplay: `${formatAud(Number(value))}/m²` };
    case 'avgSalePriceAud':
      return { label: 'Average End Sale Price', currentDisplay: formatAud(stage0?.avgSalePriceAud ?? 0), proposedDisplay: formatAud(Number(value)) };
    case 'carBays':
      return { label: 'Car Parking Bays', currentDisplay: `${stage0?.carBays ?? 0}`, proposedDisplay: `${Math.round(Number(value))} bays` };
    case 'contingencyPct':
      return { label: 'QS Contingency %', currentDisplay: `${current.contingencyPct}%`, proposedDisplay: `${Number(value)}%` };
    case 'seniorInterestRatePct':
      return { label: 'Senior Interest Rate', currentDisplay: `${current.capitalStack.seniorInterestRatePct}%`, proposedDisplay: `${Number(value)}% p.a.` };
    case 'sunsetClauseMonths':
      return { label: 'Pre-Sale Sunset Limit', currentDisplay: `${current.sunsetClauseMonths} mo`, proposedDisplay: `${Math.round(Number(value))} mo` };
    case 'avgWeeklyRentPerUnitAud':
      return { label: 'BTR Avg Weekly Rent', currentDisplay: `$${current.btr.avgWeeklyRentPerUnitAud}/wk`, proposedDisplay: `$${Math.round(Number(value))}/wk` };
    default:
      return null;
  }
}

function extractLocalProposalsAndFlags(
  fileName: string,
  segments: TextSegment[],
  current: FeasibilityInputs,
): { proposals: ExtractedFieldProposal[]; riskFlags: ExtractedRiskFlag[] } {
  const proposals: ExtractedFieldProposal[] = [];
  const riskFlags: ExtractedRiskFlag[] = [];
  const seen = new Set<string>();
  const seenFlags = new Set<string>();

  const addProposal = (
    fieldKey: string,
    proposedValue: string | number,
    citation: string,
    proofSnippet: string,
    confidence: 'high' | 'medium',
  ) => {
    if (seen.has(fieldKey)) return;
    const meta = formatFieldMeta(fieldKey, proposedValue, current);
    if (!meta) return;
    seen.add(fieldKey);
    proposals.push({
      id: `prop-${fieldKey}-${proposals.length}`,
      fieldKey,
      label: meta.label,
      currentDisplay: meta.currentDisplay,
      proposedDisplay: meta.proposedDisplay,
      proposedValue,
      sourceFile: fileName,
      citation,
      proofSnippet,
      confidence,
      accepted: true,
    });
  };

  const addFlag = (
    key: string,
    severity: 'warn' | 'breach' | 'info',
    title: string,
    citation: string,
    snippet: string,
  ) => {
    if (seenFlags.has(key)) return;
    seenFlags.add(key);
    riskFlags.push({ id: `flag-${key}`, severity, title, citation, snippet });
  };

  for (const seg of segments) {
    const t = seg.text;

    const stateMatch = t.match(/\b(NSW|VIC|QLD|WA|SA|TAS|ACT|NT)\s+\d{4}\b/);
    if (stateMatch && stateMatch.index !== undefined) {
      addProposal('state', stateMatch[1] as AustralianState, seg.citation, buildSnippet(t, stateMatch.index, stateMatch[0].length), 'high');
    }

    const landMatch = t.match(/(?:land\s*(?:price|cost|acquisition|value)|purchase\s*price|asking\s*price|contract\s*price)[^$\d]{0,28}(\$?\s*\d[\d,]*(?:\.\d+)?\s*[mk]?)/i);
    if (landMatch && landMatch.index !== undefined) {
      const val = parseAustralianMoney(landMatch[1]);
      if (val && val >= 50_000 && val <= 2_000_000_000) {
        addProposal('landPriceAud', val, seg.citation, buildSnippet(t, landMatch.index, landMatch[0].length), 'high');
      }
    }

    const siteSqmMatch = t.match(/(?:site\s*area|land\s*area|lot\s*area|gross\s*area)[^\d]{0,24}(\d[\d,]*(?:\.\d+)?)\s*(?:m2|m²|sqm|sq\.?\s*m)/i);
    if (siteSqmMatch && siteSqmMatch.index !== undefined) {
      const area = Math.round(Number(siteSqmMatch[1].replace(/,/g, '')));
      if (Number.isFinite(area) && area >= 80 && area <= 5_000_000) {
        addProposal('grossAreaSqm', area, seg.citation, buildSnippet(t, siteSqmMatch.index, siteSqmMatch[0].length), 'high');
      }
    } else {
      const siteHaMatch = t.match(/(?:site\s*area|land\s*area)[^\d]{0,20}(\d+(?:\.\d+)?)\s*(?:ha|hectares?)/i);
      if (siteHaMatch && siteHaMatch.index !== undefined) {
        const area = Math.round(Number(siteHaMatch[1]) * 10_000);
        if (Number.isFinite(area) && area >= 500) {
          addProposal('grossAreaSqm', area, seg.citation, buildSnippet(t, siteHaMatch.index, siteHaMatch[0].length), 'high');
        }
      }
    }

    const yieldMatch =
      t.match(/(?:yield|total\s*(?:lots|units|apartments|dwellings|townhouses)|proposed)[^\d]{0,22}(\d{1,4})\s*(?:lots|units|apartments|dwellings|townhouses)/i) ??
      t.match(/\b(\d{1,4})\s*(?:apartments|townhouses|residential\s+lots|dwellings)\b/i);
    if (yieldMatch && yieldMatch.index !== undefined) {
      const count = Number(yieldMatch[1]);
      if (Number.isFinite(count) && count >= 1 && count <= 5000) {
        addProposal('lotsOrUnits', count, seg.citation, buildSnippet(t, yieldMatch.index, yieldMatch[0].length), 'high');
      }
    }

    const gfaMatch = t.match(/(?:gfa|gross\s*floor\s*area)[^\d]{0,20}(\d[\d,]*(?:\.\d+)?)\s*(?:m2|m²|sqm)?/i);
    if (gfaMatch && gfaMatch.index !== undefined) {
      const gfa = Math.round(Number(gfaMatch[1].replace(/,/g, '')));
      if (Number.isFinite(gfa) && gfa >= 50 && gfa <= 500_000) {
        addProposal('gfaSqm', gfa, seg.citation, buildSnippet(t, gfaMatch.index, gfaMatch[0].length), 'high');
      }
    }

    const nsaMatch = t.match(/(?:nsa|net\s*saleable\s*area|nla|net\s*lettable\s*area)[^\d]{0,20}(\d[\d,]*(?:\.\d+)?)\s*(?:m2|m²|sqm)?/i);
    if (nsaMatch && nsaMatch.index !== undefined) {
      const nsa = Math.round(Number(nsaMatch[1].replace(/,/g, '')));
      if (Number.isFinite(nsa) && nsa >= 40 && nsa <= 500_000) {
        addProposal('nsaSqm', nsa, seg.citation, buildSnippet(t, nsaMatch.index, nsaMatch[0].length), 'high');
      }
    }

    const buildRateMatch = t.match(/(?:construction\s*rate|build\s*rate|qs\s*rate|building\s*cost)[^$\d]{0,26}\$?\s*(\d[\d,]{2,5})\s*(?:\/\s*m2|\/\s*m²|per\s*sqm|\/\s*sqm)?/i);
    if (buildRateMatch && buildRateMatch.index !== undefined) {
      const rate = Math.round(Number(buildRateMatch[1].replace(/,/g, '')));
      if (Number.isFinite(rate) && rate >= 250 && rate <= 25_000) {
        addProposal('constructionRatePerSqmAud', rate, seg.citation, buildSnippet(t, buildRateMatch.index, buildRateMatch[0].length), 'high');
      }
    }

    const salePriceMatch = t.match(/(?:average\s*sale\s*price|avg\.?\s*price|end\s*sale\s*price|price\s*per\s*(?:lot|unit))[^$\d]{0,24}(\$?\s*\d[\d,]*(?:\.\d+)?\s*[mk]?)/i);
    if (salePriceMatch && salePriceMatch.index !== undefined) {
      const price = parseAustralianMoney(salePriceMatch[1]);
      if (price && price >= 80_000 && price <= 25_000_000) {
        addProposal('avgSalePriceAud', price, seg.citation, buildSnippet(t, salePriceMatch.index, salePriceMatch[0].length), 'high');
      }
    }

    const rentMatch = t.match(/(?:weekly\s*rent|avg\.?\s*rent)[^$\d]{0,18}\$?\s*(\d{3,4})\s*(?:\/\s*wk|per\s*week|pw)/i);
    if (rentMatch && rentMatch.index !== undefined) {
      const rent = Number(rentMatch[1]);
      if (Number.isFinite(rent) && rent >= 150 && rent <= 10_000) {
        addProposal('avgWeeklyRentPerUnitAud', rent, seg.citation, buildSnippet(t, rentMatch.index, rentMatch[0].length), 'medium');
      }
    }

    const settleMatch = t.match(/(?:settlement|deferred\s*settlement)[^\d]{0,20}(\d{1,2})\s*(?:months?|mos?)/i);
    if (settleMatch && settleMatch.index !== undefined) {
      const mo = Number(settleMatch[1]);
      if (Number.isFinite(mo) && mo >= 0 && mo <= 48) {
        addProposal('landSettlementMonth', mo, seg.citation, buildSnippet(t, settleMatch.index, settleMatch[0].length), 'medium');
      }
    }

    const depMatch = t.match(/deposit[^\d]{0,16}(\d{1,2}(?:\.\d+)?)\s*%/i);
    if (depMatch && depMatch.index !== undefined) {
      const pct = Number(depMatch[1]);
      if (Number.isFinite(pct) && pct >= 0 && pct <= 50) {
        addProposal('landDepositPct', pct, seg.citation, buildSnippet(t, depMatch.index, depMatch[0].length), 'medium');
      }
    }

    const baysMatch = t.match(/(\d{1,4})\s*(?:car\s*(?:bays|spaces|parks)|parking\s*spaces)/i);
    if (baysMatch && baysMatch.index !== undefined) {
      const bays = Number(baysMatch[1]);
      if (Number.isFinite(bays) && bays >= 0 && bays <= 3000) {
        addProposal('carBays', bays, seg.citation, buildSnippet(t, baysMatch.index, baysMatch[0].length), 'medium');
      }
    }

    const sunsetMatch = t.match(/sunset\s*(?:date|clause|period)[^\d]{0,18}(\d{1,2})\s*(?:months?|mos?)/i);
    if (sunsetMatch && sunsetMatch.index !== undefined) {
      const sm = Number(sunsetMatch[1]);
      if (Number.isFinite(sm) && sm >= 12 && sm <= 84) {
        addProposal('sunsetClauseMonths', sm, seg.citation, buildSnippet(t, sunsetMatch.index, sunsetMatch[0].length), 'medium');
      }
    }

    const rateMatch = t.match(/(?:interest\s*rate|senior\s*rate|debt\s*rate)[^\d]{0,20}(\d{1,2}(?:\.\d+)?)\s*%/i);
    if (rateMatch && rateMatch.index !== undefined) {
      const rate = Number(rateMatch[1]);
      if (Number.isFinite(rate) && rate >= 1 && rate <= 25) {
        addProposal('seniorInterestRatePct', rate, seg.citation, buildSnippet(t, rateMatch.index, rateMatch[0].length), 'medium');
      }
    }

    // GST Margin Scheme vs Full GST special condition detection
    const marginSchemeMatch = t.match(/margin\s*scheme\s*(?:applies|applicable|elected|yes|eligible)/i);
    if (marginSchemeMatch && marginSchemeMatch.index !== undefined) {
      addProposal('gstScheme', 'margin-scheme', seg.citation, buildSnippet(t, marginSchemeMatch.index, marginSchemeMatch[0].length), 'high');
    } else {
      const goingConcernMatch = t.match(/going\s*concern|gst[- ]?free/i);
      if (goingConcernMatch && goingConcernMatch.index !== undefined) {
        addFlag('gst-going-concern', 'info', 'Going Concern / GST-Free Clause Detected', seg.citation, buildSnippet(t, goingConcernMatch.index, goingConcernMatch[0].length));
      }
    }

    // Put & Call Option clause detection
    const putCallMatch = t.match(/put\s*(?:and|&)\s*call\s*option/i);
    if (putCallMatch && putCallMatch.index !== undefined) {
      addProposal('putCallOptionEnabled', 1, seg.citation, buildSnippet(t, putCallMatch.index, putCallMatch[0].length), 'high');
    }

    // Special Condition / Commercial DD Risk Flag scanning
    const contamMatch = t.match(/contaminat|environmental\s*audit|remediation|asbestos/i);
    if (contamMatch && contamMatch.index !== undefined) {
      addFlag('contamination', 'breach', 'Contamination / Remediation Flag', seg.citation, buildSnippet(t, contamMatch.index, contamMatch[0].length));
    }
    const heritageMatch = t.match(/heritage\s*(?:overlay|listed|significance|facade)/i);
    if (heritageMatch && heritageMatch.index !== undefined) {
      addFlag('heritage', 'warn', 'Heritage Overlay / Facade Retention', seg.citation, buildSnippet(t, heritageMatch.index, heritageMatch[0].length));
    }
    const easementMatch = t.match(/(?:sewer|drainage|carriageway|power)\s*easement|restrictive\s*covenant/i);
    if (easementMatch && easementMatch.index !== undefined) {
      addFlag('easement', 'warn', 'Easement / Restrictive Covenant', seg.citation, buildSnippet(t, easementMatch.index, easementMatch[0].length));
    }
    const floodMatch = t.match(/flood\s*(?:overlay|zone|1\s*in\s*100|lsio|sbo)/i);
    if (floodMatch && floodMatch.index !== undefined) {
      addFlag('flood', 'warn', 'Flood / Overland Flow Overlay', seg.citation, buildSnippet(t, floodMatch.index, floodMatch[0].length));
    }
  }

  return { proposals, riskFlags };
}

/**
 * Browser-native + Optional Cloud AI Structured Document Ingestion Engine.
 * Sends only extracted text segments to /api/ai-extract when configured, merges verbatim proof
 * snippets with the deterministic local parser, and never silently mutates the model.
 */
export async function parseDealDocument(
  file: File,
  currentInputs: FeasibilityInputs,
): Promise<DocumentParseResult> {
  const err = validateUploadFile(file);
  if (err) throw new Error(err);

  const lower = file.name.toLowerCase();
  if (lower.endsWith('.json')) return extractJsonProposals(file, currentInputs);

  let segments: TextSegment[] = [];
  let fileType = 'DOCUMENT';

  if (lower.endsWith('.pdf')) {
    fileType = 'PDF';
    segments = await extractPdfSegments(file);
  } else if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.csv')) {
    fileType = lower.endsWith('.csv') ? 'CSV' : 'XLSX';
    segments = await extractSpreadsheetSegments(file);
  } else if (lower.endsWith('.docx')) {
    fileType = 'DOCX';
    segments = await extractDocxSegments(file);
  }

  const local = extractLocalProposalsAndFlags(file.name, segments, currentInputs);
  const proposalsByKey = new Map<string, ExtractedFieldProposal>();
  local.proposals.forEach((p) => proposalsByKey.set(p.fieldKey, p));
  const mergedFlags: ExtractedRiskFlag[] = [...local.riskFlags];
  let provider: DocumentParseResult['provider'] = 'local-parser+proof';
  let aiOff = false;
  let aiAuthRequired = false;
  let aiQuotaExceeded = false;
  let aiNotice: string | undefined;

  // Optional structured Cloud AI extraction via Vercel /api/ai-extract
  if (typeof fetch === 'function' && typeof window !== 'undefined' && window.location?.origin?.startsWith('http')) {
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const accessToken = getActiveAccessToken();
      if (accessToken) {
        headers.Authorization = `Bearer ${accessToken}`;
      }
      const resp = await fetch('/api/ai-extract', {
        method: 'POST',
        headers,
        body: JSON.stringify({ fileName: file.name, segments: segments.slice(0, 24) }),
      });
      if (resp.status === 401) {
        const authBody = (await resp.json().catch(() => ({}))) as {
          error?: string;
          requiresAuth?: boolean;
        };
        if (authBody.requiresAuth) {
          aiAuthRequired = true;
          aiNotice =
            authBody.error ||
            'Sign in with your free Lab Account to use AI extraction and Deal Desk.';
        }
      } else if (resp.status === 429) {
        const quotaBody = (await resp.json().catch(() => ({}))) as {
          error?: string;
          quotaExceeded?: boolean;
        };
        if (quotaBody.quotaExceeded) {
          aiQuotaExceeded = true;
          aiNotice =
            quotaBody.error ||
            'You have reached today’s AI usage limit. Deterministic feasibility and Monte Carlo remain unlimited.';
        }
      } else if (resp.status === 503) {
        const statusBody = (await resp.json().catch(() => ({}))) as {
          status?: string;
          aiOff?: boolean;
          authUnconfigured?: boolean;
          error?: string;
        };
        if (
          statusBody.status === 'ai_off' ||
          statusBody.aiOff ||
          statusBody.status === 'auth_unconfigured' ||
          statusBody.authUnconfigured
        ) {
          aiOff = true;
          aiNotice =
            statusBody.error ||
            'AI is off. Deterministic feasibility, Monte Carlo, and exports remain available.';
        } else if (statusBody.error) {
          aiNotice = statusBody.error;
        }
      } else if (resp.ok) {
        const data = (await resp.json()) as {
          status?: string;
          aiOff?: boolean;
          error?: string;
          provider?: string;
          fields?: Array<{
            fieldKey: string;
            value: string | number;
            citation: string;
            proofSnippet?: string;
            confidence?: 'high' | 'medium';
          }>;
          riskFlags?: Array<{
            severity?: 'warn' | 'breach' | 'info';
            title?: string;
            citation?: string;
            snippet?: string;
          }>;
        };
        if (data.status === 'ai_off' || data.aiOff) {
          aiOff = true;
          aiNotice =
            data.error ||
            'AI is off. Deterministic feasibility, Monte Carlo, and exports remain available.';
        } else if (data.provider === 'cloud-ai' && Array.isArray(data.fields) && data.fields.length > 0) {
          provider = 'cloud-ai+proof';
          for (const f of data.fields) {
            const meta = formatFieldMeta(f.fieldKey, f.value, currentInputs);
            if (!meta) continue;
            proposalsByKey.set(f.fieldKey, {
              id: `ai-prop-${f.fieldKey}`,
              fieldKey: f.fieldKey,
              label: meta.label,
              currentDisplay: meta.currentDisplay,
              proposedDisplay: meta.proposedDisplay,
              proposedValue: f.value,
              sourceFile: file.name,
              citation: f.citation || 'Document',
              proofSnippet: f.proofSnippet,
              confidence: f.confidence === 'medium' ? 'medium' : 'high',
              accepted: true,
            });
          }
          if (Array.isArray(data.riskFlags)) {
            for (const rf of data.riskFlags) {
              if (rf.title && rf.snippet) {
                mergedFlags.push({
                  id: `ai-flag-${mergedFlags.length}`,
                  severity: rf.severity === 'breach' ? 'breach' : rf.severity === 'info' ? 'info' : 'warn',
                  title: rf.title,
                  citation: rf.citation || 'Document',
                  snippet: rf.snippet,
                });
              }
            }
          }
        }
      }
    } catch {
      // Seamless local parser fallback
    }
  }

  const excerpt = segments
    .slice(0, 6)
    .map((s) => `${s.citation}: ${s.text}`)
    .join('\n')
    .slice(0, 900);

  return {
    fileName: file.name,
    fileType,
    provider,
    pagesOrSheets: segments.length,
    proposals: Array.from(proposalsByKey.values()),
    riskFlags: mergedFlags.slice(0, 8),
    excerpt,
    ...(aiOff ? { aiOff: true } : {}),
    ...(aiAuthRequired ? { aiAuthRequired: true } : {}),
    ...(aiQuotaExceeded ? { aiQuotaExceeded: true } : {}),
    ...(aiNotice ? { aiNotice } : {}),
  };
}

export function applyAcceptedProposals(
  inputs: FeasibilityInputs,
  proposals: ExtractedFieldProposal[],
): FeasibilityInputs {
  const accepted = proposals.filter((p) => p.accepted);
  if (accepted.length === 0) return inputs;

  const next: FeasibilityInputs = {
    ...inputs,
    stages: inputs.stages.map((s) => ({ ...s })),
    btr: { ...inputs.btr },
    capitalStack: { ...inputs.capitalStack },
    provenance: [...inputs.provenance],
  };
  const now = new Date().toISOString();

  for (const p of accepted) {
    const val = p.proposedValue;
    switch (p.fieldKey) {
      case 'projectName':
        if (typeof val === 'string') next.projectName = val;
        break;
      case 'address':
        if (typeof val === 'string') next.address = val;
        break;
      case 'state':
        if (typeof val === 'string') next.state = val as AustralianState;
        break;
      case 'landPriceAud':
        if (Number.isFinite(Number(val))) next.landPriceAud = Math.max(0, Number(val));
        break;
      case 'grossAreaSqm':
        if (Number.isFinite(Number(val))) {
          next.grossAreaSqm = Math.max(80, Number(val));
          next.netDevelopableAreaSqm = Math.min(next.netDevelopableAreaSqm, next.grossAreaSqm);
        }
        break;
      case 'landSettlementMonth':
        if (Number.isFinite(Number(val))) next.landSettlementMonth = Math.max(0, Math.round(Number(val)));
        break;
      case 'landDepositPct':
        if (Number.isFinite(Number(val))) next.landDepositPct = Math.min(100, Math.max(0, Number(val)));
        break;
      case 'putCallOptionEnabled':
        next.putCallOptionEnabled = Boolean(Number(val) || val === 'true');
        break;
      case 'optionFeeAud':
        if (Number.isFinite(Number(val))) next.optionFeeAud = Math.max(0, Number(val));
        break;
      case 'gstScheme':
        if (val === 'margin-scheme' || val === 'full-gst' || val === 'gst-free') {
          next.gstScheme = val as GstScheme;
        }
        break;
      case 'contingencyPct':
        if (Number.isFinite(Number(val))) next.contingencyPct = Math.min(35, Math.max(0, Number(val)));
        break;
      case 'sunsetClauseMonths':
        if (Number.isFinite(Number(val))) next.sunsetClauseMonths = Math.min(84, Math.max(6, Math.round(Number(val))));
        break;
      case 'avgWeeklyRentPerUnitAud':
        if (Number.isFinite(Number(val))) next.btr.avgWeeklyRentPerUnitAud = Math.max(50, Math.round(Number(val)));
        break;
      case 'seniorInterestRatePct':
        if (Number.isFinite(Number(val))) {
          next.capitalStack.seniorInterestRatePct = Math.min(35, Math.max(0, Number(val)));
        }
        break;
      case 'lotsOrUnits':
        if (Number.isFinite(Number(val)) && next.stages[0]) {
          next.stages[0].lotsOrUnits = Math.max(1, Math.round(Number(val)));
        }
        break;
      case 'gfaSqm':
        if (Number.isFinite(Number(val)) && next.stages[0]) {
          next.stages[0].gfaSqm = Math.max(1, Math.round(Number(val)));
        }
        break;
      case 'nsaSqm':
        if (Number.isFinite(Number(val)) && next.stages[0]) {
          next.stages[0].nsaSqm = Math.max(1, Math.round(Number(val)));
        }
        break;
      case 'constructionRatePerSqmAud':
        if (Number.isFinite(Number(val)) && next.stages[0]) {
          next.stages[0].constructionRatePerSqmAud = Math.max(0, Math.round(Number(val)));
        }
        break;
      case 'avgSalePriceAud':
        if (Number.isFinite(Number(val)) && next.stages[0]) {
          next.stages[0].avgSalePriceAud = Math.max(0, Math.round(Number(val)));
        }
        break;
      case 'carBays':
        if (Number.isFinite(Number(val)) && next.stages[0]) {
          next.stages[0].carBays = Math.max(0, Math.round(Number(val)));
        }
        break;
      default:
        break;
    }

    next.provenance = next.provenance.filter((entry) => entry.fieldKey !== p.fieldKey);
    next.provenance.unshift({
      fieldKey: p.fieldKey,
      label: p.label,
      sourceFile: p.sourceFile,
      citation: p.citation,
      extractedAt: now,
      valueSummary: p.proposedDisplay,
    });
  }

  return next;
}
