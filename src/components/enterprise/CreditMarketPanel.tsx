import { useMemo, useState } from 'react';
import { Check, CopyPlus, Landmark, RefreshCw } from 'lucide-react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  buildDefaultRbaMacroSnapshot,
  MAX_SCENARIOS,
  runCreditMarketAnalysis,
} from '../../engine';
import { useFeasoStore } from '../../store/useFeasoStore';
import { formatAudCompact, formatAudExact, formatPct, formatSignedAud } from '../../utils/format';

interface CreditMarketPanelProps {
  onNotice: (text: string, tone?: 'ok' | 'warn' | 'danger') => void;
}

export function CreditMarketPanel({ onNotice }: CreditMarketPanelProps) {
  const inputs = useFeasoStore((s) => s.inputs);
  const derived = useFeasoStore((s) => s.derived);
  const scenarios = useFeasoStore((s) => s.scenarios);
  const rbaMacro = useFeasoStore((s) => s.rbaMacro);
  const setRbaMacro = useFeasoStore((s) => s.setRbaMacro);
  const replaceInputs = useFeasoStore((s) => s.replaceInputs);
  const cloneScenario = useFeasoStore((s) => s.cloneScenario);
  const setTab = useFeasoStore((s) => s.setTab);

  const [refreshing, setRefreshing] = useState(false);
  const [rbaError, setRbaError] = useState<string | null>(null);

  const report = useMemo(
    () => runCreditMarketAnalysis(inputs, rbaMacro, derived.cashflow),
    [inputs, rbaMacro, derived.cashflow],
  );

  const syncLiveRba = async () => {
    if (refreshing) return;
    setRefreshing(true);
    setRbaError(null);
    try {
      const res = await fetch('/api/rba-curve');
      if (!res.ok) throw new Error('RBA feed temporarily unreachable.');
      const data = (await res.json()) as {
        asOfDate: string;
        provenance: 'live-rba-feed' | 'calibrated-au-curve';
        rbaCashRatePct: number;
        bbsy90DayPct: number;
        swap3YrPct: number;
      };
      setRbaMacro(buildDefaultRbaMacroSnapshot(data));
      onNotice(
        `Synced RBA Cash ${data.rbaCashRatePct.toFixed(2)}% / 90d BBSY ${data.bbsy90DayPct.toFixed(2)}% (${data.provenance}).`,
        'ok',
      );
    } catch {
      setRbaError('Could not reach /api/rba-curve right now. Calibrated Australian BBSY curve remains active.');
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Live RBA / BBSY Forward Curve */}
      <section className="panel" aria-labelledby="h-rba-curve">
        <div className="panel-head">
          <h2 className="panel-title" id="h-rba-curve">
            <span className="panel-code">06-C</span>
            RBA Cash Rate, 36-Month BBSY Forward Curve &amp; Floating Carry Stress
          </h2>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span className={`badge ${rbaMacro.provenance === 'live-rba-feed' ? 'badge-ok' : 'badge-amber'}`}>
              {rbaMacro.provenance === 'live-rba-feed' ? 'LIVE RBA F1.1' : 'AU BBSY CURVE'} · {rbaMacro.asOfDate}
            </span>
            <button
              id="sync-rba-btn"
              type="button"
              className="btn btn-sm"
              disabled={refreshing}
              onClick={() => void syncLiveRba()}
            >
              <RefreshCw size={12} /> {refreshing ? 'Fetching RBA…' : 'Refresh Live RBA'}
            </button>
          </div>
        </div>

        {rbaError && (
          <div className="banner banner-warn">
            <span>{rbaError}</span>
            <button type="button" className="btn btn-sm" onClick={() => void syncLiveRba()}>
              Retry
            </button>
          </div>
        )}

        <div className="grid-3">
          <div className="rescue-card">
            <div className="kpi-label">RBA Cash Rate Target</div>
            <div className="kpi-value">{rbaMacro.rbaCashRatePct.toFixed(2)}%</div>
            <div className="subtle" style={{ fontSize: 11 }}>Official RBA Interbank Overnight</div>
          </div>
          <div className="rescue-card">
            <div className="kpi-label">90-Day BBSY Benchmark</div>
            <div className="kpi-value" style={{ color: 'var(--amber)' }}>{rbaMacro.bbsy90DayPct.toFixed(2)}%</div>
            <div className="subtle" style={{ fontSize: 11 }}>Primary AU Construction Debt Index</div>
          </div>
          <div className="rescue-card">
            <div className="kpi-label">3-Year AU Swap Curve</div>
            <div className="kpi-value">{rbaMacro.swap3YrPct.toFixed(2)}%</div>
            <div className="subtle" style={{ fontSize: 11 }}>Forward Fixed Hedging Benchmark</div>
          </div>
        </div>

        <div className="grid-2">
          <div style={{ width: '100%', height: 220 }}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={rbaMacro.curve} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="var(--rule)" strokeDasharray="3 3" />
                <XAxis
                  dataKey="label"
                  stroke="var(--rule-2)"
                  tick={{ fill: 'var(--muted)', fontSize: 11, fontFamily: 'var(--mono)' }}
                />
                <YAxis
                  domain={['auto', 'auto']}
                  stroke="var(--rule-2)"
                  tick={{ fill: 'var(--muted)', fontSize: 11, fontFamily: 'var(--mono)' }}
                  tickFormatter={(v: number) => `${v.toFixed(1)}%`}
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
                  formatter={(v: unknown) => [`${Number(v).toFixed(2)}%`, '']}
                />
                <Legend wrapperStyle={{ fontSize: 11, fontFamily: 'var(--mono)', color: 'var(--muted)' }} />
                <Line type="monotone" dataKey="hawkishBbsyPct" stroke="var(--danger)" strokeWidth={2} name="+100bps Hawkish" isAnimationActive={false} />
                <Line type="monotone" dataKey="baseBbsyPct" stroke="var(--amber)" strokeWidth={2.4} name="Forward Base BBSY" isAnimationActive={false} />
                <Line type="monotone" dataKey="dovishBbsyPct" stroke="var(--ok)" strokeWidth={2} name="-75bps Dovish" isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>

          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Rate Regime</th>
                  <th className="num">Eff. Senior</th>
                  <th className="num">Finance Carry</th>
                  <th className="num">Margin</th>
                  <th className="num">Solved RLV</th>
                </tr>
              </thead>
              <tbody>
                {report.regimeImpacts.map((r) => (
                  <tr key={r.id}>
                    <td className="wrap">{r.label}</td>
                    <td className="num">{r.effectiveSeniorRatePct.toFixed(2)}%</td>
                    <td className="num">
                      {formatAudCompact(r.totalFinanceAud)}{' '}
                      <span className={`subtle ${r.deltaFinanceVsBaseAud > 0 ? 'negative' : 'positive'}`}>
                        ({formatSignedAud(r.deltaFinanceVsBaseAud)})
                      </span>
                    </td>
                    <td className="num">{r.devMarginPct.toFixed(1)}%</td>
                    <td className="num" style={{ color: 'var(--amber)' }}>{formatAudCompact(r.rlvAud)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* 8-Desk Australian Institutional Lender & Private Credit Matcher */}
      <section className="panel" aria-labelledby="h-credit-matcher">
        <div className="panel-head">
          <h2 className="panel-title" id="h-credit-matcher">
            <Landmark size={15} color="var(--amber)" />
            Australian Institutional Credit Desk &amp; Term-Sheet Matcher (8 Desks)
          </h2>
          <span className="badge badge-neutral">
            Ranked by Appetite &amp; Post-Finance Equity IRR
          </span>
        </div>

        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Credit Desk &amp; Appetite</th>
                <th className="num">All-In Rate</th>
                <th className="num">Caps (LTC/LVR)</th>
                <th className="num">Pre-Sale Min</th>
                <th className="num">Peak Equity</th>
                <th className="num">Equity IRR</th>
                <th>Covenant Gaps</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {report.deskMatches.map((m) => (
                <tr key={m.desk.id}>
                  <td className="wrap" style={{ minWidth: 220 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <strong>{m.desk.name}</strong>
                      <span
                        className={`badge ${
                          m.verdict === 'appetite'
                            ? 'badge-ok'
                            : m.verdict === 'conditional'
                              ? 'badge-warn'
                              : 'badge-danger'
                        }`}
                      >
                        {m.verdict}
                      </span>
                    </div>
                    <div className="subtle" style={{ fontSize: 11 }}>
                      {m.desk.category} · {m.desk.typicalTicketRange} · ~{m.desk.turnaroundWeeks}w approval
                    </div>
                  </td>
                  <td className="num">
                    <strong>{m.allInRatePct.toFixed(2)}%</strong>
                    <div className="subtle" style={{ fontSize: 10 }}>
                      +{m.desk.marginOverBbsyBps}bps / {m.desk.establishmentFeePct}% est
                    </div>
                  </td>
                  <td className="num">
                    {m.desk.maxLtcPct}% / {m.desk.maxLvrPct}%
                    {m.desk.mezzanineCoFundPct > 0 && (
                      <div className="subtle" style={{ fontSize: 10 }}>incl. {m.desk.mezzanineCoFundPct}% mezz</div>
                    )}
                  </td>
                  <td className="num">{m.desk.minPreSaleCoverPct}%</td>
                  <td className="num">{formatAudCompact(m.projectedPeakEquityAud)}</td>
                  <td className="num" style={{ color: 'var(--amber)', fontWeight: 700 }}>
                    {formatPct(m.projectedEquityIrrPct)}
                  </td>
                  <td className="wrap" style={{ minWidth: 165 }}>
                    {m.breachReasons.length === 0 ? (
                      <span className="positive" style={{ fontSize: 11.5 }}>
                        All {m.totalChecks} covenants satisfied
                      </span>
                    ) : (
                      <span className="negative" style={{ fontSize: 11 }}>
                        {m.breachReasons.slice(0, 2).join(' · ')}
                      </span>
                    )}
                  </td>
                  <td>
                    <div style={{ display: 'flex', gap: 4 }}>
                      <button
                        id={`apply-desk-${m.desk.id}`}
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => {
                          replaceInputs(m.termSheetInputs);
                          onNotice(`Applied ${m.desk.name} term sheet (${m.allInRatePct.toFixed(2)}% all-in).`, 'ok');
                        }}
                      >
                        <Check size={12} /> Apply
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={scenarios.length >= MAX_SCENARIOS}
                        title="Clone Term Sheet into Scenario Arena"
                        onClick={() => {
                          const id = cloneScenario(m.desk.name.slice(0, 24), m.desk.category, m.termSheetInputs);
                          if (id) {
                            onNotice(`Cloned ${m.desk.name} into Scenario Arena.`, 'ok');
                            setTab('scenarios');
                          }
                        }}
                      >
                        <CopyPlus size={12} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="subtle" style={{ fontSize: 11.5 }}>
          Indicative institutional credit bands priced off {rbaMacro.bbsy90DayPct.toFixed(2)}% 90-day BBSY ({formatAudExact(derived.cashflow.peakDebtAud)} current peak debt). Confirm live credit appetite directly with nominated lenders.
        </div>
      </section>
    </div>
  );
}
