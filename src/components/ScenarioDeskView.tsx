import { useMemo, useState, type FormEvent } from 'react';
import { Check, CopyPlus, Send, Trash2 } from 'lucide-react';
import {
  MAX_SCENARIOS,
  runCashflowModel,
  runLenderCreditAudit,
  solveResidualLandValue,
} from '../engine';
import {
  executeDealDeskCommand,
  type DealDeskActionCard,
} from '../engines/ai/dealDeskClient';
import { useFeasoStore } from '../store/useFeasoStore';
import {
  formatAudCompact,
  formatAudExact,
  formatPct,
  formatSignedAud,
  formatSignedPct,
} from '../utils/format';

interface ScenarioDeskViewProps {
  onNotice: (text: string, tone?: 'ok' | 'warn' | 'danger') => void;
  onRequestAuth: (reason?: string) => void;
}

const QUICK_COMMANDS = [
  'Build compound optimal blueprint',
  'Stress +10% build cost, -5% sales, +150bps rate',
  'Solve max land bid for 20% margin with 12-month deferred settlement',
  'Eliminate basement cliff via product mix',
  'Generate IC memo brief',
];

export function ScenarioDeskView({ onNotice, onRequestAuth }: ScenarioDeskViewProps) {
  const scenarios = useFeasoStore((s) => s.scenarios);
  const activeScenarioId = useFeasoStore((s) => s.activeScenarioId);
  const inputs = useFeasoStore((s) => s.inputs);
  const derived = useFeasoStore((s) => s.derived);
  const density = useFeasoStore((s) => s.density);
  const switchScenario = useFeasoStore((s) => s.switchScenario);
  const cloneScenario = useFeasoStore((s) => s.cloneScenario);
  const deleteScenario = useFeasoStore((s) => s.deleteScenario);
  const replaceInputs = useFeasoStore((s) => s.replaceInputs);

  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [deskError, setDeskError] = useState<string | null>(null);
  const [cards, setCards] = useState<DealDeskActionCard[]>([]);

  const evaluatedScenarios = useMemo(
    () =>
      scenarios.map((sc) => {
        const cf = runCashflowModel(sc.inputs);
        const rlv = solveResidualLandValue(sc.inputs, { maxIterations: 24, tolerancePct: 0.04 });
        const audit = runLenderCreditAudit(sc.inputs, cf);
        return { sc, cf, rlv, audit };
      }),
    [scenarios],
  );

  const baseEval = evaluatedScenarios[0];

  const runCommand = async (rawPrompt: string) => {
    if (busy) return;
    setBusy(true);
    setDeskError(null);
    try {
      const card = await executeDealDeskCommand({
        prompt: rawPrompt,
        inputs,
        result: derived.cashflow,
        lenderAudit: derived.lenderAudit,
      });
      setCards((prev) => [card, ...prev.slice(0, 5)]);
      setPrompt('');
      if (card.requiresAuth) {
        onRequestAuth(card.authNotice);
      } else if (card.aiOff) {
        onNotice(
          card.authNotice ||
            'AI is off. Deterministic feasibility, Monte Carlo, and exports remain available.',
          'warn',
        );
      } else if (card.quotaExceeded) {
        onNotice(
          card.authNotice ||
            'You have reached today’s AI usage limit. Deterministic feasibility and Monte Carlo remain unlimited.',
          'warn',
        );
      } else if (card.authNotice) {
        onNotice(card.authNotice, 'warn');
      }
    } catch (err) {
      setDeskError(err instanceof Error ? err.message : 'Enter a valid deal command.');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void runCommand(prompt);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Side-by-Side Scenario Arena (Up to 4 Isolated Live Scenarios) */}
      <section className="panel" aria-labelledby="h-arena">
        <div className="panel-head">
          <h2 className="panel-title" id="h-arena">
            <span className="panel-code">05-A</span>
            Side-by-Side Scenario Arena ({scenarios.length} / {MAX_SCENARIOS})
          </h2>
          <button
            id="clone-scenario-btn"
            type="button"
            className="btn btn-primary btn-sm"
            disabled={scenarios.length >= MAX_SCENARIOS}
            onClick={() => {
              const id = cloneScenario(`Scenario ${scenarios.length + 1}`, 'Variant');
              if (id) onNotice('Cloned active scenario for isolated side-by-side comparison.', 'ok');
            }}
          >
            <CopyPlus size={13} /> Clone Active Scenario
          </button>
        </div>

        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Metric</th>
                {evaluatedScenarios.map(({ sc }) => (
                  <th key={sc.id}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                      <span>
                        {sc.name}{' '}
                        {sc.id === activeScenarioId && (
                          <span className="badge badge-amber" style={{ marginLeft: 4 }}>
                            Active
                          </span>
                        )}
                      </span>
                      <div style={{ display: 'flex', gap: 4 }}>
                        {sc.id !== activeScenarioId && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => switchScenario(sc.id)}
                          >
                            Edit
                          </button>
                        )}
                        {scenarios.length > 1 && (
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            aria-label={`Delete ${sc.name}`}
                            onClick={() => deleteScenario(sc.id)}
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                      </div>
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>State · Mode · Stages</td>
                {evaluatedScenarios.map(({ sc }) => (
                  <td key={sc.id} className="mono">
                    {sc.inputs.state} · {sc.inputs.exitMode.toUpperCase()} · {sc.inputs.stages.length} stg
                  </td>
                ))}
              </tr>
              <tr>
                <td>Land Price / Terms</td>
                {evaluatedScenarios.map(({ sc }) => (
                  <td key={sc.id} className="mono">
                    {formatAudCompact(sc.inputs.landPriceAud)}{' '}
                    {sc.inputs.putCallOptionEnabled ? `(P&C M${sc.inputs.landSettlementMonth})` : `(M${sc.inputs.landSettlementMonth})`}
                  </td>
                ))}
              </tr>
              <tr>
                <td>Gross Realisation (GRV)</td>
                {evaluatedScenarios.map(({ sc, cf }) => (
                  <td key={sc.id} className="mono">
                    {formatAudExact(cf.grossRealisationAud)}
                  </td>
                ))}
              </tr>
              <tr>
                <td>Total Dev Cost (TDC)</td>
                {evaluatedScenarios.map(({ sc, cf }) => (
                  <td key={sc.id} className="mono">
                    {formatAudExact(cf.totalDevelopmentCostAud)}
                  </td>
                ))}
              </tr>
              <tr>
                <td style={{ fontWeight: 700 }}>Net Development Profit</td>
                {evaluatedScenarios.map(({ sc, cf }, idx) => (
                  <td key={sc.id} className="mono" style={{ fontWeight: 700 }}>
                    <span className={cf.netProfitAud >= 0 ? 'positive' : 'negative'}>
                      {formatAudExact(cf.netProfitAud)}
                    </span>
                    {idx > 0 && baseEval && (
                      <span className="muted" style={{ fontSize: 11, marginLeft: 6 }}>
                        ({formatSignedAud(cf.netProfitAud - baseEval.cf.netProfitAud)})
                      </span>
                    )}
                  </td>
                ))}
              </tr>
              <tr>
                <td style={{ fontWeight: 700 }}>Dev Margin (on Cost)</td>
                {evaluatedScenarios.map(({ sc, cf }, idx) => (
                  <td key={sc.id} className="mono" style={{ fontWeight: 700 }}>
                    {cf.devMarginPct.toFixed(1)}%
                    {idx > 0 && baseEval && (
                      <span
                        className={
                          cf.devMarginPct - baseEval.cf.devMarginPct >= 0
                            ? 'positive'
                            : 'negative'
                        }
                        style={{ fontSize: 11, marginLeft: 6 }}
                      >
                        ({formatSignedPct(cf.devMarginPct - baseEval.cf.devMarginPct)})
                      </span>
                    )}
                  </td>
                ))}
              </tr>
              <tr>
                <td>Equity IRR (Annualised)</td>
                {evaluatedScenarios.map(({ sc, cf }) => (
                  <td key={sc.id} className="mono">
                    {formatPct(cf.equityIrrPct)}
                  </td>
                ))}
              </tr>
              <tr>
                <td>Peak Developer Equity</td>
                {evaluatedScenarios.map(({ sc, cf }, idx) => (
                  <td key={sc.id} className="mono">
                    {formatAudCompact(cf.peakEquityAud)}
                    {idx > 0 && baseEval && (
                      <span
                        className={
                          cf.peakEquityAud - baseEval.cf.peakEquityAud <= 0
                            ? 'positive'
                            : 'negative'
                        }
                        style={{ fontSize: 11, marginLeft: 6 }}
                      >
                        ({formatSignedAud(cf.peakEquityAud - baseEval.cf.peakEquityAud)})
                      </span>
                    )}
                  </td>
                ))}
              </tr>
              <tr>
                <td>Peak Debt (LTC / LVR)</td>
                {evaluatedScenarios.map(({ sc, cf }) => (
                  <td key={sc.id} className="mono">
                    {formatAudCompact(cf.peakDebtAud)} ({cf.peakLtcPct.toFixed(0)}% / {cf.peakLvrPct.toFixed(0)}%)
                  </td>
                ))}
              </tr>
              <tr>
                <td>Max Land Bid (RLV)</td>
                {evaluatedScenarios.map(({ sc, rlv }) => (
                  <td key={sc.id} className="mono" style={{ color: 'var(--amber)', fontWeight: 700 }}>
                    {formatAudExact(rlv.rlvAud)}
                  </td>
                ))}
              </tr>
              {density === 'pro' && (
                <>
                  <tr>
                    <td>All-In TDC / m² GFA</td>
                    {evaluatedScenarios.map(({ sc, cf }) => (
                      <td key={sc.id} className="mono">
                        {formatAudExact(cf.costPerSqmGfaAud)}/m²
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td>GRV / m² NSA</td>
                    {evaluatedScenarios.map(({ sc, cf }) => (
                      <td key={sc.id} className="mono">
                        {formatAudExact(cf.revenuePerSqmNsaAud)}/m²
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td>Net GST Payable</td>
                    {evaluatedScenarios.map(({ sc, cf }) => (
                      <td key={sc.id} className="mono">
                        {formatAudExact(cf.gst.netGstPayableAud)}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td>Total Finance Carry</td>
                    {evaluatedScenarios.map(({ sc, cf }) => (
                      <td key={sc.id} className="mono">
                        {formatAudCompact(cf.costBreakdown.totalFinanceCostsAud)}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td>Sponsor IRR / MOIC</td>
                    {evaluatedScenarios.map(({ sc, cf }) => (
                      <td key={sc.id} className="mono">
                        {formatPct(cf.jvWaterfall.developerIrrPct)} · {cf.jvWaterfall.developerMoic.toFixed(2)}x
                      </td>
                    ))}
                  </tr>
                </>
              )}
              <tr>
                <td>Lender Bankability</td>
                {evaluatedScenarios.map(({ sc, audit }) => (
                  <td key={sc.id}>
                    <span
                      className={`badge ${
                        audit.verdict === 'bankable'
                          ? 'badge-ok'
                          : audit.verdict === 'conditional'
                            ? 'badge-warn'
                            : 'badge-danger'
                      }`}
                    >
                      {audit.verdict} ({audit.breachCount} breach)
                    </span>
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* Command-First AI Deal Desk (Deterministic Solver Backed, Zero Slop) */}
      <section className="panel" aria-labelledby="h-desk">
        <div className="panel-head">
          <h2 className="panel-title" id="h-desk">
            <span className="panel-code">05-B</span>
            Command-First AI Deal Desk
          </h2>
          <span className="mono muted" style={{ fontSize: 11 }}>
            Zero LLM arithmetic · Every figure solved deterministically
          </span>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input
            id="deal-desk-input"
            type="text"
            className="input"
            style={{ flex: '1 1 280px' }}
            placeholder='Command e.g. "Solve max land bid for 20% margin with 12-month deferred settlement"'
            value={prompt}
            onChange={(e) => {
              setPrompt(e.target.value);
              if (deskError) setDeskError(null);
            }}
          />
          <button
            id="deal-desk-submit"
            type="submit"
            className="btn btn-primary"
            disabled={busy}
          >
            <Send size={14} /> {busy ? 'Solving…' : 'Execute'}
          </button>
        </form>

        {deskError && (
          <div className="banner banner-danger" role="alert">
            <span>{deskError}</span>
          </div>
        )}

        <div className="chip-row">
          {QUICK_COMMANDS.map((cmd) => (
            <button
              key={cmd}
              type="button"
              className="chip"
              disabled={busy}
              onClick={() => void runCommand(cmd)}
            >
              {cmd}
            </button>
          ))}
        </div>

        {cards.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {cards.map((card) => (
              <div key={card.id} className="rescue-card">
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    flexWrap: 'wrap',
                  }}
                >
                  <strong style={{ fontSize: 13.5 }}>{card.headline}</strong>
                  <span className="badge badge-neutral">
                    {card.aiOff ? 'AI is off · solver' : card.provider}
                  </span>
                </div>

                {card.authNotice && (
                  <div className="banner banner-warn" role="status" style={{ fontSize: 12 }}>
                    <span>{card.authNotice}</span>
                  </div>
                )}

                <ul style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 3 }}>
                  {card.bullets.map((b, i) => (
                    <li key={i} className="mono" style={{ fontSize: 12 }}>
                      {b}
                    </li>
                  ))}
                </ul>

                {card.deltaSummary && card.proposedInputs && (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', paddingTop: 6, borderTop: '1px solid var(--border)' }}>
                    <span className="mono muted" style={{ fontSize: 11.5 }}>
                      Margin: {card.deltaSummary.marginBefore.toFixed(1)}% →{' '}
                      <strong style={{ color: 'var(--fg)' }}>{card.deltaSummary.marginAfter.toFixed(1)}%</strong> · Peak Eq:{' '}
                      {formatAudCompact(card.deltaSummary.peakEquityBefore)} →{' '}
                      <strong style={{ color: 'var(--fg)' }}>{formatAudCompact(card.deltaSummary.peakEquityAfter)}</strong>
                    </span>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => {
                          replaceInputs(card.proposedInputs!);
                          onNotice('Applied Deal Desk restructure to active scenario.', 'ok');
                        }}
                      >
                        <Check size={13} /> Apply to Active
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={scenarios.length >= MAX_SCENARIOS}
                        onClick={() => {
                          const id = cloneScenario(
                            card.scenarioName || 'Desk Variant',
                            'AI Desk',
                            card.proposedInputs,
                          );
                          if (id) onNotice('Cloned Deal Desk proposal into Scenario Arena.', 'ok');
                        }}
                      >
                        <CopyPlus size={13} /> Clone as Scenario
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
