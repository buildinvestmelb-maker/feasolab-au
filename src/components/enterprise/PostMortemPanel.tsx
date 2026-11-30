import { useMemo, useState, type FormEvent } from 'react';
import { Check, Database, Plus, SlidersHorizontal, Trash2 } from 'lucide-react';
import type { FeasoUserSession } from '../../data/cloudDealStore';
import {
  deleteUserPostMortem,
  listUserPostMortems,
  saveUserPostMortemIdempotent,
} from '../../data/enterpriseIntelStore';
import {
  applyPostMortemCalibrationToInputs,
  AUSTRALIAN_STATE_LIST,
  buildDemoPostMortemSeed,
  computeFirmCalibration,
  type AssetClass,
  type AustralianState,
  type VariationRootCause,
} from '../../engine';
import { useFeasoStore } from '../../store/useFeasoStore';
import { formatAudCompact } from '../../utils/format';

interface PostMortemPanelProps {
  session: FeasoUserSession;
  onNotice: (text: string, tone?: 'ok' | 'warn' | 'danger') => void;
}

const ROOT_CAUSES: VariationRootCause[] = [
  'In-Ground / Rock & Latent Conditions',
  'Authority / DA / VCAT / LEC Delay',
  'Builder Cost Escalation / Re-Tender',
  'Scope Creep & Design Changes',
  'Market Pricing / Settlement Softening',
  'On Budget / Outperformed',
];

