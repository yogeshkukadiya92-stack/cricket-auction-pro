import React from 'react';
import { Copy, Download, MessageCircle, Share2 } from 'lucide-react';
import { normalizeMobile } from '../../shared/registrationValidation.js';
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

function normalizeShareLink(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (/\s/.test(trimmed)) return null;

  // Invite links are often copied as a hostname and path.
  const absolute = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(absolute);
    if (!url.hostname.includes('.') || url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

function whatsappRecipient(mobile: string): string {
  const compact = mobile.replace(/[\s().-]/g, '');
  if (/^(?:\+|00)[1-9]\d{7,14}$/.test(compact)) return compact.replace(/^(?:\+|00)/, '');
  if (!/^\d+$/.test(compact)) return '';
  const local = normalizeMobile(compact);
  return /^[6-9]\d{9}$/.test(local) ? `91${local}` : '';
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
  const [copyStatus, setCopyStatus] = React.useState('');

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

  const squadUrl = normalizeShareLink(joinLink);
  const groupUrl = normalizeShareLink(groupLink);
  const message = [
    `🏏 *Welcome to the ${team.name} squad!*`,
    `You’ve been selected to play for *${team.name}* in ${season ? `${season} of the ` : ''}*${tournamentName}*. Check out the attached banner to meet your teammates!`,
    squadUrl && `✅ *Join our squad*\n${squadUrl}`,
    groupUrl && `💬 *Join the ${team.name} WhatsApp group*\n${groupUrl}`,
    'See you on the field! 🏏',
  ].filter(Boolean).join('\n\n');

  const validLinks = squadUrl !== null && groupUrl !== null;
  const ownerMobile = team.ownerMobile?.trim() || '';
  const recipient = whatsappRecipient(ownerMobile);
  const whatsAppUrl = `https://wa.me/${recipient}?text=${encodeURIComponent(message)}`;
  const shareData = banner && { files: [banner.file], text: message };
  const canShare = Boolean(shareData && navigator.share && navigator.canShare?.(shareData));
  const canCopyBanner = Boolean(navigator.clipboard?.write && typeof ClipboardItem !== 'undefined');

  const copyBanner = async () => {
    if (!banner) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': banner.file })]);
      setCopyStatus('Banner copied. Paste it into the WhatsApp chat.');
    } catch {
      setCopyStatus('Could not copy the banner. Download it and attach it in WhatsApp.');
    }
  };

  const share = async () => {
    if (!shareData || !validLinks) return;
    setShareFailed(false);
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
            <input autoFocus type="text" inputMode="url" value={joinLink} onChange={(event) => setJoinLink(event.target.value)}
              aria-invalid={squadUrl === null} placeholder="https://…" className="mt-1 w-full rounded-lg border border-white/20 bg-black/25 px-3 py-2" />
          </label>
          <label className="block text-sm font-semibold">
            WhatsApp group link
            <input type="text" inputMode="url" value={groupLink} onChange={(event) => setGroupLink(event.target.value)}
              aria-invalid={groupUrl === null} placeholder="https://chat.whatsapp.com/…" className="mt-1 w-full rounded-lg border border-white/20 bg-black/25 px-3 py-2" />
          </label>
          {!validLinks && <p role="status" className="text-sm text-red-400">Enter a valid link, such as cricheroes.com/invite-team/…</p>}
          <label className="block text-sm font-semibold">
            Message preview
            <textarea readOnly value={message} rows={9} className="mt-1 w-full rounded-lg border border-white/20 bg-black/25 px-3 py-2 font-normal" />
          </label>
          {recipient && <p className="text-sm text-slate-300">To {team.ownerName || 'team owner'} · +{recipient}</p>}
          {ownerMobile && !recipient && <p className="text-sm text-slate-300">Check the owner’s mobile number in Teams, or choose a contact in WhatsApp.</p>}
          <div className="flex flex-wrap gap-2">
            {validLinks ? (
              <a href={whatsAppUrl} target="_blank" rel="noopener noreferrer" className="btn btn-primary">
                <MessageCircle className="h-4 w-4" /> Send on WhatsApp
              </a>
            ) : (
              <button type="button" disabled className="btn btn-primary">
                <MessageCircle className="h-4 w-4" /> Send on WhatsApp
              </button>
            )}
            {banner && canCopyBanner && (
              <button type="button" onClick={copyBanner} className="btn btn-ghost">
                <Copy className="h-4 w-4" /> Copy banner
              </button>
            )}
            {banner && (
              <a href={banner.url} download={banner.file.name} className="btn btn-ghost">
                <Download className="h-4 w-4" /> Download banner
              </a>
            )}
            {canShare && (
              <button type="button" onClick={share} disabled={!validLinks} className="btn btn-ghost">
                <Share2 className="h-4 w-4" /> Share banner and message
              </button>
            )}
          </div>
          {banner && (
            <p className="text-sm text-slate-300">
              {canCopyBanner ? 'Copy the banner and paste it into WhatsApp before sending.' : 'Download the banner and attach it in WhatsApp before sending.'}
            </p>
          )}
          {copyStatus && <p role="status" className="text-sm text-slate-300">{copyStatus}</p>}
          {shareFailed && <p role="alert" className="text-sm text-red-400">Sharing failed. Open WhatsApp and attach the banner there.</p>}
        </div>
      </div>
    </dialog>
  );
}
