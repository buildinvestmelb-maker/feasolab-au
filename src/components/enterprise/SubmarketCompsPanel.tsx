import { useMemo, useState, type FormEvent } from 'react';
import { Check, Plus, RefreshCw, Trash2, TrendingUp } from 'lucide-react';
import {
  deleteUserSubmarketComp,
  listUserSubmarketComps,
  saveUserSubmarketCompIdempotent,
} from '../../data/enterpriseIntelStore';
import type { FeasoUserSession } from '../../data/cloudDealStore';
import {
  applySubmarketCompsToInputs,
  evaluateSubmarketTelemetry,
} from '../../engine';
import { useFeasoStore } from '../../store/useFeasoStore';
import { formatAudCompact, formatAudExact } from '../../utils/format';

interface SubmarketCompsPanelProps {
  session: FeasoUserSession;
  onNotice: (text: string, tone?: 'ok' | 'warn' | 'danger') => void;
}

export function SubmarketCompsPanel({ session, onNotice }: SubmarketCompsPanelProps) {
  const inputs = useFeasoStore((s) => s.inputs);
  const derived = useFeasoStore((s) => s.derived);
  const userComps = useFeasoStore((s) => s.userComps);
  const liveAbsTelemetry = useFeasoStore((s) => s.liveAbsTelemetry);
  const setUserComps = useFeasoStore((s) => s.setUserComps);
  const setLiveAbsTelemetry = useFeasoStore((s) => s.setLiveAbsTelemetry);
  const replaceInputs = useFeasoStore((s) => s.replaceInputs);

  const [fetchingAbs, setFetchingAbs] = useState(false);
  const [absError, setAbsError] = useState<string | null>(null);

  // Add private comparable form
  const [compName, setCompName] = useState('');
  const [compSuburb, setCompSuburb] = useState('');
  const [compUnits, setCompUnits] = useState('36');
  const [compPriceSqm, setCompPriceSqm] = useState('12500');
  const [compUnitPrice, setCompUnitPrice] = useState('1080000');
  const [compAbsRate, setCompAbsRate] = useState('3.5');
  const [savingComp, setSavingComp] = useState(false);
  const [compFormErr, setCompFormErr] = useState<string | null>(null);

  const telemetry = useMemo(
    () =>
      evaluateSubmarketTelemetry(
        inputs,
        derived.cashflow,
        userComps,
        liveAbsTelemetry && liveAbsTelemetry.state === inputs.state ? liveAbsTelemetry : undefined,
      ),
    [inputs, derived.cashflow, userComps, liveAbsTelemetry],
  );

  const fetchLiveAbsTelemetry = async () => {
    if (fetchingAbs) return;
    setFetchingAbs(true);
    setAbsError(null);
    try {
      const res = await fetch(`/api/market-telemetry?state=${encodeURIComponent(inputs.state)}`);
      if (!res.ok) throw new Error('ABS telemetry proxy unavailable.');
      const data = (await res.json()) as {
        state: string;
        provenance: 'live-abs+curated' | 'calibrated-au-baseline';
        absAnnualApprovalsTrendPct: number;
        competingPipelineUnits3km: number;
      };
      setLiveAbsTelemetry(data);
      onNotice(
        `Refreshed ${inputs.state} submarket telemetry (${data.provenance === 'live-abs+curated' ? 'Live ABS SDMX' : 'Calibrated AU Baseline'}).`,
        'ok',
      );
    } catch {
      setAbsError('Could not reach /api/market-telemetry right now. Calibrated state submarket baseline remains active.');
    } finally {
      setFetchingAbs(false);
    }
  };

  const handleAddComp = async (e: FormEvent) => {
    e.preventDefault();
    if (savingComp) return;
    setCompFormErr(null);
    setSavingComp(true);
    try {
      const idemKey = `comp-${inputs.state}-${compName.trim().toLowerCase()}-${compPriceSqm}`;
      await saveUserSubmarketCompIdempotent(
        session,
        {
          projectName: compName,
          suburb: compSuburb.trim() || inputs.lga || inputs.state,
          state: inputs.state,
          assetClass: inputs.assetClass,
          totalUnits: Math.max(1, Math.round(Number(compUnits) || 20)),
          medianPriceAud: Math.max(0, Math.round(Number(compUnitPrice) || 0)),
          pricePerSqmNsaAud: Math.max(0, Math.round(Number(compPriceSqm) || 0)),
          weeklyRentAud: inputs.btr.avgWeeklyRentPerUnitAud,
          absorptionUnitsPerMonth: Math.max(0.5, Number(compAbsRate) || 2.5),
          status: 'Selling',
          settlementQuarter: 'Q4 2026',
          distanceKm: 1.0,
          source: 'User Private Comp',
        },
        idemKey,
      );
      const updated = await listUserSubmarketComps(session);
      setUserComps(updated);
      setCompName('');
      setCompSuburb('');
      onNotice('Saved private comparable to your account vault.', 'ok');
    } catch (err) {
      setCompFormErr(err instanceof Error ? err.message : 'Enter valid comparable details.');
    } finally {
      setSavingComp(false);
    }
  };

  const handleDeleteComp = async (id: string) => {
    await deleteUserSubmarketComp(session, id);
    const updated = await listUserSubmarketComps(session);
    setUserComps(updated);
    onNotice('Removed private comparable.', 'ok');
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <section className="panel" aria-labelledby="h-submarket">
        <div className="panel-head">
          <h2 className="panel-title" id="h-submarket">
            <span className="panel-code">06-B</span>
            Submarket Comps, Valuation Ceiling Risk &amp; Absorption Velocity ({telemetry.submarketLabel})
          </h2>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              id="refresh-abs-btn"
              type="button"
              className="btn btn-sm"
              disabled={fetchingAbs}
              onClick={() => void fetchLiveAbsTelemetry()}
            >
              <RefreshCw size={12} /> {fetchingAbs ? 'Syncing ABS…' : 'Sync Live ABS Feed'}
            </button>
            <button
              id="sync-comps-model-btn"
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                replaceInputs(applySubmarketCompsToInputs(inputs, telemetry));
                onNotice('Synced submarket median pricing, rent & absorption velocity into active deal.', 'ok');
              }}
            >
              <Check size={12} /> Sync Median Comps to Model
            </button>
          </div>
        </div>

        {absError && (
          <div className="banner banner-warn">
            <span>{absError}</span>
            <button type="button" className="btn btn-sm" onClick={() => void fetchLiveAbsTelemetry()}>
              Retry
            </button>
          </div>
        )}

        <div className="grid-4">
          <div className="rescue-card">
            <div className="kpi-label">Deal vs Comps Median</div>
            <div
              className={`kpi-value ${
                telemetry.valuationRisk === 'valuation-haircut-risk'
                  ? 'negative'
                  : telemetry.valuationRisk === 'stretch'
                    ? ''
                    : 'positive'
              }`}
            >
              {telemetry.priceSpreadVsMedianPct >= 0 ? '+' : ''}
              {telemetry.priceSpreadVsMedianPct.toFixed(1)}%
            </div>
            <div className="subtle" style={{ fontSize: 11 }}>
              Median {formatAudExact(telemetry.medianCompPricePerSqmAud)}/m² (P25–P75: {formatAudExact(telemetry.p25PricePerSqmAud)}–{formatAudExact(telemetry.p75PricePerSqmAud)})
            </div>
          </div>

          <div className="rescue-card">
            <div className="kpi-label">Settlement Haircut Stress (-{telemetry.settlementHaircutStressPct}%)</div>
            <div className={`kpi-value ${telemetry.haircutMarginPct < 15 ? 'negative' : ''}`}>
              {telemetry.haircutMarginPct.toFixed(1)}% <span className="muted" style={{ fontSize: 11 }}>margin</span>
            </div>
            <div className="subtle" style={{ fontSize: 11 }}>
              Haircut RLV: {formatAudCompact(telemetry.haircutRlvAud)}
            </div>
          </div>

          <div className="rescue-card">
            <div className="kpi-label">Absorption Run-Rate</div>
            <div className="kpi-value">
              {telemetry.requiredAbsorptionUnitsPerMonth}/mo{' '}
              <span className="muted" style={{ fontSize: 11 }}>vs {telemetry.benchmarkAbsorptionUnitsPerMonth}/mo</span>
            </div>
            <div className="subtle" style={{ fontSize: 11 }}>
              Verdict: {telemetry.absorptionVerdict.toUpperCase()} · Rec {telemetry.recommendedSalesMonths}m
            </div>
          </div>

          <div className="rescue-card">
            <div className="kpi-label">Competing 3 km Pipeline &amp; ABS</div>
            <div className="kpi-value">{telemetry.competingPipelineUnits3km} <span className="muted" style={{ fontSize: 11 }}>units</span></div>
            <div className="subtle" style={{ fontSize: 11 }}>
              ABS YoY Approvals: {telemetry.absAnnualApprovalsTrendPct >= 0 ? '+' : ''}
              {telemetry.absAnnualApprovalsTrendPct}%
            </div>
          </div>
        </div>

        {telemetry.narrativeFindings.map((line, i) => (
          <div
            key={i}
            className={`banner ${
              i === 0 && telemetry.valuationRisk === 'valuation-haircut-risk'
                ? 'banner-danger'
                : i === 1 && telemetry.absorptionVerdict !== 'realistic'
                  ? 'banner-warn'
                  : ''
            }`}
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <TrendingUp size={14} color="var(--amber)" />
              {line}
            </span>
          </div>
        ))}

        {/* Comparable Sales Table */}
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Project &amp; Suburb</th>
                <th>Status</th>
                <th className="num">Yield</th>
                <th className="num">Median Price</th>
                <th className="num">$/m² NSA</th>
                <th className="num">Velocity</th>
                <th>Source</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {telemetry.comps.map((c) => (
                <tr key={c.id}>
                  <td className="wrap">
                    <strong>{c.projectName}</strong>{' '}
                    <span className="subtle">({c.suburb} · {c.distanceKm} km)</span>
                  </td>
                  <td><span className="badge badge-neutral">{c.status}</span></td>
                  <td className="num">{c.totalUnits}</td>
                  <td className="num">{formatAudCompact(c.medianPriceAud)}</td>
                  <td className="num" style={{ color: 'var(--amber)' }}>{formatAudExact(c.pricePerSqmNsaAud)}</td>
                  <td className="num">{c.absorptionUnitsPerMonth}/mo</td>
                  <td className="subtle">{c.source}</td>
                  <td>
                    {c.isUserAdded && (
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        aria-label={`Delete ${c.projectName}`}
                        onClick={() => void handleDeleteComp(c.id)}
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

      {/* Add Private Comparable Form */}
      <section className="panel">
        <div className="panel-head">
          <h3 className="panel-title">Add Private Comparable Sale (Saved Strictly to Your Account)</h3>
        </div>
        <form onSubmit={(e) => void handleAddComp(e)} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="field-grid-3">
            <label className="field">
              <span className="field-label">Comparable Project Name</span>
              <input
                id="comp-name-input"
                type="text"
                className="input"
                placeholder="e.g. 92 Bay St Residences"
                value={compName}
                onChange={(e) => setCompName(e.target.value)}
              />
            </label>
            <label className="field">
              <span className="field-label">Suburb</span>
              <input
                type="text"
                className="input"
                placeholder="e.g. Brighton"
                value={compSuburb}
                onChange={(e) => setCompSuburb(e.target.value)}
              />
            </label>
            <label className="field">
              <span className="field-label">Total Units / Lots</span>
              <input
                type="number"
                className="input mono"
                value={compUnits}
                onChange={(e) => setCompUnits(e.target.value)}
              />
            </label>
            <label className="field">
              <span className="field-label">Achieved $/m² NSA</span>
              <input
                id="comp-rate-input"
                type="number"
                className="input mono"
                value={compPriceSqm}
                onChange={(e) => setCompPriceSqm(e.target.value)}
              />
            </label>
            <label className="field">
              <span className="field-label">Median Unit Price (AUD)</span>
              <input
                id="comp-price-input"
                type="number"
                className="input mono"
                value={compUnitPrice}
                onChange={(e) => setCompUnitPrice(e.target.value)}
              />
            </label>
            <label className="field">
              <span className="field-label">Sales Velocity (units/mo)</span>
              <input
                type="number"
                step="0.1"
                className="input mono"
                value={compAbsRate}
                onChange={(e) => setCompAbsRate(e.target.value)}
              />
            </label>
          </div>
          {compFormErr && <div className="field-error" role="alert">{compFormErr}</div>}
          <div>
            <button id="add-comp-btn" type="submit" className="btn btn-primary btn-sm" disabled={savingComp}>
              <Plus size={13} /> {savingComp ? 'Saving…' : 'Save Private Comparable'}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
