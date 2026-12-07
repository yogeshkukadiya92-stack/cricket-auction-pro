import { useState } from 'react';
import type { BattingScore, Player } from '../types';

const fields = [
  ['matches', 'Matches played'], ['runs', 'Total runs'],
  ['wickets', 'Wickets'], ['average', 'Batting average'], ['strikeRate', 'Strike rate'],
] as const;

export function BattingScoreEditor({ player, onSave }: {
  player: Player;
  onSave: (id: string, score: BattingScore) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  return <div className="mt-2">
    <button type="button" className="btn btn-ghost" aria-expanded={open} disabled={saving}
      onClick={() => { setOpen(!open); setMessage(''); }}>Tournament score</button>
    {open && <form className="mt-2 space-y-2" onSubmit={async event => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      const optional = (key: string) => data.get(key) === '' ? null : Number(data.get(key));
      setSaving(true);
      setMessage('');
      try {
        await onSave(player.id, {
          matches: Number(data.get('matches')),
          runs: Number(data.get('runs')),
          wickets: optional('wickets'),
          average: optional('average'),
          strikeRate: optional('strikeRate'),
        });
        setOpen(false);
        setMessage('Score saved');
      } catch (error) {
        setMessage(error instanceof Error ? error.message : 'Could not save score');
      } finally {
        setSaving(false);
      }
    }}>
      {fields.map(([key, label]) => {
        const required = key === 'matches' || key === 'runs';
        const count = required || key === 'wickets';
        return <label key={key} className="block text-xs">{label}
          <input className="field" type="number" name={key} min="0" step={count ? 1 : 'any'}
            required={required} disabled={saving} defaultValue={player.battingScore?.[key] ?? ''} />
        </label>;
      })}
      <button className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save score'}</button>
    </form>}
    {message && <p role="status" className="mt-1 text-sm">{message}</p>}
  </div>;
}
