import { playerDisplayName } from '../../shared/playerNumber.js';
import { createJsonPoller } from '../../shared/requestJson.js';
import React, { useEffect, useState } from 'react';
import { CustomFormField, Player } from '../types';

type Summary = { tournament: { name: string; season: string; customFields: CustomFormField[] }; players: (Player & { hasAadhaar?: boolean })[]; total: number; matched: number; page: number; hasMore: boolean };
const display = (value: unknown): string => value == null || value === '' ? '—' : typeof value === 'boolean' ? (value ? 'Yes' : 'No') : typeof value === 'object' ? JSON.stringify(value) : String(value);
function Answer({ label, value }: { label: string; value: unknown }) {
  const isImage = typeof value === 'string' && (/^data:image\/(png|jpeg|webp|gif);base64,/.test(value) || /^\/api\/tournaments\/.+\/media\/custom\//.test(value));
  return <div className="min-w-0"><dt className="text-xs text-slate-400 mb-1">{label}</dt><dd className="text-sm whitespace-pre-wrap break-words">{isImage ? <img decoding="async" src={value as string} alt={label} loading="lazy" className="max-h-96 max-w-full rounded-lg object-contain" /> : display(value)}</dd></div>;
}
export function RegistrationResponsesView({ tournamentId, embedded = false }: { tournamentId?: string; embedded?: boolean }) {
  const [data, setData] = useState<Summary | null>(null);
  const [error, setError] = useState('');
  const [denied, setDenied] = useState(false);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  useEffect(() => { setData(null); setPage(0); }, [tournamentId]);
  useEffect(() => { const timer = setTimeout(() => { setQuery(search.trim()); setPage(0); }, 250); return () => clearTimeout(timer); }, [search]);
  useEffect(() => {
    const controller = new AbortController();
    const id = tournamentId || new URLSearchParams(window.location.search).get('tournamentId');
    setError(''); setDenied(false);
    if (!id) { setError('Registration response link is missing its tournament.'); return; }
    const poll = createJsonPoller();
    let fetching = false;
    let accessDenied = false;
    const refresh = async () => {
      if (fetching || accessDenied || document.visibilityState === 'hidden') return;
      fetching = true;
      try {
        const params = new URLSearchParams({ page: String(page), q: query });
        const next = await poll(`/api/tournaments/${encodeURIComponent(id)}/registrations?${params}`, { credentials: 'same-origin', cache: 'no-store', signal: controller.signal });
        if (!next) return;
        if (!controller.signal.aborted) { setData(next); setError(''); }
      } catch (err) { if (!controller.signal.aborted) { if ([401, 403].includes((err as any).status)) { accessDenied = true; setData(null); setDenied(true); } setError((err as Error).message); } }
      finally { fetching = false; }
    };
    void refresh();
    const timer = setInterval(refresh, 10000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [tournamentId, query, page]);
  const players = data?.players || [];
  return <section className={embedded ? 'text-white space-y-5' : 'min-h-screen bg-slate-950 text-white px-4 py-6 sm:p-8'}>
    <div className="max-w-5xl mx-auto space-y-5">
      <header><p className="text-xs font-bold text-amber-400 mb-2">Organizer only • Form Responses</p><h1 className="text-2xl sm:text-3xl font-black break-words">{data?.tournament.name || 'Form Responses'}</h1><p className="text-sm text-slate-400 mt-1">{data?.tournament.season}</p></header>
      {error && <p role="alert" className="p-3 rounded-xl bg-red-500/10 text-red-300">{error}</p>}
      {denied && <a href="/" className="inline-block text-amber-400 underline">Sign in with the tournament organizer account</a>}
      {!data && !error && <p role="status">Loading responses…</p>}
      {data && <>
        <section className="p-5 rounded-2xl bg-slate-900 border border-slate-800"><p className="text-sm text-slate-400">Total responses</p><p aria-live="polite" className="text-4xl font-black text-amber-400 mt-1">{data.total}</p><p className="text-xs text-slate-500 mt-2">Updates automatically every 10 seconds</p></section>
        <label className="block"><span className="text-sm text-slate-300">Search responses</span><input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Name, player #, mobile, email or city" className="mt-2 w-full rounded-xl bg-slate-900 border border-slate-700 p-3 text-white" /></label>
        <nav aria-label="Response pages" className="flex gap-4 items-center"><button disabled={page === 0} onClick={() => setPage(p => p - 1)} className="disabled:opacity-40 underline">Previous</button><span>Page {page + 1} · {data.matched} matching responses</span><button disabled={!data.hasMore} onClick={() => setPage(p => p + 1)} className="disabled:opacity-40 underline">Next</button></nav>
        {players.length === 0 && <p className="py-8 text-center text-slate-400">{data.players.length ? 'No matching responses.' : 'No registrations yet.'}</p>}
        <div className="space-y-3">{players.map(player => <details key={player.id} className="rounded-2xl bg-slate-900 border border-slate-800 overflow-hidden">
          <summary className="cursor-pointer p-4"><span className="font-bold break-words">{playerDisplayName(player)}</span><span className="block text-xs text-slate-400 mt-1">{player.role?.replace(/_/g, ' ')} • {player.approvalStatus || 'APPROVED'} • {player.registeredAt ? new Date(player.registeredAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : 'Submission date unavailable'} • View full response</span></summary>
          <div className="p-4 border-t border-slate-800 space-y-5">
            <img decoding="async" src={player.photoUrl || '/player-placeholder.svg'} alt={player.name} loading="lazy" className="w-32 h-40 object-cover rounded-xl" />
            <dl className="grid sm:grid-cols-2 gap-4">
              {([['Full name', player.name], ['Mobile / WhatsApp', player.mobile], ['Age (years)', player.age], ['Email', player.email], ['City', player.city], ['Role', player.role], ['Batting style', player.battingStyle], ['Bowling style', player.bowlingStyle], ['Category', player.category], ['Base price', player.basePrice], ['Approval status', player.approvalStatus || 'APPROVED'], ['Payment status', player.paymentStatus], ['Payment amount (₹)', player.paymentAmount], ['Payment UTR / Transaction ID', player.paymentUtr]] as [string, unknown][]).map(([label, value]) => <Answer key={label} label={label} value={value} />)}
              {Object.entries(player.stats || {}).map(([label, value]) => <Answer key={`stats-${label}`} label={`Stats: ${label.replace(/([A-Z])/g, ' $1')}`} value={value} />)}
            </dl>
            <div><h2 className="font-bold mb-3">Custom answers</h2><dl className="grid sm:grid-cols-2 gap-4">{[...new Set([...(data.tournament.customFields || []).map(f => f.id), ...Object.keys(player.customData || {})])].map(id => <Answer key={id} label={data.tournament.customFields?.find(f => f.id === id)?.label || id} value={player.customData?.[id]} />)}</dl>{!data.tournament.customFields?.length && !Object.keys(player.customData || {}).length && <p className="text-sm text-slate-400">No custom questions.</p>}</div>
            {player.hasAadhaar && (
              <a className="btn btn-ghost" target="_blank" rel="noopener noreferrer"
                href={`/api/tournaments/${encodeURIComponent(player.tournamentId)}/registrations/${encodeURIComponent(player.id)}/aadhaar`}>
                View Aadhaar photo
              </a>
            )}
            <div><h2 className="font-bold mb-3">Payment screenshot</h2>{player.paymentScreenshotUrl ? <img decoding="async" src={player.paymentScreenshotUrl} alt={`Payment screenshot for ${player.name}`} loading="lazy" className="max-h-96 max-w-full rounded-xl object-contain" /> : <p className="text-sm text-slate-400">No screenshot submitted.</p>}</div>
          </div>
        </details>)}</div>
      </>}
    </div>
  </section>;
}
