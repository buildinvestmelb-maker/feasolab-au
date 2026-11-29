import ExcelJS from 'exceljs';
import { strFromU8, unzipSync } from 'fflate';
import type {
  AustralianState,
  ExtractedFieldProposal,
  FeasibilityInputs,
} from '../../engine/types';
import { validateUploadFile } from '../../engine/validation';

export interface DocumentParseResult {
  fileName: string;
  fileType: string;
  pagesOrSheets: number;
  proposals: ExtractedFieldProposal[];
  excerpt: string;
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

async function readFileAsArrayBuffer(file: File): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === 'function') {
    return file.arrayBuffer();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(new Error(`Could not read "${file.name}".`));
    reader.readAsArrayBuffer(file);
  });
}

async function readFileAsText(file: File): Promise<string> {
  if (typeof file.text === 'function') {
    return file.text();
  }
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
    // Disable external worker requirement in offline/bundled browser environments cleanly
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
      if (text) {
        segments.push({ citation: `Page ${p}`, text });
      }
    }
    if (segments.length === 0) {
      throw new Error(
        `"${file.name}" contains no readable text (it may be a flat scanned image PDF).`,
      );
    }
    return segments;
  } catch (err) {
    // Fallback lightweight PDF stream text extraction for simple text PDFs when worker fails
    const rawText = new TextDecoder('latin1').decode(new Uint8Array(buf));
    const matches = Array.from(rawText.matchAll(/\(([^()]{3,200})\)\s*Tj/g))
      .map((m) => m[1])
      .join(' ')
      .trim();
    if (matches.length > 20) {
      return [{ citation: 'Page 1', text: matches }];
    }
    if (err instanceof Error && err.message.includes(file.name)) {
      throw err;
    }
    throw new Error(
      `Could not parse "${file.name}". Ensure the PDF is unlocked and not corrupted.`,
    );
  }
}

async function extractSpreadsheetSegments(file: File): Promise<TextSegment[]> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.csv')) {
    const text = (await readFileAsText(file)).trim();
    if (!text) {
      throw new Error(`"${file.name}" is empty and contains no rows to parse.`);
    }
    const lines = text.split(/\r?\n/).slice(0, 250);
    return lines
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
        segments.push({
          citation: `${sheet.name}!R${rowNumber}`,
          text: cells.join(' | '),
        });
      }
    });
  });

  if (segments.length === 0) {
    throw new Error(`"${file.name}" has no populated worksheet cells.`);
  }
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
    return paragraphs.slice(0, 200).map((text, idx) => ({
      citation: `Paragraph ${idx + 1}`,
      text,
    }));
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
    pushProp(
      'lotsOrUnits',
      'Yield (Lots / Units)',
      `${current.stages[0]?.lotsOrUnits ?? 0}`,
      Math.round(mass.dwellingYield),
      `${Math.round(mass.dwellingYield)} units`,
      'JSON $.massing.dwellingYield',
    );
  }
  if (mass && typeof mass.grossFloorAreaSqm === 'number' && mass.grossFloorAreaSqm > 0) {
    pushProp(
      'gfaSqm',
      'Gross Floor Area (m²)',
      `${current.stages[0]?.gfaSqm ?? 0} m²`,
      Math.round(mass.grossFloorAreaSqm),
      `${Math.round(mass.grossFloorAreaSqm).toLocaleString('en-AU')} m²`,
      'JSON $.massing.grossFloorAreaSqm',
    );
  }
  const feas = parsed.feasibility as Record<string, unknown> | undefined;
  if (feas && typeof feas.constructionCostPerSqmAud === 'number' && feas.constructionCostPerSqmAud > 0) {
    pushProp(
      'constructionRatePerSqmAud',
      'Build Rate ($/m² GFA)',
      formatAud(current.stages[0]?.constructionRatePerSqmAud ?? 0),
      Math.round(feas.constructionCostPerSqmAud),
      `${formatAud(feas.constructionCostPerSqmAud)}/m²`,
      'JSON $.feasibility.constructionCostPerSqmAud',
    );
  }

  if (proposals.length === 0) {
    throw new Error(
      `No recognised SiteProject or feasibility fields found inside "${file.name}".`,
    );
  }

  return {
    fileName: file.name,
    fileType: 'JSON',
    pagesOrSheets: 1,
    proposals,
    excerpt: raw.slice(0, 280),
  };
}

