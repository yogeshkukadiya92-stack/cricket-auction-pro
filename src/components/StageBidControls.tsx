import React from 'react';
import { getBidBudget, withSlotReserve } from '../../shared/auctionBudget.js';
import { AuctionRules, Player, PlayerBonus, StageShortcuts, Team } from '../types';
import { formatAuctionPrice } from '../utils/currency';
import { TeamLogo } from './TeamLogo';

export function StageBidControls({ teams, players, playerBonuses, rules, currentPlayer, currentBid, leadingTeam, busy = false, onBid, shortcuts }: {
  teams: Team[]; players: Player[]; playerBonuses: PlayerBonus[]; rules: AuctionRules; currentPlayer: Player | null; currentBid: number; leadingTeam: Team | null; busy?: boolean;
  shortcuts: StageShortcuts;
  onBid: (team: Team, amount: number) => void;
}) {
  const price = (value: number) => formatAuctionPrice(value, rules.currency);
  const nextBid = currentBid > 0 ? Math.max(currentPlayer?.basePrice || 0, currentBid + (rules.bidIncrement || currentPlayer?.basePrice || 20000)) : currentPlayer?.basePrice || 0;
  // Each unfilled squad slot keeps at least the reserve (or this player's base price) booked.
  const budgetRules = withSlotReserve(rules, currentPlayer?.basePrice);
  const budgets = teams.map(team => getBidBudget(team, players, budgetRules, playerBonuses.find(entry => entry.teamId === team.id)?.amount));
  return <section aria-label="Auction controls" aria-busy={busy} className="stage-controls panel flex flex-col gap-1 p-2">
    <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,8rem),1fr))] gap-1.5 overflow-y-auto">{teams.map((team, index) => {
      const budget = budgets[index];
      const overBudget = nextBid > budget.maxBid;
      const leading = leadingTeam?.id === team.id;
      const shortcut = shortcuts[`team:${team.id}`];
      const disabled = busy || !currentPlayer || nextBid <= 0 || budget.squadComplete || overBudget;
      return <button key={team.id} type="button" disabled={disabled} aria-keyshortcuts={shortcut || undefined} aria-label={`Bid ${price(nextBid)} for ${team.name}`} aria-description={budget.squadComplete ? 'Squad full' : overBudget ? 'Over bid limit' : undefined} onClick={() => onBid(team, nextBid)} className={`tile min-h-[3.75rem] !rounded-lg px-2 py-1 text-left transition-colors enabled:hover:bg-obsidian-800 enabled:active:translate-y-px disabled:opacity-40 ${leading ? '!border-gold-400' : ''}`}>
        <span className="flex items-center gap-1.5">
          <TeamLogo logo={team.logo} name={team.name} className="w-4 h-4 text-xs" />
          <span className="truncate text-xs font-extrabold text-white">{team.shortCode || team.name}</span>
          {shortcut && <kbd aria-hidden="true" className="ml-auto rounded border border-white/20 px-1 text-[10px] text-white">{shortcut}</kbd>}
        </span>
        <span className="block caption text-[10px] leading-tight text-slate-400 truncate">{price(team.remainingPurse)}</span>
        <span className={`block caption text-[10px] leading-tight font-bold truncate ${overBudget || budget.squadComplete ? 'text-red-300' : 'text-gold-400'}`}>{budget.squadComplete ? 'Squad full' : overBudget ? 'Over bid limit' : `Max ${price(budget.maxBid)}`}</span>
        <span className="block caption text-[10px] leading-tight font-bold text-sky-300 truncate">Need {Math.max(0, (rules.minPlayersPerTeam || 0) - budget.bought)} · Got {budget.bought}</span>
      </button>;
    })}</div>
  </section>;
}
