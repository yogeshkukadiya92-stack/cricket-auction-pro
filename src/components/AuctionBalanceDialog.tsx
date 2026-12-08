import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { Player, PlayerBonus, Team } from '../types';

interface AuctionBalanceDialogProps {
  teams: Team[];
  player: Player | null;
  bonuses: PlayerBonus[];
  bonusMode: boolean;
  busy: boolean;
  price: (amount: number) => string;
  onClose: () => void;
  onAdjustPurse: (team: Team, amount: number) => Promise<boolean>;
  onSetPlayerBonus: (teamId: string, playerId: string, expectedAmount: number, amount: number) => Promise<boolean>;
}

export function AuctionBalanceDialog({
  teams, player, bonuses, bonusMode, busy, price, onClose, onAdjustPurse, onSetPlayerBonus,
}: AuctionBalanceDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [lot] = useState(player);
  const [teamId, setTeamId] = useState('');
  const [amount, setAmount] = useState('');
  const [error, setError] = useState('');
  const [direction, setDirection] = useState<'add' | 'deduct'>('add');

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  const team = teams.find(team => team.id === teamId);
  const existingBonus = bonuses.find(entry => entry.teamId === teamId)?.amount || 0;
  const value = Number(amount);
  const delta = direction === 'deduct' ? -value : value;
  const lotChanged = bonusMode && (!lot || lot.id !== player?.id);
  const invalidAmount = !amount.trim() || !Number.isSafeInteger(value) || value < (bonusMode ? 0 : 1);
  const invalidPurse = !bonusMode && !!team && !invalidAmount &&
    (team.remainingPurse + delta < 0 || team.totalPurse + delta <= 0);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!team || invalidAmount || invalidPurse || busy || lotChanged) return;
    setError('');
    try {
      const saved = bonusMode && lot
        ? await onSetPlayerBonus(team.id, lot.id, existingBonus, value)
        : await onAdjustPurse(team, team.totalPurse + delta);
      if (saved) onClose();
    } catch (error) {
      setError((error as Error).message);
    }
  };

  return <dialog ref={dialogRef} aria-labelledby="auction-balance-title"
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
    className="m-auto w-full max-w-md bg-transparent p-4 text-white backdrop:bg-obsidian-950/85">
    <form onSubmit={submit} className="panel bg-obsidian-850 p-5 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 id="auction-balance-title" className="font-display text-2xl font-extrabold">
          {bonusMode ? 'Player bonus' : 'Adjust team balance'}
        </h2>
        <button type="button" disabled={busy} onClick={onClose} aria-label="Close" className="btn-icon">
          <X className="w-5 h-5" />
        </button>
      </div>
      {bonusMode && <p className="text-sm text-slate-300">
        {lot?.name} · If this team wins, the bonus covers part or all of its winning bid. Set it to 0 to remove it.
      </p>}
      <label className="block">Team
        <select autoFocus required disabled={busy} className="field mt-1" value={teamId} onChange={event => {
          const id = event.target.value;
          setTeamId(id);
          const bonus = bonuses.find(entry => entry.teamId === id)?.amount;
          setAmount(bonusMode ? String(bonus ?? '') : '');
        }}>
          <option value="">Select team</option>
          {teams.map(team => <option key={team.id} value={team.id}>{team.name} · {price(team.remainingPurse)} left</option>)}
        </select>
      </label>
      {!bonusMode && <label className="block">Adjustment
        <select disabled={busy} className="field mt-1" value={direction} onChange={event => setDirection(event.target.value === 'deduct' ? 'deduct' : 'add')}>
          <option value="add">Add to balance</option>
          <option value="deduct">Deduct from balance</option>
        </select>
      </label>}
      <label className="block">{bonusMode ? 'Bonus amount' : 'Amount'}
        <input type="number" inputMode="numeric" min={bonusMode ? 0 : 1} step={1} required disabled={busy}
          className="field mt-1" value={amount} onChange={event => setAmount(event.target.value)} />
      </label>
      {lotChanged && <p role="status" className="text-sm text-amber-300">The current player changed. Close this dialog and open it again.</p>}
      {team && !bonusMode && !invalidAmount && <p role="status" className={invalidPurse ? 'text-sm text-amber-300' : 'text-sm text-slate-300'}>
        {invalidPurse ? 'Enter a deduction within the available balance that leaves a positive total purse.' : `New balance ${price(team.remainingPurse + delta)}`}
      </p>}
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      <button className="btn btn-primary w-full" disabled={busy || !team || invalidAmount || invalidPurse || lotChanged}>
        {busy ? 'Saving…' : bonusMode ? 'Save bonus' : 'Save balance'}
      </button>
    </form>
  </dialog>;
}
