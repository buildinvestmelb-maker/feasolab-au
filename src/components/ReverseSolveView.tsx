import { useMemo, useState } from 'react';
import {
  Check,
  Clock,
  Copy,
  CopyPlus,
  Layers,
  Scale,
  ShieldAlert,
  Target,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  estimateBasementMetrics,
  formatVendorCounterOfferText,
  solveCustomVendorOffer,
} from '../engine';
import type { GoalSeekTargetMetric } from '../engine/types';
import { useFeasoStore } from '../store/useFeasoStore';
import { emitActivity } from '../utils/activity';
import {
  formatAudCompact,
  formatAudExact,
  formatPct,
  formatSignedAud,
  formatSignedPct,
} from '../utils/format';
import { NumericInput } from './NumericInput';

interface ReverseSolveViewProps {
  onNotice: (text: string, tone?: 'ok' | 'warn' | 'danger') => void;
}

export function ReverseSolveView({ onNotice }: ReverseSolveViewProps) {
  const inputs = useFeasoStore((s) => s.inputs);
  const derived = useFeasoStore((s) => s.derived);
  const vendorAnchor = useFeasoStore((s) => s.vendorAnchor);
  const setVendorAnchor = useFeasoStore((s) => s.setVendorAnchor);
  const updateInputs = useFeasoStore((s) => s.updateInputs);
  const replaceInputs = useFeasoStore((s) => s.replaceInputs);
  const cloneScenario = useFeasoStore((s) => s.cloneScenario);
  const setTab = useFeasoStore((s) => s.setTab);

  // Interactive Negotiation Table Counter-Offer Sliders
  const [customSettleMonth, setCustomSettleMonth] = useState<number>(12);
  const [customOptionFeePct, setCustomOptionFeePct] = useState<number>(5);
  const [customPutCall, setCustomPutCall] = useState<boolean>(true);

  const {
    reverseSolve,
    vendorCurve,
    mixProposals,
    rescueOptions,
    holdingClock,
    hiddenAlerts,
    qsAudit,
    cashflow,
  } = derived;
  const rlv = reverseSolve.rlv;
  const s0 = inputs.stages[0];

  const basementInfo = useMemo(
    () =>
      estimateBasementMetrics(
        inputs.grossAreaSqm,
        cashflow.totalCarBays,
        Boolean(s0?.basementParking),
      ),
    [cashflow.totalCarBays, inputs.grossAreaSqm, s0?.basementParking],
  );

  const customOffer = useMemo(
    () =>
      solveCustomVendorOffer(inputs, {
        id: 'offer-custom-slider',
        label: customPutCall
          ? `Custom ${customSettleMonth}m Put & Call (${customOptionFeePct}% fee)`
          : `Custom ${customSettleMonth}m Settlement (10% dep)`,
        shortLabel: `Custom M${customSettleMonth}`,
        settlementMonth: customSettleMonth,
        putCall: customPutCall,
        optionFeePct: customOptionFeePct,
        anchorMetric: vendorAnchor,
        anchorTargetPct: vendorCurve.anchorTargetPct,
        cashBaselineAud: vendorCurve.cashBaselineLandAud,
        termsNote: customPutCall
          ? `${customOptionFeePct}% credited option fee M0 · Settle M${customSettleMonth}`
          : `10% deposit M0 · Settle M${customSettleMonth}`,
      }),
    [
      customOptionFeePct,
      customPutCall,
      customSettleMonth,
      inputs,
      vendorAnchor,
      vendorCurve.anchorTargetPct,
      vendorCurve.cashBaselineLandAud,
    ],
  );

  const applySolvedRlv = () => {
    if (!rlv.feasible || rlv.rlvAud <= 0) {
      onNotice('Deal cannot reach target hurdle even at $0 land — use Deal Rescue below.', 'warn');
      return;
    }
    updateInputs((d) => ({
      ...d,
      landPriceAud: rlv.rlvAud,
      originalLandCostOverrideAud: null,
    }));
    emitActivity('reverse_solve_run', inputs.targetMetric, {
      state: inputs.state,
      assetClass: inputs.assetClass,
      action: 'apply_rlv',
    });
    onNotice(`Applied Max Land Bid RLV (${formatAudExact(rlv.rlvAud)}) to active scenario.`, 'ok');
  };

  const copyTermSheet = () => {
    const text = formatVendorCounterOfferText(inputs, vendorCurve);
    void navigator.clipboard?.writeText(text);
    onNotice('Copied Vendor Counter-Offer Term Sheet to clipboard.', 'ok');
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* 03-A: Instant Goal-Seek Suite */}
      <section className="panel" aria-labelledby="h-goalseek">
        <div className="panel-head">
          <h2 className="panel-title" id="h-goalseek">
            <span className="panel-code">03-A</span>
            Deterministic Reverse-Solve Suite
          </h2>
          <div className="segmented" role="group" aria-label="RLV Target Metric">
            {(
              [
                ['margin', 'Target Margin %'],
                ['irr', 'Target Equity IRR %'],
                ...(inputs.exitMode === 'btr' ? [['yoc', 'Target BTR YoC %']] : []),
              ] as Array<[GoalSeekTargetMetric, string]>
            ).map(([metric, label]) => (
              <button
                key={metric}
                type="button"
                className={inputs.targetMetric === metric ? 'active' : ''}
                onClick={() => {
                  updateInputs((d) => ({ ...d, targetMetric: metric }));
                  emitActivity('reverse_solve_run', metric, {
                    state: inputs.state,
                    assetClass: inputs.assetClass,
                    action: 'target_metric',
                  });
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid-4">
          <div className="rescue-card">
            <div className="kpi-label">Target Hurdle</div>
            {inputs.targetMetric === 'margin' && (
              <NumericInput
                id="input-target-margin"
                label="Target Dev Margin"
                unit="% on TDC"
                value={inputs.targetMarginPct}
                min={1}
                max={60}
                onValidChange={(v) => updateInputs((d) => ({ ...d, targetMarginPct: v }))}
              />
            )}
            {inputs.targetMetric === 'irr' && (
              <NumericInput
                id="input-target-irr"
                label="Target Equity IRR"
                unit="% p.a."
                value={inputs.targetIrrPct}
                min={1}
                max={80}
                onValidChange={(v) => updateInputs((d) => ({ ...d, targetIrrPct: v }))}
              />
            )}
            {inputs.targetMetric === 'yoc' && (
              <NumericInput
                id="input-target-yoc"
                label="Target BTR Yield-on-Cost"
                unit="%"
                value={inputs.targetYocPct}
                min={2}
                max={15}
                onValidChange={(v) => updateInputs((d) => ({ ...d, targetYocPct: v }))}
              />
            )}
            <div className="mono subtle" style={{ fontSize: 11 }}>
              Converged in {rlv.iterations} iterations · Duty {formatAudCompact(rlv.stampDutyAtRlvAud)}
            </div>
          </div>

          <div className="rescue-card" style={{ borderColor: 'var(--amber)' }}>
            <div className="kpi-label">Max Land Bid (RLV)</div>
            <div className="kpi-value" style={{ color: 'var(--amber)' }} id="solved-rlv-value">
              {rlv.feasible ? formatAudExact(rlv.rlvAud) : 'Infeasible ($0)'}
            </div>
            <div className="kpi-sub">
              {formatAudExact(rlv.rlvPerSqmGrossAud)}/m² site · {formatAudExact(rlv.rlvPerLotOrUnitAud)}/unit
            </div>
            <div
              className={`mono ${rlv.deltaVsCurrentLandAud >= 0 ? 'positive' : 'negative'}`}
              style={{ fontSize: 11.5 }}
            >
              Δ vs Current Land: {formatSignedAud(rlv.deltaVsCurrentLandAud)}
            </div>
            <button
              id="apply-rlv-btn"
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!rlv.feasible}
              onClick={applySolvedRlv}
            >
              <Target size={13} /> Apply RLV as Land Price
            </button>
          </div>

          <div className="rescue-card">
            <div className="kpi-label">Required End Sale Price</div>
            <div className="kpi-value">{formatAudExact(reverseSolve.requiredSalePricePerUnitAud)}</div>
            <div className="kpi-sub">
              {formatAudExact(reverseSolve.requiredSaleRatePerSqmNsaAud)}/m² NSA
            </div>
            <div
              className={`mono ${reverseSolve.saleRateDeltaPct <= 0 ? 'positive' : 'negative'}`}
              style={{ fontSize: 11.5 }}
            >
              {formatSignedPct(reverseSolve.saleRateDeltaPct)} vs current sales rate
            </div>
            {inputs.exitMode === 'btr' && (
              <div className="mono muted" style={{ fontSize: 11 }}>
                BTR Req. Rent: ${reverseSolve.requiredBtrWeeklyRentAud}/wk ({formatSignedPct(reverseSolve.btrRentDeltaPct)})
              </div>
            )}
          </div>

          <div className="rescue-card">
            <div className="kpi-label">Max Build Rate Ceiling</div>
            <div className="kpi-value">{formatAudExact(reverseSolve.maxBuildRatePerSqmAud)}/m²</div>
            <div className="kpi-sub">Maximum viable construction rate</div>
            <div
              className={`mono ${reverseSolve.buildRateDeltaPct >= 0 ? 'positive' : 'negative'}`}
              style={{ fontSize: 11.5 }}
            >
              {formatSignedPct(reverseSolve.buildRateDeltaPct)} headroom vs current QS rate
            </div>
          </div>
        </div>
      </section>

      {/* 03-B: Vendor Indifference Curve — Live Negotiation Table Mode */}
      <section className="panel" aria-labelledby="h-negotiate">
        <div className="panel-head">
          <h2 className="panel-title" id="h-negotiate">
            <span className="panel-code">03-B</span>
            <Scale size={14} color="var(--amber)" />
            Vendor Indifference Curve — Live Negotiation Table
          </h2>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div className="segmented" role="group" aria-label="Indifference Anchor">
              <button
                id="anchor-irr"
                type="button"
                className={vendorAnchor === 'irr' ? 'active' : ''}
                onClick={() => setVendorAnchor('irr')}
              >
                Lock {inputs.targetIrrPct}% IRR
              </button>
              <button
                id="anchor-margin"
                type="button"
                className={vendorAnchor === 'margin' ? 'active' : ''}
                onClick={() => setVendorAnchor('margin')}
              >
                Lock {inputs.targetMarginPct}% Margin
              </button>
            </div>
            <button id="copy-termsheet-btn" type="button" className="btn btn-sm" onClick={copyTermSheet}>
              <Copy size={12} /> Copy Term Sheet
            </button>
          </div>
        </div>

        <div className="grid-2">
          {/* Interactive Negotiation Counter-Offer Slider + Chart */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="rescue-card" style={{ borderColor: 'var(--amber)' }}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'baseline',
                  gap: 8,
                  flexWrap: 'wrap',
                }}
              >
                <div>
                  <div className="kpi-label">Live Counter-Offer Indifference Bid</div>
                  <div className="kpi-value" id="custom-indifference-bid" style={{ color: 'var(--amber)' }}>
                    {formatAudExact(customOffer.indifferenceLandPriceAud)}
                  </div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div
                    className={`mono ${customOffer.deltaVsCashAud >= 0 ? 'positive' : 'negative'}`}
                    style={{ fontWeight: 700, fontSize: 12.5 }}
                  >
                    {formatSignedAud(customOffer.deltaVsCashAud)} vs Cash M2
                  </div>
                  <div className="mono muted" style={{ fontSize: 11 }}>
                    Peak Equity {formatAudCompact(customOffer.peakEquityAud)} · IRR {formatPct(customOffer.achievedIrrPct)}
                  </div>
                </div>
              </div>

              <div className="field-grid" style={{ marginTop: 4 }}>
                <div className="field">
                  <label className="field-label" htmlFor="slider-settle">
                    <span>Settlement Timing</span>
                    <span className="field-unit">Month {customSettleMonth}</span>
                  </label>
                  <input
                    id="slider-settle"
                    type="range"
                    min={1}
                    max={24}
                    step={1}
                    value={customSettleMonth}
                    onChange={(e) => setCustomSettleMonth(Number(e.target.value))}
                    style={{ accentColor: 'var(--amber)' }}
                  />
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="slider-option">
                    <span>Option Fee (Credited)</span>
                    <span className="field-unit">{customPutCall ? `${customOptionFeePct}%` : '10% Dep'}</span>
                  </label>
                  <input
                    id="slider-option"
                    type="range"
                    min={0}
                    max={15}
                    step={1}
                    disabled={!customPutCall}
                    value={customOptionFeePct}
                    onChange={(e) => setCustomOptionFeePct(Number(e.target.value))}
                    style={{ accentColor: 'var(--amber)' }}
                  />
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={customPutCall}
                    onChange={(e) => setCustomPutCall(e.target.checked)}
                    style={{ accentColor: 'var(--amber)' }}
                  />
                  Put &amp; Call Option Deed
                </label>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => {
                    const id = cloneScenario(customOffer.shortLabel, 'Negotiation', customOffer.inputs);
                    if (!id) {
                      onNotice('Scenario Arena holds up to 4 live scenarios. Remove one first.', 'warn');
                      return;
                    }
                    onNotice(`Cloned "${customOffer.label}" into Scenario Arena.`, 'ok');
                    setTab('scenarios');
                  }}
                >
                  <CopyPlus size={12} /> Clone Custom Offer
                </button>
              </div>
            </div>

            <div style={{ width: '100%', height: 195 }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={vendorCurve.offers.map((o) => ({
                    name: o.shortLabel,
                    PriceM: Number((o.indifferenceLandPriceAud / 1e6).toFixed(2)),
                    isJv: o.isLandJv,
                  }))}
                  margin={{ top: 10, right: 36, left: 0, bottom: 0 }}
                >
                  <CartesianGrid stroke="var(--rule)" strokeDasharray="3 3" />
                  <XAxis
                    dataKey="name"
                    stroke="var(--rule-2)"
                    tick={{ fill: 'var(--muted)', fontSize: 11, fontFamily: 'var(--mono)' }}
                  />
                  <YAxis
                    stroke="var(--rule-2)"
                    tick={{ fill: 'var(--muted)', fontSize: 11, fontFamily: 'var(--mono)' }}
                    tickFormatter={(v: number) => `$${v.toFixed(1)}M`}
                  />
                  <Tooltip
                    contentStyle={{
                      background: 'var(--surface)',
                      border: '1px solid var(--border-strong)',
                      borderRadius: 0,
                      fontSize: 12,
                      color: 'var(--fg)',
                      fontFamily: 'var(--mono)',
                    }}
                    labelStyle={{ color: 'var(--muted)' }}
                    itemStyle={{ color: 'var(--fg)' }}
                    formatter={(v: unknown) => [`$${Number(v).toFixed(2)}M`, 'Equivalent Bid']}
                  />
                  <ReferenceLine
                    y={Number((inputs.landPriceAud / 1e6).toFixed(2))}
                    stroke="var(--danger)"
                    strokeDasharray="4 4"
                    label={{ value: 'Ask', fill: 'var(--danger)', fontSize: 10, position: 'right' }}
                  />
                  <Bar dataKey="PriceM" radius={[0, 0, 0, 0]} isAnimationActive={false}>
                    {vendorCurve.offers.map((o, idx) => (
                      <Cell
                        key={o.id}
                        fill={idx === 0 ? 'var(--ink-3)' : o.isLandJv ? 'var(--ok)' : 'var(--amber)'}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* 5-Structure Equivalent Offer Ladder */}
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Acquisition Structure</th>
                  <th className="num">Max Bid</th>
                  <th className="num">Δ Cash</th>
                  <th className="num">Peak Eq</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {vendorCurve.offers.map((offer, idx) => (
                  <tr key={offer.id}>
                    <td className="wrap" style={{ minWidth: 160 }}>
                      <div style={{ fontWeight: 600 }}>{offer.label}</div>
                      <div className="muted" style={{ fontSize: 11 }}>{offer.termsNote}</div>
                    </td>
                    <td className="num" style={{ fontWeight: 700, color: 'var(--amber)' }}>
                      {formatAudExact(offer.indifferenceLandPriceAud)}
                    </td>
                    <td className={`num ${offer.deltaVsCashAud > 0 ? 'positive' : 'muted'}`}>
                      {idx === 0 ? 'Baseline' : formatSignedAud(offer.deltaVsCashAud)}
                    </td>
                    <td className="num">{formatAudCompact(offer.peakEquityAud)}</td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          const id = cloneScenario(offer.shortLabel, 'Vendor Offer', offer.inputs);
                          if (!id) {
                            onNotice('Scenario Arena holds up to 4 scenarios. Remove one first.', 'warn');
                            return;
                          }
                          onNotice(`Cloned ${offer.label} into Scenario Arena.`, 'ok');
                          setTab('scenarios');
                        }}
                      >
                        Clone
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* 03-C: Product-Mix & Basement-Cliff Arbitrage Solver */}
      {mixProposals.length > 0 && (
        <section className="panel" aria-labelledby="h-mix-arb">
          <div className="panel-head">
            <h2 className="panel-title" id="h-mix-arb">
              <span className="panel-code">03-C</span>
              <Layers size={14} color="var(--amber)" />
              Product-Mix &amp; Basement-Cliff Arbitrage Solver
            </h2>
            <span className="mono muted" style={{ fontSize: 11 }}>
              {s0?.basementParking
                ? `${cashflow.totalCarBays} bays · ${basementInfo.levels} Basement Level(s) (~${basementInfo.baysPerLevel}/plate${basementInfo.overflowBays > 0 ? ` · ${basementInfo.overflowBays} overflow` : ''})`
                : `${cashflow.totalLotsOrUnits} yield · ${cashflow.totalNsaSqm.toLocaleString('en-AU')} m² NSA envelope`}
            </span>
          </div>

          <div className="grid-3">
            {mixProposals.map((prop) => (
              <div key={prop.id} className="rescue-card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                  <span className="badge badge-amber">{prop.tag}</span>
                  {prop.basementLevelsBefore > prop.basementLevelsAfter && (
                    <span className="badge badge-ok">
                      B{prop.basementLevelsBefore} → B{prop.basementLevelsAfter}
                    </span>
                  )}
                </div>
                <strong style={{ fontSize: 13 }}>{prop.title}</strong>
                <div className="muted" style={{ fontSize: 12 }}>{prop.summary}</div>

                <div className="stat-row">
                  <span>Solved RLV Impact</span>
                  <strong className={`mono ${prop.deltaRlvAud >= 0 ? 'positive' : 'negative'}`}>
                    {formatSignedAud(prop.deltaRlvAud)} ({formatAudCompact(prop.newRlvAud)})
                  </strong>
                </div>
                <div className="stat-row">
                  <span>Dev Margin · Yield</span>
                  <strong className="mono">
                    {prop.newMarginPct.toFixed(1)}% ({formatSignedPct(prop.deltaMarginPct)}) · {prop.totalUnits} u
                  </strong>
                </div>
                <div className="stat-row">
                  <span>Car Bays · Pre-Sale Cover</span>
                  <strong className="mono">
                    {prop.totalCarBays} bays · {prop.newPreSaleCoverPct.toFixed(0)}%
                  </strong>
                </div>

                <div style={{ display: 'flex', gap: 6, marginTop: 2 }}>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => {
                      replaceInputs(prop.restructuredInputs);
                      onNotice(`Applied "${prop.title}" to active scenario.`, 'ok');
                    }}
                  >
                    <Check size={12} /> Apply Mix
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      const id = cloneScenario(prop.tag, 'Mix Play', prop.restructuredInputs);
                      if (!id) {
                        onNotice('Scenario Arena holds up to 4 scenarios. Remove one first.', 'warn');
                        return;
                      }
                      onNotice(`Cloned "${prop.title}" into Scenario Arena.`, 'ok');
                      setTab('scenarios');
                    }}
                  >
                    <CopyPlus size={12} /> Clone
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 03-D: Deal Rescue Optimizer + AU QS Reality Guardrails & Delay Burn Clock */}
      <div className="grid-2">
        <section className="panel" aria-labelledby="h-rescue">
          <div className="panel-head">
            <h2 className="panel-title" id="h-rescue">
              <span className="panel-code">03-D</span>
              Deal Rescue Optimizer (Ranked Restructures)
            </h2>
            <span className="mono muted" style={{ fontSize: 11 }}>
              Deterministic solver · 1-click clone
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {rescueOptions.map((opt) => (
              <div key={opt.id} className="rescue-card">
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span className="badge badge-amber">{opt.leverTag}</span>
                    <strong style={{ fontSize: 13 }}>{opt.title}</strong>
                  </div>
                  <span
                    className={`badge ${
                      opt.newVerdict === 'bankable'
                        ? 'badge-ok'
                        : opt.newVerdict === 'conditional'
                          ? 'badge-warn'
                          : 'badge-danger'
                    }`}
                  >
                    {opt.newVerdict}
                  </span>
                </div>

                <div className="muted" style={{ fontSize: 12 }}>{opt.summary}</div>

                <div className="grid-3" style={{ gap: 8 }}>
                  <div>
                    <div className="kpi-label">Margin</div>
                    <div className="mono" style={{ fontWeight: 700 }}>
                      {opt.newMarginPct.toFixed(1)}%{' '}
                      <span className={opt.deltaMarginPct >= 0 ? 'positive' : 'negative'}>
                        ({formatSignedPct(opt.deltaMarginPct)})
                      </span>
                    </div>
                  </div>
                  <div>
                    <div className="kpi-label">Equity IRR</div>
                    <div className="mono" style={{ fontWeight: 700 }}>
                      {formatPct(opt.newEquityIrrPct)}{' '}
                      {opt.deltaEquityIrrPct !== null && (
                        <span className={opt.deltaEquityIrrPct >= 0 ? 'positive' : 'negative'}>
                          ({formatSignedPct(opt.deltaEquityIrrPct)})
                        </span>
                      )}
                    </div>
                  </div>
                  <div>
                    <div className="kpi-label">Peak Equity</div>
                    <div className="mono" style={{ fontWeight: 700 }}>
                      {formatAudCompact(opt.newPeakEquityAud)}{' '}
                      <span className={opt.deltaPeakEquityAud <= 0 ? 'positive' : 'negative'}>
                        ({formatSignedAud(opt.deltaPeakEquityAud)})
                      </span>
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 8, marginTop: 2 }}>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => {
                      const createdId = cloneScenario(opt.title, opt.leverTag, opt.restructuredInputs);
                      if (!createdId) {
                        onNotice('Scenario Arena holds up to 4 live scenarios. Remove one in Scenarios first.', 'warn');
                        return;
                      }
                      onNotice(`Cloned "${opt.title}" into Scenario Arena.`, 'ok');
                      setTab('scenarios');
                    }}
                  >
                    <CopyPlus size={13} /> Clone to Scenario Arena
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* AU QS Cost-Reality Guardrails + Delay Burn Clock + Hidden Costs */}
        <section className="panel" aria-labelledby="h-radar">
          <div className="panel-head">
            <h2 className="panel-title" id="h-radar">
              <span className="panel-code">03-E</span>
              AU QS Reality Guardrails &amp; Hidden-Cost Radar
            </h2>
            <span className="badge badge-warn">
              <Clock size={11} /> {formatAudExact(holdingClock.dailyBurnAud)}/day burn
            </span>
          </div>

          {/* Live Australian QS Cost-Reality Table */}
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{inputs.state} QS Guardrail</th>
                  <th className="num">Entered</th>
                  <th className="num">Market Band</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {qsAudit.checks.map((c) => (
                  <tr key={c.id} title={c.detail}>
                    <td className="wrap" style={{ minWidth: 165 }}>
                      <div style={{ fontWeight: 600 }}>{c.category}</div>
                      <div className="muted" style={{ fontSize: 11 }}>{c.detail}</div>
                    </td>
                    <td className="num">{c.measuredLabel}</td>
                    <td className="num muted">{c.benchmarkLabel}</td>
                    <td>
                      <span
                        className={`badge ${
                          c.status === 'ok'
                            ? 'badge-ok'
                            : c.status === 'warn'
                              ? 'badge-warn'
                              : 'badge-danger'
                        }`}
                      >
                        {c.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="rescue-card">
            <div className="kpi-label">DA / VCAT / Title Delay Burn Clock</div>
            <div className="stat-row">
              <span>Carry + Land Tax + Rates</span>
              <span className="mono">
                {formatAudExact(
                  holdingClock.monthlyInterestBurnAud +
                    holdingClock.monthlyLandTaxAud +
                    holdingClock.monthlyRatesAud,
                )}
                /mo
              </span>
            </div>
            <div className="stat-row">
              <span>Construction Escalation Drift (4.5% p.a.)</span>
              <span className="mono">{formatAudExact(holdingClock.monthlyEscalationDriftAud)}/mo</span>
            </div>
            <div className="stat-row" style={{ fontWeight: 700 }}>
              <span>6-Month Delay Profit Erosion</span>
              <span className="mono negative">
                -{formatAudExact(holdingClock.sixMonthDelayProfitHitAud)}
              </span>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {hiddenAlerts.map((alert) => (
              <div
                key={alert.id}
                className={`banner ${
                  alert.severity === 'breach'
                    ? 'banner-danger'
                    : alert.severity === 'warn'
                      ? 'banner-warn'
                      : ''
                }`}
                style={{ alignItems: 'flex-start', flexDirection: 'column', gap: 3 }}
              >
                <div style={{ width: '100%', display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                  <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <ShieldAlert size={14} /> {alert.title}
                  </strong>
                  <span className="mono" style={{ fontWeight: 700 }}>{alert.metric}</span>
                </div>
                <span className="muted" style={{ fontSize: 12 }}>{alert.detail}</span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
