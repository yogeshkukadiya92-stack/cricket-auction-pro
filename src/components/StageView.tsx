import { playerDisplayName } from '../../shared/playerNumber.js';
import React, { useEffect, useRef, useState } from 'react';
import confetti from 'canvas-confetti';
import { Ban, Check, Copy, Gavel, ListChecks, Maximize2, Projector, SkipForward, Undo2 } from 'lucide-react';
import { AuctionRules, BidRecord, CurrencyType, Player, PlayerBonus, StageShortcuts, Team } from '../types';
import { sounds } from '../soundEffects';
import { formatAuctionPrice } from '../utils/currency';
import { ask, copyText, publicLink } from '../ui/kit';
import { isAuctionHistoryHidden, PlayerAuctionHistory, PlayerHistoryToggle } from './PlayerAuctionHistory';
import { PlayerCard3D } from './PlayerCard3D';
import { StageAuctionSummary, type CorrectUnsoldPlayer } from './StageAuctionSummary';
import { StageBidControls } from './StageBidControls';
import { StagePlayerSearch } from './StagePlayerSearch';
import { StageShortcutSettings, defaultStageShortcuts, getDeskShortcuts } from './StageShortcutSettings';
import { StageTeamBalance } from './StageTeamBalance';
import { TeamLogo } from './TeamLogo';

interface StageViewProps {
  tournamentName?: string;
  onBackToDesk?: () => void;
  stageShortcuts?: StageShortcuts;
  onSaveStageShortcuts?: (shortcuts: StageShortcuts) => void;
  tournamentId?: string;
  paused?: boolean;
  currency?: CurrencyType;
  currentPlayer: Player | null;
  currentBid: number;
  leadingTeam: Team | null;
  bidsHistory: BidRecord[];
  allTeams: Team[];
  isSold: boolean;
  unsoldPlayer: Player | null;
  lastSoldInfo: { player: Player; team: Team; price: number } | null;
  onSetHistoryHidden?: (playerId: string, hidden: boolean) => Promise<void>;
  onSelectPlayer?: (player: Player) => void;
  onReverseSale?: (player: Player, status: 'AVAILABLE' | 'UNSOLD') => void;
  onCorrectUnsold?: CorrectUnsoldPlayer;
  onNextPlayer?: () => void;
  allPlayers?: Player[];
  rules?: AuctionRules;
  auctionBusy?: boolean;
  playerBonuses: PlayerBonus[];
  onPlaceBid?: (team: Team, amount: number) => void;
  onSold?: () => void;
  onUnsold?: () => void;
  onUndoBid?: () => void;
}

const stageRoleLabels: Record<Player['role'], string> = {
  BATSMAN: 'Batsman',
  BOWLER: 'Bowler',
  ALL_ROUNDER: 'All-rounder',
  WICKET_KEEPER: 'Wicket keeper',
};


