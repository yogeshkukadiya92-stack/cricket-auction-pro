import React from 'react';
import { Download, Share2 } from 'lucide-react';
import { AuctionRules, Player, Team } from '../types';
import { ModalClose } from '../ui/kit';
import { formatAuctionPrice } from '../utils/currency';
import { renderTeamSquadImage } from '../utils/teamSquadImage';

interface SquadShareDialogProps {
  team: Team;
  squad: Player[];
  tournamentName: string;
  season: string;
  currency: AuctionRules['currency'];
  onClose: () => void;
}

function isShareLink(value: string) {
  if (!value.trim()) return true;
  try {
    const url = new URL(value.trim());
    return ['http:', 'https:'].includes(url.protocol) && !/\s/.test(value.trim());
  } catch {
    return false;
  }
}

export function SquadShareDialog(props: SquadShareDialogProps) {
  const { onClose } = props;
  // Keep the message and banner tied to the same auction snapshot while composing.
  const [{ team, squad, tournamentName, season, currency }] = React.useState(props);
  const dialog = React.useRef<HTMLDialogElement>(null);
  const headingId = React.useId();
  const [joinLink, setJoinLink] = React.useState('');
  const [groupLink, setGroupLink] = React.useState('');
  const [banner, setBanner] = React.useState<{ file: File; url: string }>();
  const [renderFailed, setRenderFailed] = React.useState(false);
  const [shareFailed, setShareFailed] = React.useState(false);

  React.useEffect(() => {
    dialog.current?.showModal();
  }, []);

  React.useEffect(() => {
    let cancelled = false;
    let url: string | undefined;
    renderTeamSquadImage(team, squad, (price) => formatAuctionPrice(price, currency), tournamentName)
      .then((blob) => {
        if (cancelled) return;
        const name = team.name.replace(/[\\/:*?"<>|]/g, '_');
        const file = new File([blob], `${name} - Squad.png`, { type: 'image/png' });
        url = URL.createObjectURL(file);
        setBanner({ file, url });
      })
      .catch(() => {
        if (!cancelled) setRenderFailed(true);
      });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [team, squad, currency, tournamentName]);

  const message = [
    `🏏 *Welcome to the ${team.name} squad!*`,
    `You’ve been selected to play for *${team.name}* in ${season ? `${season} of the ` : ''}*${tournamentName}*. Check out the attached banner to meet your teammates!`,
    joinLink.trim() && `✅ *Join our squad*\n${joinLink.trim()}`,
    groupLink.trim() && `💬 *Join the ${team.name} WhatsApp group*\n${groupLink.trim()}`,
    'See you on the field! 🏏',
  ].filter(Boolean).join('\n\n');

  const validLinks = isShareLink(joinLink) && isShareLink(groupLink);
  const shareData = banner && { files: [banner.file], text: message };
  const canShare = Boolean(shareData && navigator.share && navigator.canShare?.(shareData));

  const share = async () => {
    if (!shareData || !validLinks) return;
    try {
      await navigator.share(shareData);
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) setShareFailed(true);
    }
  };

  return (
    <dialog ref={dialog} onClose={onClose} aria-labelledby={headingId}
      className="m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-4xl overflow-y-auto rounded-2xl border border-white/10 bg-obsidian-900 p-4 text-white backdrop:bg-black/75 sm:p-6 print:hidden">
      <div className="mb-4 flex items-center justify-between gap-4">
        <h2 id={headingId} className="text-xl font-bold">Share {team.name} squad</h2>
        <ModalClose onClick={() => dialog.current?.close()} />
      </div>
      <div className="grid gap-5 md:grid-cols-2">
        <div className="min-w-0 rounded-xl bg-black/25 p-3">
          {banner ? (
            <img src={banner.url} alt={`${team.name} squad banner`} className="mx-auto max-h-96 max-w-full object-contain" />
          ) : (
            <p role="status" className="text-sm text-slate-300">{renderFailed ? 'Could not create the banner. Close this window and try again.' : 'Creating squad banner…'}</p>
          )}
        </div>
        <div className="min-w-0 space-y-3">
          <label className="block text-sm font-semibold">
            Join our squad link
            <input autoFocus type="url" value={joinLink} onChange={(event) => setJoinLink(event.target.value)}
              aria-invalid={!isShareLink(joinLink)} placeholder="https://…" className="mt-1 w-full rounded-lg border border-white/20 bg-black/25 px-3 py-2" />
          </label>
          <label className="block text-sm font-semibold">
            WhatsApp group link
            <input type="url" value={groupLink} onChange={(event) => setGroupLink(event.target.value)}
              aria-invalid={!isShareLink(groupLink)} placeholder="https://chat.whatsapp.com/…" className="mt-1 w-full rounded-lg border border-white/20 bg-black/25 px-3 py-2" />
          </label>
          {!validLinks && <p role="status" className="text-sm text-red-400">Enter complete links starting with https:// or http://.</p>}
          <label className="block text-sm font-semibold">
            Message preview
            <textarea readOnly value={message} rows={9} className="mt-1 w-full rounded-lg border border-white/20 bg-black/25 px-3 py-2 font-normal" />
          </label>
          {banner && (
            <div className="flex flex-wrap gap-2">
              <a href={banner.url} download={banner.file.name} className="btn btn-ghost">
                <Download className="h-4 w-4" /> Download banner
              </a>
              {canShare && !shareFailed ? (
                <button type="button" onClick={share} disabled={!validLinks} className="btn btn-primary">
                  <Share2 className="h-4 w-4" /> Share banner and message
                </button>
              ) : validLinks && (
                <a href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer" className="btn btn-primary">
                  <Share2 className="h-4 w-4" /> Open WhatsApp message
                </a>
              )}
            </div>
          )}
          {banner && (!canShare || shareFailed) && (
            <p className="text-sm text-slate-300">Download the banner, then attach it to the prefilled WhatsApp message before sending.</p>
          )}
        </div>
      </div>
    </dialog>
  );
}
