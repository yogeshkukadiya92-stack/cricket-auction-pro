import React, { useState } from 'react';
import { Search } from 'lucide-react';
import { matchesPlayerNumber, playerDisplayName } from '../../shared/playerNumber.js';
import { CurrencyType, Player } from '../types';
import { formatAuctionPrice } from '../utils/currency';

export function StagePlayerSearch({ players, tournamentId, currentPlayer, currentBid, busy, currency, onSelectPlayer }: {
  players: Player[];
  tournamentId: string;
  currentPlayer: Player | null;
  currentBid: number;
  busy: boolean;
  currency: CurrencyType;
  onSelectPlayer: (player: Player) => void;
}) {
  const [query, setQuery] = useState('');
  const search = query.trim().toLocaleLowerCase();
  const matches = search ? players.filter(player =>
    player.tournamentId === tournamentId &&
    (!player.approvalStatus || player.approvalStatus === 'APPROVED') &&
    (player.status === 'AVAILABLE' || player.status === 'IN_AUCTION') &&
    (player.name.toLocaleLowerCase().includes(search) || matchesPlayerNumber(player, search))
  ).sort((a, b) => a.lotOrder - b.lotOrder) : [];
  return (
    <div className="relative min-w-0 w-44 sm:w-56">
      <label className="relative block">
        <span className="sr-only">Search this tournament's players by name or lot number</span>
        <Search aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
        <input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Name or lot number" className="field !pl-9" />
      </label>
      {search && <div className="absolute right-0 top-full z-30 mt-1 w-full sm:w-72 rounded-xl border border-white/10 bg-obsidian-950 shadow-xl">
        <div className="max-h-60 overflow-y-auto" aria-label="Tournament player search results">
          {matches.map(player => <button key={player.id} type="button" disabled={busy || currentBid > 0 || currentPlayer?.id === player.id} onClick={() => {
            if (busy || currentBid > 0 || currentPlayer?.id === player.id) return;
            onSelectPlayer(player);
            setQuery('');
          }} className="w-full flex flex-wrap items-center justify-between gap-x-3 gap-y-1 p-3 text-left enabled:hover:bg-white/5 disabled:opacity-40">
            <span className="min-w-0 max-w-full"><span className="block font-bold text-white break-words">{playerDisplayName(player)}</span><span className="block text-xs text-slate-400">{formatAuctionPrice(player.basePrice, currency)}</span></span>
            <span className="shrink-0 text-xs font-bold text-gold-400">{currentPlayer?.id === player.id ? 'Live now' : 'Bring to auction'}</span>
          </button>)}
          {!matches.length && <p role="status" className="p-3 text-sm text-slate-400">No eligible players found in this tournament.</p>}
        </div>
        {currentBid > 0 && <p role="status" className="px-3 py-2 text-xs text-amber-300">Finish or undo the current bidding before selecting another player.</p>}
      </div>}
    </div>
  );
}
