import { playerDisplayName, playerNumberQuery } from '../../shared/playerNumber.js';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Ban, Check, Gavel, ListOrdered, Pause, Play, Search, Shield, Shuffle, Sparkles, Tv, Undo2, Users, X, Zap } from 'lucide-react';
import { getBidBudget, withSlotReserve } from '../../shared/auctionBudget.js';
import { AuctionRules, Player, PlayerBonus, StageShortcuts, Team } from '../types';
import { sounds } from '../soundEffects';
import { formatAuctionPrice } from '../utils/currency';
import { ask, Empty, notify } from '../ui/kit';
import { PlayerAuctionHistory } from './PlayerAuctionHistory';
import { TeamLogo } from './TeamLogo';
import { AuctionBalanceDialog } from './AuctionBalanceDialog';
import { StageShortcutSettings, getDeskShortcuts } from './StageShortcutSettings';
import { StageTeamBalance } from './StageTeamBalance';

interface AuctioneerConsoleProps {
  stageShortcuts?: StageShortcuts;
  onSaveStageShortcuts: (shortcuts: StageShortcuts) => void;
  onShowPresentation: () => void;
  currentPlayer: Player | null;
  currentBid: number;
  deadlineAt?: number | null;
  leadingTeam: Team | null;
  allTeams: Team[];
  allPlayers: Player[];
  rules: AuctionRules;
  playerBonuses: PlayerBonus[];
  onAdjustPurse: (team: Team, amount: number) => Promise<boolean>;
  onSetPlayerBonus: (teamId: string, playerId: string, expectedAmount: number, amount: number) => Promise<boolean>;
  busy?: boolean;
  paused: boolean;
  manualAuction: boolean;
  onPause: () => void;
  onResume: () => void;
  onToggleManual: () => void;
  isSold?: boolean;
  lastSoldInfo?: { player: Player; team: Team; price: number } | null;
  onPlaceBid: (team: Team, newAmount: number) => void;
  onReverseSale: (player: Player, status: 'AVAILABLE' | 'UNSOLD') => void;
  onSold: () => void;
  onUnsold: () => void;
  onUndoBid: () => void;
  onSelectPlayer: (player: Player) => void;
  onRandomDraw: () => void;
  onOpenFortuneWheel?: () => void;
  onLaunchAcceleratedRound?: (discountPercent: number) => void;
  onOpenPlayers?: () => void;
  onOpenTeams?: () => void;
}

const roleName: Record<string, string> = { BATSMAN: 'Batsman', BOWLER: 'Bowler', ALL_ROUNDER: 'All-rounder', WICKET_KEEPER: 'Keeper' };

