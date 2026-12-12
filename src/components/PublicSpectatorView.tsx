import { matchesPlayerNumber, playerDisplayName } from '../../shared/playerNumber.js';
import { Tile } from '../ui/kit';
import { formatAuctionPrice } from '../utils/currency';
import React, { useState, useEffect, useRef } from 'react';
import {
  Trophy,
  Users,
  TrendingUp,
  Activity,
  Share2,
  Check,
  Shield,
  Layers,
  Sparkles,
  Award,
  ExternalLink,
  Flame,
  Clock,
} from 'lucide-react';
import { Tournament, Team, Player, BidRecord } from '../types';
import confetti from 'canvas-confetti';
import { TeamLogo } from './TeamLogo';
import { getBidBudget } from '../../shared/auctionBudget.js';

interface PublicSpectatorViewProps {
  tournament: Tournament;
  sale?: { player: Player; team: Team; price: number } | null;
  teams: Team[];
  players: Player[];
  registrationPlayers?: Player[];
  registrationStats?: { total: number; pending: number; approved: number; rejected: number };
  currentPlayer?: Player | null;
  currentBid?: number;
  leadingTeam?: Team | null;
  bidsHistory?: BidRecord[];
  onExitSpectatorMode?: () => void;
}

export const PublicSpectatorView: React.FC<PublicSpectatorViewProps> = ({
  tournament,
  sale,
  teams,
  players,
  currentPlayer,
  registrationStats,
  registrationPlayers,
  currentBid = 0,
  leadingTeam,
  bidsHistory = [],
  onExitSpectatorMode,
}) => {
  const [selectedTeamTab, setSelectedTeamTab] = useState<string>(teams[0]?.id || '');
  const [detailFilter, setDetailFilter] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const detailRef = useRef<HTMLElement>(null);
  const openDetails = (filter: string) => { setDetailFilter(filter); setSearch(''); };
  useEffect(() => { if (detailFilter) detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, [detailFilter]);
  const [shareError, setShareError] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  useEffect(() => {
    if (!sale) return;
    const colors = [sale.team.colorHex || '#22c55e', '#facc15', '#ffffff'];
    confetti({ particleCount: 50, angle: 65, spread: 65, origin: { x: 0.12, y: 0.65 }, colors, disableForReducedMotion: true });
    confetti({ particleCount: 50, angle: 115, spread: 65, origin: { x: 0.88, y: 0.65 }, colors, disableForReducedMotion: true });
  }, [sale]);

  // Sync selectedTeamTab if teams change
  useEffect(() => {
    if (!teams.some(t => t.id === selectedTeamTab) && teams.length > 0) {
      setSelectedTeamTab(teams[0].id);
    }
  }, [teams, selectedTeamTab]);

  const soldPlayers = players.filter((p) => p.status === 'SOLD');
  const unsoldPlayers = players.filter((p) => p.status === 'UNSOLD');
  const availablePlayers = players.filter((p) => (!p.approvalStatus || p.approvalStatus === 'APPROVED') && (p.status === 'AVAILABLE' || p.status === 'IN_AUCTION'));
  const registrations = registrationStats || { total: players.length, pending: players.filter(p => p.approvalStatus === 'PENDING').length, approved: players.filter(p => !p.approvalStatus || p.approvalStatus === 'APPROVED').length, rejected: players.filter(p => p.approvalStatus === 'REJECTED').length };

  const detailPlayers = (registrationPlayers || players).filter(p => {
    if (detailFilter === 'Pending Approval') return p.approvalStatus === 'PENDING';
    if (detailFilter === 'Approved Players') return !p.approvalStatus || p.approvalStatus === 'APPROVED';
    if (detailFilter === 'Rejected Registrations') return p.approvalStatus === 'REJECTED';
    if (detailFilter === 'Total Sold' || detailFilter === 'Total Purse Spent') return p.status === 'SOLD';
    if (detailFilter === 'Unsold') return p.status === 'UNSOLD';
    if (detailFilter === 'Pending Auction') return (!p.approvalStatus || p.approvalStatus === 'APPROVED') && (p.status === 'AVAILABLE' || p.status === 'IN_AUCTION');
    return true;
  }).filter(p => p.name.toLowerCase().includes(search.trim().toLowerCase()) || matchesPlayerNumber(p, search));

  // Calculate Top Buys
  const topBuys = [...soldPlayers]
    .sort((a, b) => (b.soldPrice || 0) - (a.soldPrice || 0))
    .slice(0, 5);

  const formatPrice = (val?: number) => formatAuctionPrice(val || 0, tournament.rules?.currency);

  const handleShare = async () => {
    const url = new URL(window.location.pathname, window.location.origin);
    url.searchParams.set('mode', 'summary');
    url.searchParams.set('tournamentId', tournament.id);
    try {
      await navigator.clipboard.writeText(url.toString());
      setCopiedLink(true); setShareError(false);
      setTimeout(() => setCopiedLink(false), 2500);
    } catch { setShareError(true); }
  };

  const activeSquad = soldPlayers.filter((p) => p.soldToTeamId === selectedTeamTab);
  const activeTeam = teams.find((t) => t.id === selectedTeamTab);

  return (
    <div className="min-h-screen bg-slate-950 text-white font-sans selection:bg-gold-500 selection:text-slate-950">
      {sale && <div key={sale.player.id} className="pointer-events-none fixed inset-0 z-50 grid place-items-center bg-slate-950/75 p-4" role="status" aria-atomic="true">
        <div className="cap-rise w-full max-w-lg rounded-3xl border border-emerald-400/50 bg-slate-950 p-6 text-center shadow-2xl shadow-emerald-500/20 sm:p-8">
          <div className="cap-stamp inline-block rounded-xl border-4 border-emerald-400 px-5 py-1 font-display text-5xl font-black text-emerald-400 sm:text-7xl">SOLD</div>
          <img src={sale.player.photoUrl || '/player-placeholder.svg'} alt="" className="mx-auto mt-6 h-24 w-24 rounded-2xl bg-slate-900 object-cover sm:h-32 sm:w-32" />
          <p className="mt-3 break-words font-display text-2xl font-black text-white sm:text-4xl">{playerDisplayName(sale.player)}</p>
          <div className="mt-3 flex items-center justify-center gap-2 text-lg font-bold">
            <TeamLogo logo={sale.team.logo} className="h-8 w-8 text-2xl" />
            <span>{sale.team.name}</span>
          </div>
          <p className="score mt-2 break-words text-4xl font-black text-gold-400 sm:text-5xl">{formatPrice(sale.price)}</p>
        </div>
      </div>}

      {/* Top Floating Spectator Header */}
      <header className="sticky top-0 z-40 bg-slate-900/80 backdrop-blur-md border-b border-slate-800 px-4 py-3">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-slate-800 border border-slate-700 p-1 flex items-center justify-center shrink-0">
              <TeamLogo logo={tournament.logoUrl || '🏆'} name={tournament.name} className="w-full h-full text-lg" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-sm sm:text-base font-extrabold text-white truncate max-w-[200px] sm:max-w-none">
                  {tournament.name}
                </h1>
                <span className="px-2 py-0.5 caption text-[11px] font-black bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 rounded-full flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  LIVE SPECTATOR
                </span>
              </div>
              <p className="caption text-[11px] text-slate-400">
                {tournament.season} • {tournament.city || 'Mega Auction'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleShare}
              className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer"
            >
              {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Share2 className="w-3.5 h-3.5 text-gold-400" />}
              <span>{copiedLink ? 'Copied' : shareError ? 'Copy failed — try again' : 'Share'}</span>
            </button>

            {onExitSpectatorMode && (
              <button
                onClick={onExitSpectatorMode}
                className="px-3 py-1.5 bg-amber-500/10 hover:bg-amber-500/20 text-gold-400 border border-amber-500/30 rounded-xl text-xs font-bold transition"
              >
                Organizer Desk &rarr;
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Container */}
      <main className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-6 space-y-4 sm:space-y-6">
        {/* CURRENT IN-AUCTION SPOTLIGHT (IF ANY PLAYER IS CURRENTLY BEING BID ON) */}
        {currentPlayer && (
          <div className="p-4 sm:p-6 panel pitch-stripes rounded-3xl shadow-2xl relative overflow-hidden animate-fadeIn">
            <div className="flex flex-col md:flex-row items-center justify-between gap-6">
              <div className="flex items-center gap-3 sm:gap-5 w-full min-w-0">
                <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-2xl bg-slate-800  overflow-hidden shrink-0 shadow-lg">
                  <img
                    src={currentPlayer.photoUrl || "/player-placeholder.svg"}
                    alt={currentPlayer.name}
                    className="w-full h-full object-cover"
                  />
                </div>
                <div>
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full caption text-[11px] font-black bg-gold-500 text-slate-950 mb-1.5">
                    <Flame className="w-3 h-3" />
                    On the block
                  </div>
                  <h2 className="font-display text-4xl font-extrabold leading-tight text-white break-words">{playerDisplayName(currentPlayer)}</h2>
                  <p className="text-xs text-slate-300 mt-0.5 capitalize">
                    {currentPlayer.role.replace(/_/g, ' ').toLowerCase()}{currentPlayer.city ? ` · ${currentPlayer.city}` : ''}
                  </p>
                  <div className="mt-2 text-xs font-mono text-slate-400">
                    Base: <span className="text-slate-200">{formatPrice(currentPlayer.basePrice)}</span>
                  </div>
                </div>
              </div>

              {/* Current Bid Display */}
              <div className="w-full md:w-auto text-center md:text-right bg-slate-950/80 p-4 sm:p-5 rounded-2xl border border-slate-800 shrink-0 min-w-[200px]">
                <span className="caption text-[11px] font-bold text-slate-400 block">
                  Highest bid
                </span>
                <div aria-live="polite" aria-atomic="true" className="score text-6xl text-gold-400 break-words my-1">
                  {currentBid > 0 ? formatPrice(currentBid) : formatPrice(currentPlayer.basePrice)}
                </div>
                {leadingTeam ? (
                  <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-slate-900 border border-slate-700 text-xs font-bold text-white">
                    <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: leadingTeam.colorHex }} />
                    <span>Leading: {leadingTeam.name}</span>
                  </div>
                ) : (
                  <span className="text-xs text-slate-500 italic">Waiting for first bid</span>
                )}
              </div>
            </div>
          </div>
        )}

        {!currentPlayer && <div className="p-6 rounded-2xl border border-slate-800 bg-slate-900 text-center"><h2 className="text-xl font-bold">Waiting for the next player</h2><p className="text-sm text-slate-400 mt-2">This page updates automatically as the auction progresses.</p></div>}
        {currentPlayer && bidsHistory.length > 0 && <section className="rounded-2xl border border-slate-800 bg-slate-900 p-4">
          <h3 className="text-xs font-bold text-slate-400 mb-3">Recent live bids</h3>
          <div className="space-y-2">{bidsHistory.filter(b => b.playerId === currentPlayer.id).slice(0, 5).map((bid, index) => <div key={bid.id} className={`flex items-center justify-between gap-3 p-3 rounded-xl ${index === 0 ? 'bg-amber-500/10 text-gold-300' : 'bg-slate-950 text-slate-300'}`}><span className="text-sm font-bold min-w-0 break-words">{bid.teamName}</span><span className="text-sm font-black shrink-0">{formatPrice(bid.amount)}</span></div>)}</div>
        </section>}

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
          <Tile label="Players" value={registrations.total} onClick={() => openDetails('Total Registrations')} active={detailFilter === 'Total Registrations'} />
          <Tile label="Sold" value={soldPlayers.length} tone="lime" onClick={() => openDetails('Total Sold')} active={detailFilter === 'Total Sold'} />
          <Tile label="Waiting" value={availablePlayers.length} onClick={() => openDetails('Pending Auction')} active={detailFilter === 'Pending Auction'} />
          <Tile label="Unsold" value={unsoldPlayers.length} tone={unsoldPlayers.length ? 'red' : 'default'} onClick={() => openDetails('Unsold')} active={detailFilter === 'Unsold'} />
          <div className="col-span-2 sm:col-span-1"><Tile label="Spent" value={formatPrice(soldPlayers.reduce((acc, p) => acc + (p.soldPrice || 0) - (p.saleBonus || 0), 0))} onClick={() => openDetails('Total Purse Spent')} active={detailFilter === 'Total Purse Spent'} /></div>
        </div>

        <details className="tile p-4">
          <summary className="cursor-pointer font-bold">Tournament batting scoreboard</summary>
          {players.some(p => p.battingScore) ? <div className="overflow-x-auto"><table className="mt-3 w-full text-right text-sm">
            <thead><tr><th className="text-left">Player</th><th>Matches</th><th>Runs</th><th>Avg</th><th>SR</th></tr></thead>
            <tbody>{players.filter(p => p.battingScore).sort((a,b) => b.battingScore!.runs - a.battingScore!.runs).map(p =>
              <tr key={p.id} className="border-t border-white/10"><th className="py-2 text-left">{playerDisplayName(p)}</th><td>{p.battingScore!.matches}</td><td>{p.battingScore!.runs}</td><td>{p.battingScore!.average ?? '—'}</td><td>{p.battingScore!.strikeRate ?? '—'}</td></tr>
            )}</tbody>
          </table></div> : <p className="mt-2 text-sm text-slate-400">No tournament scores yet.</p>}
        </details>

        {detailFilter && (
          <section ref={detailRef} className="scroll-mt-24 p-4 sm:p-6 bg-slate-900/60 border border-slate-800 rounded-3xl">
            <div className="flex justify-between items-center gap-3 mb-4">
              <h2 className="font-bold text-white">{detailFilter} · {detailPlayers.length} Players</h2>
              <button onClick={() => setDetailFilter(null)} className="text-sm text-slate-300 p-2">Close ✕</button>
            </div>
            <input aria-label="Search players" placeholder="Name or player #" value={search} onChange={e => setSearch(e.target.value)} className="w-full bg-slate-950 border border-slate-700 rounded-xl p-3 mb-4 text-white" />
            {detailPlayers.length === 0 ? <p role="status" className="text-slate-400 py-6 text-center">No players found in this category.</p> : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {detailPlayers.map((player, index) => (
                  <div key={player.id} className="flex gap-3 p-3 bg-slate-950 rounded-xl border border-slate-800">
                    <img loading={index < 5 ? 'eager' : 'lazy'} fetchPriority={index < 5 ? 'high' : 'low'} decoding="async" src={player.photoUrl || '/player-placeholder.svg'} alt={player.name} className="w-16 h-20 rounded-lg object-cover shrink-0" />
                    <div className="min-w-0 text-sm">
                      <h3 className="font-bold text-white break-words">{playerDisplayName(player)}</h3>
                      <p className="text-xs text-slate-400 capitalize">{player.role.replace(/_/g, ' ').toLowerCase()}</p>
                      <p className="text-xs text-cyan-300 mt-1">{player.approvalStatus && player.approvalStatus !== 'APPROVED' ? player.approvalStatus : player.status}</p>
                      <p className="text-gold-300 mt-1">{player.status === 'SOLD' ? `Sold: ${formatPrice(player.soldPrice)}` : `Base: ${formatPrice(player.basePrice)}`}</p>
                      {player.status === 'SOLD' && <p className="text-xs text-slate-300">{teams.find(t => t.id === player.soldToTeamId)?.name}</p>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* TEAMS LEADERBOARD & SQUADS VIEWER */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Left Column: Team Purses Leaderboard */}
          <div className="p-5 bg-slate-900/60 border border-slate-800 rounded-3xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-white text-sm flex items-center gap-2">
                <Shield className="w-4 h-4 text-gold-400" />
                Franchise Purse Leaderboard
              </h3>
              <span className="caption text-[11px] text-slate-400">{teams.length} Teams</span>
            </div>

            <div className="space-y-2">
              {teams.map((team) => {
                const teamSold = soldPlayers.filter((p) => p.soldToTeamId === team.id);
                const spent = teamSold.reduce((acc, p) => acc + (p.soldPrice || 0) - (p.saleBonus || 0), 0);
                const remaining = team.remainingPurse ?? (team.totalPurse - spent);
                const pct = Math.max(0, Math.min(100, (remaining / (team.totalPurse || 1)) * 100));

                const maxPlayers = tournament.rules?.maxPlayersPerTeam || 15;
                const minPlayers = tournament.rules?.minPlayersPerTeam || 0;
                const budget = tournament.rules ? getBidBudget({ ...team, remainingPurse: remaining }, players, tournament.rules) : null;
                const isSelected = selectedTeamTab === team.id;

                return (
                  <button
                    key={team.id}
                    onClick={() => setSelectedTeamTab(team.id)}
                    className={`w-full p-3 rounded-2xl text-left transition border ${
                      isSelected
                        ? 'bg-slate-800/90 border-amber-500/50 shadow-md'
                        : 'bg-slate-950/70 border-slate-800 hover:bg-slate-900'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1.5">
                      <div className="flex items-center gap-2 truncate">
                        <div className="w-6 h-6 rounded-lg bg-slate-900 p-0.5 shrink-0 border border-slate-700 flex items-center justify-center">
                          <TeamLogo logo={team.logo} name={team.name} className="w-full h-full text-xs" />
                        </div>
                        <span className="font-bold text-white text-xs truncate">{team.name}</span>
                      </div>
                      <span className="text-xs font-mono font-bold text-gold-400 shrink-0">
                        {formatPrice(remaining)}
                      </span>
                    </div>

                    {/* Purse Progress Bar */}
                    <div className="w-full bg-slate-900 h-1.5 rounded-full overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-500"
                        style={{
                          width: `${pct}%`,
                          backgroundColor: team.colorHex || '#F59E0B',
                        }}
                      />
                    </div>

                    <div className="flex justify-between items-center caption text-[11px] text-slate-400 mt-1.5">
                      <span>{teamSold.length} / {maxPlayers} Players Bought</span>
                      <span>{Math.round(pct)}% Purse Left</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 caption text-[11px] text-slate-300 mt-3 border-t border-slate-700 pt-3">
                      <span>Slots left: <strong>{Math.max(0, maxPlayers - teamSold.length)}</strong></span>
                      <span>Minimum needed: <strong>{Math.max(0, minPlayers - teamSold.length)}</strong></span>
                      <span>Spent: <strong>{formatPrice(spent)}</strong></span>
                      <span>Reserve for next bid: <strong>{formatPrice(budget?.reserve)}</strong></span>
                      <span className="col-span-2 text-gold-300 font-bold">{budget?.squadComplete ? 'Squad Complete — No More Bids' : `Maximum next bid: ${formatPrice(budget?.maxBid ?? remaining)}`}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right 2 Columns: Selected Team Squad & Top Buys */}
          <div className="lg:col-span-2 space-y-6">
            {/* Top 5 Most Expensive Players */}
            {topBuys.length > 0 && (
              <div className="p-5 bg-slate-900/60 border border-slate-800 rounded-3xl">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="font-bold text-white text-sm flex items-center gap-2">
                    <Trophy className="w-4 h-4 text-gold-400" />
                    Top Buys Leaderboard
                  </h3>
                  <span className="caption text-[11px] text-gold-400 font-bold">Highest Bids</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
                  {topBuys.slice(0, 3).map((p, idx) => {
                    const buyerTeam = teams.find((t) => t.id === p.soldToTeamId);
                    return (
                      <div
                        key={p.id}
                        className="p-3 bg-slate-950 border border-slate-800 rounded-2xl flex items-center gap-3 relative overflow-hidden"
                      >
                        <div className="w-11 h-11 rounded-xl bg-slate-800 border border-slate-700 overflow-hidden shrink-0">
                          <img loading="lazy" decoding="async" src={p.photoUrl || "/player-placeholder.svg"} alt={p.name} className="w-full h-full object-cover" />
                        </div>
                        <div className="truncate flex-1">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-white truncate">{playerDisplayName(p)}</span>
                            <span className="caption text-[11px] font-black text-gold-400 font-mono">#{idx + 1}</span>
                          </div>
                          <p className="caption text-[11px] font-mono text-emerald-400 font-bold">{formatPrice(p.soldPrice)}</p>
                          <p className="caption text-[11px] text-slate-400 truncate">{buyerTeam?.name || 'Franchise'}</p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Selected Team Squad List */}
            <div className="p-5 bg-slate-900/60 border border-slate-800 rounded-3xl space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-slate-800">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-xl bg-slate-900 border border-slate-700 p-1 flex items-center justify-center">
                    <TeamLogo logo={activeTeam?.logo || '🛡️'} name={activeTeam?.name || ''} className="w-full h-full text-sm" />
                  </div>
                  <div>
                    <h3 className="font-bold text-white text-sm">
                      {activeTeam?.name || 'Selected Team'} Squad
                    </h3>
                    <p className="caption text-[11px] text-slate-400">
                      Owner: {activeTeam?.ownerName || 'Franchise Owner'}
                    </p>
                  </div>
                </div>

                <span className="px-3 py-1 bg-amber-500/10 text-gold-400 border border-amber-500/30 rounded-xl text-xs font-black">
                  {activeSquad.length} Players
                </span>
              </div>

              {activeSquad.length === 0 ? (
                <div className="py-12 text-center text-slate-500 text-xs">
                  This franchise hasn't purchased any players yet.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {activeSquad.map((player) => (
                    <div
                      key={player.id}
                      className="p-3 bg-slate-950 border border-slate-800/80 rounded-2xl flex items-center justify-between gap-3 hover:border-slate-700 transition"
                    >
                      <div className="flex items-center gap-3 truncate">
                        <div className="w-10 h-10 rounded-xl bg-slate-800 border border-slate-700 overflow-hidden shrink-0">
                          <img loading="lazy" decoding="async" src={player.photoUrl || "/player-placeholder.svg"} alt={player.name} className="w-full h-full object-cover" />
                        </div>
                        <div className="truncate">
                          <h4 className="text-xs font-bold text-white truncate">{playerDisplayName(player)}</h4>
                          <span className="caption text-[11px] text-slate-400 font-semibold">{player.role}</span>
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <span className="text-xs font-mono font-bold text-emerald-400">
                          {formatPrice(player.soldPrice)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </main>

      {/* Spectator Footer */}
      <footer className="p-4 border-t border-slate-800/80 text-center text-xs text-slate-500">
        Auction Pro
      </footer>
    </div>
  );
};
