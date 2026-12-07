import { useState } from 'react';
import type { Player } from '../types';
import { notify } from '../ui/kit';

export type PlayerDetailsChanges = Partial<Pick<Player, 'name' | 'mobile' | 'lotOrder'>>;

export function PlayerDetailsEditor({ player, onSave }: {
  player: Player;
  onSave: (id: string, changes: PlayerDetailsChanges) => Promise<void>;
}) {
  const [original, setOriginal] = useState<Player | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  return <div className="mt-2">
    <button type="button" className="btn btn-ghost" aria-expanded={!!original} disabled={saving}
      onClick={() => { setOriginal(original ? null : player); setError(''); }}>{original ? 'Cancel edit' : 'Edit player'}</button>
    {original && <form className="mt-2 space-y-2" onSubmit={async event => {
      event.preventDefault();
      if (saving) return;
      const data = new FormData(event.currentTarget);
      const name = String(data.get('name')).trim();
      const mobile = String(data.get('mobile')).trim();
      const lotOrder = Number(data.get('lotOrder'));
      const changes: PlayerDetailsChanges = {};
      if (name !== original.name) changes.name = name;
      if (mobile !== (original.mobile?.trim() || '')) changes.mobile = mobile;
      if (lotOrder > 0 && lotOrder !== original.lotOrder) changes.lotOrder = lotOrder;
      if (!Object.keys(changes).length) {
        setOriginal(null);
        return;
      }
      setSaving(true);
      setError('');
      try {
        await onSave(player.id, changes);
        setOriginal(null);
        notify('Player details saved');
      } catch (error) {
        setError(error instanceof Error ? error.message : 'Could not save player details');
      } finally {
        setSaving(false);
      }
    }}>
      <label className="block text-xs">Player name
        <input name="name" className="field w-full" defaultValue={original.name} maxLength={100} required disabled={saving} />
      </label>
      <label className="block text-xs">Mobile number
        <input name="mobile" className="field w-full" type="tel" defaultValue={original.mobile} disabled={saving} />
      </label>
      <label className="block text-xs">Player number (lot)
        <input name="lotOrder" className="field w-full" type="number" min="1" step="1" defaultValue={original.lotOrder > 0 ? original.lotOrder : ''} disabled={saving} />
      </label>
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      <button className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save details'}</button>
    </form>}
  </div>;
}
