import { useState, type FormEvent } from 'react';
import {
  Activity,
  Check,
  Copy,
  CopyPlus,
  Send,
  ShieldAlert,
  Terminal,
  X,
  Zap,
} from 'lucide-react';
import { MAX_SCENARIOS } from '../engine';
import {
  executeDealDeskCommand,
  type DealDeskActionCard,
} from '../engines/ai/dealDeskClient';
import { useFeasoStore } from '../store/useFeasoStore';
import { formatAudCompact, formatAudExact, formatPct, formatSignedAud } from '../utils/format';

interface IntelligenceDrawerProps {
  open: boolean;
  onClose: () => void;
  onNotice: (text: string, tone?: 'ok' | 'warn' | 'danger') => void;
  onRequestAuth: (reason?: string) => void;
}

type RailTab = 'intel' | 'command' | 'ic';

const INTEL_COMMANDS = [
  'Build compound optimal blueprint',
  'Stress test +10% build cost, -5% sales, +150bps rate',
  'Match best AU credit desk & term sheet',
  'Sync submarket comps & absorption velocity',
  'Audit site overlays & planning envelope',
  'Solve max land bid for 22% IRR with 12-month deferred settlement',
  'Generate IC memo brief',
];

export function IntelligenceDrawer({
  open,
  onClose,
  onNotice,
  onRequestAuth,
}: IntelligenceDrawerProps) {
  const inputs = useFeasoStore((s) => s.inputs);
  const derived = useFeasoStore((s) => s.derived);
  const scenarios = useFeasoStore((s) => s.scenarios);
  const replaceInputs = useFeasoStore((s) => s.replaceInputs);
  const cloneScenario = useFeasoStore((s) => s.cloneScenario);
  const setTab = useFeasoStore((s) => s.setTab);
  const setEnterpriseSubTab = useFeasoStore((s) => s.setEnterpriseSubTab);

  const [railTab, setRailTab] = useState<RailTab>('intel');
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [cmdError, setCmdError] = useState<string | null>(null);
  const [cards, setCards] = useState<DealDeskActionCard[]>([]);

  if (!open) return null;

  const { intel } = derived;
  const { conviction, attribution, killChain, compoundBlueprint, icMemoLines } = intel;

  const runCommand = async (rawPrompt: string) => {
    if (busy) return;
    setBusy(true);
    setCmdError(null);
    try {
      const card = await executeDealDeskCommand({
        prompt: rawPrompt,
        inputs,
        result: derived.cashflow,
        lenderAudit: derived.lenderAudit,
      });
      setCards((prev) => [card, ...prev.slice(0, 6)]);
      setPrompt('');
      setRailTab('command');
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
      setCmdError(err instanceof Error ? err.message : 'Enter a valid command.');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void runCommand(prompt);
  };

  return (
    <div
      className="drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Decision Intelligence and AI Command Rail"
      onClick={onClose}
    >
      <aside className="drawer" style={{ width: 520 }} onClick={(e) => e.stopPropagation()}>
        <div className="panel-head">
          <h2 className="panel-title">
            <Terminal size={15} color="var(--amber)" />
            Decision Intelligence &amp; AI Desk
          </h2>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span
              className={`badge ${
                conviction.stance === 'COMMIT'
                  ? 'badge-ok'
                  : conviction.stance === 'RESTRUCTURE'
                    ? 'badge-warn'
                    : 'badge-danger'
              }`}
            >
              {conviction.overall}/100 · {conviction.grade}
            </span>
            <button type="button" className="btn btn-sm" onClick={onClose} aria-label="Close AI Intelligence">
              <X size={14} />
            </button>
          </div>
        </div>

        {/* Sub-view switcher */}
        <div className="segmented" style={{ width: '100%' }}>
          <button
            id="intel-tab-overview"
            type="button"
            style={{ flex: 1 }}
            className={railTab === 'intel' ? 'active' : ''}
            onClick={() => setRailTab('intel')}
          >
            Kill-Chain &amp; Plan
          </button>
          <button
            id="intel-tab-command"
            type="button"
            style={{ flex: 1 }}
            className={railTab === 'command' ? 'active' : ''}
            onClick={() => setRailTab('command')}
          >
            AI Command
          </button>
          <button
            id="intel-tab-ic"
            type="button"
            style={{ flex: 1 }}
            className={railTab === 'ic' ? 'active' : ''}
            onClick={() => setRailTab('ic')}
          >
            IC Brief
          </button>
        </div>

        {/* Layer B Enterprise Quick Jump */}
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
          <span className="mono subtle" style={{ fontSize: 10 }}>LAYER B:</span>
          {(
            [
              ['site', 'Site GIS'],
              ['market', 'Comps'],
              ['credit', 'RBA & Desks'],
              ['portfolio', 'Portfolio'],
              ['postmortem', 'Actuals'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className="chip"
              style={{ padding: '2px 7px', minHeight: 24, fontSize: 11 }}
              onClick={() => {
                setEnterpriseSubTab(id);
                setTab('enterprise');
                onClose();
              }}
            >
              {label}
            </button>
          ))}
        </div>

        {/* TAB 1: KILL-CHAIN, CONVICTION, ATTRIBUTION & COMPOUND BLUEPRINT */}
        {railTab === 'intel' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {/* Institutional Conviction Scorecard */}
            <div className="rescue-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                <div>
                  <div className="kpi-label">Institutional Conviction Index</div>
                  <div className="kpi-value" id="intel-conviction-score">
                    {conviction.overall} <span className="muted" style={{ fontSize: 12 }}>/ 100 · {conviction.stance}</span>
                  </div>
                </div>
                <span className="badge badge-amber">GRADE {conviction.grade}</span>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4 }}>
                {conviction.dimensions.map((d) => (
                  <div key={d.id} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5 }}>
                      <span>
                        {d.label} <span className="subtle">({d.weightPct}%)</span>
                      </span>
                      <span className="mono">{d.score} · <span className="muted">{d.note}</span></span>
                    </div>
                    <div
                      style={{
                        height: 4,
                        background: 'var(--surface-3)',
                        borderRadius: 0,
                        overflow: 'hidden',
                      }}
                    >
                      <div
                        style={{
                          width: `${d.score}%`,
                          height: '100%',
                          background:
                            d.score >= 70 ? 'var(--ok)' : d.score >= 45 ? 'var(--amber)' : 'var(--danger)',
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Compound Multi-Lever Optimal Deal Blueprint */}
            <div className="rescue-card" style={{ borderColor: 'var(--amber)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                <strong style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
                  <Zap size={14} color="var(--amber)" />
                  {compoundBlueprint.title}
                </strong>
                <span
                  className={`badge ${
                    compoundBlueprint.finalVerdict === 'bankable'
                      ? 'badge-ok'
                      : compoundBlueprint.finalVerdict === 'conditional'
                        ? 'badge-warn'
                        : 'badge-danger'
                  }`}
                >
                  {compoundBlueprint.finalVerdict}
                </span>
              </div>

              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Step · Chained Lever</th>
                      <th className="num">Margin</th>
                      <th className="num">IRR</th>
                      <th className="num">RLV</th>
                    </tr>
                  </thead>
                  <tbody>
                    {compoundBlueprint.steps.map((st) => (
                      <tr key={st.step}>
                        <td className="wrap" style={{ minWidth: 160 }}>
                          <span className="mono subtle">0{st.step}</span> {st.lever}
                        </td>
                        <td className="num">{st.marginPct.toFixed(1)}%</td>
                        <td className="num">{formatPct(st.equityIrrPct)}</td>
                        <td className="num" style={{ color: 'var(--amber)' }}>
                          {formatAudCompact(st.rlvAud)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button
                  id="apply-compound-btn"
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => {
                    replaceInputs(compoundBlueprint.optimizedInputs);
                    onNotice('Executed Compound Optimal Blueprint onto active scenario.', 'ok');
                  }}
                >
                  <Check size={12} /> Execute Blueprint
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={scenarios.length >= MAX_SCENARIOS}
                  onClick={() => {
                    const id = cloneScenario(
                      'Compound Optimal',
                      'Blueprint',
                      compoundBlueprint.optimizedInputs,
                    );
                    if (id) {
                      onNotice('Cloned Compound Optimal Blueprint into Scenario Arena.', 'ok');
                      setTab('scenarios');
                      onClose();
                    }
                  }}
                >
                  <CopyPlus size={12} /> Clone to Arena
                </button>
              </div>
            </div>

            {/* Deal Kill-Chain Ranked Threats */}
            <div className="rescue-card">
              <div className="kpi-label" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <ShieldAlert size={13} color="var(--danger)" />
                Deal Kill-Chain (Ranked Threats + 1-Click Fixes)
              </div>
              {killChain.length === 0 ? (
                <div className="banner banner-ok">No active kill-chain threats detected.</div>
              ) : (
                killChain.map((t) => (
                  <div
                    key={t.id}
                    style={{
                      borderTop: '1px solid var(--border)',
                      paddingTop: 8,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 4,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                      <strong style={{ fontSize: 12.5 }}>
                        <span className="mono" style={{ color: 'var(--amber)' }}>#{t.rank}</span> {t.title}
                      </strong>
                      <span className={`badge ${t.severity === 'breach' ? 'badge-danger' : 'badge-warn'}`}>
                        {t.metricTag}
                      </span>
                    </div>
                    <div className="muted" style={{ fontSize: 11.5 }}>{t.detail}</div>
                    {t.fixedInputs && t.fixLabel && (
                      <div>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => {
                            replaceInputs(t.fixedInputs!);
                            onNotice(`Executed Kill-Chain fix: ${t.fixLabel}.`, 'ok');
                          }}
                        >
                          <Zap size={11} /> {t.fixLabel}
                        </button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>

            {/* Causal RLV Attribution Bridge */}
            <div className="rescue-card">
              <div className="kpi-label" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Activity size={13} color="var(--amber)" />
                Causal Value Attribution Bridge (GRV → Max Land Bid)
              </div>
              {attribution.map((step) => (
                <div key={step.id} className="stat-row">
                  <div>
                    <div style={{ fontWeight: step.category === 'result' ? 700 : 500 }}>{step.label}</div>
                    <div className="subtle" style={{ fontSize: 11 }}>{step.detail}</div>
                  </div>
                  <strong
                    className={`mono ${
                      step.category === 'result'
                        ? ''
                        : step.impactAud < 0
                          ? 'negative'
                          : 'positive'
                    }`}
                    style={step.category === 'result' ? { color: 'var(--amber)' } : undefined}
                  >
                    {step.category === 'drag' ? formatSignedAud(step.impactAud) : formatAudExact(step.impactAud)}
                  </strong>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 2: AI COMMAND & MULTI-VARIABLE STRESS CONSOLE */}
        {railTab === 'command' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <form onSubmit={handleSubmit} style={{ display: 'flex', gap: 6 }}>
              <input
                id="intel-command-input"
                type="text"
                className="input"
                placeholder='e.g. "Stress +10% build, -5% sales, +150bps rate"'
                value={prompt}
                onChange={(e) => {
                  setPrompt(e.target.value);
                  if (cmdError) setCmdError(null);
                }}
              />
              <button id="intel-command-submit" type="submit" className="btn btn-primary" disabled={busy}>
                <Send size={13} />
              </button>
            </form>

            {cmdError && (
              <div className="banner banner-danger" role="alert">
                <span>{cmdError}</span>
              </div>
            )}

            <div className="chip-row">
              {INTEL_COMMANDS.map((cmd) => (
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

            {cards.map((card) => (
              <div key={card.id} className="rescue-card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                  <strong style={{ fontSize: 13 }}>{card.headline}</strong>
                  <span className="badge badge-neutral">
                    {card.aiOff ? 'AI is off · solver' : card.provider}
                  </span>
                </div>
                {card.authNotice && (
                  <div className="banner banner-warn" role="status" style={{ fontSize: 11.5 }}>
                    <span>{card.authNotice}</span>
                  </div>
                )}
                <ul style={{ margin: 0, paddingLeft: 16, display: 'flex', flexDirection: 'column', gap: 3 }}>
                  {card.bullets.map((b, i) => (
                    <li key={i} className="mono" style={{ fontSize: 11.5 }}>{b}</li>
                  ))}
                </ul>
                {card.proposedInputs && (
                  <div style={{ display: 'flex', gap: 6, paddingTop: 6, borderTop: '1px solid var(--border)' }}>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => {
                        replaceInputs(card.proposedInputs!);
                        onNotice('Applied AI Command output to active scenario.', 'ok');
                      }}
                    >
                      <Check size={12} /> Apply
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={scenarios.length >= MAX_SCENARIOS}
                      onClick={() => {
                        const id = cloneScenario(card.scenarioName || 'AI Scenario', 'AI Cmd', card.proposedInputs);
                        if (id) {
                          onNotice('Cloned AI Command scenario into Arena.', 'ok');
                          setTab('scenarios');
                          onClose();
                        }
                      }}
                    >
                      <CopyPlus size={12} /> Clone
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {/* TAB 3: ZERO-FLUFF INVESTMENT COMMITTEE BRIEF */}
        {railTab === 'ic' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="rescue-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="kpi-label">Investment Committee Executive Brief</span>
                <button
                  id="copy-ic-brief-btn"
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => {
                    void navigator.clipboard?.writeText(icMemoLines.join('\n\n'));
                    onNotice('Copied IC Executive Brief to clipboard.', 'ok');
                  }}
                >
                  <Copy size={12} /> Copy IC Brief
                </button>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 4 }}>
                {icMemoLines.map((line, i) => (
                  <div
                    key={i}
                    className="mono"
                    style={{
                      fontSize: 12,
                      padding: '8px 10px',
                      background: 'var(--surface)',
                      border: '1px solid var(--border)',
                      borderRadius: 0,
                      lineHeight: 1.5,
                    }}
                  >
                    {line}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}
