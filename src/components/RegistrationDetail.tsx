import React, { useRef } from 'react';
import type { Player, CustomFormField } from '../types';

function DocumentPhoto({ src, alt }: { src: string; alt: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  return <>
    <button type="button" className="block max-w-full text-left" onClick={() => dialog.current?.showModal()}>
      <img src={src} alt={alt} loading="lazy" className="max-h-80 max-w-full rounded-lg object-contain" />
      <span className="block mt-2 text-sm font-bold text-gold-400">View full size</span>
    </button>
    <dialog aria-label={alt} ref={dialog} className="rounded-2xl bg-obsidian-900 text-white p-3 max-w-[96vw] backdrop:bg-black/80">
      <form method="dialog" className="sticky top-0 flex justify-end"><button className="btn btn-primary">Close</button></form>
      <img src={src} alt={alt} loading="lazy" className="max-w-full" />
    </dialog>
  </>;
}

const display = (value: unknown): string => value == null || value === '' ? '—' : typeof value === 'boolean' ? (value ? 'Yes' : 'No') : typeof value === 'object' ? JSON.stringify(value) : String(value);
function Answer({ label, value }: { label: string; value: unknown }) {
  const isImage = typeof value === 'string' && (/^data:image\/(png|jpeg|webp|gif);base64,/.test(value) || /^\/api\/tournaments\/.+\/media\/custom\//.test(value));
  return <div className="min-w-0"><dt className="text-xs text-slate-400 mb-1">{label}</dt><dd className="text-sm whitespace-pre-wrap break-words">{isImage ? <DocumentPhoto src={value as string} alt={label} /> : display(value)}</dd></div>;
}
export function RegistrationDetail({ player, questions, payment = true }: {
  player: Player & { hasAadhaar?: boolean; aadhaarPhoto?: string };
  questions: Pick<CustomFormField, 'id' | 'label'>[];
  payment?: boolean;
}) {
  return (
          <div className="p-4 border-t border-slate-800 space-y-5">
            <div className="max-w-48"><DocumentPhoto src={player.photoUrl || '/player-placeholder.svg'} alt={player.name} /></div>
            <dl className="grid sm:grid-cols-2 gap-4">
              {([['Full name', player.name], ['Mobile / WhatsApp', player.mobile], ['Age (years)', player.age], ['Email', player.email], ['City', player.city], ['Role', player.role], ['Batting style', player.battingStyle], ['Bowling style', player.bowlingStyle], ['Category', player.category], ['Base price', player.basePrice], ['Approval status', player.approvalStatus || 'APPROVED'], ['Payment status', player.paymentStatus], ['Payment amount (₹)', player.paymentAmount], ['Payment UTR / Transaction ID', player.paymentUtr]] as [string, unknown][]).filter(([label]) => payment || !label.startsWith('Payment')).map(([label, value]) => <Answer key={label} label={label} value={value} />)}
              {Object.entries(player.stats || {}).map(([label, value]) => <Answer key={`stats-${label}`} label={`Stats: ${label.replace(/([A-Z])/g, ' $1')}`} value={value} />)}
            </dl>
            <div><h2 className="font-bold mb-3">Custom answers</h2><dl className="grid sm:grid-cols-2 gap-4">{[...new Set([...(questions || []).map(f => f.id), ...Object.keys(player.customData || {})])].map(id => <Answer key={id} label={questions?.find(f => f.id === id)?.label || id} value={player.customData?.[id]} />)}</dl>{!questions?.length && !Object.keys(player.customData || {}).length && <p className="text-sm text-slate-400">No custom questions.</p>}</div>
            {player.aadhaarPhoto && <Answer label="Aadhaar photo" value={player.aadhaarPhoto} />}
            {player.hasAadhaar && (
              <a className="btn btn-ghost" target="_blank" rel="noopener noreferrer"
                href={`/api/tournaments/${encodeURIComponent(player.tournamentId)}/registrations/${encodeURIComponent(player.id)}/aadhaar`}>
                View Aadhaar photo
              </a>
            )}
            {payment && <div><h2 className="font-bold mb-3">Payment screenshot</h2>{player.paymentScreenshotUrl ? <DocumentPhoto src={player.paymentScreenshotUrl} alt={`Payment screenshot for ${player.name}`} /> : <p className="text-sm text-slate-400">No screenshot submitted.</p>}</div>}
          </div>
  );
}