function extractProposalsFromSegments(
  fileName: string,
  segments: TextSegment[],
  current: FeasibilityInputs,
): ExtractedFieldProposal[] {
  const proposals: ExtractedFieldProposal[] = [];
  const seen = new Set<string>();
  const stage0 = current.stages[0];

  const addProposal = (
    fieldKey: string,
    label: string,
    currentDisplay: string,
    proposedValue: string | number,
    proposedDisplay: string,
    citation: string,
    confidence: 'high' | 'medium',
  ) => {
    if (seen.has(fieldKey)) return;
    seen.add(fieldKey);
    proposals.push({
      id: `prop-${fieldKey}-${Date.now()}-${proposals.length}`,
      fieldKey,
      label,
      currentDisplay,
      proposedDisplay,
      proposedValue,
      sourceFile: fileName,
      citation,
      confidence,
      accepted: true,
    });
  };

  for (const seg of segments) {
    const t = seg.text;

    // 1. State detection
    const stateMatch = t.match(/\b(NSW|VIC|QLD|WA|SA|TAS|ACT|NT)\s+\d{4}\b/);
    if (stateMatch) {
      const st = stateMatch[1] as AustralianState;
      addProposal('state', 'State / Jurisdiction', current.state, st, st, seg.citation, 'high');
    }

    // 2. Land / Purchase Price
    const landMatch = t.match(
      /(?:land\s*(?:price|cost|acquisition|value)|purchase\s*price|asking\s*price|contract\s*price)[^$\d]{0,28}(\$?\s*\d[\d,]*(?:\.\d+)?\s*[mk]?)/i,
    );
    if (landMatch) {
      const val = parseAustralianMoney(landMatch[1]);
      if (val && val >= 50_000 && val <= 2_000_000_000) {
        addProposal(
          'landPriceAud',
          'Land Acquisition Price',
          formatAud(current.landPriceAud),
          val,
          formatAud(val),
          seg.citation,
          'high',
        );
      }
    }

    // 3. Site Area (sqm or ha)
    const siteSqmMatch = t.match(
      /(?:site\s*area|land\s*area|lot\s*area|gross\s*area)[^\d]{0,24}(\d[\d,]*(?:\.\d+)?)\s*(?:m2|m²|sqm|sq\.?\s*m)/i,
    );
    if (siteSqmMatch) {
      const area = Math.round(Number(siteSqmMatch[1].replace(/,/g, '')));
      if (Number.isFinite(area) && area >= 80 && area <= 5_000_000) {
        addProposal(
          'grossAreaSqm',
          'Gross Site Area (m²)',
          `${current.grossAreaSqm.toLocaleString('en-AU')} m²`,
          area,
          `${area.toLocaleString('en-AU')} m²`,
          seg.citation,
          'high',
        );
      }
    } else {
      const siteHaMatch = t.match(
        /(?:site\s*area|land\s*area)[^\d]{0,20}(\d+(?:\.\d+)?)\s*(?:ha|hectares?)/i,
      );
      if (siteHaMatch) {
        const area = Math.round(Number(siteHaMatch[1]) * 10_000);
        if (Number.isFinite(area) && area >= 500) {
          addProposal(
            'grossAreaSqm',
            'Gross Site Area (m²)',
            `${current.grossAreaSqm.toLocaleString('en-AU')} m²`,
            area,
            `${area.toLocaleString('en-AU')} m² (${siteHaMatch[1]} ha)`,
            seg.citation,
            'high',
          );
        }
      }
    }

    // 4. Lots / Dwellings / Units Yield
    const yieldMatch = t.match(
      /(?:yield|total\s*(?:lots|units|apartments|dwellings|townhouses)|proposed)[^\d]{0,22}(\d{1,4})\s*(?:lots|units|apartments|dwellings|townhouses)/i,
    ) ?? t.match(/\b(\d{1,4})\s*(?:apartments|townhouses|residential\s+lots|dwellings)\b/i);
    if (yieldMatch && stage0) {
      const count = Number(yieldMatch[1]);
      if (Number.isFinite(count) && count >= 1 && count <= 5000) {
        addProposal(
          'lotsOrUnits',
          'Yield (Lots / Units)',
          `${stage0.lotsOrUnits}`,
          count,
          `${count} lots/units`,
          seg.citation,
          'high',
        );
      }
    }

    // 5. GFA / NSA
    const gfaMatch = t.match(
      /(?:gfa|gross\s*floor\s*area)[^\d]{0,20}(\d[\d,]*(?:\.\d+)?)\s*(?:m2|m²|sqm)?/i,
    );
    if (gfaMatch && stage0) {
      const gfa = Math.round(Number(gfaMatch[1].replace(/,/g, '')));
      if (Number.isFinite(gfa) && gfa >= 50 && gfa <= 500_000) {
        addProposal(
          'gfaSqm',
          'Gross Floor Area (GFA)',
          `${stage0.gfaSqm.toLocaleString('en-AU')} m²`,
          gfa,
          `${gfa.toLocaleString('en-AU')} m²`,
          seg.citation,
          'high',
        );
      }
    }

    const nsaMatch = t.match(
      /(?:nsa|net\s*saleable\s*area|nla|net\s*lettable\s*area)[^\d]{0,20}(\d[\d,]*(?:\.\d+)?)\s*(?:m2|m²|sqm)?/i,
    );
    if (nsaMatch && stage0) {
      const nsa = Math.round(Number(nsaMatch[1].replace(/,/g, '')));
      if (Number.isFinite(nsa) && nsa >= 40 && nsa <= 500_000) {
        addProposal(
          'nsaSqm',
          'Net Saleable Area (NSA)',
          `${stage0.nsaSqm.toLocaleString('en-AU')} m²`,
          nsa,
          `${nsa.toLocaleString('en-AU')} m²`,
          seg.citation,
          'high',
        );
      }
    }

    // 6. Construction Rate $/m²
    const buildRateMatch = t.match(
      /(?:construction\s*rate|build\s*rate|qs\s*rate|building\s*cost)[^$\d]{0,26}\$?\s*(\d[\d,]{2,5})\s*(?:\/\s*m2|\/\s*m²|per\s*sqm|\/\s*sqm)?/i,
    );
    if (buildRateMatch && stage0) {
      const rate = Math.round(Number(buildRateMatch[1].replace(/,/g, '')));
      if (Number.isFinite(rate) && rate >= 250 && rate <= 25_000) {
        addProposal(
          'constructionRatePerSqmAud',
          'Build Rate ($/m² GFA)',
          `${formatAud(stage0.constructionRatePerSqmAud)}/m²`,
          rate,
          `${formatAud(rate)}/m²`,
          seg.citation,
          'high',
        );
      }
    }

    // 7. Average End Sale Price per Unit / Lot
    const salePriceMatch = t.match(
      /(?:average\s*sale\s*price|avg\.?\s*price|end\s*sale\s*price|price\s*per\s*(?:lot|unit))[^$\d]{0,24}(\$?\s*\d[\d,]*(?:\.\d+)?\s*[mk]?)/i,
    );
    if (salePriceMatch && stage0) {
      const price = parseAustralianMoney(salePriceMatch[1]);
      if (price && price >= 80_000 && price <= 25_000_000) {
        addProposal(
          'avgSalePriceAud',
          'Average End Sale Price',
          formatAud(stage0.avgSalePriceAud),
          price,
          formatAud(price),
          seg.citation,
          'high',
        );
      }
    }

    // 8. Settlement Terms (Months)
    const settleMatch = t.match(
      /(?:settlement|deferred\s*settlement)[^\d]{0,20}(\d{1,2})\s*(?:months?|mos?)/i,
    );
    if (settleMatch) {
      const mo = Number(settleMatch[1]);
      if (Number.isFinite(mo) && mo >= 0 && mo <= 48) {
        addProposal(
          'landSettlementMonth',
          'Land Settlement Month',
          `Month ${current.landSettlementMonth}`,
          mo,
          `Month ${mo}`,
          seg.citation,
          'medium',
        );
      }
    }

    // 9. Deposit %
    const depMatch = t.match(/deposit[^\d]{0,16}(\d{1,2}(?:\.\d+)?)\s*%/i);
    if (depMatch) {
      const pct = Number(depMatch[1]);
      if (Number.isFinite(pct) && pct >= 0 && pct <= 50) {
        addProposal(
          'landDepositPct',
          'Land Deposit %',
          `${current.landDepositPct}%`,
          pct,
          `${pct}%`,
          seg.citation,
          'medium',
        );
      }
    }

    // 10. Car Parking Bays
    const baysMatch = t.match(/(\d{1,4})\s*(?:car\s*(?:bays|spaces|parks)|parking\s*spaces)/i);
    if (baysMatch && stage0) {
      const bays = Number(baysMatch[1]);
      if (Number.isFinite(bays) && bays >= 0 && bays <= 3000) {
        addProposal(
          'carBays',
          'Car Parking Bays',
          `${stage0.carBays}`,
          bays,
          `${bays} bays`,
          seg.citation,
          'medium',
        );
      }
    }

    // 11. Senior Interest Rate %
    const rateMatch = t.match(
      /(?:interest\s*rate|senior\s*rate|debt\s*rate)[^\d]{0,20}(\d{1,2}(?:\.\d+)?)\s*%/i,
    );
    if (rateMatch) {
      const rate = Number(rateMatch[1]);
      if (Number.isFinite(rate) && rate >= 1 && rate <= 25) {
        addProposal(
          'seniorInterestRatePct',
          'Senior Interest Rate',
          `${current.capitalStack.seniorInterestRatePct}%`,
          rate,
          `${rate}% p.a.`,
          seg.citation,
          'medium',
        );
      }
    }
  }

  return proposals;
}

