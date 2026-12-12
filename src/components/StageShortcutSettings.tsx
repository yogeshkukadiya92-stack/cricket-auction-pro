import React, { useId, useLayoutEffect, useRef, useState } from 'react';
import { Keyboard, X } from 'lucide-react';
import type { StageShortcuts, Team } from '../types';

export const defaultStageShortcuts = { undo: 'Z', unsold: 'C', next: 'V', sold: 'X' };
export function getDeskShortcuts(teams: Team[], saved?: StageShortcuts): StageShortcuts {
  if (saved && Object.keys(saved).length) {
    const shortcuts: StageShortcuts = { ...defaultStageShortcuts, ...saved };
    return Object.fromEntries(Object.entries(shortcuts).filter(([action]) =>
      !action.startsWith('team:') || teams.some(team => action === `team:${team.id}`),
    ));
  }
  return {
    ...defaultStageShortcuts, sold: 'S', unsold: 'U', next: 'N',
    ...Object.fromEntries(teams.slice(0, 9).map((team, index) => [`team:${team.id}`, String(index + 1)])),
  };
}

const shortcutKeys = Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789');
const auctionActions = [
  { id: 'undo', label: 'Undo' },
  { id: 'unsold', label: 'Unsold' },
  { id: 'next', label: 'Next' },
  { id: 'sold', label: 'Sold' },
];

export function StageShortcutSettings({ teams, shortcuts, onSave }: {
  teams: Team[];
  shortcuts: StageShortcuts;
  onSave: (shortcuts: StageShortcuts) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    if (open) dialog.current?.showModal();
  }, [open]);

  const titleId = useId();
  const [draft, setDraft] = useState<StageShortcuts>({});
  const teamActions = teams.map(team => ({ id: `team:${team.id}`, label: team.name }));
  const fields = [...auctionActions, ...teamActions];
  const assignedKeys = fields.map(({ id }) => draft[id]).filter(Boolean);
  const hasDuplicate = new Set(assignedKeys).size !== assignedKeys.length;

  const renderField = ({ id, label }: { id: string; label: string }) => (
    <label key={id} className="tile flex items-center justify-between gap-3 px-3 py-2 font-semibold">
      <span>{label}</span>
      <select className="field max-w-28" value={draft[id] ?? ''} onChange={event => {
        const key = event.target.value;
        setDraft(previous => ({ ...previous, [id]: key }));
      }}>
        <option value="">None</option>
        {shortcutKeys.map(key => <option key={key} value={key}>{key}</option>)}
      </select>
    </label>
  );

  return <div>
    <button type="button" className="btn btn-ghost whitespace-nowrap" aria-haspopup="dialog" onClick={() => {
      setDraft(shortcuts);
      setOpen(true);
    }}><Keyboard aria-hidden="true" className="h-4 w-4" />Shortcuts</button>
    {open && <dialog ref={dialog} onClose={() => setOpen(false)} aria-labelledby={titleId}
      className="panel m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-2xl overflow-y-auto bg-obsidian-950 p-4 text-white backdrop:bg-black/75 sm:p-6">
      <form className="space-y-4" onSubmit={event => {
        event.preventDefault();
        if (hasDuplicate) return;
        onSave(Object.fromEntries(fields.map(({ id }) => [id, draft[id] ?? ''])));
        dialog.current?.close();
      }}>
        <div className="flex items-center justify-between gap-3">
          <h2 id={titleId} className="font-display text-2xl font-extrabold">Tournament shortcuts</h2>
          <button type="button" className="btn-icon" aria-label="Close shortcuts" onClick={() => dialog.current?.close()}>
            <X aria-hidden="true" className="h-5 w-5" />
          </button>
        </div>
        <fieldset>
          <legend className="mb-2 font-bold text-slate-300">Auction actions</legend>
          <div className="grid gap-2 sm:grid-cols-2">{auctionActions.map(renderField)}</div>
        </fieldset>
        {teamActions.length > 0 && <fieldset>
          <legend className="mb-2 font-bold text-slate-300">Team bids</legend>
          <div className="grid gap-2 sm:grid-cols-2">{teamActions.map(renderField)}</div>
        </fieldset>}
        {hasDuplicate && <p role="alert" className="text-red-300">Assign each key to only one action or team.</p>}
        <footer className="flex flex-wrap justify-end gap-2">
          <button type="button" className="btn btn-ghost" onClick={() => setDraft(defaultStageShortcuts)}>Reset defaults</button>
          <button type="submit" className="btn btn-primary" disabled={hasDuplicate}>Save shortcuts</button>
        </footer>
      </form>
    </dialog>}
  </div>;
}
