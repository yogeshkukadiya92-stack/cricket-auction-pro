import { matchesPlayerNumber, playerDisplayName } from '../../shared/playerNumber.js';
import { FeedbackHost, notify } from '../ui/kit';
import { TeamLogo } from './TeamLogo';
import { createJsonPoller } from '../../shared/requestJson.js';
import React, { useEffect, useState, useMemo, useRef } from 'react';
import {
  Trophy,
  Users,
  Search,
  Share2,
  Copy,
  Check,
  MapPin,
  Phone,
  Calendar,
  Sparkles,
  ArrowRight,
  Shield,
  Filter,
  X,
  Radio,
  CheckCircle2,
  Clock,
  ExternalLink,
  ChevronRight,
  Zap,
} from 'lucide-react';
import { Tournament, Player, PlayerRole } from '../types';


interface PublicPlayerInfo {
  lotOrder?: number | null;
  id: string;
  name: string;
  mobile?: string;
  photoUrl: string;
  role: string;
  battingStyle?: string;
  bowlingStyle?: string;
  city?: string;
  village?: string;
  basePrice?: number;
  stats?: {
    matches: number;
    runs: number;
    wickets: number;
    strikeRate: number;
    highestScore?: number;
    bestBowling?: string;
  };
  approvalStatus?: 'APPROVED' | 'PENDING' | 'REJECTED';
  status?: string;
  registeredAt?: string;
}

interface PublicTournamentInfo {
  id: string;
  name: string;
  season?: string;
  year?: number;
  logoUrl?: string;
  sponsor?: string;
  ground?: string;
  city?: string;
  registrationFee?: number;
  registrationOpen?: boolean;
  defaultBasePrice?: number;
}

interface RegistrationSummaryViewProps {
  fallbackTournaments?: Tournament[];
  fallbackPlayers?: Player[];
  initialRequest?: ReturnType<ReturnType<typeof createJsonPoller>>;
}

const emptyTournaments: Tournament[] = [];
const emptyPlayers: Player[] = [];

export function RegistrationSummaryPage({ initialRequest }: Pick<RegistrationSummaryViewProps, 'initialRequest'>) {
  return <><FeedbackHost /><RegistrationSummaryView initialRequest={initialRequest} /></>;
}

