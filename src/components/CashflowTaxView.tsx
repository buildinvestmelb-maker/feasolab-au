import { useState } from 'react';
import {
  Area,
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AU_STATUTORY_PRESETS } from '../engine';
import type { GstScheme } from '../engine/types';
import { useFeasoStore } from '../store/useFeasoStore';
import { formatAudCompact, formatAudExact, formatPct } from '../utils/format';
import { NumericInput } from './NumericInput';

export function CashflowTaxView() {
  const inputs = useFeasoStore((s) => s.inputs);
  const derived = useFeasoStore((s) => s.derived);
  const density = useFeasoStore((s) => s.density);
  const updateInputs = useFeasoStore((s) => s.updateInputs);
  const [showLedger, setShowLedger] = useState(false);

  const ledgerExpanded = showLedger || density === 'pro';
  const cf = derived.cashflow;
  const preset = AU_STATUTORY_PRESETS[inputs.state];
  const chartData = cf.monthly.map((m) => ({
    label: m.label,
    Outflows: -Math.round(
      (m.landAud +
        m.stampDutyAud +
        m.earthworksAud +
        m.constructionAud +
        m.softCostsAud +
        m.statutoryAud +
        m.holdingAud +
        m.sellingAud) /
        1000,
    ),
    Inflows: Math.round((m.grossSalesAud + m.btrNetOperatingIncomeAud) / 1000),
    DebtBal: Math.round(m.totalDebtBalanceAud / 1000),
    CumEquity: Math.round(m.cumulativeEquityCfAud / 1000),
  }));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* S-Curve & Debt Balance Chart */}
      <section className="panel" aria-labelledby="h-scurve">
        <div className="panel-head">
          <h2 className="panel-title" id="h-scurve">
            <span className="panel-code">02-A</span>
            Monthly Cashflow S-Curve &amp; Debt Profile ({cf.horizonMonths} Months · $k AUD)
          </h2>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <span className="badge badge-neutral">Peak Debt {formatAudCompact(cf.peakDebtAud)}</span>
            <span className="badge badge-amber">Peak Equity {formatAudCompact(cf.peakEquityAud)}</span>
            <span className="badge badge-neutral">Finance {formatAudCompact(cf.costBreakdown.totalFinanceCostsAud)}</span>
          </div>
        </div>

        <div style={{ width: '100%', height: 270 }}>
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="var(--rule)" strokeDasharray="3 3" />
              <XAxis
                dataKey="label"
                stroke="var(--rule-2)"
                tick={{ fill: 'var(--muted)', fontSize: 11, fontFamily: 'var(--mono)' }}
              />
              <YAxis
                stroke="var(--rule-2)"
                tick={{ fill: 'var(--muted)', fontSize: 11, fontFamily: 'var(--mono)' }}
                tickFormatter={(v: number) => `$${(v / 1000).toFixed(1)}M`}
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
                formatter={(val: unknown) => [`$${Number(val).toLocaleString('en-AU')}k`, '']}
              />
              <Legend wrapperStyle={{ fontSize: 11, fontFamily: 'var(--mono)', color: 'var(--muted)' }} />
              <Bar dataKey="Outflows" fill="var(--ink-3)" name="Monthly Outflows ($k)" isAnimationActive={false} />
              <Bar dataKey="Inflows" fill="var(--ok)" name="Gross Inflows ($k)" isAnimationActive={false} />
              <Area
                type="monotone"
                dataKey="DebtBal"
                fill="var(--amber-dim)"
                stroke="var(--amber)"
                strokeWidth={2}
                name="Total Debt Balance ($k)"
                isAnimationActive={false}
              />
              <Line
                type="monotone"
                dataKey="CumEquity"
                stroke="var(--fg)"
                strokeWidth={2}
                dot={false}
                name="Cumulative Equity CF ($k)"
                isAnimationActive={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </section>

      <div className="grid-2">
        {/* 8-State Australian Statutory & ATO GST Panel */}
        <section className="panel" aria-labelledby="h-tax">
          <div className="panel-head">
            <h2 className="panel-title" id="h-tax">
              <span className="panel-code">02-B</span>
              {inputs.state} Statutory Tax &amp; ATO GST Engine
            </h2>
            <span className="mono muted" style={{ fontSize: 11 }}>
              {preset.revenueOffice}
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div className="field">
              <span className="field-label">ATO GST Regime</span>
              <div className="segmented" role="group" aria-label="GST Scheme">
                {(
                  [
                    ['margin-scheme', 'Margin Scheme (Div 75)'],
                    ['full-gst', 'Full GST (Div 9)'],
                    ['gst-free', 'GST-Free'],
                  ] as Array<[GstScheme, string]>
                ).map(([scheme, label]) => (
                  <button
                    key={scheme}
                    id={`gst-${scheme}`}
                    type="button"
                    className={inputs.gstScheme === scheme ? 'active' : ''}
                    onClick={() => updateInputs((d) => ({ ...d, gstScheme: scheme }))}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {cf.gst.isResidentialBtrTrap ? (
              <div className="banner banner-warn">
                <span>
                  <strong>Residential BTR Input-Taxed Trap:</strong>{' '}
                  {formatAudExact(cf.gst.nonRecoverableGstDragAud)} in construction GST ITCs cannot be claimed.
                </span>
              </div>
            ) : (
              inputs.exitMode === 'bts' && (
                <div className="banner">
                  <span>
                    Margin Scheme vs Full GST savings:{' '}
                    <strong className="mono" style={{ color: 'var(--ok)' }}>
                      +{formatAudExact(cf.gst.marginVsFullDeltaAud)}
                    </strong>
                  </span>
                  <span className="mono muted">
                    Net GST: {formatAudExact(cf.gst.netGstPayableAud)}
                  </span>
                </div>
              )
            )}

            <div className="stat-row">
              <span>{preset.dutyLabel}</span>
              <strong className="mono">{formatAudExact(cf.stampDuty.totalDutyAud)}</strong>
            </div>
            <div className="stat-row">
              <span>{preset.landTaxLabel} (holding total)</span>
              <strong className="mono">{formatAudExact(cf.costBreakdown.landTaxHoldingAud)}</strong>
            </div>
            <div className="stat-row">
              <span>{preset.levyLabel}</span>
              <strong className="mono">{formatAudExact(cf.infrastructureLevy.totalLevyAud)}</strong>
            </div>
            <div className="stat-row">
              <span>Output GST / Input Tax Credits</span>
              <strong className="mono">
                {formatAudExact(cf.gst.gstOnSalesAud)} / -{formatAudExact(cf.gst.inputTaxCreditsAud)}
              </strong>
            </div>

            <div className="field-grid">
              <div className="toggle-row">
                <span>Foreign Purchaser Surcharge ({preset.foreignSurchargeRatePct}%)</span>
                <input
                  type="checkbox"
                  checked={inputs.foreignPurchaser}
                  onChange={(e) =>
                    updateInputs((d) => ({ ...d, foreignPurchaser: e.target.checked }))
                  }
                />
              </div>
              <div className="toggle-row">
                <span>Absentee Land Tax Surcharge</span>
                <input
                  type="checkbox"
                  checked={inputs.statutoryOverrides.absenteeOwnerSurcharge}
                  onChange={(e) =>
                    updateInputs((d) => ({
                      ...d,
                      statutoryOverrides: {
                        ...d.statutoryOverrides,
                        absenteeOwnerSurcharge: e.target.checked,
                      },
                    }))
                  }
                />
              </div>
            </div>

            {inputs.state === 'VIC' && (
              <div className="field-grid">
                <div className="toggle-row">
                  <span>VIC GAIC ({preset.defaultGaicPerHaAud.toLocaleString('en-AU')}/ha)</span>
                  <input
                    type="checkbox"
                    checked={inputs.statutoryOverrides.applyVicGaic}
                    onChange={(e) =>
                      updateInputs((d) => ({
                        ...d,
                        statutoryOverrides: {
                          ...d.statutoryOverrides,
                          applyVicGaic: e.target.checked,
                        },
                      }))
                    }
                  />
                </div>
                <div className="toggle-row">
                  <span>VIC Windfall Gains Tax (WGT)</span>
                  <input
                    type="checkbox"
                    checked={inputs.statutoryOverrides.applyVicWgt}
                    onChange={(e) =>
                      updateInputs((d) => ({
                        ...d,
                        statutoryOverrides: {
                          ...d.statutoryOverrides,
                          applyVicWgt: e.target.checked,
                          vicWgtUpliftAud: e.target.checked && d.statutoryOverrides.vicWgtUpliftAud === 0 ? 1_000_000 : d.statutoryOverrides.vicWgtUpliftAud,
                        },
                      }))
                    }
                  />
                </div>
                {inputs.statutoryOverrides.applyVicWgt && (
                  <NumericInput
                    id="input-vic-wgt"
                    label="Rezoning Value Uplift"
                    unit="AUD"
                    value={inputs.statutoryOverrides.vicWgtUpliftAud}
                    min={0}
                    max={500_000_000}
                    onValidChange={(v) =>
                      updateInputs((d) => ({
                        ...d,
                        statutoryOverrides: { ...d.statutoryOverrides, vicWgtUpliftAud: v },
                      }))
                    }
                  />
                )}
              </div>
            )}

            {inputs.state === 'ACT' && (
              <div className="toggle-row">
                <span>Apply ACT Lease Variation Charge (LVC)</span>
                <input
                  type="checkbox"
                  checked={inputs.statutoryOverrides.applyActLvc}
                  onChange={(e) =>
                    updateInputs((d) => ({
                      ...d,
                      statutoryOverrides: {
                        ...d.statutoryOverrides,
                        applyActLvc: e.target.checked,
                      },
                    }))
                  }
                />
              </div>
            )}

            {density === 'pro' && (
              <div
                style={{
                  borderTop: '1px solid var(--border)',
                  paddingTop: 10,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <span className="badge badge-amber" style={{ alignSelf: 'flex-start' }}>
                  PRO · STATUTORY OVERRIDES
                </span>
                <div className="field-grid">
                  <NumericInput
                    id="pro-duty-override"
                    label="Custom Duty Override (0=Auto)"
                    unit="%"
                    value={inputs.statutoryOverrides.customStampDutyRatePct ?? 0}
                    min={0}
                    max={25}
                    onValidChange={(v) =>
                      updateInputs((d) => ({
                        ...d,
                        statutoryOverrides: {
                          ...d.statutoryOverrides,
                          customStampDutyRatePct: v > 0 ? v : null,
                        },
                      }))
                    }
                  />
                  <NumericInput
                    id="pro-levy-override"
                    label="Custom Levy / Unit (0=Auto)"
                    unit="AUD/u"
                    value={inputs.statutoryOverrides.customInfrastructureLevyPerUnitAud ?? 0}
                    min={0}
                    max={500_000}
                    onValidChange={(v) =>
                      updateInputs((d) => ({
                        ...d,
                        statutoryOverrides: {
                          ...d.statutoryOverrides,
                          customInfrastructureLevyPerUnitAud: v > 0 ? v : null,
                        },
                      }))
                    }
                  />
                </div>
              </div>
            )}

            <div className="muted" style={{ fontSize: 11.5 }}>
              {preset.notes}
            </div>
          </div>
        </section>

        {/* Capital Stack & 2-Tier JV Waterfall */}
        <section className="panel" aria-labelledby="h-stack">
          <div className="panel-head">
            <h2 className="panel-title" id="h-stack">
              <span className="panel-code">02-C</span>
              Capital Stack &amp; 2-Tier JV Waterfall
            </h2>
            <span className="mono muted" style={{ fontSize: 11 }}>
              LTC {cf.peakLtcPct.toFixed(1)}% · LVR {cf.peakLvrPct.toFixed(1)}%
            </span>
          </div>

          <div className="field-grid">
            <NumericInput
              id="input-senior-cap"
              label="Senior Debt Max LTC"
              unit="%"
              value={inputs.capitalStack.seniorMaxPct}
              min={0}
              max={95}
              onValidChange={(v) =>
                updateInputs((d) => ({
                  ...d,
                  capitalStack: { ...d.capitalStack, seniorMaxPct: v },
                }))
              }
            />
            <NumericInput
              id="input-senior-lvr"
              label="Senior Debt Max LVR"
              unit="% ex-GST"
              value={inputs.capitalStack.seniorMaxLvrPct}
              min={0}
              max={95}
              onValidChange={(v) =>
                updateInputs((d) => ({
                  ...d,
                  capitalStack: { ...d.capitalStack, seniorMaxLvrPct: v },
                }))
              }
            />
            <NumericInput
              id="input-senior-rate"
              label="Senior Interest Rate"
              unit="% p.a."
              value={inputs.capitalStack.seniorInterestRatePct}
              min={0}
              max={35}
              onValidChange={(v) =>
                updateInputs((d) => ({
                  ...d,
                  capitalStack: { ...d.capitalStack, seniorInterestRatePct: v },
                }))
              }
            />
            <NumericInput
              id="input-senior-line"
              label="Line / Est. Fee"
              unit="% line"
              value={inputs.capitalStack.seniorLineFeePct}
              min={0}
              max={10}
              onValidChange={(v) =>
                updateInputs((d) => ({
                  ...d,
                  capitalStack: { ...d.capitalStack, seniorLineFeePct: v },
                }))
              }
            />
          </div>

          <div className="field-grid">
            <div className="toggle-row">
              <span>Mezzanine Tranche ({inputs.capitalStack.mezzanineMaxPct}% @ {inputs.capitalStack.mezzanineInterestRatePct}%)</span>
              <input
                type="checkbox"
                checked={inputs.capitalStack.mezzanineEnabled}
                onChange={(e) =>
                  updateInputs((d) => ({
                    ...d,
                    capitalStack: { ...d.capitalStack, mezzanineEnabled: e.target.checked },
                  }))
                }
              />
            </div>
            <div className="toggle-row">
              <span>JV Promote Waterfall ({inputs.capitalStack.preferredIrrHurdlePct}% pref)</span>
              <input
                type="checkbox"
                checked={inputs.capitalStack.jvEnabled}
                onChange={(e) =>
                  updateInputs((d) => ({
                    ...d,
                    capitalStack: { ...d.capitalStack, jvEnabled: e.target.checked },
                  }))
                }
              />
            </div>
          </div>

          {inputs.capitalStack.mezzanineEnabled && (
            <div className="field-grid">
              <NumericInput
                id="input-mezz-pct"
                label="Mezzanine Max LTC"
                unit="%"
                value={inputs.capitalStack.mezzanineMaxPct}
                min={0}
                max={30}
                onValidChange={(v) =>
                  updateInputs((d) => ({
                    ...d,
                    capitalStack: { ...d.capitalStack, mezzanineMaxPct: v },
                  }))
                }
              />
              <NumericInput
                id="input-mezz-rate"
                label="Mezzanine Rate"
                unit="% p.a."
                value={inputs.capitalStack.mezzanineInterestRatePct}
                min={0}
                max={35}
                onValidChange={(v) =>
                  updateInputs((d) => ({
                    ...d,
                    capitalStack: { ...d.capitalStack, mezzanineInterestRatePct: v },
                  }))
                }
              />
            </div>
          )}

          {density === 'pro' && inputs.capitalStack.jvEnabled && (
            <div className="field-grid-3">
              <NumericInput
                id="pro-jv-share"
                label="Sponsor Equity Share"
                unit="%"
                value={inputs.capitalStack.developerEquitySharePct}
                min={5}
                max={95}
                onValidChange={(v) =>
                  updateInputs((d) => ({
                    ...d,
                    capitalStack: { ...d.capitalStack, developerEquitySharePct: v },
                  }))
                }
              />
              <NumericInput
                id="pro-jv-hurdle"
                label="Preferred IRR Hurdle"
                unit="% p.a."
                value={inputs.capitalStack.preferredIrrHurdlePct}
                min={0}
                max={40}
                onValidChange={(v) =>
                  updateInputs((d) => ({
                    ...d,
                    capitalStack: { ...d.capitalStack, preferredIrrHurdlePct: v },
                  }))
                }
              />
              <NumericInput
                id="pro-jv-promote"
                label="Sponsor Promote Split"
                unit="%"
                value={inputs.capitalStack.promoteSplitDeveloperPct}
                min={10}
                max={90}
                onValidChange={(v) =>
                  updateInputs((d) => ({
                    ...d,
                    capitalStack: { ...d.capitalStack, promoteSplitDeveloperPct: v },
                  }))
                }
              />
            </div>
          )}

          {inputs.capitalStack.jvEnabled && (
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Equity Partner</th>
                    <th className="num">Share</th>
                    <th className="num">Contributed</th>
                    <th className="num">Net Profit</th>
                    <th className="num">IRR</th>
                    <th className="num">MOIC</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td style={{ fontWeight: 600 }}>Sponsor / Developer</td>
                    <td className="num">{cf.jvWaterfall.developerEquitySharePct}%</td>
                    <td className="num">{formatAudCompact(cf.jvWaterfall.developerContributionAud)}</td>
                    <td className="num positive">{formatAudCompact(cf.jvWaterfall.developerNetProfitAud)}</td>
                    <td className="num">{formatPct(cf.jvWaterfall.developerIrrPct)}</td>
                    <td className="num">{cf.jvWaterfall.developerMoic.toFixed(2)}x</td>
                  </tr>
                  <tr>
                    <td>LP / Capital Partner</td>
                    <td className="num">{cf.jvWaterfall.partnerEquitySharePct}%</td>
                    <td className="num">{formatAudCompact(cf.jvWaterfall.partnerContributionAud)}</td>
                    <td className="num">{formatAudCompact(cf.jvWaterfall.partnerNetProfitAud)}</td>
                    <td className="num">{formatPct(cf.jvWaterfall.partnerIrrPct)}</td>
                    <td className="num">{cf.jvWaterfall.partnerMoic.toFixed(2)}x</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {/* Expandable Monthly Cashflow Ledger (auto-expanded in Pro Mode) */}
      <section className="panel">
        <div className="panel-head">
          <h2 className="panel-title">
            <span className="panel-code">02-D</span>
            Monthly Cashflow Ledger ({cf.monthly.length} periods)
            {density === 'pro' && <span className="badge badge-amber">PRO AUTO-OPEN</span>}
          </h2>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setShowLedger((prev) => !prev)}
          >
            {ledgerExpanded ? 'Collapse Ledger' : 'Expand Full Monthly Table'}
          </button>
        </div>

        {ledgerExpanded && (
          <div className="table-scroll" style={{ maxHeight: 380, overflowY: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Mo</th>
                  <th className="num">Land + Duty</th>
                  <th className="num">Build + Civil</th>
                  <th className="num">Soft + Stat</th>
                  <th className="num">Gross Inflow</th>
                  <th className="num">Net GST/ITC</th>
                  <th className="num">Debt Bal</th>
                  <th className="num">Interest</th>
                  <th className="num">Net Equity CF</th>
                </tr>
              </thead>
              <tbody>
                {cf.monthly.map((row) => (
                  <tr key={row.month}>
                    <td className="mono">{row.label}</td>
                    <td className="num">{formatAudExact(row.landAud + row.stampDutyAud)}</td>
                    <td className="num">{formatAudExact(row.constructionAud + row.earthworksAud)}</td>
                    <td className="num">{formatAudExact(row.softCostsAud + row.statutoryAud + row.holdingAud)}</td>
                    <td className="num positive">{formatAudExact(row.grossSalesAud + row.btrNetOperatingIncomeAud)}</td>
                    <td className="num">{formatAudExact(row.itcCreditAud - row.outputGstAud)}</td>
                    <td className="num">{formatAudExact(row.totalDebtBalanceAud)}</td>
                    <td className="num">{formatAudExact(row.seniorInterestAud + row.mezzInterestAud)}</td>
                    <td className={`num ${row.netEquityCfAud >= 0 ? 'positive' : 'negative'}`}>
                      {formatAudExact(row.netEquityCfAud)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
