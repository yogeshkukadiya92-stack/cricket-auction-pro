import React, { useEffect, useRef, useState } from 'react';
import { dbService } from '../services/dbService';
import {
  Database,
  Download,
  Upload,
  RefreshCw,
  Trash2,
  CheckCircle2,
  X,
  ShieldCheck,
  Server,
  FileCode,
  HardDrive,
} from 'lucide-react';

interface DatabaseBackupModalProps {
  isOpen: boolean;
  onClose: () => void;
  tournamentsCount: number;
  teamsCount: number;
  playersCount: number;
}

export const DatabaseBackupModal: React.FC<DatabaseBackupModalProps> = ({
  isOpen,
  onClose,
  tournamentsCount,
  teamsCount,
  playersCount,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [message, setMessage] = useState<{ text: string; type: 'success' | 'error' } | null>(null);

  const busy = importing || exporting;
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!isOpen || !dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, [isOpen]);
  if (!isOpen) return null;

  const handleExport = async () => {
    setExporting(true);
    setMessage(null);
    const success = await dbService.exportBackup();
    setExporting(false);
    if (success) {
      setMessage({ text: '✅ Database backup downloaded successfully!', type: 'success' });
    } else {
      setMessage({ text: 'Failed to download backup', type: 'error' });
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || busy) return;

    setImporting(true);
    setMessage(null);
    try {
      const json = JSON.parse(await file.text());
      if (!await dbService.importBackup(json)) {
        setMessage({ text: 'Could not restore the backup. Check the file and try again.', type: 'error' });
        setImporting(false);
        return;
      }
      window.location.reload();
    } catch {
      setImporting(false);
      setMessage({ text: 'Could not read this JSON backup file.', type: 'error' });
    }
  };

  return (
    <dialog ref={dialogRef} aria-labelledby="backup-title"
      onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
      className="m-auto w-full max-w-lg bg-transparent p-4 text-white backdrop:bg-obsidian-950/85 backdrop:backdrop-blur-md">
      <div className="relative rounded-3xl p-4 sm:p-8 bg-obsidian-900 border border-white/10 shadow-2xl space-y-6">
        {/* Header */}
        <div className="flex items-center justify-between pb-4 border-b border-white/10">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-emerald-500 to-teal-400 p-0.5 shadow-glow-emerald flex items-center justify-center">
              <div className="w-full h-full bg-obsidian-950 rounded-[14px] flex items-center justify-center text-xl text-emerald-400">
                <Database className="w-6 h-6" />
              </div>
            </div>
            <div>
              <h2 id="backup-title" className="text-4xl font-extrabold leading-tight text-white font-display">
                Backup
              </h2>
            </div>
          </div>
          <button
            type="button" aria-label="Close backup" disabled={busy} onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Status Card */}
        <div className="p-4 rounded-2xl bg-white/[0.02] border border-white/5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-x-2">
            <span className="text-xs font-bold text-slate-400 flex items-center gap-1.5">
              <Server className="w-4 h-4 text-emerald-400" />
              Engine Status:
            </span>
            <span className="px-2.5 py-0.5 rounded-full caption text-[11px] font-black bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
              {dbService.isConnected ? 'CONNECTED' : 'CONNECTION UNAVAILABLE'}
            </span>
          </div>

          <div className="text-xs text-slate-300 font-mono bg-obsidian-950 p-2.5 rounded-xl border border-white/5 space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-x-2">
              <span className="text-slate-400">Database Engine:</span>
              <span className="text-white font-bold">PostgreSQL</span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-x-2">
              <span className="text-slate-400">Storage:</span>
              <span className="text-gold-400">Server PostgreSQL database</span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-x-2">
              <span className="text-slate-400">Data Records:</span>
              <span className="text-emerald-400">
                {tournamentsCount} Tournaments • {teamsCount} Teams • {playersCount} Players
              </span>
            </div>
          </div>
        </div>

        {message && (
          <div
            role={message.type === 'error' ? 'alert' : 'status'}
            className={`p-3 rounded-xl text-xs font-semibold ${
              message.type === 'success'
                ? 'bg-emerald-500/10 border border-emerald-500/30 text-emerald-400'
                : 'bg-red-500/10 border border-red-500/30 text-red-400'
            }`}
          >
            {message.text}
          </div>
        )}

        {/* Action Buttons */}
        <div className="space-y-3">
          {/* Download Backup */}
          <button
            onClick={handleExport}
            disabled={busy}
            className="w-full py-3 px-4 rounded-xl text-xs font-black bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-black shadow-glow-emerald flex items-center justify-center gap-2 transition-all active:scale-95"
          >
            <Download className="w-4 h-4" />
            <span>{exporting ? 'Generating Backup...' : 'Download Full Database Backup (JSON)'}</span>
          </button>

          <button type="button" disabled={busy} onClick={() => fileInput.current?.click()}
            className="btn btn-ghost w-full whitespace-normal">
            <Upload className="w-4 h-4 text-gold-400" />
            {importing ? 'Restoring backup…' : 'Upload backup file'}
          </button>
          <input ref={fileInput} type="file" accept=".json,application/json" hidden onChange={handleFileUpload} />
        </div>
      </div>
    </dialog>
  );
};
