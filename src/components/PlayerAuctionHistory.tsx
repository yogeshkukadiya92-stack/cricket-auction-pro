import React, { useEffect, useId, useState } from 'react';
import type { CurrencyType } from '../types';
import { formatAuctionPrice } from '../utils/currency';

interface HistoryEntry {
  playerId: string;
  tournamentId: string;
  tournament: string;
  season: string | null;
  status: 'SOLD' | 'UNSOLD';
  team: string | null;
  price: number | null;
  currency: CurrencyType;
}

interface PlayerAuctionHistoryProps {
  tournamentId?: string;
  playerId?: string;
  canHide?: boolean;
}

export function PlayerAuctionHistory({ tournamentId, playerId, canHide = false }: PlayerAuctionHistoryProps) {
  return tournamentId && playerId
    ? <History key={JSON.stringify([tournamentId, playerId])} tournamentId={tournamentId} playerId={playerId} canHide={canHide} />
    : null;
}

function History({ tournamentId, playerId, canHide }: { tournamentId: string; playerId: string; canHide: boolean }) {
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const detailsId = useId();
  const storageKey = `cap_stage_history_hidden_${JSON.stringify([tournamentId, playerId])}`;
  const [hidden, setHidden] = useState(() => {
    if (!canHide) return false;
    try { return localStorage.getItem(storageKey) === '1'; }
    catch { return false; }
  });

  const toggleHistory = () => {
    const next = !hidden;
    setHidden(next);
    try {
      if (next) localStorage.setItem(storageKey, '1');
      else localStorage.removeItem(storageKey);
    } catch { /* Keep the current view usable when storage is unavailable. */ }
  };

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/tournaments/${encodeURIComponent(tournamentId)}/players/${encodeURIComponent(playerId)}/history`, {
      signal: controller.signal,
      cache: 'no-store',
    }).then(response => response.ok ? response.json() : null)
      .then(data => {
        if (data && !controller.signal.aborted) setHistory(data.history || []);
      }).catch(() => {});
    return () => controller.abort();
  }, [tournamentId, playerId]);

  if (!hidden && !history.length) return null;

  const sales = new Map<CurrencyType, { total: number; count: number }>();
  for (const entry of history) {
    if (entry.status !== 'SOLD' || entry.price === null) continue;
    // LAKHS is a display format for the same underlying rupee amounts.
    const currency = entry.currency === 'LAKHS' ? 'INR' : entry.currency;
    const group = sales.get(currency) ?? { total: 0, count: 0 };
    group.total += entry.price;
    group.count += 1;
    sales.set(currency, group);
  }

  return (
    <section aria-label="Previous tournament auction history" className="rounded-xl border border-amber-500/20 bg-amber-500/10 p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-bold text-amber-300">Previous tournaments</p>
        {canHide && (
          <button type="button" aria-expanded={!hidden} aria-controls={detailsId} onClick={toggleHistory}
            className="rounded-md border border-amber-500/30 px-2.5 py-1.5 font-bold text-amber-200 hover:bg-amber-500/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-300">
            {hidden ? 'Show history' : 'Hide history'}
          </button>
        )}
      </div>
      <div id={detailsId} hidden={hidden}>
        {!hidden && sales.size > 0 && (
          <p className="mt-1 text-slate-300">
            Average sold price <strong className="text-amber-300">{Array.from(sales, ([currency, { total, count }]) => formatAuctionPrice(total / count, currency)).join(' · ')}</strong>
          </p>
        )}
        {!hidden && <ul className="mt-2 max-h-24 space-y-1 overflow-y-auto text-slate-300">
          {history.map(entry => (
            <li key={JSON.stringify([entry.tournamentId, entry.playerId])}>
              {entry.tournament}{entry.season && ` · ${entry.season}`} — <strong className="text-amber-300">
                {entry.status === 'UNSOLD' ? 'Unsold' : entry.price === null ? 'Sold' : formatAuctionPrice(entry.price, entry.currency)}
              </strong>{entry.team && ` · ${entry.team}`}
            </li>
          ))}
        </ul>}
      </div>
    </section>
  );
}
