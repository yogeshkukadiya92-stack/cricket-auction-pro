import React, { useEffect, useState } from 'react';
import { requestJson } from '../../shared/requestJson.js';
import { copyText } from '../ui/kit';

type LinkInfo = { expiresAt?: string; aadhaar?: boolean; payment?: boolean; token?: string; pin?: string };

export function CommitteeShare({ id }: { id: string }) {
  const url = '/api/tournaments/' + encodeURIComponent(id) + '/committee';
  const [link, setLink] = useState<LinkInfo>({});
  const [aadhaar, setAadhaar] = useState(false);
  const [payment, setPayment] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    requestJson(url, { signal: controller.signal, cache: 'no-store' }).then(info => {
      if (!controller.signal.aborted) setLink(info);
    }).catch(err => { if (!controller.signal.aborted) setError(err.message); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [url]);
  async function change(method: 'POST' | 'DELETE') {
    setBusy(true);
    setError('');
    try {
      const info = await requestJson(url, { method, headers: {'Content-Type':'application/json'}, body: JSON.stringify({ aadhaar, payment }) });
      setLink(method === 'DELETE' ? {} : info);
      setAadhaar(false);
      setPayment(false);
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }
  const href = location.origin + location.pathname + '?mode=committee#' + link.token;
  return <section className="panel p-5 space-y-3">
    <h2 className="font-bold text-lg">Committee access</h2>
    <p className="text-sm text-slate-300">Anyone with the link and PIN can view this tournament’s registrations, contact details, photos and custom answers for 24 hours. They cannot edit them.</p>
    {link.expiresAt && Date.parse(link.expiresAt) > Date.now() ? <>
      <p className="text-sm font-bold text-gold-400">Active until {new Date(link.expiresAt).toLocaleString()} · Aadhaar {link.aadhaar ? 'included' : 'hidden'} · Payment {link.payment ? 'included' : 'hidden'}</p>
      {link.token ? <>
        <input readOnly className="field" aria-label="Committee link" value={href} onFocus={e => e.target.select()} />
        <div className="flex gap-3 items-center flex-wrap">
          <button className="btn btn-primary" onClick={() => copyText(href)}>Copy committee link</button>
          <strong className="tracking-wider">PIN {link.pin}</strong>
          <button className="btn btn-ghost" onClick={() => copyText(link.pin!, 'PIN copied')}>Copy PIN</button>
        </div>
        <p className="text-sm text-slate-300">Copy both before leaving this page. Send the PIN separately. Share only with authorized reviewers.</p>
      </> : <p className="text-sm">To get a new link and PIN, revoke the current link first.</p>}
      <button className="btn btn-ghost text-red-300" disabled={busy} onClick={() => change('DELETE')}>Revoke committee link</button>
    </> : <>
      <label className="flex gap-2 items-center"><input type="checkbox" checked={aadhaar} onChange={e => setAadhaar(e.target.checked)} />Include Aadhaar photos</label>
      <label className="flex gap-2 items-center"><input type="checkbox" checked={payment} onChange={e => setPayment(e.target.checked)} />Include payment details and screenshots</label>
      <button className="btn btn-primary" disabled={busy || !!error} onClick={() => change('POST')}>Create committee link</button>
    </>}
    {error && <p role="alert">{error} Refresh to check the active link.</p>}
  </section>;
}
