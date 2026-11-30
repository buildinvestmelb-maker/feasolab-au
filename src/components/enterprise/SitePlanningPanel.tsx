import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ExternalLink,
  MapPin,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import {
  applySitePlanningToInputs,
  AU_STATE_PLANNING_REGISTRY,
  buildSitePlanningIntelligence,
  type PlanningOverlayId,
  type SiteCadastreSnapshot,
} from '../../engine';
import type { CompanionAppId } from '../../bridge/types';
import { useFeasoStore } from '../../store/useFeasoStore';
import { formatAudExact } from '../../utils/format';

interface SitePlanningPanelProps {
  onOpenCompanion: (appId: CompanionAppId) => void;
  onNotice: (text: string, tone?: 'ok' | 'warn' | 'danger') => void;
}

const ALL_OVERLAYS: Array<{ id: PlanningOverlayId; short: string }> = [
  { id: 'heritage', short: 'Heritage Overlay (HO)' },
  { id: 'flood-lsio', short: 'Flood / LSIO (1% AEP)' },
  { id: 'bushfire-bal29', short: 'Bushfire (BAL-29)' },
  { id: 'contamination-eao', short: 'Contamination (EAO)' },
  { id: 'sewer-easement', short: 'Sewer / Asset Easement' },
  { id: 'acoustic-rail', short: 'Acoustic / Arterial Corridor' },
];

