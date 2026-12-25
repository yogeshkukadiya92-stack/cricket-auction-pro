import React, { useEffect, useState } from 'react';
import { requestJson } from '../../shared/requestJson.js';
import { playerDisplayName } from '../../shared/playerNumber.js';
import type { Player, CustomFormField } from '../types';
import { RegistrationDetail } from './RegistrationDetail';

type List = {
  tournament: {name: string; season: string};
  players: Pick<Player,'id'|'name'|'role'|'lotOrder'>[];
  expiresAt: string;
  payment: boolean;
  aadhaar: boolean;
};
type Detail = {player: Player & {aadhaarPhoto?: string}; questions: CustomFormField[]};

function read(pin: string, query = '') {
  return requestJson('/api/committee' + query, {
    credentials: 'omit', cache: 'no-store',
    headers: { Authorization: 'Bearer ' + location.hash.slice(1) + '.' + pin },
  });
}

export default function CommitteeView() {
  const [pin, setPin] = useState('');
  const [list, setList] = useState<List | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  function lock(message = '') {
    setList(null); setDetail(null); setPin(''); setSearch(''); setError(message);
  }
  useEffect(() => {
    if (!list) return;
    const end = () => lock('Access ended. Enter your PIN to try again.');
    const check = () => { if (!document.hidden) void read(pin, '?check=1').catch(end); };
    const timer = setInterval(check, 15000);
    const expiry = setTimeout(end, Math.max(0, Date.parse(list.expiresAt) - Date.now()));
    document.addEventListener('visibilitychange', check);
    window.addEventListener('hashchange', end);
    window.addEventListener('pagehide', end);
    return () => {
      clearInterval(timer); clearTimeout(expiry);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('hashchange', end);
      window.removeEventListener('pagehide', end);
    };
  }, [list, pin]);

  async function load(id?: string) {
    setError(''); setBusy(true);
    try {
      if (id) setDetail(await read(pin, '?player=' + encodeURIComponent(id)));
      else setList(await read(pin));
      window.scrollTo(0,0);
    } catch (err) {
      if ((err as {status?:number}).status === 403) lock((err as Error).message);
      else setError((err as Error).message);
    } finally { setBusy(false); }
  }

  const players = list?.players.filter(p => playerDisplayName(p).toLowerCase().includes(search.trim().toLowerCase())) || [];
  return <main className="max-w-3xl mx-auto px-4 py-8 space-y-5">
    <header className="flex justify-between gap-3 items-center">
      <div><p className="text-sm font-bold text-gold-400">Committee · View only</p>
        <h1 className="text-3xl font-black break-words">{list?.tournament.name || 'Player registrations'}</h1>
        <p className="text-slate-300">{list?.tournament.season}</p>
      </div>
      {list && <button className="btn btn-ghost" onClick={() => lock()}>Lock</button>}
    </header>
    {!list ? <form className="panel p-5 space-y-4" onSubmit={e => { e.preventDefault(); void load(); }}>
      <label className="block font-bold">Committee PIN
        <input className="field mt-2 tracking-widest" type="password" inputMode="numeric" autoComplete="off" required pattern="[0-9]{8}" maxLength={8} value={pin} onChange={e => setPin(e.target.value)} />
      </label>
      <p className="text-sm text-slate-300">Enter the 8-digit PIN from your tournament organizer. Keep player information confidential.</p>
      <button className="btn btn-primary" disabled={busy}>View registrations</button>
    </form> : detail ? <>
      <button className="btn btn-ghost" onClick={() => setDetail(null)}>← All players</button>
      <section className="panel overflow-hidden">
        <h2 className="p-4 font-bold text-xl break-words">{playerDisplayName(detail.player)}</h2>
        <RegistrationDetail player={detail.player} questions={detail.questions} payment={list.payment} />
        {list.aadhaar && !detail.player.aadhaarPhoto && <p className="p-4">No Aadhaar photo submitted.</p>}
      </section>
    </> : <>
      <div className="flex items-center gap-3">
        <input className="field min-w-0" type="search" aria-label="Search players" placeholder="Player name or number" value={search} onChange={e => setSearch(e.target.value)} />
        <button className="btn btn-ghost" disabled={busy} onClick={() => load()}>Refresh</button>
      </div>
      <p className="text-sm text-slate-300">{players.length} registrations · Access until {new Date(list.expiresAt).toLocaleString()}</p>
      <ul className="panel divide-y divide-white/10">
        {players.map(p => <li key={p.id} className="flex items-center justify-between gap-3 p-4">
          <div className="min-w-0"><strong className="break-words">{playerDisplayName(p)}</strong><p className="text-sm text-slate-400">{p.role?.replace(/_/g,' ')}</p></div>
          <button className="btn btn-primary" disabled={busy} onClick={() => load(p.id)}>View</button>
        </li>)}
      </ul>
    </>}
    {busy && <p role="status">Loading…</p>}
    {error && <p role="alert" className="text-red-300">{error}</p>}
  </main>;
}
