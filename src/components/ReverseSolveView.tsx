import { ArrowRight, Clock, CopyPlus, ShieldAlert, Target } from 'lucide-react';
import type { GoalSeekTargetMetric } from '../engine/types';
import { useFeasoStore } from '../store/useFeasoStore';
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
  const updateInputs = useFeasoStore((s) => s.updateInputs);
  const cloneScenario = useFeasoStore((s) => s.cloneScenario);
  const setTab = useFeasoStore((s) => s.setTab);

  const { reverseSolve, rescueOptions, holdingClock, hiddenAlerts } = derived;
  const rlv = reverseSolve.rlv;

  const applySolvedRlv = () => {
    if (!rlv.feasible || rlv.rlvAud <= 0) {
      onNotice('Deal cannot reach target margin even at $0 land — use Deal Rescue below.', 'warn');
      return;
    }
    updateInputs((d) => ({
      ...d,
      landPriceAud: rlv.rlvAud,
      originalLandCostOverrideAud: null,
    }));
    onNotice(`Applied Max Land Bid RLV (${formatAudExact(rlv.rlvAud)}) to active scenario.`, 'ok');
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Instant Goal-Seek Suite */}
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
                onClick={() => updateInputs((d) => ({ ...d, targetMetric: metric }))}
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

      <div className="grid-2">
        {/* Deal Rescue Optimizer */}
        <section className="panel" aria-labelledby="h-rescue">
          <div className="panel-head">
            <h2 className="panel-title" id="h-rescue">
              <span className="panel-code">03-B</span>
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

                <div className="muted" style={{ fontSize: 12 }}>
                  {opt.summary}
                </div>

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
                      const createdId = cloneScenario(opt.title.slice(0, 26), opt.leverTag, opt.restructuredInputs);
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

        {/* Hidden-Cost Radar & Delay Burn Clock */}
        <section className="panel" aria-labelledby="h-radar">
          <div className="panel-head">
            <h2 className="panel-title" id="h-radar">
              <span className="panel-code">03-C</span>
              Hidden-Cost Radar &amp; Holding Burn Clock
            </h2>
            <span className="badge badge-warn">
              <Clock size={11} /> {formatAudExact(holdingClock.dailyBurnAud)}/day
            </span>
          </div>

          <div className="rescue-card">
            <div className="kpi-label">DA / VCAT / Title Delay Burn Breakdown</div>
            <div className="stat-row">
              <span>Land Debt Carry (Interest)</span>
              <span className="mono">{formatAudExact(holdingClock.monthlyInterestBurnAud)}/mo</span>
            </div>
            <div className="stat-row">
              <span>{inputs.state} Land Tax + Council Rates</span>
              <span className="mono">
                {formatAudExact(holdingClock.monthlyLandTaxAud + holdingClock.monthlyRatesAud)}/mo
              </span>
            </div>
            <div className="stat-row">
              <span>Construction Escalation Drift (4.5% p.a.)</span>
              <span className="mono">{formatAudExact(holdingClock.monthlyEscalationDriftAud)}/mo</span>
            </div>
            <div className="stat-row" style={{ fontWeight: 700 }}>
              <span>6-Month Approval Delay Profit Erosion</span>
              <span className="mono negative">
                -{formatAudExact(holdingClock.sixMonthDelayProfitHitAud)}
              </span>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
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
                style={{ alignItems: 'flex-start', flexDirection: 'column', gap: 4 }}
              >
                <div
                  style={{
                    width: '100%',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                  }}
                >
                  <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <ShieldAlert size={14} /> {alert.title}
                  </strong>
                  <span className="mono" style={{ fontWeight: 700 }}>
                    {alert.metric}
                  </span>
                </div>
                <span className="muted" style={{ fontSize: 12 }}>
                  {alert.detail}
                </span>
              </div>
            ))}
            {hiddenAlerts.length === 0 && (
              <div className="banner banner-ok">
                <span>
                  <ArrowRight size={13} /> No structural basement cost-cliff, GST trap, or efficiency leakage detected.
                </span>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
