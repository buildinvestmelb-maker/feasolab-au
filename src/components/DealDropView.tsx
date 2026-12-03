import { useEffect, useRef, useState, type DragEvent } from 'react';
import {
  AlertTriangle,
  Check,
  FileSpreadsheet,
  Layers,
  Lock,
  Plus,
  SlidersHorizontal,
  Trash2,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import {
  applyUnitMixToInputs,
  AUSTRALIAN_STATE_LIST,
  buildDefaultUnitMix,
  buildStateFocusTemplate,
  MAX_HORIZON_MONTHS,
  TEMPLATE_FOCUSES,
  type TemplateFocusId,
} from '../engine';
import type {
  AustralianState,
  ExtractedFieldProposal,
  ExtractedRiskFlag,
  SCurveShape,
  UnitMixItem,
} from '../engine/types';
import {
  FEASO_PUSH_FEASIBILITY_WHILE_DIVERGED,
  getFeasoWhatIfDivergences,
} from '../bridge/protocol';
import type { CompanionAppId } from '../bridge/types';
import {
  applyAcceptedProposals,
  parseDealDocument,
} from '../engines/ingest/documentParser';
import { useFeasoStore } from '../store/useFeasoStore';
import { emitActivity, extractSafeFileExtension } from '../utils/activity';
import { formatAudCompact, formatAudExact } from '../utils/format';
import { NumericInput } from './NumericInput';

interface DealDropViewProps {
  onOpenCompanion: (appId: CompanionAppId) => void;
  onPushFeasibilityAnyway?: () => boolean;
  onOpenIntel: () => void;
  onNotice: (text: string, tone?: 'ok' | 'warn' | 'danger') => void;
  onRequestAuth: (reason?: string) => void;
}

export function DealDropView({
  onOpenCompanion,
  onPushFeasibilityAnyway,
  onOpenIntel,
  onNotice,
  onRequestAuth,
}: DealDropViewProps) {
  const inputs = useFeasoStore((s) => s.inputs);
  const derived = useFeasoStore((s) => s.derived);
  const density = useFeasoStore((s) => s.density);
  const embeddedInOS = useFeasoStore((s) => s.embeddedInOS);
  const lastSyncedApp = useFeasoStore((s) => s.lastSyncedApp);
  const osProject = useFeasoStore((s) => s.osProject);
  const resetUnownedInputsToOsProject = useFeasoStore((s) => s.resetUnownedInputsToOsProject);
  const whatIfDivergences = embeddedInOS ? getFeasoWhatIfDivergences(inputs, osProject) : [];
  const updateInputs = useFeasoStore((s) => s.updateInputs);
  const replaceInputs = useFeasoStore((s) => s.replaceInputs);
  const loadPreset = useFeasoStore((s) => s.loadPreset);
  const setTab = useFeasoStore((s) => s.setTab);

  // Cascading 2-step Template Selector (1. State -> 2. Focus)
  const [tplState, setTplState] = useState<AustralianState>(inputs.state);
  const [tplFocus, setTplFocus] = useState<TemplateFocusId>('apartments');

  useEffect(() => {
    setTplState(inputs.state);
  }, [inputs.state]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [ingesting, setIngesting] = useState(false);
  const [ingestError, setIngestError] = useState<string | null>(null);
  const [aiStatusNotice, setAiStatusNotice] = useState<string | null>(null);
  const [proposals, setProposals] = useState<ExtractedFieldProposal[]>([]);
  const [riskFlags, setRiskFlags] = useState<ExtractedRiskFlag[]>([]);
  const [parsedMeta, setParsedMeta] = useState<{
    fileName: string;
    fileType: string;
    provider: string;
    count: number;
  } | null>(null);
  const [showMixEditor, setShowMixEditor] = useState(false);
  const [lastManualPushKey, setLastManualPushKey] = useState<string | null>(null);
  const lastManualPushKeyRef = useRef<string | null>(null);

  const stage0 = inputs.stages[0];
  const cf = derived.cashflow;
  const qsAudit = derived.qsAudit;
  const currentManualPushKey = `${osProject?.identity.id ?? ''}:${inputs.state}:${inputs.storeys}:${stage0?.gfaSqm ?? 0}:${stage0?.constructionRatePerSqmAud ?? 0}:${Math.round(cf.totalDevelopmentCostAud)}:${Math.round(cf.grossRealisationAud)}:${Math.round(derived.reverseSolve.rlv.rlvAud)}`;
  const activeMix: UnitMixItem[] =
    inputs.unitMix && inputs.unitMix.length > 0 ? inputs.unitMix : buildDefaultUnitMix(inputs);

  const getCitation = (fieldKey: string) =>
    inputs.provenance.find((p) => p.fieldKey === fieldKey)?.citation;

  const handleLoadTemplate = (st: AustralianState, focus: TemplateFocusId) => {
    const built = buildStateFocusTemplate(st, focus);
    loadPreset(built);
    emitActivity('deal_template_loaded', `${st}:${built.assetClass}`, {
      state: st,
      assetClass: built.assetClass,
      focus,
    });
    const focusLabel = TEMPLATE_FOCUSES.find((f) => f.id === focus)?.label ?? focus;
    onNotice(`Loaded ${st} template: ${focusLabel}.`, 'ok');
  };

  const handleFile = async (file: File | undefined) => {
    if (!file || ingesting) return;
    setIngesting(true);
    setIngestError(null);
    setAiStatusNotice(null);
    try {
      const res = await parseDealDocument(file, inputs);
      const ext = extractSafeFileExtension(file.name);
      emitActivity('document_ingested', ext, {
        ext,
        provider: res.provider,
        fieldsCount: res.proposals.length,
      });
      setParsedMeta({
        fileName: res.fileName,
        fileType: res.fileType,
        provider: res.provider,
        count: res.pagesOrSheets,
      });
      setRiskFlags(res.riskFlags);
      if (res.aiAuthRequired) {
        onRequestAuth(res.aiNotice);
      } else if (res.aiOff) {
        const msg =
          res.aiNotice ||
          'AI is off. Deterministic feasibility, Monte Carlo, and exports remain available.';
        setAiStatusNotice(msg);
        onNotice(msg, 'warn');
      } else if (res.aiQuotaExceeded) {
        const msg =
          res.aiNotice ||
          'You have reached today’s AI usage limit. Deterministic feasibility and Monte Carlo remain unlimited.';
        setAiStatusNotice(msg);
        onNotice(msg, 'warn');
      } else if (res.aiNotice) {
        setAiStatusNotice(res.aiNotice);
        onNotice(res.aiNotice, 'warn');
      }
      if (res.proposals.length === 0) {
        setProposals([]);
        if (!res.aiOff) {
          setIngestError(
            `Parsed ${res.fileName} (${res.pagesOrSheets} segments) but detected no numeric feasibility fields. Adjust inputs manually or try a QS/IM schedule.`,
          );
        }
      } else {
        setProposals(res.proposals);
        if (!res.aiAuthRequired && !res.aiQuotaExceeded && !res.aiOff) {
          onNotice(
            `Extracted ${res.proposals.length} cited assumptions (${res.provider}) from ${res.fileName}.`,
            'ok',
          );
        }
      }
    } catch (err) {
      setProposals([]);
      setRiskFlags([]);
      setParsedMeta(null);
      setIngestError(
        err instanceof Error
          ? err.message
          : 'Could not read that file. Existing deal inputs remain untouched.',
      );
    } finally {
      setIngesting(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const runSampleImDrop = () => {
    const sampleCsv = [
      'Section,Commercial Term',
      `Property,188 Carlisle St Balaclava ${inputs.state} 3183`,
      'Land Price,$8,450,000',
      'Site Area,2350 m2',
      'Proposed Yield,48 apartments',
      'GFA,5120 m2',
      'NSA,4210 m2',
      'QS Construction Rate,$4,550 /m2',
      'Average Sale Price,$1,125,000',
      'Parking,58 car bays',
      'Special Condition,Put and Call Option with 12 months settlement; Margin Scheme applies',
      'DD Notice,Sewer easement along rear boundary; heritage overlay on streetfront facade',
    ].join('\n');
    const sampleFile = new File([sampleCsv], `Sample_IM_QS_${inputs.state}.csv`, {
      type: 'text/csv',
    });
    void handleFile(sampleFile);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    void handleFile(file);
  };

  const applyProposals = () => {
    const acceptedCount = proposals.filter((p) => p.accepted).length;
    if (acceptedCount === 0) {
      setProposals([]);
      return;
    }
    const next = applyAcceptedProposals(inputs, proposals);
    replaceInputs(next);
    setProposals([]);
    onNotice(`Applied ${acceptedCount} cited assumptions to active scenario.`, 'ok');
  };

  const updateMixRow = (idx: number, patch: Partial<UnitMixItem>) => {
    const nextMix = activeMix.map((item, i) => (i === idx ? { ...item, ...patch } : item));
    replaceInputs(applyUnitMixToInputs(inputs, nextMix));
  };

  const addStage = () => {
    if (inputs.stages.length >= 6 || !stage0) return;
    const prev = inputs.stages[inputs.stages.length - 1];
    const nextStart = Math.min(
      MAX_HORIZON_MONTHS - 6,
      prev.startMonth + Math.max(4, Math.round(prev.constructionMonths * 0.6)),
    );
    updateInputs((d) => ({
      ...d,
      stages: [
        ...d.stages,
        {
          ...prev,
          id: `stage-${d.stages.length + 1}`,
          name: `Stage ${d.stages.length + 1}`,
          startMonth: nextStart,
          salesStartMonth: Math.max(0, nextStart - 2),
        },
      ],
    }));
  };

  const removeStage = (id: string) => {
    if (inputs.stages.length <= 1) return;
    updateInputs((d) => ({
      ...d,
      stages: d.stages.filter((s) => s.id !== id),
    }));
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Cascading 2-Step Template Dropdown (1. State -> 2. Focus) + OS Bridge */}
      <div className="panel" style={{ padding: '10px 14px' }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span className="panel-code">DEAL TEMPLATE</span>
            <select
              id="template-state-select"
              className="select-compact mono"
              aria-label="Template State"
              value={tplState}
              onChange={(e) => {
                const nextSt = e.target.value as AustralianState;
                setTplState(nextSt);
                handleLoadTemplate(nextSt, tplFocus);
              }}
            >
              {AUSTRALIAN_STATE_LIST.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>

            <span className="subtle mono">→</span>

            <select
              id="template-focus-select"
              className="select-compact"
              aria-label="Template Development Focus"
              value={tplFocus}
              onChange={(e) => {
                const nextFocus = e.target.value as TemplateFocusId;
                setTplFocus(nextFocus);
                handleLoadTemplate(tplState, nextFocus);
              }}
            >
              {TEMPLATE_FOCUSES.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>

            <span className="mono subtle" style={{ fontSize: 11 }}>
              48 calibrated AU deals (8 states × 6 focuses)
            </span>
          </div>

          <div className="chip-row" aria-label="Lab Computer companion links">
            <span className="badge badge-neutral">
              {embeddedInOS
                ? `OS BRIDGE LIVE${lastSyncedApp ? ` · ${lastSyncedApp}` : ''}`
                : 'OS BRIDGE READY'}
            </span>
            {embeddedInOS && osProject && (
              whatIfDivergences.length > 0 ? (
                <>
                  <span
                    className="badge badge-amber"
                    title={`Local overrides (not written back to design/site): ${whatIfDivergences.join('; ')}`}
                  >
                    {FEASO_PUSH_FEASIBILITY_WHILE_DIVERGED
                      ? `Local what-if (${whatIfDivergences.length})`
                      : 'Local what-if, not saved to the project'}
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      lastManualPushKeyRef.current = null;
                      setLastManualPushKey(null);
                      resetUnownedInputsToOsProject();
                      onNotice('Reset site and design assumptions to the active Lab Computer project. Live feasibility sync resumed.', 'ok');
                    }}
                  >
                    Reset to project
                  </button>
                  {!FEASO_PUSH_FEASIBILITY_WHILE_DIVERGED && onPushFeasibilityAnyway && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={lastManualPushKey === currentManualPushKey}
                      onClick={() => {
                        if (
                          lastManualPushKeyRef.current === currentManualPushKey ||
                          lastManualPushKey === currentManualPushKey
                        ) {
                          return;
                        }
                        const pushed = onPushFeasibilityAnyway();
                        if (pushed) {
                          lastManualPushKeyRef.current = currentManualPushKey;
                          setLastManualPushKey(currentManualPushKey);
                          onNotice(
                            'Pushed feasibility snapshot to Lab Computer. Local GFA, storeys and state overrides remain local.',
                            'ok',
                          );
                        } else {
                          onNotice(
                            'Could not push feasibility right now. Check the Lab Computer bridge connection and try again.',
                            'warn',
                          );
                        }
                      }}
                    >
                      Push anyway
                    </button>
                  )}
                </>
              ) : (
                <span className="badge badge-ok" title="GFA, storeys and state match the active Lab Computer project">
                  Project mirror
                </span>
              )
            )}
            <button type="button" className="btn btn-sm" onClick={() => onOpenCompanion('cutsheet-au')}>
              CutSheet.lab
            </button>
            <button type="button" className="btn btn-sm" onClick={() => onOpenCompanion('homelab-au')}>
              Home.lab
            </button>
            <button type="button" className="btn btn-sm" onClick={() => onOpenCompanion('property-ai-academy')}>
              Academy.lab
            </button>
            <button type="button" className="btn btn-sm" onClick={() => onOpenCompanion('signcraft')}>
              Sign.lab
            </button>
            <button type="button" className="btn btn-sm" onClick={() => onOpenCompanion('site-hub')}>
              Site Hub
            </button>
          </div>
        </div>
      </div>

      {/* PRO MODE ONLY: Live Above-the-Fold Institutional Unit-Economics Telemetry Strip */}
      {density === 'pro' && (
        <div
          id="pro-telemetry-bar"
          className="panel"
          style={{
            padding: '10px 14px',
            borderColor: 'var(--amber)',
            background: 'var(--surface)',
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 10,
            }}
          >
            <span className="badge badge-amber">PRO TERMINAL ACTIVE · UNIT ECONOMICS</span>
            <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 12 }} className="mono">
              <span>
                Land/u:{' '}
                <strong>
                  {formatAudCompact(inputs.landPriceAud / Math.max(1, cf.totalLotsOrUnits))}
                </strong>
              </span>
              <span>
                Land/m²:{' '}
                <strong>
                  {formatAudExact(inputs.landPriceAud / Math.max(1, inputs.grossAreaSqm))}
                </strong>
              </span>
              <span>
                TDC/m² GFA: <strong>{formatAudExact(cf.costPerSqmGfaAud)}</strong>
              </span>
              <span>
                GRV/m² NSA: <strong>{formatAudExact(cf.revenuePerSqmNsaAud)}</strong>
              </span>
              <span>
                Profit/u:{' '}
                <strong className={cf.netProfitAud >= 0 ? 'positive' : 'negative'}>
                  {formatAudCompact(cf.netProfitAud / Math.max(1, cf.totalLotsOrUnits))}
                </strong>
              </span>
              <span>
                Delay Burn:{' '}
                <strong className="negative">
                  {formatAudExact(derived.holdingClock.dailyBurnAud)}/day
                </strong>
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Zero-Entry Document Ingestion with Verbatim Page Proofs & Contract Risk Flags */}
      <section className="panel" aria-labelledby="h-dropzone">
        <div className="panel-head">
          <h2 className="panel-title" id="h-dropzone">
            <span className="panel-code">01-A</span>
            Zero-Entry AI Document Extraction (Verbatim Page Proofs + DD Risk Flags)
          </h2>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <button
              id="load-sample-im-btn"
              type="button"
              className="btn btn-sm"
              disabled={ingesting}
              onClick={runSampleImDrop}
            >
              <SlidersHorizontal size={12} color="var(--amber)" /> Test Sample IM / QS
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={onOpenIntel}
            >
              AI Intel ({derived.intel.conviction.overall}/100)
            </button>
          </div>
        </div>

        <div
          id="doc-dropzone"
          className={`dropzone${dragging ? ' dragging' : ''}`}
          role="button"
          tabIndex={0}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          onClick={() => fileInputRef.current?.click()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Upload size={18} color="var(--amber)" />
            <div>
              <div style={{ fontWeight: 600 }}>
                Drop IM, Contract of Sale, QS Cost Plan, or Sales Schedule
              </div>
              <div className="muted" style={{ fontSize: 12 }}>
                PDF · XLSX · XLS · CSV · DOCX · JSON (max 25 MB) — extracts assumptions, GST Margin Scheme / Put &amp; Call clauses, and DD red flags with verbatim proofs.
              </div>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={ingesting}
            onClick={(e) => {
              e.stopPropagation();
              fileInputRef.current?.click();
            }}
          >
            <FileSpreadsheet size={14} />
            {ingesting ? 'Extracting…' : 'Select File'}
          </button>
          <input
            ref={fileInputRef}
            id="doc-upload-input"
            type="file"
            accept=".pdf,.xlsx,.xls,.csv,.docx,.json"
            style={{ display: 'none' }}
            onChange={(e) => void handleFile(e.target.files?.[0])}
          />
        </div>

        {aiStatusNotice && (
          <div className="banner banner-warn" role="status">
            <span>{aiStatusNotice}</span>
            <button type="button" className="btn btn-sm" onClick={() => setAiStatusNotice(null)}>
              Dismiss
            </button>
          </div>
        )}

        {ingestError && (
          <div className="banner banner-danger" role="alert">
            <span>{ingestError}</span>
            <button type="button" className="btn btn-sm" onClick={() => setIngestError(null)}>
              Dismiss
            </button>
          </div>
        )}

        {riskFlags.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {riskFlags.map((rf) => (
              <div
                key={rf.id}
                className={`banner ${rf.severity === 'breach' ? 'banner-danger' : rf.severity === 'warn' ? 'banner-warn' : ''}`}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                  <AlertTriangle size={14} />
                  <strong>{rf.title}</strong> ({rf.citation}): <span className="muted">"{rf.snippet}"</span>
                </span>
              </div>
            ))}
          </div>
        )}

        {proposals.length > 0 && parsedMeta && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="banner banner-ok">
              <span>
                <strong>{parsedMeta.fileName}</strong> ({parsedMeta.fileType} · {parsedMeta.provider} · {parsedMeta.count} segments)
              </span>
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  id="apply-extracted-btn"
                  className="btn btn-primary btn-sm"
                  onClick={applyProposals}
                >
                  <Check size={14} /> Apply Accepted ({proposals.filter((p) => p.accepted).length})
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    setProposals([]);
                    setRiskFlags([]);
                  }}
                >
                  <X size={14} /> Discard
                </button>
              </div>
            </div>

            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Use</th>
                    <th>Field</th>
                    <th>Current</th>
                    <th>Extracted</th>
                    <th>Citation</th>
                    <th>Verbatim Proof Excerpt</th>
                  </tr>
                </thead>
                <tbody>
                  {proposals.map((p) => (
                    <tr key={p.id}>
                      <td>
                        <input
                          type="checkbox"
                          checked={p.accepted}
                          aria-label={`Accept ${p.label}`}
                          onChange={(e) =>
                            setProposals((prev) =>
                              prev.map((item) =>
                                item.id === p.id ? { ...item, accepted: e.target.checked } : item,
                              ),
                            )
                          }
                        />
                      </td>
                      <td style={{ fontWeight: 600 }}>{p.label}</td>
                      <td className="num muted">{p.currentDisplay}</td>
                      <td className="num" style={{ color: 'var(--amber)', fontWeight: 700 }}>
                        {p.proposedDisplay}
                      </td>
                      <td className="mono">{p.citation}</td>
                      <td className="wrap muted" style={{ fontSize: 11.5 }}>
                        {p.proofSnippet ? `"${p.proofSnippet}"` : p.sourceFile}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* Core Underwriting Inputs (2-Column Lean Grid) */}
      <div className="grid-2">
        {/* Column 1: Site & Land Acquisition */}
        <section className="panel" aria-labelledby="h-land">
          <div className="panel-head">
            <h2 className="panel-title" id="h-land">
              <span className="panel-code">01-B</span>
              Site, Land &amp; Acquisition Terms
            </h2>
            <span className="mono muted" style={{ fontSize: 11 }}>
              Duty {formatAudCompact(cf.stampDuty.totalDutyAud)} ({cf.stampDuty.effectiveRatePct.toFixed(2)}%)
            </span>
          </div>

          <div className="field-grid">
            <NumericInput
              id="input-land-price"
              label="Land Acquisition Price"
              unit="AUD"
              value={inputs.landPriceAud}
              min={0}
              max={2_000_000_000}
              citation={getCitation('landPriceAud')}
              onValidChange={(v) => updateInputs((d) => ({ ...d, landPriceAud: v }))}
            />
            <NumericInput
              id="input-site-area"
              label="Gross Site Area"
              unit="m²"
              value={inputs.grossAreaSqm}
              min={80}
              max={5_000_000}
              allowZero={false}
              citation={getCitation('grossAreaSqm')}
              onValidChange={(v) =>
                updateInputs((d) => ({
                  ...d,
                  grossAreaSqm: v,
                  netDevelopableAreaSqm: Math.min(d.netDevelopableAreaSqm, v),
                }))
              }
            />
            <NumericInput
              id="input-settle-month"
              label="Land Settlement Month"
              unit="mo"
              value={inputs.landSettlementMonth}
              min={0}
              max={48}
              citation={getCitation('landSettlementMonth')}
              onValidChange={(v) =>
                updateInputs((d) => ({ ...d, landSettlementMonth: Math.round(v) }))
              }
            />
            <NumericInput
              id="input-deposit-pct"
              label="Land Deposit"
              unit="%"
              value={inputs.landDepositPct}
              min={0}
              max={100}
              citation={getCitation('landDepositPct')}
              onValidChange={(v) => updateInputs((d) => ({ ...d, landDepositPct: v }))}
            />
          </div>

          <div className="toggle-row">
            <span>Put &amp; Call Option (Credit option fee toward settlement)</span>
            <input
              id="toggle-put-call"
              type="checkbox"
              checked={inputs.putCallOptionEnabled}
              onChange={(e) =>
                updateInputs((d) => ({ ...d, putCallOptionEnabled: e.target.checked }))
              }
            />
          </div>

          {inputs.putCallOptionEnabled && (
            <NumericInput
              id="input-option-fee"
              label="Option Fee (Month 0, Credited)"
              unit="AUD"
              value={inputs.optionFeeAud}
              min={0}
              max={200_000_000}
              onValidChange={(v) => updateInputs((d) => ({ ...d, optionFeeAud: v }))}
            />
          )}

          <div className="field-grid">
            <div className="field">
              <label className="field-label" htmlFor="input-address">
                Site Address
              </label>
              <input
                id="input-address"
                type="text"
                className="input"
                value={inputs.address}
                onChange={(e) =>
                  updateInputs((d) => ({ ...d, address: e.target.value }), false)
                }
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="input-notes">
                Confidential Deal Note
              </label>
              <input
                id="input-notes"
                type="text"
                className="input"
                value={inputs.notes}
                placeholder="Vendor terms, DA notes..."
                onChange={(e) =>
                  updateInputs((d) => ({ ...d, notes: e.target.value }), false)
                }
              />
            </div>
          </div>

          {density === 'pro' && (
            <div className="field-grid">
              <NumericInput
                id="input-nda-area"
                label="Net Developable Area (NDA)"
                unit="m²"
                value={inputs.netDevelopableAreaSqm}
                min={50}
                max={inputs.grossAreaSqm}
                onValidChange={(v) => updateInputs((d) => ({ ...d, netDevelopableAreaSqm: v }))}
              />
              <NumericInput
                id="input-acq-legal"
                label="Acquisition Legal & DD"
                unit="AUD"
                value={inputs.legalAcquisitionFeesAud}
                min={0}
                max={10_000_000}
                onValidChange={(v) => updateInputs((d) => ({ ...d, legalAcquisitionFeesAud: v }))}
              />
              <NumericInput
                id="input-horizon"
                label="Model Horizon"
                unit="mo (max 84)"
                value={inputs.horizonMonths}
                min={6}
                max={MAX_HORIZON_MONTHS}
                onValidChange={(v) =>
                  updateInputs((d) => ({ ...d, horizonMonths: Math.round(v) }))
                }
              />
              <NumericInput
                id="input-sunset"
                label="Pre-Sale Sunset Limit"
                unit="mo"
                value={inputs.sunsetClauseMonths}
                min={6}
                max={84}
                onValidChange={(v) =>
                  updateInputs((d) => ({ ...d, sunsetClauseMonths: Math.round(v) }))
                }
              />
              <NumericInput
                id="input-storeys"
                label="Building Storeys"
                unit="levels"
                value={inputs.storeys}
                min={1}
                max={80}
                onValidChange={(v) =>
                  updateInputs((d) => ({ ...d, storeys: Math.round(v) }))
                }
              />
              <NumericInput
                id="input-da-fees"
                label="DA & Authority Fees"
                unit="AUD"
                value={inputs.daApprovalFeesAud}
                min={0}
                max={10_000_000}
                onValidChange={(v) => updateInputs((d) => ({ ...d, daApprovalFeesAud: v }))}
              />
            </div>
          )}
        </section>

        {/* Column 2: Product Mix, Construction & BTS/BTR Revenue */}
        <section className="panel" aria-labelledby="h-revenue">
          <div className="panel-head">
            <h2 className="panel-title" id="h-revenue">
              <span className="panel-code">01-C</span>
              Yield, Construction &amp; {inputs.exitMode === 'btr' ? 'BTR Income' : 'Sales Revenue'}
            </h2>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button
                type="button"
                className={`badge ${
                  qsAudit.overallStatus === 'aligned'
                    ? 'badge-ok'
                    : qsAudit.overallStatus === 'caution'
                      ? 'badge-warn'
                      : 'badge-danger'
                }`}
                style={{ border: 'none', cursor: 'pointer' }}
                onClick={() => setTab('solve')}
                title={`${inputs.state} QS Build Band: $${qsAudit.expectedBuildLowPerSqm}–$${qsAudit.expectedBuildHighPerSqm}/m²`}
              >
                QS: {qsAudit.overallStatus}
              </button>
              <button
                id="toggle-mix-btn"
                type="button"
                className={`btn btn-sm${showMixEditor ? ' btn-primary' : ''}`}
                onClick={() => setShowMixEditor((prev) => !prev)}
              >
                <Layers size={12} /> {showMixEditor ? 'Hide Mix' : 'Unit Mix'}
              </button>
            </div>
          </div>

          {showMixEditor && (
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Typology</th>
                    <th className="num">Count</th>
                    <th className="num">NSA m²</th>
                    <th className="num">Price ($)</th>
                    <th className="num">Bays/u</th>
                  </tr>
                </thead>
                <tbody>
                  {activeMix.map((row, idx) => (
                    <tr key={row.id}>
                      <td style={{ fontWeight: 600 }}>{row.label}</td>
                      <td className="num">
                        <input
                          type="number"
                          min={0}
                          max={2000}
                          className="input mono"
                          style={{ width: 64, minHeight: 28, padding: '2px 6px' }}
                          value={row.count}
                          onChange={(e) =>
                            updateMixRow(idx, { count: Math.max(0, Math.round(Number(e.target.value) || 0)) })
                          }
                        />
                      </td>
                      <td className="num">
                        <input
                          type="number"
                          min={15}
                          max={5000}
                          className="input mono"
                          style={{ width: 68, minHeight: 28, padding: '2px 6px' }}
                          value={row.avgNsaSqm}
                          onChange={(e) =>
                            updateMixRow(idx, { avgNsaSqm: Math.max(15, Number(e.target.value) || 15) })
                          }
                        />
                      </td>
                      <td className="num">
                        <input
                          type="number"
                          min={50000}
                          step={25000}
                          className="input mono"
                          style={{ width: 102, minHeight: 28, padding: '2px 6px' }}
                          value={row.salePriceAud}
                          onChange={(e) =>
                            updateMixRow(idx, { salePriceAud: Math.max(0, Number(e.target.value) || 0) })
                          }
                        />
                      </td>
                      <td className="num">
                        <input
                          type="number"
                          min={0}
                          max={6}
                          step={0.25}
                          className="input mono"
                          style={{ width: 60, minHeight: 28, padding: '2px 6px' }}
                          value={row.carBaysPerUnit}
                          onChange={(e) =>
                            updateMixRow(idx, { carBaysPerUnit: Math.max(0, Number(e.target.value) || 0) })
                          }
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {stage0 && (
            <div className="field-grid">
              <NumericInput
                id="input-yield"
                label={inputs.assetClass === 'subdivision' ? 'Total Lots (Stage 1)' : 'Total Units (Stage 1)'}
                unit="count"
                value={stage0.lotsOrUnits}
                min={1}
                max={5000}
                allowZero={false}
                citation={getCitation('lotsOrUnits')}
                onValidChange={(v) =>
                  updateInputs((d) => {
                    d.stages[0].lotsOrUnits = Math.round(v);
                    d.unitMix = undefined;
                    return d;
                  })
                }
              />

              {inputs.exitMode === 'bts' ? (
                <NumericInput
                  id="input-sale-price"
                  label="Avg Sale Price / Unit"
                  unit="AUD incl. GST"
                  value={stage0.avgSalePriceAud}
                  min={1000}
                  max={100_000_000}
                  allowZero={false}
                  citation={getCitation('avgSalePriceAud')}
                  onValidChange={(v) =>
                    updateInputs((d) => {
                      d.stages[0].avgSalePriceAud = v;
                      d.unitMix = undefined;
                      return d;
                    })
                  }
                />
              ) : inputs.assetClass === 'commercial-industrial' ? (
                <NumericInput
                  id="input-comm-rent"
                  label="Commercial Rent"
                  unit="$/m² p.a."
                  value={inputs.btr.commercialRentPerSqmAnnualAud}
                  min={20}
                  max={10_000}
                  onValidChange={(v) =>
                    updateInputs((d) => ({
                      ...d,
                      btr: { ...d.btr, commercialRentPerSqmAnnualAud: v },
                    }))
                  }
                />
              ) : (
                <NumericInput
                  id="input-btr-rent"
                  label="Avg Weekly Rent / Unit"
                  unit="$/wk"
                  value={inputs.btr.avgWeeklyRentPerUnitAud}
                  min={50}
                  max={25_000}
                  onValidChange={(v) =>
                    updateInputs((d) => ({
                      ...d,
                      btr: { ...d.btr, avgWeeklyRentPerUnitAud: v },
                    }))
                  }
                />
              )}

              <NumericInput
                id="input-gfa"
                label="Gross Floor Area (GFA)"
                unit="m²"
                value={stage0.gfaSqm}
                min={10}
                max={1_000_000}
                allowZero={false}
                citation={getCitation('gfaSqm')}
                onValidChange={(v) =>
                  updateInputs((d) => {
                    d.stages[0].gfaSqm = v;
                    return d;
                  })
                }
              />
              <NumericInput
                id="input-nsa"
                label="Net Saleable / Lettable (NSA)"
                unit="m²"
                value={stage0.nsaSqm}
                min={10}
                max={1_000_000}
                allowZero={false}
                citation={getCitation('nsaSqm')}
                onValidChange={(v) =>
                  updateInputs((d) => {
                    d.stages[0].nsaSqm = v;
                    return d;
                  })
                }
              />
              <NumericInput
                id="input-build-rate"
                label="Build Cost Rate"
                unit={`QS $${qsAudit.expectedBuildLowPerSqm}–$${qsAudit.expectedBuildHighPerSqm}/m²`}
                value={stage0.constructionRatePerSqmAud}
                min={0}
                max={50_000}
                citation={getCitation('constructionRatePerSqmAud')}
                onValidChange={(v) =>
                  updateInputs((d) => {
                    d.stages[0].constructionRatePerSqmAud = v;
                    return d;
                  })
                }
              />
              <NumericInput
                id="input-build-months"
                label="Construction Duration"
                unit="mo"
                value={stage0.constructionMonths}
                min={1}
                max={MAX_HORIZON_MONTHS}
                allowZero={false}
                onValidChange={(v) =>
                  updateInputs((d) => {
                    d.stages[0].constructionMonths = Math.round(v);
                    return d;
                  })
                }
              />
              <NumericInput
                id="input-carbays"
                label="Car Parking Bays"
                unit="bays"
                value={stage0.carBays}
                min={0}
                max={5000}
                citation={getCitation('carBays')}
                onValidChange={(v) =>
                  updateInputs((d) => {
                    d.stages[0].carBays = Math.round(v);
                    return d;
                  })
                }
              />
              <NumericInput
                id="input-contingency"
                label="QS Contingency"
                unit="%"
                value={inputs.contingencyPct}
                min={0}
                max={35}
                onValidChange={(v) => updateInputs((d) => ({ ...d, contingencyPct: v }))}
              />
            </div>
          )}

          {inputs.exitMode === 'btr' && (
            <div className="field-grid-3">
              <NumericInput
                id="input-btr-cap"
                label="Stabilised Cap Rate"
                unit="%"
                value={inputs.btr.stabilisedCapRatePct}
                min={1.5}
                max={15}
                onValidChange={(v) =>
                  updateInputs((d) => ({ ...d, btr: { ...d.btr, stabilisedCapRatePct: v } }))
                }
              />
              <NumericInput
                id="input-btr-opex"
                label="Opex Ratio"
                unit="% EGI"
                value={inputs.btr.opexRatioPct}
                min={5}
                max={60}
                onValidChange={(v) =>
                  updateInputs((d) => ({ ...d, btr: { ...d.btr, opexRatioPct: v } }))
                }
              />
              <NumericInput
                id="input-btr-refi-lvr"
                label="Takeout Refi LVR"
                unit="%"
                value={inputs.btr.refinanceLvrPct}
                min={20}
                max={80}
                onValidChange={(v) =>
                  updateInputs((d) => ({ ...d, btr: { ...d.btr, refinanceLvrPct: v } }))
                }
              />
            </div>
          )}

          {inputs.exitMode === 'bts' && (
            <div className="field-grid-3">
              <NumericInput
                id="input-presale-pct"
                label="Target Pre-Sales"
                unit="% GRV"
                value={inputs.preSaleCoverageInputPct}
                min={0}
                max={100}
                onValidChange={(v) =>
                  updateInputs((d) => ({ ...d, preSaleCoverageInputPct: v }))
                }
              />
              <NumericInput
                id="input-prof-fees"
                label="Consultant Fees"
                unit="% build"
                value={inputs.professionalFeesPct}
                min={0}
                max={25}
                onValidChange={(v) =>
                  updateInputs((d) => ({ ...d, professionalFeesPct: v }))
                }
              />
              <NumericInput
                id="input-agent-comm"
                label="Selling Commission"
                unit="% GRV"
                value={inputs.agentCommissionPct}
                min={0}
                max={12}
                onValidChange={(v) =>
                  updateInputs((d) => ({ ...d, agentCommissionPct: v }))
                }
              />
            </div>
          )}

          {stage0 && (
            <div className="toggle-row">
              <span>Basement Excavation Parking (triggers cost-cliff &amp; QS bay guardrails)</span>
              <input
                type="checkbox"
                checked={stage0.basementParking}
                onChange={(e) =>
                  updateInputs((d) => {
                    d.stages[0].basementParking = e.target.checked;
                    d.stages[0].carBayCostAud = e.target.checked ? 52_000 : 14_000;
                    return d;
                  })
                }
              />
            </div>
          )}
        </section>
      </div>

      {/* PRO MODE: Editable Multi-Stage Schedule + Earthworks/Env + OS Sync Locks */}
      {density === 'pro' && (
        <div className="grid-2">
          <section className="panel">
            <div className="panel-head">
              <h2 className="panel-title">
                <span className="panel-code">01-D</span>
                Multi-Stage Delivery Editor ({inputs.stages.length} Stage{inputs.stages.length > 1 ? 's' : ''})
              </h2>
              <button
                type="button"
                className="btn btn-sm"
                disabled={inputs.stages.length >= 6}
                onClick={addStage}
              >
                <Plus size={13} /> Add Stage
              </button>
            </div>
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Stage</th>
                    <th className="num">Start M</th>
                    <th className="num">Build mo</th>
                    <th className="num">Yield</th>
                    <th>S-Curve</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {inputs.stages.map((st, idx) => (
                    <tr key={st.id}>
                      <td style={{ fontWeight: 600 }}>{st.name}</td>
                      <td className="num">
                        <input
                          type="number"
                          min={0}
                          max={60}
                          className="input mono"
                          style={{ width: 58, minHeight: 28, padding: '2px 6px' }}
                          value={st.startMonth}
                          onChange={(e) =>
                            updateInputs((d) => {
                              d.stages[idx].startMonth = Math.max(0, Math.round(Number(e.target.value) || 0));
                              return d;
                            })
                          }
                        />
                      </td>
                      <td className="num">
                        <input
                          type="number"
                          min={1}
                          max={60}
                          className="input mono"
                          style={{ width: 58, minHeight: 28, padding: '2px 6px' }}
                          value={st.constructionMonths}
                          onChange={(e) =>
                            updateInputs((d) => {
                              d.stages[idx].constructionMonths = Math.max(1, Math.round(Number(e.target.value) || 1));
                              return d;
                            })
                          }
                        />
                      </td>
                      <td className="num">
                        <input
                          type="number"
                          min={1}
                          max={2000}
                          className="input mono"
                          style={{ width: 64, minHeight: 28, padding: '2px 6px' }}
                          value={st.lotsOrUnits}
                          onChange={(e) =>
                            updateInputs((d) => {
                              d.stages[idx].lotsOrUnits = Math.max(1, Math.round(Number(e.target.value) || 1));
                              return d;
                            })
                          }
                        />
                      </td>
                      <td>
                        <select
                          className="select-compact"
                          style={{ minHeight: 28, padding: '2px 6px', fontSize: 11.5 }}
                          value={st.sCurveShape}
                          onChange={(e) =>
                            updateInputs((d) => {
                              d.stages[idx].sCurveShape = e.target.value as SCurveShape;
                              return d;
                            })
                          }
                        >
                          <option value="standard">Standard</option>
                          <option value="front-loaded">Front</option>
                          <option value="back-loaded">Back</option>
                        </select>
                      </td>
                      <td>
                        {idx > 0 && (
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            aria-label={`Remove ${st.name}`}
                            onClick={() => removeStage(st.id)}
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="panel">
            <div className="panel-head">
              <h2 className="panel-title">
                <span className="panel-code">01-E</span>
                Physical Site, Earthworks &amp; OS Sync Locks
              </h2>
              <span className="mono muted" style={{ fontSize: 11 }}>
                Civil {formatAudCompact(cf.costBreakdown.totalEarthworksGrossAud)}
              </span>
            </div>
            <div className="field-grid">
              <NumericInput
                id="input-cut-m3"
                label="Bulk Cut Volume"
                unit="m³"
                value={inputs.earthworks.cutM3}
                min={0}
                max={2_000_000}
                onValidChange={(v) =>
                  updateInputs((d) => ({ ...d, earthworks: { ...d.earthworks, cutM3: v } }))
                }
              />
              <NumericInput
                id="input-spoil-m3"
                label="Net Spoil Cartage"
                unit="m³"
                value={inputs.earthworks.netSpoilM3}
                min={0}
                max={2_000_000}
                onValidChange={(v) =>
                  updateInputs((d) => ({ ...d, earthworks: { ...d.earthworks, netSpoilM3: v } }))
                }
              />
              <NumericInput
                id="input-bal-cost"
                label="BAL Bushfire Allowance"
                unit="AUD"
                value={inputs.environment.balAllowanceAud}
                min={0}
                max={20_000_000}
                onValidChange={(v) =>
                  updateInputs((d) => ({
                    ...d,
                    environment: { ...d.environment, balAllowanceAud: v },
                  }))
                }
              />
              <NumericInput
                id="input-holding-rates"
                label="Monthly Rates & Insurance"
                unit="AUD/mo"
                value={inputs.ratesAndHoldingMonthlyAud}
                min={0}
                max={2_000_000}
                onValidChange={(v) =>
                  updateInputs((d) => ({ ...d, ratesAndHoldingMonthlyAud: v }))
                }
              />
            </div>

            <div className="chip-row">
              {(
                [
                  ['siteAreaLocked', 'Site Area'],
                  ['earthworksLocked', 'Earthworks'],
                  ['massingLocked', 'Massing/Yield'],
                  ['environmentLocked', 'BAL/Flood'],
                ] as const
              ).map(([key, label]) => {
                const locked = inputs.syncLocks[key];
                return (
                  <button
                    key={key}
                    type="button"
                    className={`btn btn-sm${locked ? ' btn-primary' : ''}`}
                    onClick={() =>
                      updateInputs((d) => ({
                        ...d,
                        syncLocks: { ...d.syncLocks, [key]: !d.syncLocks[key] },
                      }))
                    }
                  >
                    {locked ? <Lock size={12} /> : <Unlock size={12} />}
                    {label}: {locked ? 'User Override' : 'OS Sync'}
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
