import { useRef, useState, type DragEvent } from 'react';
import {
  AlertTriangle,
  Check,
  FileSpreadsheet,
  Layers,
  Lock,
  Plus,
  Trash2,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import {
  applyUnitMixToInputs,
  buildDefaultUnitMix,
  DEAL_PRESETS,
  MAX_HORIZON_MONTHS,
} from '../engine';
import type {
  ExtractedFieldProposal,
  ExtractedRiskFlag,
  UnitMixItem,
} from '../engine/types';
import {
  applyAcceptedProposals,
  parseDealDocument,
} from '../engines/ingest/documentParser';
import { useFeasoStore } from '../store/useFeasoStore';
import { formatAudCompact, formatAudExact } from '../utils/format';
import { NumericInput } from './NumericInput';

interface DealDropViewProps {
  onOpenCompanion: (appId: 'cutsheet-au' | 'homelab-au' | 'formgen-au' | 'enviro-sim-au') => void;
  onNotice: (text: string, tone?: 'ok' | 'warn' | 'danger') => void;
}

export function DealDropView({ onOpenCompanion, onNotice }: DealDropViewProps) {
  const inputs = useFeasoStore((s) => s.inputs);
  const derived = useFeasoStore((s) => s.derived);
  const density = useFeasoStore((s) => s.density);
  const embeddedInOS = useFeasoStore((s) => s.embeddedInOS);
  const lastSyncedApp = useFeasoStore((s) => s.lastSyncedApp);
  const updateInputs = useFeasoStore((s) => s.updateInputs);
  const replaceInputs = useFeasoStore((s) => s.replaceInputs);
  const loadPreset = useFeasoStore((s) => s.loadPreset);
  const setTab = useFeasoStore((s) => s.setTab);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [ingesting, setIngesting] = useState(false);
  const [ingestError, setIngestError] = useState<string | null>(null);
  const [proposals, setProposals] = useState<ExtractedFieldProposal[]>([]);
  const [riskFlags, setRiskFlags] = useState<ExtractedRiskFlag[]>([]);
  const [parsedMeta, setParsedMeta] = useState<{
    fileName: string;
    fileType: string;
    provider: string;
    count: number;
  } | null>(null);
  const [showMixEditor, setShowMixEditor] = useState(false);

  const stage0 = inputs.stages[0];
  const qsAudit = derived.qsAudit;
  const activeMix: UnitMixItem[] =
    inputs.unitMix && inputs.unitMix.length > 0 ? inputs.unitMix : buildDefaultUnitMix(inputs);

  const getCitation = (fieldKey: string) =>
    inputs.provenance.find((p) => p.fieldKey === fieldKey)?.citation;

  const handleFile = async (file: File | undefined) => {
    if (!file || ingesting) return;
    setIngesting(true);
    setIngestError(null);
    try {
      const res = await parseDealDocument(file, inputs);
      setParsedMeta({
        fileName: res.fileName,
        fileType: res.fileType,
        provider: res.provider,
        count: res.pagesOrSheets,
      });
      setRiskFlags(res.riskFlags);
      if (res.proposals.length === 0) {
        setProposals([]);
        setIngestError(
          `Parsed ${res.fileName} (${res.pagesOrSheets} segments) but detected no numeric feasibility fields. Adjust inputs manually or try a QS/IM schedule.`,
        );
      } else {
        setProposals(res.proposals);
        onNotice(
          `Extracted ${res.proposals.length} cited assumptions (${res.provider}) from ${res.fileName}.`,
          'ok',
        );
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
      {/* Starter Presets & Ecosystem Bridge Strip */}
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
          <div className="chip-row" aria-label="Commercial starter deals">
            <span className="panel-code" style={{ alignSelf: 'center', marginRight: 4 }}>
              TEMPLATES
            </span>
            {DEAL_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                className={`chip${inputs.projectId === p.id ? ' active' : ''}`}
                onClick={() => {
                  loadPreset(p.build());
                  onNotice(`Loaded template: ${p.label}`, 'ok');
                }}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="chip-row" aria-label="devaware-os companion links">
            <span className="badge badge-neutral">
              {embeddedInOS
                ? `OS BRIDGE LIVE${lastSyncedApp ? ` · ${lastSyncedApp}` : ''}`
                : 'STANDALONE · OS BRIDGE READY'}
            </span>
            <button type="button" className="btn btn-sm" onClick={() => onOpenCompanion('cutsheet-au')}>
              Map Lab
            </button>
            <button type="button" className="btn btn-sm" onClick={() => onOpenCompanion('homelab-au')}>
              HomeLab
            </button>
            <button type="button" className="btn btn-sm" onClick={() => onOpenCompanion('formgen-au')}>
              FormGen
            </button>
            <button type="button" className="btn btn-sm" onClick={() => onOpenCompanion('enviro-sim-au')}>
              EnviroSim
            </button>
          </div>
        </div>
      </div>

      {/* Zero-Entry Document Ingestion with Verbatim Page Proofs & Contract Risk Flags */}
      <section className="panel" aria-labelledby="h-dropzone">
        <div className="panel-head">
          <h2 className="panel-title" id="h-dropzone">
            <span className="panel-code">01-A</span>
            Zero-Entry Document Drop (AI Schema + Verbatim Page Proofs)
          </h2>
          <span className="mono subtle" style={{ fontSize: 11 }}>
            PDF · XLSX · XLS · CSV · DOCX · JSON (max 25 MB)
          </span>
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
                Extracts assumptions, GST Margin Scheme / Put &amp; Call clauses, and DD red flags with verbatim page proofs before applying.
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
              Duty {formatAudCompact(derived.cashflow.stampDuty.totalDutyAud)} ({derived.cashflow.stampDuty.effectiveRatePct.toFixed(2)}%)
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

      {/* Pro Mode: Multi-Stage Schedule + Earthworks/Env + Sync Locks */}
      {density === 'pro' && (
        <div className="grid-2">
          <section className="panel">
            <div className="panel-head">
              <h2 className="panel-title">
                <span className="panel-code">01-D</span>
                Multi-Stage Delivery Schedule ({inputs.stages.length})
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
                    <th className="num">Start</th>
                    <th className="num">Build</th>
                    <th className="num">Yield</th>
                    <th className="num">Build $/m²</th>
                    <th className="num">Avg Price</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {inputs.stages.map((st, idx) => (
                    <tr key={st.id}>
                      <td>{st.name}</td>
                      <td className="num">M{st.startMonth}</td>
                      <td className="num">{st.constructionMonths}m</td>
                      <td className="num">{st.lotsOrUnits}</td>
                      <td className="num">{formatAudExact(st.constructionRatePerSqmAud)}</td>
                      <td className="num">{formatAudCompact(st.avgSalePriceAud)}</td>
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
                Civil {formatAudCompact(derived.cashflow.costBreakdown.totalEarthworksGrossAud)}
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
