import { useEffect, useState } from 'react';
import { validateNumericField } from '../engine/validation';

interface NumericInputProps {
  id: string;
  label: string;
  unit?: string;
  value: number;
  min?: number;
  max?: number;
  allowZero?: boolean;
  step?: number;
  disabled?: boolean;
  citation?: string;
  onValidChange: (nextValue: number) => void;
}

export function NumericInput({
  id,
  label,
  unit,
  value,
  min = 0,
  max = 2_000_000_000,
  allowZero = true,
  step = 1,
  disabled = false,
  citation,
  onValidChange,
}: NumericInputProps) {
  const [draft, setDraft] = useState<string>(String(value));
  const [error, setError] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setDraft(String(value));
      setError(null);
    }
  }, [value, focused]);

  const handleChange = (raw: string) => {
    setDraft(raw);
    const check = validateNumericField(raw, { label, min, max, allowZero });
    if (check.error) {
      setError(check.error);
      return;
    }
    setError(null);
    if (check.value !== null && check.value !== value) {
      onValidChange(check.value);
    }
  };

  const handleBlur = () => {
    setFocused(false);
    const check = validateNumericField(draft, { label, min, max, allowZero });
    if (check.error) {
      setError(check.error);
    } else if (check.value !== null) {
      setDraft(String(check.value));
      setError(null);
    }
  };

  return (
    <div className="field">
      <label className="field-label" htmlFor={id}>
        <span>{label}</span>
        <span className="field-unit">
          {citation ? `${citation} · ` : ''}
          {unit ?? ''}
        </span>
      </label>
      <input
        id={id}
        type="text"
        inputMode="decimal"
        className={`input mono${error ? ' invalid' : ''}`}
        value={draft}
        disabled={disabled}
        data-step={step}
        aria-invalid={error ? 'true' : 'false'}
        aria-describedby={error ? `${id}-err` : undefined}
        onFocus={() => setFocused(true)}
        onChange={(e) => handleChange(e.target.value)}
        onBlur={handleBlur}
      />
      {error && (
        <span id={`${id}-err`} className="field-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
