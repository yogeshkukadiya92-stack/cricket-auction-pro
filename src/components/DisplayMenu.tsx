import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, Minus, Plus, Sun, X } from 'lucide-react';

const themes = [
  { id: 'dark', label: 'Dark' },
  { id: 'chalk', label: 'Chalk Light' },
  { id: 'sky', label: 'Sky Light' },
  { id: 'sand', label: 'Sand Light' },
] as const;
type Theme = typeof themes[number]['id'];
const themePreferenceKey = 'auction-pro-theme';

function getThemePreference(): Theme {
  try {
    const saved = localStorage.getItem(themePreferenceKey);
    return themes.find(theme => theme.id === saved)?.id ?? 'dark';
  } catch {
    return 'dark';
  }
}

export function usePopover() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const click = (event: MouseEvent) => { if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false); };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', click);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', click); document.removeEventListener('keydown', key); };
  }, [open]);
  return { open, setOpen, ref };
}

const brightnessKey = 'auction-pro-brightness';
const min = 50;
const max = 150;
const step = 5;

export function useDisplay() {
  const [theme, setTheme] = useState(getThemePreference);
  const [brightness, setBrightness] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(brightnessKey));
      if (saved >= min && saved <= max && saved % step === 0) return saved;
    } catch { /* Storage may be unavailable. */ }
    return 100;
  });

  useLayoutEffect(() => {
    // A filter on a nested app container would break fixed navigation and dialogs.
    const root = document.documentElement;
    const previous = root.style.filter;
    if (brightness !== 100) root.style.filter = 'brightness(' + brightness + '%)';
    if (brightness > 100) {
      // Counteract the brightness filter on light surfaces, reaching black at maximum.
      const shade = Math.round(64 * (max - brightness) / (max - 100) * 100 / brightness);
      root.style.setProperty('--display-ink', [shade, shade, shade].join(' '));
      root.dataset.highBrightness = brightness === max ? 'max' : 'on';
    }
    try { localStorage.setItem(brightnessKey, String(brightness)); } catch { /* Session only. */ }
    return () => {
      root.style.filter = previous;
      root.style.removeProperty('--display-ink');
      delete root.dataset.highBrightness;
    };
  }, [brightness]);

  function changeTheme(value: string) {
    const selected = themes.find(item => item.id === value);
    if (!selected) return;
    setTheme(selected.id);
    try { localStorage.setItem(themePreferenceKey, selected.id); } catch { /* Session only. */ }
  }
  return { theme, themes, changeTheme, brightness, setBrightness };
}

export function DisplayMenu({ display }: { display: ReturnType<typeof useDisplay> }) {
  const { open, setOpen, ref } = usePopover();
  const { theme, changeTheme, brightness, setBrightness } = display;
  const trigger = useRef<HTMLButtonElement>(null);
  return <div ref={ref} className="relative" onKeyDown={e => {
    if (open && e.key === 'Escape') trigger.current?.focus();
  }}>
    <button type="button" ref={trigger} aria-label="Theme and brightness" title="Theme and brightness"
      className="btn-icon" aria-expanded={open} onClick={() => setOpen(!open)}>
      <Sun className="w-5 h-5" />
    </button>
    {open && <section aria-label="Display settings"
      className="absolute -right-20 top-full z-50 mt-2 w-72 max-w-[calc(100vw-2rem)] max-h-[calc(100dvh-9rem)] overflow-auto rounded-2xl border border-white/15 bg-obsidian-900 p-4 shadow-xl text-slate-100">
      <div className="flex items-center justify-between mb-3">
        <h2 className="font-bold text-lg">Display</h2>
        <button type="button" className="btn-icon" aria-label="Close display settings" onClick={() => { setOpen(false); trigger.current?.focus(); }}><X size={18} /></button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {themes.map(option => <button type="button" key={option.id} aria-pressed={theme === option.id}
          onClick={() => changeTheme(option.id)}
          className="flex items-center gap-2 rounded-xl border border-white/15 p-2 min-h-11 text-sm font-bold aria-pressed:border-gold-600 aria-pressed:bg-gold-500/10">
          <span className="grid place-items-center w-5 h-5 rounded-full border border-white/20"
            style={{ background: {dark:'#101914',chalk:'#f3f6f4',sky:'#cce7ff',sand:'#ffe4b7'}[option.id] }}>
            {theme === option.id && <Check size={14} color={theme === 'dark' ? '#fff' : '#142128'} />}
          </span>{option.label}
        </button>)}
      </div>
      <div className="flex items-center justify-between mt-5 text-sm font-bold">
        <span>App brightness</span><output>{brightness}%</output>
      </div>
      <div className="flex items-center gap-2 mt-2">
        <button type="button" className="btn-icon shrink-0 bg-white/5" aria-label="Decrease brightness" disabled={brightness <= min} onClick={() => setBrightness(brightness - step)}><Minus size={18} /></button>
        <input type="range" aria-label="App brightness" min={min} max={max} step={step} value={brightness}
          className="min-w-0 w-full accent-gold-500" onChange={e => setBrightness(e.target.valueAsNumber)} />
        <button type="button" className="btn-icon shrink-0 bg-white/5" aria-label="Increase brightness" disabled={brightness >= max} onClick={() => setBrightness(brightness + step)}><Plus size={18} /></button>
      </div>
      <button type="button" className="btn btn-ghost w-full mt-3" onClick={() => setBrightness(100)}>Reset to 100%</button>
    </section>}
  </div>;
}