export const RegistrationSummaryView: React.FC<RegistrationSummaryViewProps> = ({
  fallbackTournaments = emptyTournaments,
  fallbackPlayers = emptyPlayers,
  initialRequest,
}) => {
  const startupRequest = useRef(initialRequest);
  const [tournament, setTournament] = useState<PublicTournamentInfo | null>(null);
  const [players, setPlayers] = useState<PublicPlayerInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [directoryStats, setDirectoryStats] = useState<{ total: number; batsmen: number; bowlers: number; allRounders: number; keepers: number } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  useEffect(() => {
    const nextQuery = search.trim();
    if (nextQuery === query) return;
    const timer = setTimeout(() => {
      setQuery(nextQuery);
    }, 250);
    return () => clearTimeout(timer);
  }, [search, query]);
  const [selectedRole, setSelectedRole] = useState<string>('ALL');
  const [selectedPlayer, setSelectedPlayer] = useState<PublicPlayerInfo | null>(null);
  useEffect(() => {
    if (!selectedPlayer) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') setSelectedPlayer(null); };
    document.addEventListener('keydown', closeOnEscape);
    return () => { document.body.style.overflow = previous; document.removeEventListener('keydown', closeOnEscape); };
  }, [selectedPlayer]);
  const [copied, setCopied] = useState(false);

  // Extract tournament ID from URL
  const tournamentId = useMemo(() => {
    if (typeof window === 'undefined') return '';
    return new URLSearchParams(window.location.search).get('tournamentId') || '';
  }, []);

  const [retryKey, setRetryKey] = useState(0);

  useEffect(() => {
    if (!tournamentId) {
      const fallback = fallbackTournaments[0];
      if (fallback) {
        setTournament(fallback);
        setPlayers(fallbackPlayers.filter(p => p.tournamentId === fallback.id));
      } else setError('Tournament ID is required in link.');
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    const options = { cache: 'no-store' as const, signal: controller.signal };
    const path = `/api/public/tournaments/${encodeURIComponent(tournamentId)}/players-directory`;
    const filters = { q: query, role: selectedRole === 'ALL' ? '' : selectedRole };
    type DirectoryPage = {
      success: boolean;
      tournament: PublicTournamentInfo;
      players: PublicPlayerInfo[];
      hasMore?: boolean;
      stats?: NonNullable<typeof directoryStats>;
    };
    const pages = new Map<number, { poll: ReturnType<typeof createJsonPoller>; data?: DirectoryPage }>();
    let inFlight = false;
    let initialized = false;
    const validate = (data: DirectoryPage | null): DirectoryPage => {
      if (!data?.success || !data.tournament || !Array.isArray(data.players)) throw new Error('Invalid directory response. Please retry.');
      return data;
    };
    const showPlayers = (data: DirectoryPage, players: PublicPlayerInfo[]) => {
      if (controller.signal.aborted) return;
      setTournament(data.tournament);
      setPlayers(players);
      setLoading(false);
      if (data.stats) setDirectoryStats(data.stats);
    };
    const refresh = async (initial = false) => {
      if (inFlight || controller.signal.aborted) return;
      inFlight = true;
      if (initial) setLoadingMore(true);
      try {
        if (initial) {
          const prefetched = !query && selectedRole === 'ALL' && retryKey === 0 ? startupRequest.current : undefined;
          try {
            const preview = validate(await (prefetched ?? createJsonPoller()(`${path}?${new URLSearchParams({ ...filters, preview: '1' })}`, options)));
            // Leave the empty state to the full response so it never flashes during loading.
            if (preview.players.length) showPlayers(preview, preview.players.slice(0, 5));
          } catch { /* A failed preview should not prevent the full request. */ }
          if (controller.signal.aborted) return;
          startupRequest.current = undefined;
        }

        const roster = new Map<string, PublicPlayerInfo>();
        let firstPage: DirectoryPage | undefined;
        for (let page = 0; page <= 10000 && !controller.signal.aborted; page++) {
          const entry = pages.get(page) ?? { poll: createJsonPoller() };
          const response = await entry.poll(`${path}?${new URLSearchParams({ ...filters, page: String(page), rowsOnly: page > 0 ? '1' : '0' })}`, options);
          if (response) entry.data = validate(response);
          const data = entry.data;
          if (!data) throw new Error('Could not load players. Please retry.');
          pages.set(page, entry);
          if (page === 0) firstPage = data;
          for (const player of data.players) roster.set(player.id, player);
          if (firstPage && (!initialized || !data.hasMore)) showPlayers(firstPage, [...roster.values()]);
          if (!data.hasMore) break;
        }
        initialized = true;
        if (!controller.signal.aborted) setError('');
      } catch (err) {
        if (!controller.signal.aborted) setError((err as Error).message || 'Could not load players. Please retry.');
      } finally {
        inFlight = false;
        if (!controller.signal.aborted) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    };
    setLoading(true);
    setError('');
    void refresh(true);
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, 12000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [tournamentId, fallbackTournaments, fallbackPlayers, retryKey, query, selectedRole]);

  // Filtered players
  const filteredPlayers = useMemo(() => {
    return players.filter((p) => {
      const matchSearch =
        search.trim() === '' ||
        matchesPlayerNumber(p, search) ||
        p.name.toLowerCase().includes(search.trim().toLowerCase()) ||
        (p.city && p.city.toLowerCase().includes(search.toLowerCase())) ||
        (p.role && p.role.toLowerCase().includes(search.toLowerCase()));

      const matchRole =
        selectedRole === 'ALL' ||
        p.role.toUpperCase() === selectedRole.toUpperCase();

      return matchSearch && matchRole;
    });
  }, [players, search, selectedRole]);

  // Statistics counters
  const statsCounts = useMemo(() => {
    if (tournamentId) return directoryStats ?? { total: '…', batsmen: '…', bowlers: '…', allRounders: '…', keepers: '…' };
    const total = players.length;
    const batsmen = players.filter((p) => p.role === 'BATSMAN').length;
    const bowlers = players.filter((p) => p.role === 'BOWLER').length;
    const allRounders = players.filter((p) => p.role === 'ALL_ROUNDER').length;
    const keepers = players.filter((p) => p.role === 'WICKET_KEEPER').length;
    const approved = players.filter((p) => p.approvalStatus === 'APPROVED').length;
    const pending = players.filter((p) => p.approvalStatus === 'PENDING').length;
    return { total, batsmen, bowlers, allRounders, keepers, approved, pending };
  }, [players, directoryStats, tournamentId]);

  const copyShareLink = async () => {
    try {
      const url = new URL(window.location.pathname, window.location.origin);
      url.searchParams.set('mode', 'registrations');
      if (tournament?.id) url.searchParams.set('tournamentId', tournament.id);
      await navigator.clipboard.writeText(url.toString());
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    } catch {
      notify('Could not copy the link.', 'warn');
    }
  };

  const getWhatsAppShareUrl = () => {
    const title = tournament?.name || 'Cricket Tournament';
    const count = typeof statsCounts.total === 'number' ? `🔥 Total Registrations: *${statsCounts.total} Players*\n` : '';
    const url = typeof window !== 'undefined' ? window.location.href : '';
    const text = `🏏 *${title} - Registered Players Directory*\n\n${count}Check the complete player list, photos & stats without login here:\n👉 ${url}`;
    return `https://api.whatsapp.com/send?text=${encodeURIComponent(text)}`;
  };

  const getRoleBadge = (role: string) => {
    switch (role?.toUpperCase()) {
      case 'BATSMAN':
        return { label: 'Batsman', bg: 'bg-amber-500/15 text-amber-300 border-amber-500/30' };
      case 'BOWLER':
        return { label: 'Bowler', bg: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30' };
      case 'ALL_ROUNDER':
        return { label: 'All-Rounder', bg: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' };
      case 'WICKET_KEEPER':
        return { label: 'Wicket Keeper', bg: 'bg-purple-500/15 text-purple-300 border-purple-500/30' };
      default:
        return { label: role || 'Player', bg: 'bg-slate-800 text-slate-300 border-slate-700' };
    }
  };

  return (
    <main className="relative min-h-screen bg-obsidian-950 text-white pb-20 selection:bg-gold-500/30 selection:text-gold-200">
      {/* Dynamic ambient background glow */}
      <div aria-hidden className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -top-40 left-1/2 -translate-x-1/2 w-[45rem] h-[45rem] rounded-full bg-gold-500/10 blur-[130px]" />
        <div className="absolute top-1/3 -left-32 w-[30rem] h-[30rem] rounded-full bg-electric-blue/10 blur-[120px]" />
        <div className="absolute bottom-10 -right-32 w-[28rem] h-[28rem] rounded-full bg-electric-purple/10 blur-[120px]" />
      </div>

      <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 sm:pt-10 space-y-6 sm:space-y-8">
        {/* Top Header Card */}
        <header className="relative overflow-hidden rounded-3xl bg-gradient-to-b from-white/[0.08] to-white/[0.02] border border-white/10 p-5 sm:p-8  shadow-2xl">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="flex items-center gap-4 sm:gap-6">
              {tournament?.logoUrl ? (
                <TeamLogo
                  logo={tournament.logoUrl}
                  name={tournament.name}
                  className="w-20 h-20 sm:w-24 sm:h-24 text-4xl rounded-2xl border-2 border-gold-500/40 shadow-glow-gold bg-slate-900 shrink-0"
                  imgClassName="w-full h-full object-cover"
                />
              ) : (
                <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-2xl bg-gold-500 flex items-center justify-center text-3xl sm:text-4xl shadow-glow-gold shrink-0 text-slate-950 font-black">
                  🏏
                </div>
              )}

              <div>
                <div className="flex flex-wrap items-center gap-2 mb-2">
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full caption text-[11px] font-bold bg-emerald-500/15 border border-emerald-500/40 text-emerald-300">
                    <Radio className="w-3 h-3 text-emerald-400 animate-pulse" />
                    Player list
                  </span>
                  {tournament?.season && (
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-white/10 text-slate-300 border border-white/10">
                      {tournament.season} {tournament.year || ''}
                    </span>
                  )}
                </div>

                <h1 className="text-2xl sm:text-4xl font-display font-black tracking-tight text-white break-words">
                  {tournament?.name || 'Tournament Registrations'}
                </h1>

                <div className="flex flex-wrap items-center gap-4 text-xs text-slate-400 mt-2">
                  {tournament?.ground && (
                    <span className="inline-flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-gold-400" />
                      {tournament.ground} {tournament.city ? `, ${tournament.city}` : ''}
                    </span>
                  )}
                  {tournament?.sponsor && (
                    <span className="inline-flex items-center gap-1.5">
                      <Trophy className="w-3.5 h-3.5 text-amber-400" />
                      Sponsored by {tournament.sponsor}
                    </span>
                  )}
                  {tournament?.registrationFee ? (
                    <span className="inline-flex items-center gap-1 text-emerald-400 font-bold">
                      Entry Fee: ₹{tournament.registrationFee.toLocaleString()}
                    </span>
                  ) : null}
                </div>
              </div>
            </div>

            {/* Header Action Buttons */}
            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5">
              <button
                type="button"
                onClick={copyShareLink}
                className={`flex items-center gap-2 px-4 py-2.5 rounded-xl font-bold text-xs transition-all active:scale-95 shadow-md ${
                  copied
                    ? 'bg-emerald-500 text-slate-950 font-black'
                    : 'bg-white/10 hover:bg-white/15 text-white border border-white/10'
                }`}
                title="Copy public link that anyone can open without login"
              >
                {copied ? <Check className="w-4 h-4 text-slate-950" /> : <Copy className="w-4 h-4 text-gold-400" />}
                <span>{copied ? 'Link Copied!' : 'Copy Public Link'}</span>
              </button>

              <a
                href={getWhatsAppShareUrl()}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2 px-4 py-2.5 rounded-xl font-bold text-xs bg-emerald-600 hover:bg-emerald-500 text-white shadow-lg shadow-emerald-600/30 transition-all active:scale-95"
              >
                <Share2 className="w-4 h-4" />
                <span>Share WhatsApp</span>
              </a>

              {tournament?.registrationOpen !== false && tournament?.id && (
                <a
                  href={`/?mode=register&tournamentId=${encodeURIComponent(tournament.id)}`}
                  className="flex items-center gap-2 px-4 py-2.5 rounded-xl font-black text-xs bg-gold-500 hover:bg-gold-400 text-slate-950 shadow-glow-gold transition-all active:scale-95"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>Register Now</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
          </div>
        </header>

        {/* Counter Statistics Grid */}
        <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-4">
          <div className="p-4 rounded-2xl bg-gradient-to-br from-gold-500/15 via-gold-500/5 to-transparent border border-gold-500/30 backdrop-blur-md">
            <div className="flex items-center justify-between text-gold-400 mb-1">
              <span className="caption text-[11px] font-bold">Players</span>
              <Users className="w-4 h-4" />
            </div>
            <p className="text-3xl font-display font-black text-gold-300">{statsCounts.total}</p>
          </div>

          <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/10 backdrop-blur-md">
            <div className="flex items-center justify-between text-amber-400 mb-1">
              <span className="caption text-[11px] font-bold">Batsmen</span>
              <span className="text-sm">🏏</span>
            </div>
            <p className="text-3xl font-display font-black text-white">{statsCounts.batsmen}</p>
          </div>

          <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/10 backdrop-blur-md">
            <div className="flex items-center justify-between text-cyan-400 mb-1">
              <span className="caption text-[11px] font-bold">Bowlers</span>
              <span className="text-sm">🎯</span>
            </div>
            <p className="text-3xl font-display font-black text-white">{statsCounts.bowlers}</p>
          </div>

          <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/10 backdrop-blur-md">
            <div className="flex items-center justify-between text-emerald-400 mb-1">
              <span className="caption text-[11px] font-bold">All-Rounders</span>
              <Zap className="w-4 h-4" />
            </div>
            <p className="text-3xl font-display font-black text-white">{statsCounts.allRounders}</p>
          </div>

          <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/10 backdrop-blur-md">
            <div className="flex items-center justify-between text-purple-400 mb-1">
              <span className="caption text-[11px] font-bold">Keepers</span>
              <span className="text-sm">🧤</span>
            </div>
            <p className="text-3xl font-display font-black text-white">{statsCounts.keepers}</p>
          </div>

        </section>

        {/* Search & Role Filter Bar */}
        <section className="space-y-3">
          <div className="flex flex-col sm:flex-row gap-3 items-center justify-between">
            <div className="relative w-full sm:max-w-md">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Name, player #, city or role"
                className="w-full pl-10 pr-10 py-2.5 bg-slate-900/90 border border-slate-800 rounded-2xl text-sm text-white placeholder-slate-500 focus:outline-none focus:border-gold-500/60 focus:ring-1 focus:ring-gold-500/40 transition"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Role Filter Tabs */}
            <div className="flex items-center gap-1.5 p-1 bg-slate-900/90 border border-slate-800 rounded-2xl overflow-x-auto w-full sm:w-auto scrollbar-none">
              {[
                { id: 'ALL', label: 'All Players', count: statsCounts.total },
                { id: 'BATSMAN', label: 'Batsmen', count: statsCounts.batsmen },
                { id: 'BOWLER', label: 'Bowlers', count: statsCounts.bowlers },
                { id: 'ALL_ROUNDER', label: 'All-Rounders', count: statsCounts.allRounders },
                { id: 'WICKET_KEEPER', label: 'Keepers', count: statsCounts.keepers },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSelectedRole(tab.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap flex items-center gap-1.5 ${
                    selectedRole === tab.id
                      ? 'bg-gold-500 text-slate-950'
                      : 'text-slate-400 hover:text-white hover:bg-white/5'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`caption text-[11px] px-1.5 py-0.2 rounded-full ${
                      selectedRole === tab.id ? 'bg-slate-950/30 text-slate-950' : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* Loading and Error States */}
        {loading && (
          <div className="p-16 text-center space-y-4">
            <div className="w-10 h-10 border-2 border-gold-400 border-t-transparent rounded-full animate-spin mx-auto" />
            <p className="text-slate-400 text-sm">Loading registrations directory…</p>
          </div>
        )}

        {error && !loading && (
          <div className="p-6 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-center space-y-2">
            <p role="alert" className="font-bold">{error}</p>
            <button className="px-4 py-2 rounded-lg bg-rose-500/20 font-bold" onClick={() => { setError(''); setLoading(true); setRetryKey(key => key + 1); }}>Retry loading players</button>
            <p className="text-xs text-slate-400">Please verify the tournament link or check with the organizer.</p>
          </div>
        )}

        {/* Players Grid */}
        {!loading && !error && filteredPlayers.length === 0 && (
          <div className="p-16 text-center space-y-4 rounded-3xl bg-white/[0.02] border border-white/5">
            <div className="w-16 h-16 rounded-2xl bg-white/5 mx-auto grid place-items-center text-3xl">🏏</div>
            <h3 className="text-lg font-bold text-white">No registrations found</h3>
            <p className="text-xs text-slate-400 max-w-sm mx-auto">
              {search
                ? `No players matched "${search}". Try searching another name or player number, or reset filters.`
                : 'No players have registered for this tournament yet. Be the first to register!'}
            </p>
            {tournament?.registrationOpen !== false && tournament?.id && (
              <a
                href={`/?mode=register&tournamentId=${encodeURIComponent(tournament.id)}`}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl font-bold text-xs bg-gold-500 text-slate-950 hover:bg-gold-400 transition"
              >
                <Sparkles className="w-4 h-4" />
                <span>Register as First Player</span>
              </a>
            )}
          </div>
        )}

        {!loading && filteredPlayers.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 sm:gap-6">
            {filteredPlayers.map((player, index) => {
              const roleMeta = getRoleBadge(player.role);
              return (
                <div
                  key={player.id}
                  onClick={() => setSelectedPlayer(player)}
                  className="group relative rounded-3xl bg-gradient-to-b from-white/[0.07] via-white/[0.03] to-transparent border border-white/10 hover:border-gold-500/40 p-4 transition-all duration-300 hover:shadow-2xl hover:shadow-gold-500/10 cursor-pointer flex flex-col justify-between overflow-hidden"
                >
                  {/* Subtle top glow on card hover */}
                  <div className="absolute -top-12 left-1/2 -translate-x-1/2 w-32 h-16 bg-gold-500/10 blur-xl opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none" />

                  {/* Player Photo with full visibility framing */}
                  <div className="relative w-full aspect-[4/3] rounded-2xl overflow-hidden bg-slate-950/80 border border-white/5 mb-3.5">
                    {player.photoUrl ? (
                      <img decoding="async"
                        src={player.photoUrl}
                        alt={playerDisplayName(player)}
                        loading={index < 5 ? 'eager' : 'lazy'}
                        fetchPriority={index < 5 ? 'high' : 'low'}
                        className="w-full h-full object-cover object-top transition-transform duration-500 "
                      />
                    ) : (
                      <div className="w-full h-full grid place-items-center text-4xl bg-slate-900 text-slate-600">
                        🏏
                      </div>
                    )}

                    {/* Gradient overlay for bottom badge contrast */}
                    <div className="absolute inset-0 bg-gradient-to-t from-slate-950/80 via-transparent to-transparent pointer-events-none" />

                    {/* Role Badge */}
                    <div className="absolute top-2.5 left-2.5">
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full caption text-[11px] font-black border backdrop-blur-md shadow-sm ${roleMeta.bg}`}
                      >
                        {roleMeta.label}
                      </span>
                    </div>

                    {/* Approval Badge */}
                    <div className="absolute top-2.5 right-2.5">
                      {player.approvalStatus === 'APPROVED' ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full caption text-[11px] font-bold bg-emerald-500/20 border border-emerald-500/50 text-emerald-300 backdrop-blur-md">
                          <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                          Approved
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full caption text-[11px] font-bold bg-amber-500/20 border border-amber-500/50 text-amber-300 backdrop-blur-md">
                          <Clock className="w-3 h-3 text-amber-400" />
                          Registered
                        </span>
                      )}
                    </div>

                    {/* City Tag on photo */}
                    {(player.village || player.city) && (
                      <div className="absolute bottom-2 left-2.5 caption text-[11px] font-semibold text-slate-300 flex items-center gap-1 drop-shadow-md">
                        <MapPin className="w-3 h-3 text-gold-400" />
                        <span>{player.village || player.city}</span>
                      </div>
                    )}
                  </div>

                  {/* Player Name & Style */}
                  <div className="space-y-1 mb-3">
                    <h3 className="text-base font-display font-bold text-white group-hover:text-gold-300 transition-colors line-clamp-1">
                      {playerDisplayName(player)}
                    </h3>
                    {player.mobile && (
                      <a href={`tel:${player.mobile}`} onClick={event => event.stopPropagation()} className="flex items-center gap-1.5 text-xs text-slate-300 hover:text-gold-300 w-fit" aria-label={`Call ${player.name} at ${player.mobile}`}>
                        <Phone className="w-3 h-3" />
                        {player.mobile}
                      </a>
                    )}
                    <p className="text-xs text-slate-400 line-clamp-1">
                      {player.battingStyle || 'Right Hand'} • {player.bowlingStyle || 'Right Arm'}
                    </p>
                  </div>

                  {/* Cricket Statistics Pills */}
                  <div className="grid grid-cols-4 gap-1 p-2 rounded-xl bg-slate-950/60 border border-slate-800/80 text-center mb-3">
                    <div>
                      <span className="block caption text-[11px] font-bold text-slate-500">M</span>
                      <span className="block text-xs font-black text-white">{player.stats?.matches || 0}</span>
                    </div>
                    <div>
                      <span className="block caption text-[11px] font-bold text-slate-500">Runs</span>
                      <span className="block text-xs font-black text-amber-400">{player.stats?.runs || 0}</span>
                    </div>
                    <div>
                      <span className="block caption text-[11px] font-bold text-slate-500">Wkt</span>
                      <span className="block text-xs font-black text-cyan-400">{player.stats?.wickets || 0}</span>
                    </div>
                    <div>
                      <span className="block caption text-[11px] font-bold text-slate-500">SR</span>
                      <span className="block text-xs font-black text-emerald-400">
                        {player.stats?.strikeRate || 0}
                      </span>
                    </div>
                  </div>

                  {/* Footer Card action */}
                  <div className="flex items-center justify-between pt-2 border-t border-white/5 text-xs">
                    <span className="text-slate-400 caption text-[11px]">
                      Base Price: <strong className="text-white">₹{(player.basePrice || tournament?.defaultBasePrice || 20000).toLocaleString()}</strong>
                    </span>
                    <button type="button" onClick={event => { event.stopPropagation(); setSelectedPlayer(player); }} aria-label={`View ${player.name}`} className="text-gold-400 font-bold group-hover:translate-x-0.5 transition-transform flex items-center gap-0.5 caption text-[11px]">
                      View <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {loadingMore && !loading && <p role="status" className="my-5 text-center text-sm text-slate-400">Loading more players…</p>}

        {/* Bottom CTA for unregistered players */}
        {tournament?.registrationOpen !== false && tournament?.id && (
          <div className="p-6 sm:p-8 rounded-3xl bg-gradient-to-r from-amber-500/10 via-gold-500/5 to-cyan-500/10 border border-gold-500/20 text-center space-y-3">
            <h2 className="text-xl sm:text-2xl font-display font-black text-white">
              Play in {tournament.name}
            </h2>
            <a
              href={`/?mode=register&tournamentId=${encodeURIComponent(tournament.id)}`}
              className="inline-flex items-center gap-2 px-6 py-3 rounded-2xl font-black text-sm bg-gold-500 hover:bg-gold-400 text-slate-950 shadow-glow-gold transition-all active:scale-95"
            >
              <Sparkles className="w-4 h-4" />
              <span>Fill Player Registration Form</span>
              <ArrowRight className="w-4 h-4" />
            </a>
          </div>
        )}
      </div>

      {/* Player Detail Modal */}
      {selectedPlayer && (
        <div role="dialog" aria-modal="true" aria-label={`${selectedPlayer.name} profile`} className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-in fade-in">
          <div className="relative w-full max-w-2xl max-h-[90dvh] overflow-y-auto rounded-3xl bg-gradient-to-b from-slate-900 via-slate-900 to-slate-950 border border-slate-800 shadow-2xl p-6 sm:p-7 text-white space-y-5">
            <div className="flex items-start justify-between border-b border-slate-800 pb-4">
              <div className="flex items-center gap-3">
                <span className="w-10 h-10 rounded-xl bg-gold-500/20 border border-gold-500/40 grid place-items-center text-xl text-gold-400 font-black">
                  🏏
                </span>
                <div>
                  <h3 className="text-xl font-display font-black text-white">{playerDisplayName(selectedPlayer)}</h3>
                  <p className="text-xs text-slate-400">
                    {(selectedPlayer.village || selectedPlayer.city) ? `${selectedPlayer.village || selectedPlayer.city} • ` : ''}
                    {getRoleBadge(selectedPlayer.role).label}
                  </p>
                  {selectedPlayer.mobile && (
                    <a href={`tel:${selectedPlayer.mobile}`} className="mt-1 flex w-fit items-center gap-1.5 text-xs text-slate-300 hover:text-gold-300">
                      <Phone aria-hidden="true" className="w-3.5 h-3.5" />
                      {selectedPlayer.mobile}
                    </a>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedPlayer(null)}
                aria-label="Close player profile"
                autoFocus
                className="p-2 text-slate-400 hover:text-white rounded-xl bg-slate-800/60 hover:bg-slate-800 transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Photo & Styles */}
            <div className="flex flex-col gap-5 items-center">
              <div className="w-full h-[50dvh] rounded-2xl overflow-hidden bg-slate-950 border border-slate-800 shadow-lg shrink-0">
                {selectedPlayer.photoUrl ? (
                  <img decoding="async" loading="lazy"
                    src={selectedPlayer.photoUrl}
                    alt={selectedPlayer.name}
                    className="w-full h-full object-contain"
                  />
                ) : (
                  <div className="w-full h-full grid place-items-center text-4xl bg-slate-900 text-slate-600">
                    🏏
                  </div>
                )}
              </div>

              <div className="flex-1 w-full space-y-3">
                <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800 space-y-1">
                  <span className="caption text-[11px] font-bold text-slate-500">Batting Style</span>
                  <p className="text-xs font-bold text-white">{selectedPlayer.battingStyle || 'Right Hand'}</p>
                </div>

                <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800 space-y-1">
                  <span className="caption text-[11px] font-bold text-slate-500">Bowling Style</span>
                  <p className="text-xs font-bold text-white">{selectedPlayer.bowlingStyle || 'Right Arm Fast'}</p>
                </div>

                <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800 space-y-1">
                  <span className="caption text-[11px] font-bold text-slate-500">Base Price</span>
                  <p className="text-xs font-black text-gold-300">
                    ₹{(selectedPlayer.basePrice || tournament?.defaultBasePrice || 20000).toLocaleString()}
                  </p>
                </div>
              </div>
            </div>

            {/* Complete Cricket Stats Matrix */}
            <div>
              <h4 className="text-xs font-bold text-slate-400 mb-2">
                Verified Cricket Career Stats
              </h4>
              <div className="grid grid-cols-4 gap-2">
                <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-center">
                  <span className="caption text-[11px] font-bold text-slate-500 block">Matches</span>
                  <span className="text-base font-black text-white">{selectedPlayer.stats?.matches || 0}</span>
                </div>
                <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-center">
                  <span className="caption text-[11px] font-bold text-slate-500 block">Total Runs</span>
                  <span className="text-base font-black text-amber-400">{selectedPlayer.stats?.runs || 0}</span>
                </div>
                <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-center">
                  <span className="caption text-[11px] font-bold text-slate-500 block">Wickets</span>
                  <span className="text-base font-black text-cyan-400">{selectedPlayer.stats?.wickets || 0}</span>
                </div>
                <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-center">
                  <span className="caption text-[11px] font-bold text-slate-500 block">Strike Rate</span>
                  <span className="text-base font-black text-emerald-400">
                    {selectedPlayer.stats?.strikeRate || 0}
                  </span>
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="pt-2 flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedPlayer(null)}
                className="px-5 py-2.5 rounded-xl font-bold text-xs bg-white/10 hover:bg-white/15 text-white transition"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
};