export const AuctioneerConsole: React.FC<AuctioneerConsoleProps> = ({
  stageShortcuts, onSaveStageShortcuts, onShowPresentation, paused, manualAuction, onPause, onResume, onToggleManual, currentPlayer, currentBid, deadlineAt, leadingTeam, allTeams, allPlayers, rules, busy = false, isSold, lastSoldInfo,
  playerBonuses, onAdjustPurse, onSetPlayerBonus, onReverseSale, onPlaceBid, onSold, onUnsold, onUndoBid, onSelectPlayer, onRandomDraw, onOpenFortuneWheel, onLaunchAcceleratedRound, onOpenPlayers, onOpenTeams,
}) => {
  const baseStep = rules.bidIncrement || currentPlayer?.basePrice || 20000;
  const [multiplier, setMultiplier] = useState(1);
  const [customOpen, setCustomOpen] = useState(false);
  const [custom, setCustom] = useState('');
  const [queueOpen, setQueueOpen] = useState(false);
  const [balanceMode, setBalanceMode] = useState<'purse' | 'bonus' | null>(null);
  const [roundOpen, setRoundOpen] = useState(false);

  const roundDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!roundOpen) return;
    const dialog = roundDialog.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, [roundOpen]);

  const [saleId, setSaleId] = useState('');
  const soldPlayers = allPlayers.filter(player => player.status === 'SOLD');
  const selectedSale = soldPlayers.find(player => player.id === saleId);
  const correctSale = async (status: 'AVAILABLE' | 'UNSOLD') => {
    if (!selectedSale || busy) return;
    const team = allTeams.find(team => team.id === selectedSale.soldToTeamId);
    if (!await ask({ title: 'Reverse this sale?', body: `Move ${selectedSale.name} to ${status.toLowerCase()} and return ${price((selectedSale.soldPrice || 0) - (selectedSale.saleBonus || 0))} to ${team?.name || 'the winning team'}.`, confirmLabel: 'Reverse sale' })) return;
    onReverseSale(selectedSale, status);
  };

  const price = (value: number) => formatAuctionPrice(value, rules.currency);
  const available = useMemo(() => allPlayers.filter((p) => (!p.approvalStatus || p.approvalStatus === 'APPROVED') && (p.status === 'AVAILABLE' || p.status === 'IN_AUCTION')).sort((a, b) => (a.lotOrder || 0) - (b.lotOrder || 0)), [allPlayers]);
  const unsoldCount = allPlayers.filter((p) => p.status === 'UNSOLD').length;
  const soldCount = soldPlayers.length;

  useEffect(() => { setMultiplier(1); setCustom(''); setCustomOpen(false); }, [currentPlayer?.id]);

  const customAmount = customOpen && custom ? Number(custom) : 0;
  const nextBid = customOpen ? customAmount : currentBid > 0 ? Math.max(currentPlayer?.basePrice || 0, currentBid + baseStep * multiplier) : currentPlayer?.basePrice || 0;
  const hasBid = currentBid > 0 && !!leadingTeam;
  const locked = busy || paused;

  const budgetRules = useMemo(() => withSlotReserve(rules, currentPlayer?.basePrice), [rules, currentPlayer?.basePrice]);
  const budgets = useMemo(() => new Map(allTeams.map(team =>
    [team.id, getBidBudget(team, allPlayers, budgetRules, playerBonuses.find(entry => entry.teamId === team.id)?.amount)] as const
  )), [allTeams, allPlayers, budgetRules, playerBonuses]);
  const highestMax = allTeams.reduce((max, team) => { const b = budgets.get(team.id)!; return b.squadComplete ? max : Math.max(max, b.maxBid); }, 0);
  const maxReached = !!currentPlayer && nextBid > highestMax;
  const blockReason = (team: Team) => {
    const budget = budgets.get(team.id)!;
    if (budget.squadComplete) return 'Squad full';
    if (nextBid > budget.maxBid) return 'Over limit';
    return '';
  };

  const bid = (team: Team) => {
    if (!currentPlayer || locked) return;
    if (customOpen && !custom.trim()) { notify('Enter a custom bid amount.', 'warn'); return; }
    if (!Number.isFinite(nextBid) || nextBid < currentPlayer.basePrice || nextBid <= currentBid) {
      notify(`Bid must be above ${price(Math.max(currentBid, currentPlayer.basePrice - 1))}.`, 'warn');
      return;
    }
    if (blockReason(team)) return;
    sounds.playBidSound();
    onPlaceBid(team, nextBid);
    setCustom(''); setCustomOpen(false);
  };
  const sell = () => { if (!hasBid || locked) return; sounds.playGavel(); onSold(); };
  const pass = async () => {
    if (!currentPlayer || locked) return;
    if (currentBid > 0 && !await ask({ title: 'Mark unsold?', body: 'The current bids will be discarded.', confirmLabel: 'Mark unsold', danger: true })) return;
    sounds.playUnsoldBuzzer();
    onUnsold();
  };

  const shortcuts = getDeskShortcuts(allTeams, stageShortcuts);

  // Keyboard sales retain the desk's confirmation before committing.
  useEffect(() => {
    const onKey = async (event: KeyboardEvent) => {
      const key = event.key.toUpperCase();
      if (!/^[A-Z0-9]$/.test(key) || event.defaultPrevented || event.repeat || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select, [role="textbox"]'))) return;
      if (queueOpen || roundOpen || balanceMode || document.querySelector('dialog[open], [aria-modal="true"], [role="alertdialog"]')) return;

      const matches = Object.entries(shortcuts).filter(([, shortcut]) => shortcut === key);
      if (matches.length !== 1 || locked) return;
      event.preventDefault();
      const [action] = matches[0];
      if (action === 'undo' && currentPlayer && currentBid > 0) onUndoBid();
      else if (action === 'next' && currentBid === 0) onRandomDraw();
      else if (action === 'unsold') void pass();
      else if (action === 'sold' && hasBid && await ask({ title: `Sell to ${leadingTeam?.name}?`, body: price(currentBid), confirmLabel: 'Sold' })) sell();
      else if (action.startsWith('team:')) {
        const team = allTeams.find(team => action === `team:${team.id}`);
        if (team) bid(team);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (allTeams.length === 0) {
    return <Empty icon={Shield} title="Add teams to start" actions={
      <>
        <button className="btn btn-primary" onClick={onOpenTeams}>Add teams</button>
        <button type="button" className="btn btn-ghost" onClick={onShowPresentation}><Tv className="w-4 h-4" />Presentation</button>
      </>
    } />;
  }

  return (
    <div className="space-y-4 pb-32 md:pb-24">
      <section className="panel flex flex-wrap items-center justify-between gap-3 p-4" aria-label="Auction controls">
        <p role="status" className={paused ? 'font-bold text-amber-300' : 'font-bold text-white'}>
          {paused ? 'Auction paused' : 'Auction running'}
        </p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-ghost" onClick={onShowPresentation}><Tv className="w-4 h-4" />Presentation</button>
          <button type="button" className="btn btn-ghost" aria-pressed={manualAuction} disabled={busy || paused} onClick={onToggleManual}>
            Single-laptop mode {manualAuction ? 'on' : 'off'}
          </button>
          {paused
            ? <button type="button" className="btn btn-primary" disabled={busy} onClick={onResume}><Play className="w-4 h-4" />Resume Auction</button>
            : <button type="button" className="btn btn-ghost" disabled={busy} onClick={onPause}><Pause className="w-4 h-4" />Stop Auction</button>}
        </div>
      </section>
      {/* Progress and lot selection */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-bold text-slate-300"><span className="text-white">{soldCount}</span> sold · <span className="text-white">{available.length}</span> waiting · <span className="text-white">{unsoldCount}</span> unsold</p>
        <div className="flex flex-wrap items-center gap-2">
          <StageShortcutSettings teams={allTeams} shortcuts={shortcuts} onSave={onSaveStageShortcuts} />
          <StageTeamBalance teams={allTeams} players={allPlayers} rules={rules} currentPlayer={currentPlayer} playerBonuses={playerBonuses} />
          <button onClick={() => setBalanceMode('purse')} disabled={locked} className="btn btn-ghost">Adjust balance</button>
          {currentPlayer && <button onClick={() => setBalanceMode('bonus')} disabled={locked} className="btn btn-ghost">Player bonus</button>}
          {onOpenFortuneWheel && <button onClick={onOpenFortuneWheel} disabled={locked || currentBid > 0} className="btn btn-ghost"><Sparkles className="w-4 h-4" />Wheel</button>}
          {onLaunchAcceleratedRound && unsoldCount > 0 && <button onClick={() => setRoundOpen(true)} disabled={locked || currentBid > 0} className="btn btn-ghost"><Zap className="w-4 h-4" />Unsold round ({unsoldCount})</button>}
          <button onClick={() => setQueueOpen(true)} disabled={locked || currentBid > 0} className="btn btn-ghost"><ListOrdered className="w-4 h-4" />Pick player</button>
        </div>
      </div>

      {isSold && lastSoldInfo && <div role="status" className="cap-rise rounded-2xl bg-emerald-500 px-4 py-3 text-black font-extrabold flex items-center gap-2"><Check className="w-5 h-5" />{playerDisplayName(lastSoldInfo.player)} sold to {lastSoldInfo.team.name} for {price(lastSoldInfo.price)}</div>}

      {!allPlayers.length ? <Empty icon={Users} title="Add players to start" actions={
        <button className="btn btn-primary" onClick={onOpenPlayers}>Add players</button>
      } /> : currentPlayer ? <>
        {/* The board */}
        <section className="panel pitch-stripes overflow-hidden grid md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]" aria-label="Current lot">
          <div className="flex gap-4 p-4 sm:p-5 min-w-0">
            <img src={currentPlayer.photoUrl || '/player-placeholder.svg'} alt="" className="w-24 h-28 sm:w-32 sm:h-40 shrink-0 rounded-xl object-cover bg-obsidian-950" />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-extrabold text-gold-400">Lot {currentPlayer.lotOrder || '–'}{currentPlayer.category === 'MARQUEE' ? ' · Marquee' : currentPlayer.category === 'ACCELERATED' ? ' · Unsold round' : ''}</p>
              <h1 className="font-display text-4xl sm:text-5xl font-extrabold leading-tight text-white break-words">{playerDisplayName(currentPlayer)}</h1>
              <p className="mt-1 text-sm font-semibold text-slate-300">{roleName[currentPlayer.role] || currentPlayer.role}{currentPlayer.city ? ` · ${currentPlayer.city}` : ''}</p>
              <dl className="mt-2 flex gap-4 text-sm">
                <div><dt className="caption text-[11px] text-slate-400">Runs</dt><dd className="font-bold text-white">{currentPlayer.stats?.runs ?? 0}</dd></div>
                <div><dt className="caption text-[11px] text-slate-400">Wkts</dt><dd className="font-bold text-white">{currentPlayer.stats?.wickets ?? 0}</dd></div>
                <div><dt className="caption text-[11px] text-slate-400">Base</dt><dd className="font-bold text-white">{price(currentPlayer.basePrice)}</dd></div>
              </dl>
            </div>
          </div>
          <div className="relative border-t md:border-t-0 md:border-l border-white/10 p-4 sm:p-5 flex flex-col justify-center min-w-0" style={leadingTeam ? { backgroundColor: `${leadingTeam.colorHex}22` } : undefined}>
            <p className="text-xs font-extrabold text-slate-300">{hasBid ? 'Highest bid' : 'Opening bid'}</p>
            {!paused && (!manualAuction && !deadlineAt && !currentBid
                ? <button className="btn btn-primary" disabled={locked} onClick={() => onSelectPlayer(currentPlayer)}>Open bidding</button>
                : !currentBid && <p className="text-sm text-slate-300">Waiting for first bid</p>)}
            <p key={currentBid} className="cap-bid score text-6xl sm:text-7xl xl:text-8xl leading-tight text-white truncate">{price(hasBid ? currentBid : currentPlayer.basePrice)}</p>
            <div className="mt-2 flex items-center gap-2 min-h-8">
              {leadingTeam ? <><TeamLogo logo={leadingTeam.logo} name={leadingTeam.name} className="w-7 h-7 text-xl" /><span className="font-extrabold text-white truncate">{leadingTeam.name}</span></> : <span className="text-sm font-semibold text-slate-400">No bids yet</span>}
            </div>
            <PlayerAuctionHistory tournamentId={currentPlayer.tournamentId} playerId={currentPlayer.id} hidden={currentPlayer.auctionHistoryHidden} />
          </div>
        </section>

        {/* Bid amount */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-bold text-slate-300 mr-1">Next bid <strong className="score text-2xl text-gold-400 align-middle ml-1">{price(nextBid)}</strong></span>
          {currentBid > 0 && !customOpen && [1, 2, 5, 10].map((times) => <button key={times} onClick={() => setMultiplier(times)} aria-pressed={multiplier === times} className={`btn min-h-9 px-3 ${multiplier === times ? 'bg-white text-black' : 'btn-ghost'}`}>+{price(baseStep * times)}</button>)}
          {customOpen
            ? <span className="inline-flex items-center gap-1"><input autoFocus type="number" inputMode="numeric" min={Math.max(currentPlayer.basePrice, currentBid + 1)} value={custom} onChange={(e) => setCustom(e.target.value)} aria-label="Custom bid amount" placeholder="Amount" className="field min-h-9 w-36" /><button aria-label="Close custom amount" onClick={() => { setCustomOpen(false); setCustom(''); }} className="btn-icon"><X className="w-4 h-4" /></button></span>
            : <button onClick={() => setCustomOpen(true)} className="btn btn-ghost min-h-9 px-3">Custom</button>}
        </div>

        <p role="status" className={`text-xs font-bold ${maxReached ? 'text-red-300' : 'text-slate-400'}`}>{maxReached ? 'Maximum bid reached. No more bids can be placed.' : <>Maximum bid <span className="text-white">{price(highestMax)}</span> · {price(budgetRules.minimumPlayerReserve)} kept booked for each remaining squad slot</>}</p>

        {/* Team tiles: one tap places the bid */}
        <section aria-label="Tap a team to bid" className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-2.5">
          {allTeams.map(team => {
            const shortcut = shortcuts[`team:${team.id}`];
            const budget = budgets.get(team.id)!;
            const reason = blockReason(team);
            const leading = leadingTeam?.id === team.id;
            return <button key={team.id} onClick={() => bid(team)} disabled={locked || !!reason} aria-keyshortcuts={shortcut || undefined} aria-description={reason || undefined} aria-label={`Bid ${price(nextBid)} for ${team.name}`}
              className={`relative tile text-left p-3 min-h-[104px] transition-colors enabled:hover:bg-obsidian-800 enabled:active:translate-y-px disabled:opacity-40 ${leading ? '!border-gold-400' : ''}`}>
              <span aria-hidden className="absolute inset-y-0 left-0 w-1.5" style={{ backgroundColor: team.colorHex }} />
              <span className="flex items-center gap-2 pl-1.5">
                <TeamLogo logo={team.logo} name={team.name} className="w-8 h-8 text-2xl" />
                <span className="font-display text-2xl font-extrabold leading-tight text-white truncate">{team.shortCode || team.name}</span>
                {shortcut && <kbd className="ml-auto caption text-[11px] font-bold text-slate-400">{shortcut}</kbd>}
              </span>
              <span className="mt-2 block pl-1.5 text-xs text-slate-400">Left <strong className="font-bold text-slate-100">{price(team.remainingPurse)}</strong></span>
              <span className="block pl-1.5 text-xs text-slate-400">{reason ? <strong className="font-bold text-amber-300">{reason}</strong> : leading ? <strong className="font-bold text-gold-400">Leading</strong> : <>Max {price(budget.maxBid)}</>} · {budget.bought}/{rules.maxPlayersPerTeam}</span>
            </button>;
          })}
        </section>
        {playerBonuses.length > 0 && <p className="text-sm text-slate-300">{playerBonuses.map(entry => {
          const team = allTeams.find(team => team.id === entry.teamId);
          return team ? `${team.name} +${price(entry.amount)}` : '';
        }).filter(Boolean).join(' · ')}</p>}
      </> : <div className="panel pitch-stripes p-10 text-center">
        <h1 className="font-display text-5xl font-extrabold text-white">{available.length ? 'Ready for the next lot' : unsoldCount ? 'Main round finished' : 'Auction finished'}</h1>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          {available.length > 0 && <>
            <button onClick={() => onSelectPlayer(available[0])} disabled={locked} className="btn btn-primary min-h-12 text-base"><Gavel className="w-5 h-5" />Call lot {available[0].lotOrder || 1}</button>
            <button onClick={onRandomDraw} aria-keyshortcuts={shortcuts.next || undefined} title={shortcuts.next ? `Next player (${shortcuts.next})` : undefined} disabled={locked} className="btn btn-ghost min-h-12"><Shuffle className="w-4 h-4" />Random</button>
          </>}
          {!available.length && unsoldCount > 0 && onLaunchAcceleratedRound && <button onClick={() => setRoundOpen(true)} className="btn btn-primary min-h-12 text-base"><Zap className="w-5 h-5" />Start next round with all unsold players</button>}
        </div>
      </div>}

      {soldCount > 0 && <details className="panel p-4">
        <summary className="cursor-pointer font-bold">Correct a sold player</summary>
        <label className="block mt-3">Sold player<select className="field mt-1" value={selectedSale?.id || ''} onChange={e => setSaleId(e.target.value)}>
          <option value="">Select player</option>
          {soldPlayers.map(p => <option key={p.id} value={p.id}>{playerDisplayName(p)} · {allTeams.find(t => t.id === p.soldToTeamId)?.name} · {price(p.soldPrice || 0)}</option>)}
        </select></label>
        <div className="mt-3 flex flex-wrap gap-2">
          <button disabled={!selectedSale || busy} className="btn btn-ghost" onClick={() => void correctSale('AVAILABLE')}>Make available now</button>
          <button disabled={!selectedSale || busy} className="btn btn-ghost" onClick={() => void correctSale('UNSOLD')}>Mark unsold</button>
        </div>
      </details>}

      {/* Always-reachable hammer bar */}
      {currentPlayer && <div className="fixed z-30 inset-x-0 bottom-[calc(72px+env(safe-area-inset-bottom))] md:bottom-0 md:left-16 xl:left-56 border-t border-white/10 bg-obsidian-900/95 backdrop-blur-lg p-2.5 sm:p-3">
        <div className="max-w-[1500px] mx-auto grid grid-cols-[1fr_1fr_2.2fr] sm:flex items-stretch gap-2 sm:justify-end">
          <button onClick={onUndoBid} aria-keyshortcuts={shortcuts.undo || undefined} title={shortcuts.undo ? `Undo (${shortcuts.undo})` : undefined} disabled={locked || currentBid <= 0} className="btn btn-ghost min-h-14 sm:px-5"><Undo2 className="w-5 h-5" /><span className="hidden sm:inline">Undo</span><span className="sm:hidden sr-only">Undo</span></button>
          <button onClick={() => void pass()} aria-keyshortcuts={shortcuts.unsold || undefined} title={shortcuts.unsold ? `Unsold (${shortcuts.unsold})` : undefined} disabled={locked} className="btn min-h-14 sm:px-5 bg-red-500/15 border border-red-500/40 text-red-200 hover:bg-red-500/25"><Ban className="w-5 h-5" />Unsold</button>
          <button onClick={sell} aria-keyshortcuts={shortcuts.sold || undefined} title={shortcuts.sold ? `Sold (${shortcuts.sold})` : undefined} disabled={locked || !hasBid} className="btn min-h-14 min-w-0 sm:min-w-72 bg-emerald-500 hover:bg-emerald-400 text-black text-lg font-extrabold disabled:bg-white/5 disabled:text-slate-500"><Gavel className="w-5 h-5 shrink-0" /><span className="truncate">SOLD{hasBid ? ` · ${leadingTeam?.shortCode || leadingTeam?.name}` : ''}</span></button>
        </div>
      </div>}

      {balanceMode && <AuctionBalanceDialog
        teams={allTeams} player={balanceMode === 'bonus' ? currentPlayer : null} bonuses={playerBonuses}
        bonusMode={balanceMode === 'bonus'} busy={busy} price={price}
        onClose={() => setBalanceMode(null)} onAdjustPurse={onAdjustPurse} onSetPlayerBonus={onSetPlayerBonus}
      />}
      {queueOpen && <PlayerQueue players={available} current={currentPlayer} price={price} onClose={() => setQueueOpen(false)} onPick={(player) => { setQueueOpen(false); onSelectPlayer(player); }} onRandom={() => { setQueueOpen(false); onRandomDraw(); }} />}
      {roundOpen && <dialog ref={roundDialog} aria-labelledby="round-title" onCancel={() => setRoundOpen(false)}
        onClick={event => { if (event.target === event.currentTarget) setRoundOpen(false); }}
        className="m-auto w-full max-w-sm bg-transparent p-4 backdrop:bg-obsidian-950/85">
        <div className="cap-rise w-full max-w-sm panel bg-obsidian-850 p-5">
          <div className="flex items-center justify-between gap-2">
          <h2 id="round-title" className="font-display text-3xl font-extrabold text-white">Unsold round</h2>
          <button type="button" autoFocus onClick={() => setRoundOpen(false)} aria-label="Close unsold round" className="btn-icon min-h-11 min-w-11"><X className="w-5 h-5" /></button>
          </div>
          <p className="mt-1 text-sm text-slate-300">{unsoldCount} {unsoldCount === 1 ? 'player returns' : 'players return'}. Choose a base price cut.</p>
          <div className="mt-4 grid grid-cols-2 gap-2">
            {[0, 10, 25, 50].map((percent) => <button key={percent} onClick={() => { setRoundOpen(false); onLaunchAcceleratedRound?.(percent); }} className="btn btn-ghost min-h-14 text-base">{percent === 0 ? 'Keep base price' : `−${percent}%`}</button>)}
          </div>
        </div>
      </dialog>}
    </div>
  );
};

const PLAYER_QUEUE_PAGE_SIZE = 32;

function PlayerQueue({ players, current, price, onClose, onPick, onRandom }: { players: Player[]; current: Player | null; price: (value: number) => string; onClose: () => void; onPick: (player: Player) => void; onRandom: () => void }) {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const matches = useMemo(() => {
    const search = query.trim().toLowerCase();
    if (!search) return players;
    const lot = playerNumberQuery(search);
    return players.filter(player => player.name.toLowerCase().includes(search) ||
      (lot !== null && String(player.lotOrder) === lot));
  }, [players, query]);
  const pageCount = Math.ceil(matches.length / PLAYER_QUEUE_PAGE_SIZE);
  const currentPage = Math.min(page, Math.max(0, pageCount - 1));
  const start = currentPage * PLAYER_QUEUE_PAGE_SIZE;
  const shown = matches.slice(start, start + PLAYER_QUEUE_PAGE_SIZE);

  useEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [currentPage, query]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return <div className="fixed inset-0 z-50 flex justify-end bg-obsidian-950/70 backdrop-blur-sm" onClick={onClose}>
    <aside role="dialog" aria-modal="true" aria-label="Pick player" onClick={(e) => e.stopPropagation()} className="cap-rise w-full max-w-md h-full flex flex-col border-l border-white/10 bg-obsidian-900">
      <div className="p-4 border-b border-white/10 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-3xl font-extrabold text-white">Pick player <span className="text-slate-500">{players.length}</span></h2>
          <button onClick={onClose} aria-label="Close" className="btn-icon"><X className="w-5 h-5" /></button>
        </div>
        <div className="flex gap-2">
          <label className="relative flex-1"><span className="sr-only">Search player</span><Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" /><input autoFocus value={query} onChange={(e) => { setQuery(e.target.value); setPage(0); }} placeholder="Name or player #" className="field pl-9" /></label>
          <button onClick={onRandom} className="btn btn-ghost min-h-11"><Shuffle className="w-4 h-4" />Random</button>
        </div>
      </div>
      <div ref={list} className="flex-1 overflow-y-auto p-2">
        {shown.map((player) => <button key={player.id} onClick={() => onPick(player)} className={`w-full flex items-center gap-3 rounded-xl p-2 text-left hover:bg-white/5 ${current?.id === player.id ? 'bg-white/5' : ''}`}>
          <img loading="lazy" decoding="async" src={player.photoUrl || '/player-placeholder.svg'} alt="" className="w-10 h-10 rounded-lg object-cover bg-obsidian-950" />
          <span className="min-w-0 flex-1"><span className="block text-sm font-bold text-white truncate">{playerDisplayName(player)}</span><span className="block text-xs text-slate-400 truncate">{roleName[player.role] || player.role} · {price(player.basePrice)}</span></span>
          {current?.id === player.id && <Check className="w-4 h-4 text-gold-400" />}
        </button>)}
        {!shown.length && <p className="p-8 text-center text-sm text-slate-400">No match</p>}
      </div>
      {pageCount > 1 && <nav aria-label="Player list pages" className="flex shrink-0 items-center justify-between gap-2 border-t border-white/10 p-3">
        <button type="button" className="btn btn-ghost" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Previous</button>
        <span aria-live="polite" className="text-center text-xs text-slate-300">{start + 1}–{start + shown.length} of {matches.length}</span>
        <button type="button" className="btn btn-ghost" disabled={currentPage + 1 >= pageCount} onClick={() => setPage(currentPage + 1)}>Next</button>
      </nav>}
    </aside>
  </div>;
}