/**
 * Browser-native Zero-Entry Document Ingestion Engine.
 * Validates file type/size strictly, extracts page/sheet-cited assumptions,
 * and returns proposals for explicit human review (never overwrites silently).
 */
export async function parseDealDocument(
  file: File,
  currentInputs: FeasibilityInputs,
): Promise<DocumentParseResult> {
  const err = validateUploadFile(file);
  if (err) {
    throw new Error(err);
  }

  const lower = file.name.toLowerCase();
  if (lower.endsWith('.json')) {
    return extractJsonProposals(file, currentInputs);
  }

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

  const proposals = extractProposalsFromSegments(file.name, segments, currentInputs);
  const excerpt = segments
    .slice(0, 6)
    .map((s) => `${s.citation}: ${s.text}`)
    .join('\n')
    .slice(0, 900);

  return {
    fileName: file.name,
    fileType,
    pagesOrSheets: segments.length,
    proposals,
    excerpt,
  };
}

/**
 * Applies only user-accepted proposals cleanly into FeasibilityInputs
 * and appends permanent source citations to the provenance ledger.
 */
export function applyAcceptedProposals(
  inputs: FeasibilityInputs,
  proposals: ExtractedFieldProposal[],
): FeasibilityInputs {
  const accepted = proposals.filter((p) => p.accepted);
  if (accepted.length === 0) return inputs;

  let next: FeasibilityInputs = {
    ...inputs,
    stages: inputs.stages.map((s) => ({ ...s })),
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
        if (typeof val === 'number') next.landPriceAud = Math.max(0, val);
        break;
      case 'grossAreaSqm':
        if (typeof val === 'number') {
          next.grossAreaSqm = Math.max(80, val);
          next.netDevelopableAreaSqm = Math.min(next.netDevelopableAreaSqm, next.grossAreaSqm);
        }
        break;
      case 'landSettlementMonth':
        if (typeof val === 'number') next.landSettlementMonth = Math.max(0, Math.round(val));
        break;
      case 'landDepositPct':
        if (typeof val === 'number') next.landDepositPct = Math.min(100, Math.max(0, val));
        break;
      case 'seniorInterestRatePct':
        if (typeof val === 'number') {
          next.capitalStack.seniorInterestRatePct = Math.min(35, Math.max(0, val));
        }
        break;
      case 'lotsOrUnits':
        if (typeof val === 'number' && next.stages[0]) {
          next.stages[0].lotsOrUnits = Math.max(1, Math.round(val));
        }
        break;
      case 'gfaSqm':
        if (typeof val === 'number' && next.stages[0]) {
          next.stages[0].gfaSqm = Math.max(1, Math.round(val));
        }
        break;
      case 'nsaSqm':
        if (typeof val === 'number' && next.stages[0]) {
          next.stages[0].nsaSqm = Math.max(1, Math.round(val));
        }
        break;
      case 'constructionRatePerSqmAud':
        if (typeof val === 'number' && next.stages[0]) {
          next.stages[0].constructionRatePerSqmAud = Math.max(0, Math.round(val));
        }
        break;
      case 'avgSalePriceAud':
        if (typeof val === 'number' && next.stages[0]) {
          next.stages[0].avgSalePriceAud = Math.max(0, Math.round(val));
        }
        break;
      case 'carBays':
        if (typeof val === 'number' && next.stages[0]) {
          next.stages[0].carBays = Math.max(0, Math.round(val));
        }
        break;
      default:
        break;
    }

    // Upsert provenance citation for this field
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
