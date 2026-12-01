import { useEffect, useRef } from 'react';
import { Play, ShieldCheck, ShieldX } from 'lucide-react';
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
import { runMonteCarloSimulation } from '../engine/monteCarlo';
import type { LenderProfileId, MonteCarloResult } from '../engine/types';
import { useFeasoStore } from '../store/useFeasoStore';
import { emitActivity } from '../utils/activity';
import { formatAudCompact, formatAudExact, formatPct, formatSignedAud } from '../utils/format';
import { NumericInput } from './NumericInput';

export function LenderRiskView() {
  const inputs = useFeasoStore((s) => s.inputs);
  const derived = useFeasoStore((s) => s.derived);
  const density = useFeasoStore((s) => s.density);
  const sensitivityMode = useFeasoStore((s) => s.sensitivityMode);
  const monteCarlo = useFeasoStore((s) => s.monteCarlo);
  const monteCarloRunning = useFeasoStore((s) => s.monteCarloRunning);
  const selectLenderProfile = useFeasoStore((s) => s.selectLenderProfile);
  const updateInputs = useFeasoStore((s) => s.updateInputs);
  const setSensitivityMode = useFeasoStore((s) => s.setSensitivityMode);
  const setMonteCarloResult = useFeasoStore((s) => s.setMonteCarloResult);
  const setMonteCarloRunning = useFeasoStore((s) => s.setMonteCarloRunning);

  const workerRef = useRef<Worker | null>(null);
  const reqIdRef = useRef(0);

  useEffect(() => {
    return () => {
      workerRef.current?.terminate();
      workerRef.current = null;
    };
  }, []);

  const triggerMonteCarlo = () => {
    if (monteCarloRunning) return;
    setMonteCarloRunning(true);
    const reqId = ++reqIdRef.current;

    const finishRun = (res: MonteCarloResult) => {
      setMonteCarloResult(res);
      setMonteCarloRunning(false);
      emitActivity('monte_carlo_run', inputs.state, {
        state: inputs.state,
        assetClass: inputs.assetClass,
        iterations: res.iterations,
      });
    };

    try {
      if (typeof Worker !== 'undefined') {
        if (!workerRef.current) {
          workerRef.current = new Worker(
            new URL('../engine/monteCarlo.worker.ts', import.meta.url),
            { type: 'module' },
          );
        }
        const worker = workerRef.current;
        worker.onmessage = (
          e: MessageEvent<{ requestId: number; ok: boolean; result?: MonteCarloResult }>,
        ) => {
          if (e.data.requestId !== reqIdRef.current) return;
          if (e.data.ok && e.data.result) {
            finishRun(e.data.result);
          } else {
            setMonteCarloRunning(false);
          }
        };
        worker.onerror = () => {
          const fallback = runMonteCarloSimulation(inputs);
          finishRun(fallback);
        };
        worker.postMessage({ requestId: reqId, inputs });
        return;
      }
    } catch {
      // Fallback cleanly to synchronous run
    }

    const res = runMonteCarloSimulation(inputs);
    finishRun(res);
  };

  const { lenderAudit, sensitivity, breakEven } = derived;

  const heatClass = (margin: number) => {
    if (margin >= inputs.targetMarginPct) return 'heat-cell heat-strong';
    if (margin >= 10) return 'heat-cell heat-mid';
    return 'heat-cell heat-weak';
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Live Lender Credit Audit */}
      <section className="panel" aria-labelledby="h-lender">
        <div className="panel-head">
          <h2 className="panel-title" id="h-lender">
            <span className="panel-code">04-A</span>
            Live Lender Credit &amp; Covenant Radar
          </h2>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div className="segmented" role="group" aria-label="Lender Credit Policy">
              {(
                [
                  ['big4', 'Big 4 Bank'],
                  ['non-bank', 'Non-Bank / Private'],
                  ['custom', 'Custom'],
                ] as Array<[LenderProfileId, string]>
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={inputs.lenderMandate.profileId === id ? 'active' : ''}
                  onClick={() => selectLenderProfile(id)}
                >
                  {label}
                </button>
              ))}
            </div>
            <span
              id="lender-verdict-badge"
              className={`badge ${
                lenderAudit.verdict === 'bankable'
                  ? 'badge-ok'
                  : lenderAudit.verdict === 'conditional'
                    ? 'badge-warn'
                    : 'badge-danger'
              }`}
            >
              {lenderAudit.verdict === 'bankable' ? (
                <ShieldCheck size={12} />
              ) : (
                <ShieldX size={12} />
              )}
              {lenderAudit.verdict} ({lenderAudit.passCount}/{lenderAudit.checks.length} pass)
            </span>
          </div>
        </div>

        {(inputs.lenderMandate.profileId === 'custom' || density === 'pro') && (
          <div className="grid-4">
            <NumericInput
              id="mandate-ltc"
              label="Max LTC Cap"
              unit="%"
              value={inputs.lenderMandate.maxLtcPct}
              min={10}
              max={95}
              onValidChange={(v) =>
                updateInputs((d) => ({ ...d, lenderMandate: { ...d.lenderMandate, maxLtcPct: v } }))
              }
            />
            <NumericInput
              id="mandate-lvr"
              label="Max LVR Cap"
              unit="%"
              value={inputs.lenderMandate.maxLvrPct}
              min={10}
              max={90}
              onValidChange={(v) =>
                updateInputs((d) => ({ ...d, lenderMandate: { ...d.lenderMandate, maxLvrPct: v } }))
              }
            />
            <NumericInput
              id="mandate-presale"
              label="Min Pre-Sale Cover"
              unit="% debt"
              value={inputs.lenderMandate.minPreSaleCoverPct}
              min={0}
              max={150}
              onValidChange={(v) =>
                updateInputs((d) => ({
                  ...d,
                  lenderMandate: { ...d.lenderMandate, minPreSaleCoverPct: v },
                }))
              }
            />
            <NumericInput
              id="mandate-equity"
              label="Min Equity-In-First"
              unit="% TDC"
              value={inputs.lenderMandate.minEquityPctOfTdc}
              min={5}
              max={80}
              onValidChange={(v) =>
                updateInputs((d) => ({
                  ...d,
                  lenderMandate: { ...d.lenderMandate, minEquityPctOfTdc: v },
                }))
              }
            />
          </div>
        )}

        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Credit Covenant</th>
                <th className="num">Measured</th>
                <th className="num">Policy Limit</th>
                <th>Status</th>
                <th>Credit Committee Note</th>
              </tr>
            </thead>
            <tbody>
              {lenderAudit.checks.map((c) => (
                <tr key={c.id}>
                  <td style={{ fontWeight: 600 }}>{c.label}</td>
                  <td className="num">{c.measuredLabel}</td>
                  <td className="num muted">{c.requiredLabel}</td>
                  <td>
                    <span
                      className={`badge ${
                        c.severity === 'pass'
                          ? 'badge-ok'
                          : c.severity === 'warn'
                            ? 'badge-warn'
                            : 'badge-danger'
                      }`}
                    >
                      {c.severity}
                    </span>
                  </td>
                  <td className="wrap muted">{c.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Break-Even Walk-Away Limits + 5x5 Sensitivity Grid */}
      <div className="grid-2">
        <section className="panel" aria-labelledby="h-breakeven">
          <div className="panel-head">
            <h2 className="panel-title" id="h-breakeven">
              <span className="panel-code">04-B</span>
              Walk-Away Break-Even Limits (Profit = $0)
            </h2>
            <span className="mono muted" style={{ fontSize: 11 }}>
              Downside shock tolerance
            </span>
          </div>

          <div className="grid-2" style={{ gap: 10 }}>
            <div className="rescue-card">
              <div className="kpi-label">Max Build Cost Overrun</div>
              <div className="kpi-value">
                {breakEven.maxCostOverrunPct !== null ? `+${breakEven.maxCostOverrunPct}%` : '> +120%'}
              </div>
              <div className="kpi-sub">Construction inflation before $0 profit</div>
            </div>
            <div className="rescue-card">
              <div className="kpi-label">Max Revenue / Sales Drop</div>
              <div className="kpi-value">
                {breakEven.maxSalesDropPct !== null ? `-${breakEven.maxSalesDropPct}%` : '> -65%'}
              </div>
              <div className="kpi-sub">End-price contraction before equity loss</div>
            </div>
            <div className="rescue-card">
              <div className="kpi-label">Max Interest Rate Shock</div>
              <div className="kpi-value">
                {breakEven.maxInterestRateRiseBps !== null
                  ? `+${breakEven.maxInterestRateRiseBps} bps`
                  : '> +2000 bps'}
              </div>
              <div className="kpi-sub">Debt rate spike before $0 margin</div>
            </div>
            <div className="rescue-card">
              <div className="kpi-label">Max Programme Slippage</div>
              <div className="kpi-value">
                {breakEven.maxDelayMonths !== null ? `+${breakEven.maxDelayMonths} mo` : '> +36 mo'}
              </div>
              <div className="kpi-sub">Settlement/approval delay before $0 profit</div>
            </div>
          </div>
        </section>

        <section className="panel" aria-labelledby="h-matrix">
          <div className="panel-head">
            <h2 className="panel-title" id="h-matrix">
              <span className="panel-code">04-C</span>
              5×5 Sensitivity Matrix (Dev Margin %)
            </h2>
            <div className="segmented">
              <button
                type="button"
                className={sensitivityMode === 'cost-vs-revenue' ? 'active' : ''}
                onClick={() => setSensitivityMode('cost-vs-revenue')}
              >
                Build vs Rev
              </button>
              <button
                type="button"
                className={sensitivityMode === 'rate-vs-delay' ? 'active' : ''}
                onClick={() => setSensitivityMode('rate-vs-delay')}
              >
                Rate vs Delay
              </button>
            </div>
          </div>

          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>
                    {sensitivity.rowLabel} \ {sensitivity.colLabel}
                  </th>
                  {sensitivity.colDeltas.map((c) => (
                    <th key={c} className="num">
                      {c >= 0 ? `+${c}` : c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sensitivity.cells.map((row, rIdx) => (
                  <tr key={sensitivity.rowDeltas[rIdx]}>
                    <td className="mono" style={{ fontWeight: 600 }}>
                      {sensitivity.rowDeltas[rIdx] >= 0
                        ? `+${sensitivity.rowDeltas[rIdx]}`
                        : sensitivity.rowDeltas[rIdx]}
                    </td>
                    {row.map((cell, cIdx) => (
                      <td
                        key={`${rIdx}-${cIdx}`}
                        className={heatClass(cell.devMarginPct)}
                        title={`RLV: ${formatAudCompact(cell.rlvAud)} · Profit: ${formatAudCompact(cell.netProfitAud)}`}
                      >
                        {cell.devMarginPct.toFixed(1)}%
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* 10,000-Run Monte Carlo Risk Engine */}
      <section className="panel" aria-labelledby="h-mc">
        <div className="panel-head">
          <h2 className="panel-title" id="h-mc">
            <span className="panel-code">04-D</span>
            10,000-Run Stochastic Monte Carlo &amp; Deal-Breaker Tornado
          </h2>
          <button
            id="run-mc-btn"
            type="button"
            className="btn btn-primary btn-sm"
            disabled={monteCarloRunning}
            onClick={triggerMonteCarlo}
          >
            <Play size={13} />
            {monteCarloRunning
              ? 'Simulating 10,000 Runs…'
              : monteCarlo
                ? `Re-Run (${monteCarlo.elapsedMs} ms)`
                : 'Run 10,000-Run Simulation'}
          </button>
        </div>

        <div className="grid-4">
          <NumericInput
            id="mc-cost-vol"
            label="Build Cost Volatility"
            unit="±%"
            value={inputs.monteCarlo.constructionCostVolPct}
            min={1}
            max={40}
            onValidChange={(v) =>
              updateInputs((d) => ({
                ...d,
                monteCarlo: { ...d.monteCarlo, constructionCostVolPct: v },
              }))
            }
          />
          <NumericInput
            id="mc-price-vol"
            label="Sales / Rent Volatility"
            unit="±%"
            value={inputs.monteCarlo.salePriceVolPct}
            min={1}
            max={40}
            onValidChange={(v) =>
              updateInputs((d) => ({
                ...d,
                monteCarlo: { ...d.monteCarlo, salePriceVolPct: v },
              }))
            }
          />
          <NumericInput
            id="mc-rate-vol"
            label="Interest Rate Shock"
            unit="±bps"
            value={inputs.monteCarlo.interestRateVolBps}
            min={25}
            max={600}
            onValidChange={(v) =>
              updateInputs((d) => ({
                ...d,
                monteCarlo: { ...d.monteCarlo, interestRateVolBps: Math.round(v) },
              }))
            }
          />
          <NumericInput
            id="mc-delay-vol"
            label="Absorption / DA Delay"
            unit="±mo"
            value={inputs.monteCarlo.salesDelayVolMonths}
            min={1}
            max={18}
            onValidChange={(v) =>
              updateInputs((d) => ({
                ...d,
                monteCarlo: { ...d.monteCarlo, salesDelayVolMonths: Math.round(v) },
              }))
            }
          />
        </div>

        {monteCarlo && (
          <>
            <div className="grid-4">
              <div className="rescue-card">
                <div className="kpi-label">RLV P10 / P50 / P90</div>
                <div className="mono" style={{ fontWeight: 700, fontSize: 13.5 }}>
                  {formatAudCompact(monteCarlo.rlv.p10)} /{' '}
                  <span style={{ color: 'var(--amber)' }}>{formatAudCompact(monteCarlo.rlv.p50)}</span> /{' '}
                  {formatAudCompact(monteCarlo.rlv.p90)}
                </div>
              </div>
              <div className="rescue-card">
                <div className="kpi-label">Margin P10 / P50 / P90</div>
                <div className="mono" style={{ fontWeight: 700, fontSize: 13.5 }}>
                  {formatPct(monteCarlo.devMarginPct.p10)} / {formatPct(monteCarlo.devMarginPct.p50)} /{' '}
                  {formatPct(monteCarlo.devMarginPct.p90)}
                </div>
              </div>
              <div className="rescue-card">
                <div className="kpi-label">Probability of Loss</div>
                <div
                  className={`kpi-value ${monteCarlo.probLossPct > 5 ? 'negative' : 'positive'}`}
                >
                  {monteCarlo.probLossPct.toFixed(1)}%
                </div>
                <div className="kpi-sub">P(Target {inputs.targetMarginPct}%): {monteCarlo.probMeetsTargetMarginPct.toFixed(1)}%</div>
              </div>
              <div className="rescue-card">
                <div className="kpi-label">P(Lender Covenant Breach)</div>
                <div
                  className={`kpi-value ${monteCarlo.probCovenantBreachPct > 20 ? 'negative' : 'positive'}`}
                >
                  {monteCarlo.probCovenantBreachPct.toFixed(1)}%
                </div>
                <div className="kpi-sub">Across {monteCarlo.iterations.toLocaleString('en-AU')} runs</div>
              </div>
            </div>

            <div className="grid-2">
              <div>
                <div className="kpi-label" style={{ marginBottom: 6 }}>
                  RLV Distribution Histogram (AUD)
                </div>
                <div style={{ width: '100%', height: 220 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={monteCarlo.rlvHistogram}>
                      <CartesianGrid stroke="var(--rule)" strokeDasharray="3 3" />
                      <XAxis
                        dataKey="label"
                        stroke="var(--rule-2)"
                        tick={{ fill: 'var(--muted)', fontSize: 10, fontFamily: 'var(--mono)' }}
                        interval={3}
                      />
                      <YAxis
                        stroke="var(--rule-2)"
                        tick={{ fill: 'var(--muted)', fontSize: 10, fontFamily: 'var(--mono)' }}
                        tickFormatter={(v: number) => `${v.toFixed(0)}%`}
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
                        formatter={(v: unknown) => [`${Number(v).toFixed(2)}%`, 'Frequency']}
                      />
                      <Bar dataKey="frequencyPct" fill="var(--amber)" radius={[0, 0, 0, 0]} isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div>
                <div className="kpi-label" style={{ marginBottom: 6 }}>
                  Deal-Breaker Tornado Drivers (RLV Swing)
                </div>
                <div style={{ width: '100%', height: 220 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={monteCarlo.tornado.map((d) => ({
                        name: d.label,
                        Downside: Math.round(d.downsideDeltaAud / 1000),
                        Upside: Math.round(d.upsideDeltaAud / 1000),
                      }))}
                      layout="vertical"
                      margin={{ left: 10, right: 16 }}
                    >
                      <CartesianGrid stroke="var(--rule)" strokeDasharray="3 3" />
                      <XAxis
                        type="number"
                        stroke="var(--rule-2)"
                        tick={{ fill: 'var(--muted)', fontSize: 10, fontFamily: 'var(--mono)' }}
                        tickFormatter={(v: number) => `${v >= 0 ? '+' : ''}$${v}k`}
                      />
                      <YAxis
                        type="category"
                        dataKey="name"
                        width={135}
                        stroke="var(--rule-2)"
                        tick={{ fill: 'var(--fg-2)', fontSize: 11, fontFamily: 'var(--mono)' }}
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
                        formatter={(v: unknown) => [`${formatSignedAud(Number(v) * 1000)}`, 'RLV Delta']}
                      />
                      <ReferenceLine x={0} stroke="var(--ink-3)" />
                      <Bar dataKey="Downside" fill="var(--danger)" isAnimationActive={false}>
                        {monteCarlo.tornado.map((entry) => (
                          <Cell key={entry.id} fill="var(--danger)" />
                        ))}
                      </Bar>
                      <Bar dataKey="Upside" fill="var(--ok)" isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
                <div className="muted" style={{ fontSize: 11 }}>
                  #1 Deal-breaker: <strong>{monteCarlo.tornado[0]?.label}</strong> (
                  {formatAudExact(monteCarlo.tornado[0]?.spreadAud ?? 0)} total RLV swing).
                </div>
              </div>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