export function SitePlanningPanel({ onOpenCompanion, onNotice }: SitePlanningPanelProps) {
  const inputs = useFeasoStore((s) => s.inputs);
  const derived = useFeasoStore((s) => s.derived);
  const liveSiteSnapshot = useFeasoStore((s) => s.liveSiteSnapshot);
  const activeZoneCode = useFeasoStore((s) => s.activeZoneCode);
  const activeOverlays = useFeasoStore((s) => s.activeOverlays);
  const setLiveSiteSnapshot = useFeasoStore((s) => s.setLiveSiteSnapshot);
  const setActiveZoneCode = useFeasoStore((s) => s.setActiveZoneCode);
  const toggleOverlay = useFeasoStore((s) => s.toggleOverlay);
  const replaceInputs = useFeasoStore((s) => s.replaceInputs);

  const [lookupAddress, setLookupAddress] = useState(inputs.address || '');
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);

  const intel = useMemo(
    () =>
      buildSitePlanningIntelligence(
        inputs,
        activeZoneCode,
        activeOverlays,
        liveSiteSnapshot,
        derived.cashflow,
      ),
    [inputs, activeZoneCode, activeOverlays, liveSiteSnapshot, derived.cashflow],
  );

  const stateReg = AU_STATE_PLANNING_REGISTRY[inputs.state];

  const runLiveCadastreLookup = async () => {
    const query = lookupAddress.trim();
    if (query.length < 4) {
      setLookupError('Enter a full Australian street address (e.g. 48 Nepean Hwy, Hampton VIC 3188).');
      return;
    }
    if (lookingUp) return;
    setLookingUp(true);
    setLookupError(null);
    try {
      const res = await fetch(
        `/api/site-intel?address=${encodeURIComponent(query)}&state=${encodeURIComponent(inputs.state)}`,
      );
      if (!res.ok) throw new Error('Government cadastre proxy temporarily unavailable.');
      const data = (await res.json()) as Partial<SiteCadastreSnapshot> & { message?: string };
      if (data.matched && data.parcelId && data.areaSqm) {
        const reg = AU_STATE_PLANNING_REGISTRY[data.state ?? inputs.state];
        setLiveSiteSnapshot({
          matched: true,
          state: data.state ?? inputs.state,
          authority: data.authority ?? reg.authority,
          planningPortalUrl: reg.portalUrl,
          tribunalName: reg.tribunalName,
          parcelId: data.parcelId,
          address: data.address || query,
          lga: data.lga || inputs.lga,
          tenure: data.tenure || 'Titled Lot',
          areaSqm: data.areaSqm,
          lat: data.lat ?? reg.capitalLat,
          lng: data.lng ?? reg.capitalLng,
          zoneCode: data.zoneCode || activeZoneCode,
          provenance: 'live-state-cadastre',
        });
        onNotice(`Verified ${data.state ?? inputs.state} parcel ${data.parcelId} (${data.areaSqm.toLocaleString('en-AU')} m²).`, 'ok');
      } else {
        setLookupError(
          data.message ||
            'Live state GIS service did not return a polygon for that address. Calibrated local envelope remains active.',
        );
      }
    } catch {
      setLookupError(
        'Live state cadastre lookup is unreachable right now (local preview or upstream timeout). Calibrated planning envelope remains fully operational — retry on live cloud deployment.',
      );
    } finally {
      setLookingUp(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Live 8-State Cadastre Lookup Bar */}
      <section className="panel" aria-labelledby="h-site-cadastre">
        <div className="panel-head">
          <h2 className="panel-title" id="h-site-cadastre">
            <span className="panel-code">06-A</span>
            8-State Australian Cadastre, Zoning &amp; Overlay Intelligence Graph
          </h2>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span className={`badge ${intel.snapshot.provenance === 'live-state-cadastre' ? 'badge-ok' : 'badge-amber'}`}>
              {intel.snapshot.provenance === 'live-state-cadastre' ? 'LIVE STATE GIS' : 'CALIBRATED ENVELOPE'}
            </span>
            <a
              href={stateReg.portalUrl}
              target="_blank"
              rel="noreferrer"
              className="btn btn-sm"
            >
              <ExternalLink size={12} /> {stateReg.portalName}
            </a>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onOpenCompanion('cutsheet-au')}
            >
              Open CutSheet.lab
            </button>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <input
            id="cadastre-address-input"
            type="text"
            className="input"
            style={{ flex: '1 1 280px' }}
            placeholder={`Search ${inputs.state} street address for live parcel ID & title area…`}
            value={lookupAddress}
            onChange={(e) => {
              setLookupAddress(e.target.value);
              if (lookupError) setLookupError(null);
            }}
          />
          <button
            id="cadastre-lookup-btn"
            type="button"
            className="btn btn-primary"
            disabled={lookingUp}
            onClick={() => void runLiveCadastreLookup()}
          >
            <MapPin size={14} />
            {lookingUp ? 'Querying GIS…' : `Query ${inputs.state} Cadastre`}
          </button>
          <button
            id="apply-site-intel-btn"
            type="button"
            className="btn"
            style={{ borderColor: 'var(--amber)' }}
            onClick={() => {
              replaceInputs(applySitePlanningToInputs(inputs, intel));
              onNotice('Applied verified site area, overlays & DA delay allowance to active model.', 'ok');
            }}
          >
            <Check size={14} /> Apply Site &amp; Overlays to Model
          </button>
        </div>

        {lookupError && (
          <div className="banner banner-warn" role="alert">
            <span>{lookupError}</span>
            <button
              type="button"
              className="btn btn-sm"
              disabled={lookingUp}
              onClick={() => void runLiveCadastreLookup()}
            >
              <RefreshCw size={12} /> Retry
            </button>
          </div>
        )}

        <div className="grid-4">
          <div className="rescue-card">
            <div className="kpi-label">Registered Parcel / Title</div>
            <div className="mono" style={{ fontWeight: 700, fontSize: 13.5 }}>{intel.snapshot.parcelId}</div>
            <div className="subtle" style={{ fontSize: 11 }}>{intel.snapshot.authority}</div>
          </div>
          <div className="rescue-card">
            <div className="kpi-label">Verified Title Area</div>
            <div className="kpi-value">{intel.snapshot.areaSqm.toLocaleString('en-AU')} m²</div>
            <div className="subtle" style={{ fontSize: 11 }}>{intel.snapshot.tenure}</div>
          </div>
          <div className="rescue-card">
            <div className="kpi-label">Planning Zone FSR Envelope</div>
            <div className="kpi-value" style={{ color: intel.envelopeStatus === 'over-envelope' ? 'var(--danger)' : 'var(--amber)' }}>
              {intel.fsrUsed}:1 <span className="muted" style={{ fontSize: 12 }}>/ {intel.activeZone.maxFsr}:1</span>
            </div>
            <div className="subtle" style={{ fontSize: 11 }}>
              Max GFA {intel.envelopeMaxGfaSqm.toLocaleString('en-AU')} m² · {intel.activeZone.maxStoreys} stys
            </div>
          </div>
          <div className="rescue-card">
            <div className="kpi-label">Total Overlay Cost + Delay Burn</div>
            <div className="kpi-value negative">
              {formatAudExact(intel.totalOverlayCostAud + intel.delayHoldingHitAud)}
            </div>
            <div className="subtle" style={{ fontSize: 11 }}>
              Direct {formatAudExact(intel.totalOverlayCostAud)} + {intel.totalOverlayDelayMonths}m carry
            </div>
          </div>
        </div>
      </section>

      {/* Zone Envelope & Overlay-to-Dollar Translator */}
      <div className="grid-2">
        <section className="panel">
          <div className="panel-head">
            <h3 className="panel-title">Planning Zone Control &amp; Tribunal Risk</h3>
            <select
              id="planning-zone-select"
              className="select-compact mono"
              aria-label="Planning Zone"
              value={intel.activeZone.code}
              onChange={(e) => setActiveZoneCode(e.target.value)}
            >
              {intel.availableZones.map((z) => (
                <option key={z.code} value={z.code}>
                  {z.code} — {z.name}
                </option>
              ))}
            </select>
          </div>

          <div
            className={`banner ${
              intel.envelopeStatus === 'over-envelope'
                ? 'banner-danger'
                : intel.envelopeStatus === 'under-utilised'
                  ? 'banner-warn'
                  : 'banner-ok'
            }`}
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              {intel.envelopeStatus === 'over-envelope' ? <ShieldAlert size={14} /> : <Check size={14} />}
              {intel.envelopeNote}
            </span>
          </div>

          <div className="stat-row">
            <span>State Appeal Tribunal</span>
            <strong className="mono">{stateReg.tribunalName}</strong>
          </div>
          <div className="stat-row">
            <span>Typical Council DA Approval</span>
            <strong className="mono">{intel.activeZone.typicalDaMonths} months</strong>
          </div>
          <div className="stat-row">
            <span>Tribunal Appeal Slippage Risk</span>
            <strong className="mono negative">+{intel.activeZone.tribunalAppealMonths} months</strong>
          </div>
          <div className="stat-row">
            <span>Max Site Coverage / Storeys</span>
            <strong className="mono">
              {intel.activeZone.maxSiteCoveragePct}% · {intel.activeZone.maxStoreys} storeys
            </strong>
          </div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <h3 className="panel-title">Overlay-to-Dollar Translator</h3>
            <span className="badge badge-neutral">{intel.activeOverlays.length} active</span>
          </div>

          <div className="chip-row">
            {ALL_OVERLAYS.map((ov) => {
              const active = intel.activeOverlays.includes(ov.id);
              return (
                <button
                  key={ov.id}
                  id={`overlay-toggle-${ov.id}`}
                  type="button"
                  className={`chip${active ? ' active' : ''}`}
                  onClick={() => toggleOverlay(ov.id)}
                >
                  {ov.short}
                </button>
              );
            })}
          </div>

          {intel.overlayImpacts.length === 0 ? (
            <div className="banner banner-ok">
              No statutory or physical overlays flagged. Toggle any overlay above to price mitigation cost &amp; approval delay.
            </div>
          ) : (
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Overlay</th>
                    <th className="num">Cost Impact</th>
                    <th className="num">Delay</th>
                    <th className="num">Yield Hit</th>
                  </tr>
                </thead>
                <tbody>
                  {intel.overlayImpacts.map((o) => (
                    <tr key={o.id}>
                      <td className="wrap">
                        <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 5 }}>
                          <AlertTriangle size={12} color="var(--amber)" />
                          {o.label}
                        </div>
                        <div className="subtle" style={{ fontSize: 11 }}>{o.mitigationNote}</div>
                      </td>
                      <td className="num negative">{formatAudExact(o.costImpactAud)}</td>
                      <td className="num">+{o.delayMonths}m</td>
                      <td className="num">{o.yieldPenaltyPct > 0 ? `-${o.yieldPenaltyPct}%` : '0%'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
