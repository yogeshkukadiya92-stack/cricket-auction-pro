import React, { useEffect, useState } from 'react';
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

export function PlayerAuctionHistory({ tournamentId, playerId }: { tournamentId?: string; playerId?: string }) {
  return tournamentId && playerId
    ? <History key={JSON.stringify([tournamentId, playerId])} tournamentId={tournamentId} playerId={playerId} />
    : null;
}

function History({ tournamentId, playerId }: { tournamentId: string; playerId: string }) {
  const [history, setHistory] = useState<HistoryEntry[]>([]);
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

  if (!history.length) return null;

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
      <p className="font-bold text-amber-300">Previous tournaments</p>
      {sales.size > 0 && (
        <p className="mt-1 text-slate-300">
          Average sold price <strong className="text-amber-300">{Array.from(sales, ([currency, { total, count }]) => formatAuctionPrice(total / count, currency)).join(' · ')}</strong>
        </p>
      )}
      <ul className="mt-2 max-h-24 space-y-1 overflow-y-auto text-slate-300">
        {history.map(entry => (
          <li key={JSON.stringify([entry.tournamentId, entry.playerId])}>
            {entry.tournament}{entry.season && ` · ${entry.season}`} — <strong className="text-amber-300">
              {entry.status === 'UNSOLD' ? 'Unsold' : entry.price === null ? 'Sold' : formatAuctionPrice(entry.price, entry.currency)}
            </strong>{entry.team && ` · ${entry.team}`}
          </li>
        ))}
      </ul>
    </section>
  );
}