export const StageView: React.FC<StageViewProps> = ({
  stageShortcuts, onSaveStageShortcuts, onBackToDesk, tournamentName = 'Live Auction', tournamentId, paused, currency = 'INR', currentPlayer, currentBid, leadingTeam, bidsHistory, allTeams,
  isSold, unsoldPlayer, lastSoldInfo, allPlayers = [], playerBonuses, rules, auctionBusy = false, onPlaceBid, onSold, onUnsold, onUndoBid, onReverseSale, onCorrectUnsold, onNextPlayer, onSelectPlayer, onSetHistoryHidden,
}) => {
  const [projector, setProjector] = useState(() => {
    try { return localStorage.getItem('auction-stage-projector') !== 'off'; }
    catch { return true; }
  });
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const price = (value: number) => formatAuctionPrice(value, currency);
  useEffect(() => {
    if (!isSold || !lastSoldInfo) return;
    sounds.playSoldFanfare();
    const colors = [lastSoldInfo.team.colorHex || '#C8F31D', '#C8F31D', '#FFFFFF'];
    confetti({ particleCount: 36, angle: 60, spread: 55, origin: { x: 0 }, colors, disableForReducedMotion: true });
    confetti({ particleCount: 36, angle: 120, spread: 55, origin: { x: 1 }, colors, disableForReducedMotion: true });
  }, [isSold, lastSoldInfo]);

  const stageRef = useRef<HTMLDivElement>(null);
  const shortcuts = onBackToDesk ? getDeskShortcuts(allTeams, stageShortcuts) : { ...defaultStageShortcuts, ...stageShortcuts };
  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      const key = event.key.toUpperCase();
      if (!/^[A-Z0-9]$/.test(key)) return;

      const target = event.target;
      if (event.defaultPrevented || event.repeat || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select, [role="textbox"]'))) return;
      if (document.querySelector('dialog[open], [aria-modal="true"], [role="alertdialog"]')) return;

      const buttons = stageRef.current?.querySelectorAll<HTMLButtonElement>(`button[aria-keyshortcuts="${key}"]`);
      if (buttons?.length !== 1 || buttons[0].disabled) return;
      event.preventDefault();
      buttons[0].click();
    };
    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, []);

  const soldCount = allPlayers.filter((p) => p.status === 'SOLD').length;

  if (summaryOpen) return <StageAuctionSummary players={allPlayers} teams={allTeams} tournamentName={tournamentName} currency={currency} busy={auctionBusy} onReverseSale={onReverseSale} onCorrectUnsold={onCorrectUnsold} onBack={() => setSummaryOpen(false)} />;

  const controls = rules && onPlaceBid ? <StageBidControls key={tournamentId} teams={allTeams} players={allPlayers} playerBonuses={playerBonuses} rules={rules} currentPlayer={currentPlayer} currentBid={currentBid} leadingTeam={leadingTeam} busy={auctionBusy} onBid={onPlaceBid} shortcuts={shortcuts} /> : null;

  const toolbar = <div className="stage-share flex flex-wrap items-center justify-end gap-2">
    <div>
      <button type="button" aria-pressed={projector} title="High contrast for projectors"
        className={`btn ${projector ? 'btn-primary' : 'btn-ghost'}`}
        onClick={() => {
          setProjector(!projector);
          try { localStorage.setItem('auction-stage-projector', projector ? 'off' : 'on'); }
          catch { /* Session only. */ }
        }}><Projector size={18} />Projector</button>
    </div>
    {onBackToDesk && <div><button type="button" onClick={onBackToDesk} className="btn btn-ghost">Back to desk</button></div>}
    <button onClick={() => setSummaryOpen(true)} className="btn btn-ghost"><ListChecks className="w-4 h-4" />{soldCount}/{allPlayers.length} sold</button>
    {controls && tournamentId && onSelectPlayer && <StagePlayerSearch key={`search-${tournamentId}`} tournamentId={tournamentId} players={allPlayers} currentPlayer={currentPlayer} currentBid={currentBid} busy={auctionBusy} currency={rules?.currency ?? currency} onSelectPlayer={onSelectPlayer} />}
    {rules && <StageTeamBalance teams={allTeams} players={allPlayers} rules={rules} currentPlayer={currentPlayer} playerBonuses={playerBonuses} />}
    {controls && onSaveStageShortcuts && <StageShortcutSettings key={`shortcuts-${tournamentId}`} teams={allTeams} shortcuts={shortcuts} onSave={onSaveStageShortcuts} />}
    {controls && (onUndoBid || onUnsold || onNextPlayer || onSold) && <div role="group" aria-label="Auction actions" className="flex flex-wrap items-center gap-1.5 [&>.btn]:px-2.5">
      {onUndoBid && <button type="button" aria-label="Undo" aria-keyshortcuts={shortcuts.undo || undefined} title={shortcuts.undo ? `Undo (${shortcuts.undo})` : undefined} disabled={auctionBusy || !currentPlayer || currentBid <= 0} onClick={onUndoBid} className="btn btn-ghost"><Undo2 className="w-4 h-4" /><span className="hidden sm:inline">Undo</span>{shortcuts.undo && <kbd aria-hidden="true" className="hidden rounded border border-current px-1 text-[10px] xl:inline">{shortcuts.undo}</kbd>}</button>}
      {onUnsold && <button type="button" aria-label="Unsold" aria-keyshortcuts={shortcuts.unsold || undefined} title={shortcuts.unsold ? `Unsold (${shortcuts.unsold})` : undefined} disabled={auctionBusy || !currentPlayer} onClick={async () => { if (!currentBid || await ask({ title: 'Mark unsold?', body: 'The current bids will be discarded.', confirmLabel: 'Mark unsold', danger: true })) onUnsold(); }} className="btn bg-red-500/15 border border-red-500/40 text-red-200"><Ban className="w-4 h-4" /><span className="hidden sm:inline">Unsold</span>{shortcuts.unsold && <kbd aria-hidden="true" className="hidden rounded border border-current px-1 text-[10px] xl:inline">{shortcuts.unsold}</kbd>}</button>}
      {onNextPlayer && <button type="button" aria-label="Next" aria-keyshortcuts={shortcuts.next || undefined} title={shortcuts.next ? `Next (${shortcuts.next})` : undefined} disabled={auctionBusy || currentBid > 0} onClick={onNextPlayer} className="btn btn-ghost"><SkipForward className="w-4 h-4" /><span className="hidden sm:inline">Next</span>{shortcuts.next && <kbd aria-hidden="true" className="hidden rounded border border-current px-1 text-[10px] xl:inline">{shortcuts.next}</kbd>}</button>}
      {onSold && <button type="button" aria-label="Sold" aria-keyshortcuts={shortcuts.sold || undefined} title={shortcuts.sold ? `Sold (${shortcuts.sold})` : undefined} disabled={auctionBusy || !currentPlayer || !leadingTeam || currentBid <= 0} onClick={onSold} className="btn bg-emerald-500 hover:bg-emerald-400 text-black font-extrabold disabled:bg-white/5 disabled:text-slate-500"><Gavel className="w-4 h-4" />Sold{shortcuts.sold && <kbd aria-hidden="true" className="hidden rounded border border-current px-1 text-[10px] xl:inline">{shortcuts.sold}</kbd>}</button>}
    </div>}
    {tournamentId && <button onClick={async () => { if (await copyText(publicLink('summary', tournamentId), 'Public live link copied')) { setCopied(true); window.setTimeout(() => setCopied(false), 1800); } }} className="btn btn-ghost">{copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}Public link</button>}
    <button onClick={() => { if (document.fullscreenElement) void document.exitFullscreen(); else void document.documentElement.requestFullscreen().catch(() => {}); }} className="btn btn-primary"><Maximize2 className="w-4 h-4" />Full screen</button>
  </div>;

  const result = isSold && lastSoldInfo
    ? <p role="status" className="shrink-0 rounded-xl border border-emerald-400/25 bg-emerald-500/15 px-4 py-2 font-bold text-emerald-400">
        {playerDisplayName(lastSoldInfo.player)} sold to {lastSoldInfo.team.name} for {price(lastSoldInfo.price)}
      </p>
    : unsoldPlayer && <p role="status" className="shrink-0 rounded-xl border border-red-400/25 bg-red-500/15 px-4 py-2 font-bold text-red-400">
        {playerDisplayName(unsoldPlayer)} went unsold
      </p>;

  if (!currentPlayer) {
    return <div ref={stageRef} className="auction-stage">
      {toolbar}
      {result}
      <div className="stage-main panel pitch-stripes min-h-[40vh] grid place-items-center p-8 text-center">
        <div>
          <p className="text-sm font-extrabold text-gold-400">{tournamentName}</p>
          <h1 className="mt-2 font-display text-[clamp(2rem,4vw,3.5rem)] font-black leading-tight text-white">{paused ? 'Auction paused' : <>Next lot<br />coming up</>}</h1>
        </div>
      </div>
      {controls}
    </div>;
  }

  const historyPlayer = allPlayers.find(player => player.id === currentPlayer.id) ?? currentPlayer;
  const historyHidden = isAuctionHistoryHidden(historyPlayer, tournamentId);
  return (
    <div ref={stageRef} className="auction-stage relative">
      {toolbar}
      {result}
      <div data-auction-theme={projector ? "chalk" : undefined} data-projector={projector || undefined} className="stage-main panel pitch-stripes overflow-hidden grid lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
        <div className="stage-grid min-h-0 p-3 sm:p-4 flex items-center justify-center border-b lg:border-b-0 lg:border-r border-white/10">
          {projector ? (
            <figure className="flex h-full w-full min-w-0 flex-col">
              <div className="min-h-0 flex-1 relative">
                <img className="absolute inset-0 h-full w-full object-contain contrast-[1.09] saturate-[1.08]"
                  src={currentPlayer.photoUrl || '/player-placeholder.svg'} alt={currentPlayer.name}
                  onError={event => { if (event.currentTarget.getAttribute('src') !== '/player-placeholder.svg') event.currentTarget.src = '/player-placeholder.svg'; }} />
              </div>
              <figcaption className="bg-[#071b36] px-3 py-2 text-center text-[#fff]">
                <p className="text-sm font-bold truncate">
                  {[currentPlayer.battingStyle, currentPlayer.bowlingStyle].filter(style => style && style !== 'N/A').join(' · ')}
                </p>
                <div className="grid grid-cols-4 divide-x divide-[#ffffff55] mt-1">
                  {Object.entries({ Matches: currentPlayer.stats.matches, Runs: currentPlayer.stats.runs,
                    Wickets: currentPlayer.stats.wickets, ...(currentPlayer.stats.strikeRate
                      ? { 'S.R.': currentPlayer.stats.strikeRate } : { Econ: currentPlayer.stats.economy || '–' }) })
                    .map(([label, value]) => <div key={label} className="leading-tight">
                      <span className="text-sm font-semibold">{label}</span>
                      <strong className="block text-xl leading-none">{value}</strong>
                    </div>)}
                </div>
              </figcaption>
            </figure>
          ) : <PlayerCard3D player={currentPlayer} isBigStage />}
        </div>
        <div className="flex flex-col min-w-0 min-h-0">
          <div className="flex items-center justify-between gap-3 px-5 py-3 border-b border-white/10">
            {projector && <div className="flex items-center gap-3 shrink-0">
              {currentPlayer.lotOrder > 0 && <span className="rounded-lg bg-[#ffdf30] px-4 py-1 text-[clamp(1.6rem,2.6vw,3.6rem)] font-black leading-tight text-black">#{currentPlayer.lotOrder}</span>}
              {currentPlayer.category === 'MARQUEE' && <span className="font-bold">★ Marquee</span>}
            </div>}
            <span className="inline-flex min-w-0 items-center gap-2 text-sm font-extrabold text-red-400"><span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />Live<span className="hidden sm:inline text-slate-400 normal-case font-semibold tracking-normal truncate">· {tournamentName}</span></span>
            {paused ? <span role="status" className="font-bold text-amber-300">Auction paused</span> : null}
          </div>

          <div className="relative flex-1 p-4 sm:p-6 flex flex-col justify-start min-h-0 overflow-y-auto [&>*]:shrink-0 transition-colors duration-300" style={leadingTeam && !projector ? { backgroundColor: `${leadingTeam.colorHex}26` } : undefined}>
            <div className="mb-4 border-b border-white/10 pb-4">
              <h1 className="font-display text-[clamp(2.25rem,4.2vw,5.5rem)] font-black leading-[1.05] text-white [overflow-wrap:anywhere]">
                {projector ? currentPlayer.name : playerDisplayName(currentPlayer)}
              </h1>
              <p className="mt-2 font-display text-[clamp(1.5rem,2.4vw,3rem)] font-extrabold leading-tight text-gold-400">
                {stageRoleLabels[currentPlayer.role]}
              </p>
            </div>
            <p className="text-sm font-extrabold text-slate-300">{currentBid > 0 ? 'Highest bid' : 'Base price'}</p>
            <p className="score leading-tight text-white text-[clamp(2.75rem,5.5vw,5.5rem)] truncate">{price(currentBid > 0 ? currentBid : currentPlayer.basePrice)}</p>
            {leadingTeam
              ? <div className="mt-4 flex items-center gap-4 min-w-0">
                <span className="w-16 h-16 shrink-0 rounded-xl bg-obsidian-950/70 p-1.5 grid place-items-center overflow-hidden"><TeamLogo logo={leadingTeam.logo} name={leadingTeam.name} className="w-full h-full text-4xl" /></span>
                <div className="min-w-0">
                  <p className="font-display text-4xl sm:text-5xl font-extrabold leading-tight text-white truncate">{leadingTeam.name}</p>
                  <p className="mt-1 text-sm font-semibold text-slate-300">Purse left {price(leadingTeam.remainingPurse)}</p>
                </div>
              </div>
              : <p className="mt-4 font-display text-3xl font-extrabold text-slate-400">Waiting for first bid</p>}
            <div className="mt-3"><PlayerAuctionHistory tournamentId={tournamentId} playerId={currentPlayer.id} hidden={historyHidden}
              visibilityControl={onSetHistoryHidden && <PlayerHistoryToggle key={currentPlayer.id} hidden={historyHidden}
                playerName={currentPlayer.name} onChange={hidden => onSetHistoryHidden(currentPlayer.id, hidden)} />} /></div>
          </div>

          {bidsHistory.length > 0 && <ol aria-label="Recent bids" className="flex gap-2 overflow-x-auto cap-scroll-hide border-t border-white/10 px-5 py-3">
            {bidsHistory.slice(0, 6).map((bid, index) => <li key={bid.id} className={`shrink-0 rounded-lg px-3 py-1.5 text-sm font-bold ${index === 0 ? 'bg-white text-black' : 'bg-white/5 text-slate-300'}`}>{bid.teamName} · {price(bid.amount)}</li>)}
          </ol>}
        </div>
      </div>
      {controls}

    </div>
  );
};
