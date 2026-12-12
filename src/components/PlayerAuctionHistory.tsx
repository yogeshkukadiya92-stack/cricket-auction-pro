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

interface PlayerAuctionHistoryProps {
  tournamentId?: string;
  playerId?: string;
  hidden?: boolean;
  visibilityControl?: React.ReactNode;
}

export function isAuctionHistoryHidden(player: { id: string; auctionHistoryHidden?: boolean }, tournamentId?: string) {
  if (player.auctionHistoryHidden !== undefined) return player.auctionHistoryHidden;
  try { return localStorage.getItem(`cap_stage_history_hidden_${JSON.stringify([tournamentId, player.id])}`) === '1'; }
  catch { return false; }
}

export function PlayerHistoryToggle({ hidden, playerName, onChange }: {
  hidden: boolean;
  playerName: string;
  onChange: (hidden: boolean) => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const label = hidden ? 'Show history' : 'Hide history';
  return <div>
    <button type="button" disabled={saving} aria-label={`${label} for ${playerName}`}
      onClick={async () => {
        setSaving(true);
        setError('');
        try { await onChange(!hidden); }
        catch (error) { setError((error as Error).message); }
        finally { setSaving(false); }
      }}
      className="rounded-md border border-amber-500/30 px-2.5 py-1.5 text-xs font-bold text-amber-200 hover:bg-amber-500/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-300 disabled:opacity-50">
      {label}
    </button>
    {error && <p role="alert" className="mt-1 text-xs text-red-300">{error}</p>}
  </div>;
}

export function PlayerAuctionHistory({ tournamentId, playerId, hidden = false, visibilityControl }: PlayerAuctionHistoryProps) {
  return tournamentId && playerId && (!hidden || visibilityControl)
    ? <History key={JSON.stringify([tournamentId, playerId])} tournamentId={tournamentId} playerId={playerId} hidden={hidden} visibilityControl={visibilityControl} />
    : null;
}

function History({ tournamentId, playerId, hidden, visibilityControl }: {
  tournamentId: string;
  playerId: string;
  hidden: boolean;
  visibilityControl?: React.ReactNode;
}) {
  const [history, setHistory] = useState<HistoryEntry[]>([]);

  useEffect(() => {
    if (hidden) return;
    const controller = new AbortController();
    fetch(`/api/tournaments/${encodeURIComponent(tournamentId)}/players/${encodeURIComponent(playerId)}/history`, {
      signal: controller.signal,
      cache: 'no-store',
    }).then(response => response.ok ? response.json() : null)
      .then(data => {
        if (data && !controller.signal.aborted) setHistory(data.history || []);
      }).catch(() => {});
    return () => controller.abort();
  }, [tournamentId, playerId, hidden]);

  if (!history.length && !(hidden && visibilityControl)) return null;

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
        {visibilityControl}
      </div>
      <div hidden={hidden}>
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
