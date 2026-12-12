import React, { useId, useLayoutEffect, useRef, useState } from 'react';
import { Wallet, X } from 'lucide-react';
import { getBidBudget, withSlotReserve } from '../../shared/auctionBudget.js';
import { playerDisplayName } from '../../shared/playerNumber.js';
import { AuctionRules, Player, PlayerBonus, Team } from '../types';
import { formatAuctionPrice } from '../utils/currency';
import { TeamLogo } from './TeamLogo';

export function StageTeamBalance({ teams, players, rules, currentPlayer, playerBonuses }: {
  teams: Team[];
  players: Player[];
  rules: AuctionRules;
  currentPlayer: Player | null;
  playerBonuses: PlayerBonus[];
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    if (open) dialog.current?.showModal();
  }, [open]);

  const titleId = useId();
  const budgetRules = withSlotReserve(rules, currentPlayer?.basePrice);
  const price = (amount: number) => formatAuctionPrice(amount, rules.currency);

  return <div>
    <button type="button" className="btn btn-ghost whitespace-nowrap" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <Wallet aria-hidden="true" className="h-4 w-4" />Team Balance
    </button>
    {open && <dialog ref={dialog} onClose={() => setOpen(false)} aria-labelledby={titleId}
      className="panel m-auto max-h-[94dvh] w-[calc(100%-1.5rem)] max-w-[96rem] overflow-y-auto bg-obsidian-950 p-4 text-white backdrop:bg-black/75 sm:p-7">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h2 id={titleId} className="font-display text-3xl font-extrabold sm:text-4xl">Team Balance</h2>
          {currentPlayer && <p className="mt-1 text-sm text-slate-300">{playerDisplayName(currentPlayer)}</p>}
        </div>
        <button type="button" className="btn-icon" aria-label="Close Team Balance" onClick={() => dialog.current?.close()}>
          <X aria-hidden="true" className="h-5 w-5" />
        </button>
      </div>

      {teams.length ? <div className="grid gap-4 lg:grid-cols-2">
        {teams.map(team => {
          const bonus = currentPlayer ? playerBonuses.find(entry => entry.teamId === team.id)?.amount : undefined;
          const budget = getBidBudget(team, players, budgetRules, bonus);
          const needed = Math.max(0, rules.minPlayersPerTeam - budget.bought);

          return <article key={team.id} className="tile p-5 sm:p-6">
            <h3 className="flex items-center gap-2 font-display text-xl font-extrabold sm:text-2xl">
              <TeamLogo logo={team.logo} className="h-7 w-7 text-xl" />
              {team.name}
            </h3>
            <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
              <div>
                <dt className="text-sm text-slate-300 sm:text-base">Balance</dt>
                <dd className="break-words text-2xl font-extrabold tabular-nums sm:text-3xl xl:text-4xl">{price(team.remainingPurse)}</dd>
              </div>
              <div>
                <dt className="text-sm text-slate-300 sm:text-base">Players still needed</dt>
                <dd className="text-2xl font-extrabold tabular-nums sm:text-3xl xl:text-4xl">{needed}</dd>
              </div>
              <div>
                <dt className="text-sm text-slate-300 sm:text-base">Maximum bid</dt>
                <dd className="break-words text-2xl font-extrabold tabular-nums sm:text-3xl xl:text-4xl text-gold-400">{price(budget.maxBid)}</dd>
              </div>
            </dl>
          </article>;
        })}
      </div> : <p className="text-slate-300">No teams added yet.</p>}
    </dialog>}
  </div>;
}
