import { useState } from 'react';
import { Copy, ExternalLink, FolderOpen, Search, Trash2, X } from 'lucide-react';
import { AUSTRALIAN_STATE_LIST } from '../engine';
import type { SavedDealRecord } from '../engine/types';
import { formatAudCompact } from '../utils/format';

interface DealHistoryDrawerProps {
  open: boolean;
  deals: SavedDealRecord[];
  activeDealId: string;
  loading: boolean;
  error: string | null;
  onClose: () => void;
  onRetry: () => void;
  onOpenDeal: (deal: SavedDealRecord) => void;
  onDeleteDeal: (dealId: string) => void;
  onCopyLink: (dealId: string) => void;
}

export function DealHistoryDrawer({
  open,
  deals,
  activeDealId,
  loading,
  error,
  onClose,
  onRetry,
  onOpenDeal,
  onDeleteDeal,
  onCopyLink,
}: DealHistoryDrawerProps) {
  const [query, setQuery] = useState('');
  const [stateFilter, setStateFilter] = useState<string>('ALL');

  if (!open) return null;

  const filtered = deals.filter((d) => {
    if (stateFilter !== 'ALL' && d.state !== stateFilter) return false;
    if (query.trim()) {
      const q = query.trim().toLowerCase();
      return (
        d.name.toLowerCase().includes(q) ||
        d.state.toLowerCase().includes(q) ||
        d.assetClass.toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div
      className="drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Private Deal History"
      onClick={onClose}
    >
      <aside className="drawer" onClick={(e) => e.stopPropagation()}>
        <div className="panel-head">
          <h2 className="panel-title">
            <FolderOpen size={15} color="var(--amber)" />
            Private Deal Pipeline ({deals.length})
          </h2>
          <button type="button" className="btn btn-sm" onClick={onClose} aria-label="Close Deal History">
            <X size={14} />
          </button>
        </div>

        <div style={{ display: 'flex', gap: 6 }}>
          <div style={{ position: 'relative', flex: 1 }}>
            <Search
              size={13}
              style={{
                position: 'absolute',
                left: 9,
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--subtle)',
              }}
            />
            <input
              type="text"
              className="input"
              style={{ paddingLeft: 28 }}
              placeholder="Filter your deals…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <select
            className="select-compact"
            aria-label="Filter by state"
            value={stateFilter}
            onChange={(e) => setStateFilter(e.target.value)}
          >
            <option value="ALL">All States</option>
            {AUSTRALIAN_STATE_LIST.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>
        </div>

        {error && (
          <div className="banner banner-danger" role="alert">
            <span>{error}</span>
            <button type="button" className="btn btn-sm" onClick={onRetry}>
              Retry
            </button>
          </div>
        )}

        {loading ? (
          <div className="muted" style={{ padding: 12 }}>
            Loading your private deal vault…
          </div>
        ) : filtered.length === 0 ? (
          <div className="rescue-card">
            <div style={{ fontWeight: 600 }}>No saved feasibilities yet</div>
            <div className="muted" style={{ fontSize: 12 }}>
              Click <strong>Save</strong> in the top bar to save this feasibility and its scenarios to your workspace vault. Active edits also auto-save locally on this browser.
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {filtered.map((deal) => (
              <div
                key={deal.id}
                className="rescue-card"
                style={{
                  borderColor: deal.id === activeDealId ? 'var(--amber)' : undefined,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                  }}
                >
                  <strong style={{ fontSize: 13 }}>{deal.name}</strong>
                  <span
                    className={`badge ${
                      deal.summary.verdict === 'bankable'
                        ? 'badge-ok'
                        : deal.summary.verdict === 'conditional'
                          ? 'badge-warn'
                          : 'badge-danger'
                    }`}
                  >
                    {deal.summary.verdict}
                  </span>
                </div>

                <div className="mono muted" style={{ fontSize: 11.5 }}>
                  {deal.state} · {deal.assetClass} · {deal.exitMode.toUpperCase()} · {deal.scenarios.length}{' '}
                  scen.
                </div>
                <div className="mono" style={{ fontSize: 12 }}>
                  GRV {formatAudCompact(deal.summary.grvAud)} · Margin{' '}
                  <strong>{deal.summary.devMarginPct.toFixed(1)}%</strong> · RLV{' '}
                  {formatAudCompact(deal.summary.rlvAud)}
                </div>

                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 2 }}>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => {
                      onOpenDeal(deal);
                      onClose();
                    }}
                  >
                    <ExternalLink size={12} /> Open
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => onCopyLink(deal.id)}
                  >
                    <Copy size={12} /> Private Link
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={() => onDeleteDeal(deal.id)}
                  >
                    <Trash2 size={12} /> Delete
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </aside>
    </div>
  );
}