export function PostMortemPanel({ session, onNotice }: PostMortemPanelProps) {
  const inputs = useFeasoStore((s) => s.inputs);
  const postMortems = useFeasoStore((s) => s.postMortems);
  const setPostMortems = useFeasoStore((s) => s.setPostMortems);
  const replaceInputs = useFeasoStore((s) => s.replaceInputs);

  const [seeding, setSeeding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);

  const [projectName, setProjectName] = useState('');
  const [state, setState] = useState<AustralianState>(inputs.state);
  const [assetClass, setAssetClass] = useState<AssetClass>(inputs.assetClass);
  const [builderTier, setBuilderTier] = useState<'Tier-1' | 'Tier-2' | 'Tier-3'>('Tier-2');
  const [budgetBuild, setBudgetBuild] = useState('15000000');
  const [actualBuild, setActualBuild] = useState('16400000');
  const [budgetMo, setBudgetMo] = useState('20');
  const [actualMo, setActualMo] = useState('24');
  const [budgetGrv, setBudgetGrv] = useState('32000000');
  const [actualGrv, setActualGrv] = useState('32800000');
  const [rootCause, setRootCause] = useState<VariationRootCause>('In-Ground / Rock & Latent Conditions');

  const calibration = useMemo(() => computeFirmCalibration(postMortems), [postMortems]);

  const handleSeedDemo = async () => {
    if (seeding) return;
    setSeeding(true);
    try {
      const seeds = buildDemoPostMortemSeed();
      for (const s of seeds) {
        await saveUserPostMortemIdempotent(
          session,
          s,
          `seed-pm-${s.projectName.toLowerCase().replace(/\s+/g, '-')}`,
        );
      }
      const list = await listUserPostMortems(session);
      setPostMortems(list);
      onNotice('Loaded 4 completed Australian post-mortem projects into your private vault.', 'ok');
    } catch {
      onNotice('Could not seed post-mortem projects right now. Please retry.', 'danger');
    } finally {
      setSeeding(false);
    }
  };

  const handleAddRecord = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setFormErr(null);
    try {
      const idemKey = `pm-${projectName.trim().toLowerCase()}-${actualBuild}-${actualMo}`;
      await saveUserPostMortemIdempotent(
        session,
        {
          projectName,
          state,
          assetClass,
          builderTier,
          completedYear: new Date().getFullYear(),
          budgetBuildCostAud: Number(budgetBuild),
          actualBuildCostAud: Number(actualBuild),
          budgetMonths: Number(budgetMo),
          actualMonths: Number(actualMo),
          budgetGrvAud: Number(budgetGrv),
          actualGrvAud: Number(actualGrv),
          rootCause,
          notes: '',
        },
        idemKey,
      );
      const list = await listUserPostMortems(session);
      setPostMortems(list);
      setProjectName('');
      onNotice('Logged completed project actuals to your private calibration vault.', 'ok');
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : 'Enter valid completed project numbers.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    await deleteUserPostMortem(session, id);
    const list = await listUserPostMortems(session);
    setPostMortems(list);
    onNotice('Deleted post-mortem record.', 'ok');
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Empirical Calibration Scorecard */}
      <section className="panel" aria-labelledby="h-postmortem">
        <div className="panel-head">
          <h2 className="panel-title" id="h-postmortem">
            <span className="panel-code">06-E</span>
            Closed-Loop Post-Mortem Calibration (Firm Actuals vs. Feaso)
          </h2>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              id="seed-postmortem-btn"
              type="button"
              className="btn btn-sm"
              disabled={seeding}
              onClick={() => void handleSeedDemo()}
            >
              <Database size={12} /> {seeding ? 'Seeding…' : 'Seed 4 AU Completed Projects'}
            </button>
            <button
              id="apply-postmortem-cal-btn"
              type="button"
              className="btn btn-primary btn-sm"
              disabled={calibration.sampleSize === 0}
              onClick={() => {
                replaceInputs(applyPostMortemCalibrationToInputs(inputs, calibration));
                onNotice(
                  `Calibrated contingency (${calibration.recommendedContingencyPct}%), timeline (+${Math.max(0, Math.round(calibration.meanProgrammeSlipMonths))}m), & Monte Carlo volatility to firm actuals.`,
                  'ok',
                );
              }}
            >
              <SlidersHorizontal size={12} /> Calibrate Model &amp; Monte Carlo
            </button>
          </div>
        </div>

        <div className={`banner ${calibration.sampleSize > 0 ? 'banner-ok' : ''}`}>
          <span>{calibration.summaryNote}</span>
          <span className="badge badge-neutral">PRIVATE VAULT ({calibration.sampleSize})</span>
        </div>

        <div className="grid-4">
          <div className="rescue-card">
            <div className="kpi-label">Empirical Build Overrun</div>
            <div className={`kpi-value ${calibration.meanCostOverrunPct > 5 ? 'negative' : ''}`}>
              {calibration.meanCostOverrunPct >= 0 ? '+' : ''}
              {calibration.meanCostOverrunPct}%
            </div>
            <div className="subtle" style={{ fontSize: 11 }}>
              Std Dev ±{calibration.costOverrunStdDevPct}% · Rec Cont. {calibration.recommendedContingencyPct}%
            </div>
          </div>
          <div className="rescue-card">
            <div className="kpi-label">Empirical Programme Slip</div>
            <div className={`kpi-value ${calibration.meanProgrammeSlipMonths > 2 ? 'negative' : ''}`}>
              {calibration.meanProgrammeSlipMonths >= 0 ? '+' : ''}
              {calibration.meanProgrammeSlipMonths} mo
            </div>
            <div className="subtle" style={{ fontSize: 11 }}>
              Std Dev ±{calibration.programmeSlipStdDevMonths}m · MC Delay ±{calibration.calibratedMcDelayVolMonths}m
            </div>
          </div>
          <div className="rescue-card">
            <div className="kpi-label">Empirical Sales Realisation</div>
            <div className={`kpi-value ${calibration.meanSalesVariancePct >= 0 ? 'positive' : 'negative'}`}>
              {calibration.meanSalesVariancePct >= 0 ? '+' : ''}
              {calibration.meanSalesVariancePct}%
            </div>
            <div className="subtle" style={{ fontSize: 11 }}>
              Calibrated MC Sales Vol ±{calibration.calibratedMcSaleVolPct}%
            </div>
          </div>
          <div className="rescue-card">
            <div className="kpi-label">Calibrated MC Cost Band</div>
            <div className="kpi-value" style={{ color: 'var(--amber)' }}>
              ±{calibration.calibratedMcCostVolPct}%
            </div>
            <div className="subtle" style={{ fontSize: 11 }}>
              Replaces generic ±9% industry guess
            </div>
          </div>
        </div>

        {/* Root-Cause Attribution & Completed Projects Table */}
        {postMortems.length > 0 && (
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Completed Project</th>
                  <th>Builder</th>
                  <th className="num">Build (Feaso → Actual)</th>
                  <th className="num">Cost Δ</th>
                  <th className="num">Prog Δ</th>
                  <th className="num">GRV Δ</th>
                  <th>Root Cause</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {postMortems.map((pm) => {
                  const costPct =
                    ((pm.actualBuildCostAud - pm.budgetBuildCostAud) / Math.max(1, pm.budgetBuildCostAud)) * 100;
                  const slip = pm.actualMonths - pm.budgetMonths;
                  const grvPct = ((pm.actualGrvAud - pm.budgetGrvAud) / Math.max(1, pm.budgetGrvAud)) * 100;
                  return (
                    <tr key={pm.id}>
                      <td className="wrap">
                        <strong>{pm.projectName}</strong>{' '}
                        <span className="subtle">({pm.state} · {pm.completedYear})</span>
                      </td>
                      <td><span className="badge badge-neutral">{pm.builderTier}</span></td>
                      <td className="num">
                        {formatAudCompact(pm.budgetBuildCostAud)} → {formatAudCompact(pm.actualBuildCostAud)}
                      </td>
                      <td className={`num ${costPct > 5 ? 'negative' : 'positive'}`}>
                        {costPct >= 0 ? '+' : ''}{costPct.toFixed(1)}%
                      </td>
                      <td className={`num ${slip > 2 ? 'negative' : ''}`}>
                        {slip >= 0 ? '+' : ''}{slip}m
                      </td>
                      <td className={`num ${grvPct >= 0 ? 'positive' : 'negative'}`}>
                        {grvPct >= 0 ? '+' : ''}{grvPct.toFixed(1)}%
                      </td>
                      <td className="wrap subtle" style={{ fontSize: 11.5 }}>{pm.rootCause}</td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          aria-label={`Delete ${pm.projectName}`}
                          onClick={() => void handleDelete(pm.id)}
                        >
                          <Trash2 size={12} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Log New Completed Project Actuals */}
      <section className="panel">
        <div className="panel-head">
          <h3 className="panel-title">Log Completed Project Actuals (Strict Private Account Vault)</h3>
        </div>
        <form onSubmit={(e) => void handleAddRecord(e)} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="field-grid-3">
            <label className="field">
              <span className="field-label">Completed Project Name</span>
              <input
                id="pm-name-input"
                type="text"
                className="input"
                placeholder="e.g. Malvern 22 Apartments"
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
              />
            </label>
            <label className="field">
              <span className="field-label">State</span>
              <select
                className="input mono"
                value={state}
                onChange={(e) => setState(e.target.value as AustralianState)}
              >
                {AUSTRALIAN_STATE_LIST.map((st) => (
                  <option key={st} value={st}>{st}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="field-label">Asset Class &amp; Builder</span>
              <div style={{ display: 'flex', gap: 6 }}>
                <select
                  className="input"
                  value={assetClass}
                  onChange={(e) => setAssetClass(e.target.value as AssetClass)}
                >
                  <option value="apartments">Apartments</option>
                  <option value="townhouses">Townhouses</option>
                  <option value="subdivision">Subdivision</option>
                  <option value="mixed-use">Mixed-Use</option>
                  <option value="commercial-industrial">Industrial</option>
                </select>
                <select
                  className="input"
                  style={{ width: 92 }}
                  value={builderTier}
                  onChange={(e) => setBuilderTier(e.target.value as 'Tier-1' | 'Tier-2' | 'Tier-3')}
                >
                  <option value="Tier-1">Tier-1</option>
                  <option value="Tier-2">Tier-2</option>
                  <option value="Tier-3">Tier-3</option>
                </select>
              </div>
            </label>
            <label className="field">
              <span className="field-label">Feaso Build Budget (AUD)</span>
              <input type="number" className="input mono" value={budgetBuild} onChange={(e) => setBudgetBuild(e.target.value)} />
            </label>
            <label className="field">
              <span className="field-label">Actual Final Build Cost (AUD)</span>
              <input type="number" className="input mono" value={actualBuild} onChange={(e) => setActualBuild(e.target.value)} />
            </label>
            <label className="field">
              <span className="field-label">Root-Cause Variation</span>
              <select
                className="input"
                value={rootCause}
                onChange={(e) => setRootCause(e.target.value as VariationRootCause)}
              >
                {ROOT_CAUSES.map((rc) => (
                  <option key={rc} value={rc}>{rc}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="field-label">Feaso Programme (Months)</span>
              <input type="number" className="input mono" value={budgetMo} onChange={(e) => setBudgetMo(e.target.value)} />
            </label>
            <label className="field">
              <span className="field-label">Actual Programme (Months)</span>
              <input type="number" className="input mono" value={actualMo} onChange={(e) => setActualMo(e.target.value)} />
            </label>
            <label className="field">
              <span className="field-label">Feaso vs Actual GRV (AUD)</span>
              <div style={{ display: 'flex', gap: 6 }}>
                <input type="number" className="input mono" value={budgetGrv} onChange={(e) => setBudgetGrv(e.target.value)} aria-label="Feaso GRV" />
                <input type="number" className="input mono" value={actualGrv} onChange={(e) => setActualGrv(e.target.value)} aria-label="Actual GRV" />
              </div>
            </label>
          </div>
          {formErr && <div className="field-error" role="alert">{formErr}</div>}
          <div>
            <button id="add-postmortem-btn" type="submit" className="btn btn-primary btn-sm" disabled={saving}>
              <Plus size={13} /> {saving ? 'Logging…' : 'Log Completed Actuals'}
            </button>
          </div>
        </form>
      </section>

      {calibration.causeAttribution.length > 0 && (
        <section className="panel">
          <div className="panel-head">
            <h3 className="panel-title">
              <Check size={14} color="var(--amber)" />
              Historical Root-Cause Attribution
            </h3>
          </div>
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Variation Cause</th>
                  <th className="num">Projects</th>
                  <th className="num">Avg Cost Overrun</th>
                  <th className="num">Avg Delay</th>
                </tr>
              </thead>
              <tbody>
                {calibration.causeAttribution.map((row) => (
                  <tr key={row.cause}>
                    <td className="wrap">{row.cause}</td>
                    <td className="num">{row.projectCount}</td>
                    <td className={`num ${row.avgCostOverrunPct > 5 ? 'negative' : 'positive'}`}>
                      {row.avgCostOverrunPct >= 0 ? '+' : ''}{row.avgCostOverrunPct}%
                    </td>
                    <td className="num">
                      {row.avgDelayMonths >= 0 ? '+' : ''}{row.avgDelayMonths}m
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
