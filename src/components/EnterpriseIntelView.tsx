import { Briefcase, Database, Landmark, MapPin, TrendingUp } from 'lucide-react';
import type { CompanionAppId } from '../bridge/types';
import type { FeasoUserSession } from '../data/cloudDealStore';
import type { SavedDealRecord } from '../engine/types';
import { useFeasoStore, type EnterpriseSubTab } from '../store/useFeasoStore';
import { CreditMarketPanel } from './enterprise/CreditMarketPanel';
import { PortfolioAllocatorPanel } from './enterprise/PortfolioAllocatorPanel';
import { PostMortemPanel } from './enterprise/PostMortemPanel';
import { SitePlanningPanel } from './enterprise/SitePlanningPanel';
import { SubmarketCompsPanel } from './enterprise/SubmarketCompsPanel';

interface EnterpriseIntelViewProps {
  session: FeasoUserSession;
  savedDeals: SavedDealRecord[];
  onOpenDealRecord: (deal: SavedDealRecord) => void;
  onOpenCompanion: (appId: CompanionAppId) => void;
  onNotice: (text: string, tone?: 'ok' | 'warn' | 'danger') => void;
}

const SUB_TABS: Array<{ id: EnterpriseSubTab; label: string; icon: typeof MapPin }> = [
  { id: 'site', label: '1. Site & Planning', icon: MapPin },
  { id: 'market', label: '2. Submarket & Comps', icon: TrendingUp },
  { id: 'credit', label: '3. Credit & RBA Curve', icon: Landmark },
  { id: 'portfolio', label: '4. Portfolio Allocator', icon: Briefcase },
  { id: 'postmortem', label: '5. Post-Mortem Loop', icon: Database },
];

export function EnterpriseIntelView({
  session,
  savedDeals,
  onOpenDealRecord,
  onOpenCompanion,
  onNotice,
}: EnterpriseIntelViewProps) {
  const subTab = useFeasoStore((s) => s.enterpriseSubTab);
  const setSubTab = useFeasoStore((s) => s.setEnterpriseSubTab);
  const postMortems = useFeasoStore((s) => s.postMortems);
  const activeOverlays = useFeasoStore((s) => s.activeOverlays);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Enterprise Layer B Pillar Switcher */}
      <div className="panel" style={{ padding: '10px 14px' }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span className="badge badge-amber">Enterprise Intelligence · Layer B</span>
            {SUB_TABS.map((t) => {
              const Icon = t.icon;
              const active = subTab === t.id;
              return (
                <button
                  key={t.id}
                  id={`ent-sub-${t.id}`}
                  type="button"
                  className={`chip${active ? ' active' : ''}`}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                  onClick={() => setSubTab(t.id)}
                >
                  <Icon size={12} />
                  {t.label}
                  {t.id === 'site' && activeOverlays.length > 0 && (
                    <span className="mono" style={{ color: 'var(--amber)' }}>({activeOverlays.length})</span>
                  )}
                  {t.id === 'postmortem' && postMortems.length > 0 && (
                    <span className="mono" style={{ color: 'var(--ok)' }}>({postMortems.length})</span>
                  )}
                </button>
              );
            })}
          </div>
          <span className="mono subtle" style={{ fontSize: 11 }}>
            Live AU GIS · ABS · RBA · Credit Desks · Multi-Deal Equity · Actuals Loop
          </span>
        </div>
      </div>

      {subTab === 'site' && (
        <SitePlanningPanel onOpenCompanion={onOpenCompanion} onNotice={onNotice} />
      )}
      {subTab === 'market' && (
        <SubmarketCompsPanel session={session} onNotice={onNotice} />
      )}
      {subTab === 'credit' && (
        <CreditMarketPanel onNotice={onNotice} />
      )}
      {subTab === 'portfolio' && (
        <PortfolioAllocatorPanel
          savedDeals={savedDeals}
          onOpenDealRecord={onOpenDealRecord}
          onNotice={onNotice}
        />
      )}
      {subTab === 'postmortem' && (
        <PostMortemPanel session={session} onNotice={onNotice} />
      )}
    </div>
  );
}
