import { useMemo, useState } from 'react';
import { Briefcase, FolderOpen, Layers } from 'lucide-react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  buildCandidatesFromVault,
  buildSampleAuPortfolioCandidates,
  optimizePortfolioCapitalAllocation,
} from '../../engine';
import type { SavedDealRecord } from '../../engine/types';
import { useFeasoStore } from '../../store/useFeasoStore';
import { formatAudCompact, formatAudExact, formatPct } from '../../utils/format';
import { NumericInput } from '../NumericInput';

interface PortfolioAllocatorPanelProps {
  savedDeals: SavedDealRecord[];
  onOpenDealRecord: (deal: SavedDealRecord) => void;
  onNotice: (text: string, tone?: 'ok' | 'warn' | 'danger') => void;
}

export function PortfolioAllocatorPanel({
  savedDeals,
  onOpenDealRecord,
  onNotice,
}: PortfolioAllocatorPanelProps) {
  const inputs = useFeasoStore((s) => s.inputs);
  const dealId = useFeasoStore((s) => s.dealId);
  const loadPreset = useFeasoStore((s) => s.loadPreset);
  const setTab = useFeasoStore((s) => s.setTab);

  const [useSamplePipeline, setUseSamplePipeline] = useState(savedDeals.length < 2);
  const [equityPoolAud, setEquityPoolAud] = useState(25_000_000);
  const [minMarginPct, setMinMarginPct] = useState(14);
  const [maxStateSharePct, setMaxStateSharePct] = useState(65);
  const [allowStaggeredStarts, setAllowStaggeredStarts] = useState(true);

  const candidates = useMemo(() => {
    const vaultCandidates = buildCandidatesFromVault(inputs, dealId, savedDeals);
    if (useSamplePipeline) {
      return [...vaultCandidates, ...buildSampleAuPortfolioCandidates()].slice(0, 8);
    }
    return vaultCandidates;
  }, [inputs, dealId, savedDeals, useSamplePipeline]);

  const allocation = useMemo(
    () =>
      optimizePortfolioCapitalAllocation(candidates, {
        availableEquityPoolAud: equityPoolAud,
        minPortfolioMarginPct: minMarginPct,
        maxSingleStateSharePct: maxStateSharePct,
        allowStaggeredStarts,
      }),
    [candidates, equityPoolAud, minMarginPct, maxStateSharePct, allowStaggeredStarts],
  );

  const chartData = useMemo(
    () =>
      allocation.monthlySeries.map((m) => ({
        label: m.label,
        EquityDeployedM: Number((m.equityDeployedAud / 1_000_000).toFixed(2)),
        DebtM: Number((m.debtBalanceAud / 1_000_000).toFixed(2)),
      })),
    [allocation.monthlySeries],
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <section className="panel" aria-labelledby="h-portfolio-opt">
        <div className="panel-head">
          <h2 className="panel-title" id="h-portfolio-opt">
            <span className="panel-code">06-D</span>
            Multi-Deal Portfolio Capital Allocation Optimizer
          </h2>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            <span className="badge badge-amber">
              {allocation.fundedCount} / {allocation.totalDealsEvaluated} DEALS FUNDED
            </span>
            <button
              id="toggle-sample-portfolio-btn"
              type="button"
              className={`btn btn-sm${useSamplePipeline ? ' btn-primary' : ''}`}
              onClick={() => {
                setUseSamplePipeline((prev) => !prev);
                onNotice(
                  !useSamplePipeline
                    ? 'Added 5 cross-state AU sample deals to test multi-deal capital allocation.'
                    : 'Switched Portfolio Allocator strictly to your saved private deal vault.',
                  'ok',
                );
              }}
            >
              <Layers size={12} />
              {useSamplePipeline ? 'Sample AU Pipeline Active' : 'Include 5-Deal AU Sample'}
            </button>
          </div>
        </div>

        {/* Portfolio Capital Constraints */}
        <div className="grid-4">
          <NumericInput
            id="portfolio-equity-pool"
            label="Available House Equity Pool"
            unit="AUD"
            value={equityPoolAud}
            min={1_000_000}
            max={2_000_000_000}
            step={1_000_000}
            onValidChange={setEquityPoolAud}
          />
          <NumericInput
            id="portfolio-min-margin"
            label="Min Portfolio Margin Floor"
            unit="%"
            value={minMarginPct}
            min={0}
            max={40}
            step={1}
            onValidChange={setMinMarginPct}
          />
          <NumericInput
            id="portfolio-max-state"
            label="Max Single-State Exposure"
            unit="% TDC"
            value={maxStateSharePct}
            min={25}
            max={100}
            step={5}
            onValidChange={setMaxStateSharePct}
          />
          <div className="field" style={{ justifyContent: 'flex-end' }}>
            <div className="toggle-row" style={{ minHeight: 36 }}>
              <span>Staggered Capital Recycling</span>
              <input
                id="portfolio-stagger-toggle"
                type="checkbox"
                checked={allowStaggeredStarts}
                onChange={(e) => setAllowStaggeredStarts(e.target.checked)}
              />
            </div>
          </div>
        </div>

        {/* Aggregate Portfolio Verdict Cards */}
        <div className="grid-4">
          <div className="rescue-card">
            <div className="kpi-label">Aggregate Funded Profit</div>
            <div className="kpi-value positive" id="portfolio-total-profit">
              {formatAudCompact(allocation.aggregateNetProfitAud)}
            </div>
            <div className="subtle" style={{ fontSize: 11 }}>
              Blended Margin {allocation.blendedDevMarginPct.toFixed(1)}% on {formatAudCompact(allocation.aggregateTdcAud)} TDC
            </div>
          </div>
          <div className="rescue-card">
            <div className="kpi-label">Portfolio Equity IRR</div>
            <div className="kpi-value" style={{ color: 'var(--amber)' }}>
              {formatPct(allocation.portfolioEquityIrrPct)}
            </div>
            <div className="subtle" style={{ fontSize: 11 }}>
              Combined GRV {formatAudCompact(allocation.aggregateGrvAud)}
            </div>
          </div>
          <div className="rescue-card">
            <div className="kpi-label">Peak Aggregate Equity</div>
            <div className="kpi-value">
              {formatAudCompact(allocation.peakPortfolioEquityAud)}
            </div>
            <div className="subtle" style={{ fontSize: 11 }}>
              {allocation.equityUtilisationPct}% of {formatAudCompact(equityPoolAud)} house pool
            </div>
          </div>
          <div className="rescue-card">
            <div className="kpi-label">Capital Recycling Savings</div>
            <div className="kpi-value positive">
              {formatAudCompact(allocation.capitalRecyclingSavedAud)}
            </div>
            <div className="subtle" style={{ fontSize: 11 }}>
              Saved vs concurrent standalone peaks
            </div>
          </div>
        </div>

        {/* Aggregate Equity Curve vs House Pool Ceiling */}
        {chartData.length > 0 && (
          <div style={{ width: '100%', height: 230 }}>
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={chartData} margin={{ top: 10, right: 24, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="var(--rule)" strokeDasharray="3 3" />
                <XAxis
                  dataKey="label"
                  stroke="var(--rule-2)"
                  tick={{ fill: 'var(--muted)', fontSize: 11, fontFamily: 'var(--mono)' }}
                />
                <YAxis
                  stroke="var(--rule-2)"
                  tick={{ fill: 'var(--muted)', fontSize: 11, fontFamily: 'var(--mono)' }}
                  tickFormatter={(v: number) => `$${v.toFixed(0)}M`}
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
                  formatter={(v: unknown) => [`$${Number(v).toFixed(2)}M`, '']}
                />
                <Legend wrapperStyle={{ fontSize: 11, fontFamily: 'var(--mono)', color: 'var(--muted)' }} />
                <ReferenceLine
                  y={Number((equityPoolAud / 1_000_000).toFixed(2))}
                  stroke="var(--danger)"
                  strokeDasharray="4 4"
                  label={{ value: 'Equity Cap', fill: 'var(--danger)', fontSize: 11, position: 'insideTopRight' }}
                />
                <Area
                  type="monotone"
                  dataKey="EquityDeployedM"
                  fill="var(--amber-dim)"
                  stroke="var(--amber)"
                  strokeWidth={2.2}
                  name="Aggregate House Equity ($M)"
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="DebtM"
                  stroke="var(--fg)"
                  strokeWidth={1.8}
                  dot={false}
                  name="Aggregate Senior Debt ($M)"
                  isAnimationActive={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>

      {/* Optimal Deal Slate & State Concentration */}
      <div className="grid-2">
        <section className="panel" style={{ gridColumn: '1 / -1' }}>
          <div className="panel-head">
            <h3 className="panel-title">
              <Briefcase size={14} color="var(--amber)" />
              Optimal Capital Allocation Slate
            </h3>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {allocation.stateConcentration.map((sc) => (
                <span
                  key={sc.state}
                  className={`badge ${sc.breachesCap ? 'badge-danger' : 'badge-neutral'}`}
                >
                  {sc.state}: {sc.sharePct}% ({sc.dealCount})
                </span>
              ))}
            </div>
          </div>

          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Decision</th>
                  <th>Project &amp; State</th>
                  <th className="num">Launch</th>
                  <th className="num">Peak Equity</th>
                  <th className="num">Net Profit</th>
                  <th className="num">Margin</th>
                  <th className="num">IRR</th>
                  <th>Rationale</th>
                  <th>Open</th>
                </tr>
              </thead>
              <tbody>
                {allocation.decisions.map((d) => {
                  const cand = candidates.find((c) => c.id === d.id);
                  const vaultRec = savedDeals.find((s) => s.id === d.id);
                  return (
                    <tr key={d.id}>
                      <td>
                        <span
                          className={`badge ${
                            d.decision === 'FUND'
                              ? 'badge-ok'
                              : d.decision === 'STAGGER'
                                ? 'badge-amber'
                                : 'badge-danger'
                          }`}
                        >
                          {d.decision}
                        </span>
                      </td>
                      <td className="wrap">
                        <strong>{d.name}</strong>{' '}
                        <span className="subtle">({d.state} · {d.assetClass})</span>
                      </td>
                      <td className="num">M{d.startOffsetMonths}</td>
                      <td className="num">{formatAudCompact(d.standalonePeakEquityAud)}</td>
                      <td className={`num ${d.netProfitAud >= 0 ? 'positive' : 'negative'}`}>
                        {formatAudExact(d.netProfitAud)}
                      </td>
                      <td className="num">{d.devMarginPct.toFixed(1)}%</td>
                      <td className="num">{formatPct(d.equityIrrPct)}</td>
                      <td className="wrap subtle" style={{ fontSize: 11.5 }}>{d.rationale}</td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => {
                            if (vaultRec) {
                              onOpenDealRecord(vaultRec);
                            } else if (cand) {
                              loadPreset(cand.inputs);
                            }
                            setTab('deal');
                            onNotice(`Loaded "${d.name}" into active workstation.`, 'ok');
                          }}
                        >
                          <FolderOpen size={12} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
