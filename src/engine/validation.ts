import type { FeasibilityInputs } from './types';

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB strict commercial cap
export const ALLOWED_UPLOAD_EXTENSIONS = [
  '.pdf',
  '.xlsx',
  '.xls',
  '.csv',
  '.docx',
  '.json',
] as const;

export const MIN_HORIZON_MONTHS = 1;
export const MAX_HORIZON_MONTHS = 84;
export const MIN_LOTS_UNITS = 1;
export const MAX_LOTS_UNITS = 5000;
export const MAX_SCENARIOS = 4;

export function validateEmailInput(email: string): string | null {
  const clean = email.trim();
  if (!clean) return 'Enter your email address.';
  if (clean.length > 180) return 'Email address is too long.';
  const pattern = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  if (!pattern.test(clean)) {
    return 'Enter a valid email address (for example, name@company.com.au).';
  }
  return null;
}

export function validateDealNameInput(name: string): string | null {
  const clean = name.trim();
  if (!clean) return 'Enter a deal name before saving.';
  if (clean.length > 160) return 'Deal name must be 160 characters or fewer.';
  if (!/[a-zA-Z0-9]/.test(clean)) {
    return 'Deal name must contain letters or numbers rather than symbols only.';
  }
  return null;
}

export function validatePromptInput(prompt: string): string | null {
  const clean = prompt.trim();
  if (!clean) return 'Enter a deal command or question.';
  if (clean.length > 1000) return 'Command must be 1,000 characters or fewer.';
  if (!/[a-zA-Z0-9]/.test(clean)) {
    return 'Enter a plain-English deal command using letters or numbers.';
  }
  return null;
}

export function validateNumericField(
  raw: string | number,
  options: {
    label: string;
    min: number;
    max: number;
    allowZero?: boolean;
  },
): { value: number | null; error: string | null } {
  if (typeof raw === 'string' && raw.trim() === '') {
    return { value: null, error: `${options.label} is required.` };
  }
  const num = typeof raw === 'number' ? raw : Number(raw.replace(/[$,%\s,]/g, ''));
  if (!Number.isFinite(num)) {
    return { value: null, error: `${options.label} must be a valid number.` };
  }
  if (num < options.min || (!options.allowZero && options.min === 0 && num <= 0)) {
    return {
      value: null,
      error: `${options.label} must be at least ${options.min.toLocaleString('en-AU')}.`,
    };
  }
  if (num > options.max) {
    return {
      value: null,
      error: `${options.label} cannot exceed ${options.max.toLocaleString('en-AU')}.`,
    };
  }
  return { value: num, error: null };
}

export function validateUploadFile(file: { name: string; size: number }): string | null {
  if (!file || !file.name) {
    return 'Select a valid deal document to ingest.';
  }
  if (file.size <= 0) {
    return `"${file.name}" is empty (0 bytes) and cannot be parsed.`;
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return `"${file.name}" exceeds the 25 MB upload limit. Split or compress the file and retry.`;
  }
  const lower = file.name.toLowerCase();
  const allowed = ALLOWED_UPLOAD_EXTENSIONS.some((ext) => lower.endsWith(ext));
  if (!allowed) {
    return `Unsupported file type for "${file.name}". Allowed formats: ${ALLOWED_UPLOAD_EXTENSIONS.join(', ')}.`;
  }
  return null;
}

export interface DealValidationIssue {
  field: string;
  message: string;
}

export function validateFeasibilityInputs(inputs: FeasibilityInputs): DealValidationIssue[] {
  const issues: DealValidationIssue[] = [];
  const nameErr = validateDealNameInput(inputs.projectName);
  if (nameErr) issues.push({ field: 'projectName', message: nameErr });

  if (!Number.isFinite(inputs.landPriceAud) || inputs.landPriceAud < 0) {
    issues.push({ field: 'landPriceAud', message: 'Land price cannot be negative.' });
  }
  if (!Number.isFinite(inputs.grossAreaSqm) || inputs.grossAreaSqm <= 0) {
    issues.push({ field: 'grossAreaSqm', message: 'Site area (m²) must be greater than zero.' });
  }
  if (
    !Number.isFinite(inputs.horizonMonths) ||
    inputs.horizonMonths < MIN_HORIZON_MONTHS ||
    inputs.horizonMonths > MAX_HORIZON_MONTHS
  ) {
    issues.push({
      field: 'horizonMonths',
      message: `Project horizon must be between ${MIN_HORIZON_MONTHS} and ${MAX_HORIZON_MONTHS} months.`,
    });
  }
  if (
    !Number.isFinite(inputs.capitalStack.seniorInterestRatePct) ||
    inputs.capitalStack.seniorInterestRatePct < 0 ||
    inputs.capitalStack.seniorInterestRatePct > 40
  ) {
    issues.push({
      field: 'seniorInterestRatePct',
      message: 'Senior interest rate must be between 0% and 40%.',
    });
  }
  if (
    !Number.isFinite(inputs.capitalStack.seniorMaxPct) ||
    inputs.capitalStack.seniorMaxPct < 0 ||
    inputs.capitalStack.seniorMaxPct > 95
  ) {
    issues.push({
      field: 'seniorMaxPct',
      message: 'Senior debt cap must be between 0% and 95%.',
    });
  }

  let totalUnits = 0;
  for (const stage of inputs.stages) {
    totalUnits += Math.max(0, stage.lotsOrUnits);
    if (!Number.isFinite(stage.lotsOrUnits) || stage.lotsOrUnits < 1) {
      issues.push({
        field: `stage.${stage.id}.lotsOrUnits`,
        message: `${stage.name}: Yield must be at least 1 lot or unit.`,
      });
    }
    if (!Number.isFinite(stage.constructionRatePerSqmAud) || stage.constructionRatePerSqmAud < 0) {
      issues.push({
        field: `stage.${stage.id}.constructionRatePerSqmAud`,
        message: `${stage.name}: Build rate cannot be negative.`,
      });
    }
    if (!Number.isFinite(stage.avgSalePriceAud) || stage.avgSalePriceAud < 0) {
      issues.push({
        field: `stage.${stage.id}.avgSalePriceAud`,
        message: `${stage.name}: Sale price cannot be negative.`,
      });
    }
    if (!Number.isFinite(stage.constructionMonths) || stage.constructionMonths < 1 || stage.constructionMonths > MAX_HORIZON_MONTHS) {
      issues.push({
        field: `stage.${stage.id}.constructionMonths`,
        message: `${stage.name}: Construction duration must be between 1 and ${MAX_HORIZON_MONTHS} months.`,
      });
    }
  }

  if (totalUnits < MIN_LOTS_UNITS || totalUnits > MAX_LOTS_UNITS) {
    issues.push({
      field: 'totalLotsOrUnits',
      message: `Total project yield must be between ${MIN_LOTS_UNITS} and ${MAX_LOTS_UNITS.toLocaleString('en-AU')} lots/units.`,
    });
  }

  if (inputs.exitMode === 'btr') {
    if (!Number.isFinite(inputs.btr.stabilisedCapRatePct) || inputs.btr.stabilisedCapRatePct < 1 || inputs.btr.stabilisedCapRatePct > 20) {
      issues.push({
        field: 'btr.stabilisedCapRatePct',
        message: 'BTR stabilised cap rate must be between 1.0% and 20.0%.',
      });
    }
  }

  return issues;
}
