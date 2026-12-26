import { DisplayMenu, useDisplay } from './DisplayMenu';
import { Hint } from '../ui/kit';
import { qrDataUrl } from '../utils/qr';
import { notify } from '../ui/kit';
import { registrationPayment } from '../../shared/registrationPayment.js';
import { normalizeMobile, isUploadedImage, hasRegistrationDeadlinePassed } from '../../shared/registrationValidation.js';
import { getPaymentLinks } from '../../shared/paymentLinks.js';
import React, { useState, useRef } from 'react';
import {
  Tournament,
  Player,
  PlayerRole,
  PlayerCategory,
  CustomFormField,
} from '../types';
import { PlayerCard3D } from './PlayerCard3D';
import { processUploadedImage } from '../utils/imageUtils';
import {
  CheckCircle2,
  Upload,
  Calendar,
  DollarSign,
  AlertCircle,
  Trophy,
  ArrowRight,
  ArrowLeft,
  Shield,
  Zap,
  Sparkles,
  Award,
  Share2,
  Smartphone,
  Copy,
  Check,
  ExternalLink,
  Lock,
  QrCode,
  CreditCard,
  Image as ImageIcon,
  FileCheck,
} from 'lucide-react';

interface PublicRegistrationViewProps {
  tournament: Tournament;
  onBack: () => void;
  onRegisterPlayer: (player: Player, aadhaarPhoto?: string) => Promise<Player>;
}

export const PublicRegistrationView: React.FC<PublicRegistrationViewProps> = ({
  tournament,
  onBack,
  onRegisterPlayer,
}) => {
  const display = useDisplay();
  const registrationRules = (tournament.registrationRules || '').split(/\r?\n/)
    .map(line => line.trim().replace(/^[✔✓✅]\uFE0F?\s*/, '')).filter(Boolean);

  // Form State
  const [fullName, setFullName] = useState('');
  const [mobile, setMobile] = useState('');
  const [age, setAge] = useState('');
  const showStats = tournament.showRegistrationStats !== false;
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<PlayerRole | ''>('');
  const [battingStyle, setBattingStyle] = useState('');
  const [bowlingStyle, setBowlingStyle] = useState('');
  const [matches, setMatches] = useState(0);
  const [runs, setRuns] = useState(0);
  const [wickets, setWickets] = useState(0);
  const [strikeRate, setStrikeRate] = useState(0);
  const [basePrice, setBasePrice] = useState(tournament.defaultBasePrice || 20000);
  const [photoUrl, setPhotoUrl] = useState(
    ''
  );

  // Dynamic Custom Fields values: { fieldId: value }
  const [customValues, setCustomValues] = useState<Record<string, any>>({});

  // Payment State
  const [aadhaarPhoto, setAadhaarPhoto] = useState('');
  const [readingAadhaar, setReadingAadhaar] = useState(false);
  const [aadhaarError, setAadhaarError] = useState('');
  const showAadhaar = tournament.aadhaarUpload === 'optional' || tournament.aadhaarUpload === 'required';
  const [paymentScreenshotUrl, setPaymentScreenshotUrl] = useState('');
  const [paymentUtr, setPaymentUtr] = useState('');
  const [copiedGpay, setCopiedGpay] = useState(false);
  const [copiedUpi, setCopiedUpi] = useState(false);

  // Submission State
  const [submitted, setSubmitted] = useState(false);
  const [registeredPlayer, setRegisteredPlayer] = useState<Player | null>(null);
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [mobileNotice, setMobileNotice] = useState('');
  const [duplicateMobile, setDuplicateMobile] = useState('');
  const mobileCheckVersion = useRef(0);
  const checkMobile = async (value: string) => {
    const normalized = normalizeMobile(value);
    if (!/^[6-9]\d{9}$/.test(normalized)) return;
    const version = ++mobileCheckVersion.current;
    try {
      const response = await fetch(`/api/public/tournaments/${encodeURIComponent(tournament.id)}/registration-check`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mobile: normalized }),
      });
      const data = await response.json();
      if (version !== mobileCheckVersion.current || !response.ok) return;
      setDuplicateMobile(data.registered ? normalized : '');
      setMobileNotice(data.registered ? data.message : '');
    } catch { /* Submission always repeats the authoritative duplicate check. */ }
  };


  const customFields: CustomFormField[] = tournament.customFields || [];

  const handleCustomFieldChange = (fieldId: string, val: any) => {
    setCustomValues((prev) => ({ ...prev, [fieldId]: val }));
  };

  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      processUploadedImage(file, 960, (compressedUrl) => {
        setPhotoUrl(compressedUrl);
      });
    }
  };

  const handlePaymentScreenshotUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      processUploadedImage(file, 1280, (compressedUrl) => {
        setPaymentScreenshotUrl(compressedUrl);
      });
    }
  };

  const [manualPaymentApp, setManualPaymentApp] = useState('');
  const gpayNumber = tournament.gpayNumber || '';
  const upiId = tournament.upiId || '';
  const gpayName = tournament.gpayName || tournament.name || 'Tournament Organizer';
  const { enabled: isPaymentRequired, required: paymentRequired, amount: regFee } = registrationPayment(tournament);

  const paymentLinks = getPaymentLinks({ upiId, name: gpayName, amount: regFee, note: `${tournament.name} Player Entry Fee` }, navigator.userAgent);
  const upiDeepLink = paymentLinks?.upi || '';

  // Dynamic QR generator link fallback
  const generatedQrUrl = qrDataUrl(upiDeepLink);
  const activeQrUrl = tournament.gpayQrUrl || (paymentLinks ? generatedQrUrl : '');

  const handleCopyText = async (text: string, type: 'gpay' | 'upi') => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      notify('Could not copy. Select the displayed payment details to copy them.', 'warn');
      return;
    }
    if (type === 'gpay') {
      setCopiedGpay(true);
      setTimeout(() => setCopiedGpay(false), 2000);
    } else {
      setCopiedUpi(true);
      setTimeout(() => setCopiedUpi(false), 2000);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || readingAadhaar) return;
    if (!role || !battingStyle || !bowlingStyle) {
      setSubmitError('Choose your role, batting style and bowling style.');
      return;
    }
    if (tournament.aadhaarUpload === 'required' && !aadhaarPhoto) {
      setAadhaarError('Upload a masked Aadhaar photo to continue.');
      return;
    }
    if (duplicateMobile && duplicateMobile === normalizeMobile(mobile)) { setSubmitError(mobileNotice); return; }
    if (!fullName.trim() || !mobile.trim()) {
      notify('Enter your full name and mobile number.', 'warn');
      return;
    }

    if (!isUploadedImage(photoUrl)) { notify('Upload your photo to continue.', 'warn'); return; }
    if (!/^[6-9]\d{9}$/.test(normalizeMobile(mobile))) { notify('Enter a valid 10-digit mobile number.', 'warn'); return; }
    if (paymentRequired && !paymentScreenshotUrl) {
      notify('Upload your payment screenshot to continue.', 'warn');
      return;
    }

    const newPlayer: Player = {
      id: `ply-reg-${Date.now()}`,
      tournamentId: tournament.id,
      name: fullName.trim(),
      mobile: normalizeMobile(mobile),
      age: Number(age),
      ...(tournament.showRegistrationEmail === true && { email: email.trim() }),
      photoUrl,
      role,
      category: 'SET_A',
      basePrice: Number(basePrice),
      battingStyle,
      bowlingStyle,
      stats: showStats ? {
        matches: Number(matches),
        runs: Number(runs),
        wickets: Number(wickets),
        strikeRate: Number(strikeRate),
      } : { matches: 0, runs: 0, wickets: 0, strikeRate: 0 },
      status: 'AVAILABLE',
      approvalStatus: 'APPROVED',
      registeredAt: new Date().toISOString(),
      lotOrder: Math.floor(Math.random() * 900) + 100,
      customData: customValues,
      paymentScreenshotUrl: isPaymentRequired ? paymentScreenshotUrl : '',
      paymentUtr: isPaymentRequired ? paymentUtr.trim() : '',
      paymentStatus: !isPaymentRequired ? 'EXEMPT' : paymentScreenshotUrl ? 'PAID' : 'PENDING',
      paymentAmount: regFee,
    };

    setSubmitting(true);
    setSubmitError('');
    try {
      const saved = await onRegisterPlayer(newPlayer, showAadhaar && aadhaarPhoto || undefined);
      setAadhaarPhoto('');
      setRegisteredPlayer(saved);
      setSubmitted(true);
    } catch (error) {
      const message = (error as Error).message;
      setSubmitError(message);
      if (/already registered/i.test(message)) { setDuplicateMobile(normalizeMobile(mobile)); setMobileNotice(message); }
    } finally { setSubmitting(false); }
  };

  // Preview Player object for the live 3D card
  const previewPlayer: Player | null = role ? {
    id: 'preview-id',
    name: fullName.trim() || 'Your Name (Player Name)',
    photoUrl,
    role,
    category: 'SET_A',
    basePrice,
    battingStyle,
    bowlingStyle,
    stats: {
      matches: Number(matches) || 0,
      runs: Number(runs) || 0,
      wickets: Number(wickets) || 0,
      strikeRate: Number(strikeRate) || 0,
    },
    status: 'AVAILABLE',
    lotOrder: 99,
  } : null;

  // If already submitted, show only the registration confirmation
  if (submitted && registeredPlayer) {
    return (
      <div data-auction-theme={display.theme} className="min-h-screen bg-obsidian-950 text-white flex flex-col items-center justify-center p-4 sm:p-6 stadium-beam">
        <div className="max-w-lg w-full rounded-3xl p-8 bg-gradient-to-b from-obsidian-850 via-obsidian-900 to-obsidian-950 border-2 border-emerald-500/80 shadow-glow-emerald text-center space-y-6">
          <button type="button" onClick={onBack} className="shrink-0 inline-flex items-center gap-2 rounded-xl border border-white/15 px-3 py-2 text-sm font-bold text-white hover:bg-white/10">
            <ArrowLeft className="w-4 h-4" /> Back
          </button>
          <div className="w-20 h-20 rounded-full bg-emerald-500/20 border border-emerald-400/50 mx-auto flex items-center justify-center text-4xl ">
            🎉
          </div>

          <div>
            <span className="px-4 py-1.5 rounded-full text-xs font-black bg-emerald-500/20 text-emerald-400 border border-emerald-400/40">
              REGISTRATION CONFIRMED
            </span>
            <h2 className="text-3xl font-black text-white font-display mt-3">
              Congratulations, {registeredPlayer.name}!
            </h2>
            <p className="text-xs text-slate-300 mt-1">
              Your registration has been successfully submitted to the auction pool of <strong>{tournament.name}</strong>.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const deadlinePassed = hasRegistrationDeadlinePassed(tournament.registrationDeadline);
  if (tournament.registrationOpen === false || deadlinePassed) {
    return <main data-auction-theme={display.theme} className="min-h-screen bg-obsidian-950 text-white grid place-items-center p-4">
      <div className="panel max-w-lg p-6 sm:p-8 text-center space-y-3">
        <Lock aria-hidden="true" className="w-8 h-8 mx-auto text-gold-400" />
        <h1 className="font-display text-3xl font-extrabold">Registration is closed</h1>
        <p className="break-words text-slate-300">{tournament.name}</p>
        {deadlinePassed && <p className="text-sm text-slate-400">The sign-up deadline has passed.</p>}
        <button type="button" onClick={onBack} className="btn btn-ghost"><ArrowLeft className="w-4 h-4" />Back</button>
      </div>
    </main>;
  }

  return (
    <div data-auction-theme={display.theme} className="min-h-screen bg-obsidian-950 text-slate-100 flex flex-col justify-between selection:bg-gold-500 selection:text-black stadium-beam">
      {/* Top Tournament Header Bar */}
      <header className="p-4 sm:p-6 border-b border-white/10 glass-panel">
        <div className="max-w-6xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-gold-500 p-0.5 shadow-glow-gold flex items-center justify-center">
              <div className="w-full h-full bg-obsidian-950 rounded-[14px] flex items-center justify-center text-lg">
                🏏
              </div>
            </div>
            <div>
              <h1 className="text-base font-black text-white font-display">
                {tournament.name}
              </h1>
              <p className="caption text-[11px] text-gold-400 font-semibold">
                {tournament.season}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
          <DisplayMenu display={display} />
          <button type="button" onClick={onBack} className="shrink-0 inline-flex items-center gap-2 rounded-xl border border-white/15 px-3 py-2 text-sm font-bold text-white hover:bg-white/10">
            <ArrowLeft className="w-4 h-4" /> Back
          </button>
          </div>
        </div>
      </header>

      {/* Main Container: Split Form + Live Card Preview */}
      <main className="max-w-6xl w-full mx-auto p-4 sm:p-6 lg:p-8 flex-1">
        {/* Rules & Fee Banner */}
        <div className="p-5 rounded-3xl bg-gradient-to-r from-obsidian-850 via-obsidian-900 to-obsidian-850 border border-gold-400/40 shadow-glow-gold mb-8 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
            <span className="flex items-center gap-1.5 font-black text-gold-400">
              <Trophy className="w-4 h-4" />
              Player sign-up
            </span>

            <div className="flex items-center gap-3">
              {regFee > 0 ? (
                <span className="px-3 py-1 rounded-full font-black bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                  Entry Fee: ₹{regFee}
                </span>
              ) : null}

              {tournament.registrationDeadline && (
                <span className="px-3 py-1 rounded-full font-bold bg-white/10 text-slate-300">
                  Deadline: {tournament.registrationDeadline}
                </span>
              )}
            </div>
          </div>

          {tournament.instructions?.trim() && (
            <p className="whitespace-pre-wrap break-words text-base leading-relaxed text-slate-100">{tournament.instructions}</p>
          )}
          {registrationRules.length > 0 && (
            <section>
              <h2 className="font-bold text-gold-400">Registration rules</h2>
              <ul className="divide-y divide-white/10">
                {registrationRules.map((rule, index) => (
                  <li key={index} className="flex gap-3 py-3 text-base leading-relaxed text-slate-100">
                    <Check aria-hidden="true" className="mt-1 w-5 h-5 shrink-0 text-emerald-400" />
                    <span className="min-w-0 break-words">{rule}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {tournament.upiId && (
            <p className="break-words text-sm font-mono text-gold-400">UPI ID for Entry Fee: <strong>{tournament.upiId}</strong></p>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Left Form (7 Columns) */}
          <div className="lg:col-span-7">
            <form onSubmit={handleSubmit} className="p-6 sm:p-8 rounded-3xl glass-panel border border-white/10 space-y-6">
              <h2 className="text-xl font-black text-white font-display border-b border-white/10 pb-3">
                Your details
              </h2>

              {/* Step 1: Basic Identity */}
              <div className="space-y-4">
                <span className="text-xs font-bold text-gold-400 block">
                  1. About you
                </span>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="registration-name" className="text-xs font-bold text-slate-300 block mb-1">
                      Full Name <span className="text-red-400">*</span>
                    </label>
                    <input id="registration-name"
                      type="text" autoComplete="name"
                      required
                      placeholder="e.g. Priyesh Patel"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      className="w-full bg-obsidian-950 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white focus:border-gold-400 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label htmlFor="registration-mobile" className="text-xs font-bold text-slate-300 block mb-1">
                      WhatsApp number <span className="text-red-400">*</span>
                    </label>
                    <input id="registration-mobile"
                      type="tel" autoComplete="tel"
                      required
                      placeholder="+91 98250 12345"
                      value={mobile}
                      onChange={(e) => { mobileCheckVersion.current++; setMobile(e.target.value); setMobileNotice(''); setDuplicateMobile(''); setSubmitError(''); }}
                      onBlur={() => void checkMobile(mobile)}
                      aria-describedby="registration-mobile-notice"
                      aria-invalid={!!duplicateMobile}
                      className="w-full bg-obsidian-950 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white focus:border-gold-400 focus:outline-none font-mono"
                    />
                    <p id="registration-mobile-notice" role={mobileNotice ? 'alert' : undefined} className={`text-xs mt-2 ${mobileNotice ? 'text-rose-400' : 'text-slate-400'}`}>{mobileNotice || ''}</p>
                  </div>
                </div>

                <div>
                  <label htmlFor="registration-age" className="text-xs font-bold text-slate-300 block mb-1">
                    Age (years) <span className="text-red-400">*</span>
                  </label>
                  <input id="registration-age" type="number" inputMode="numeric" required min={1} max={120} step={1}
                    value={age} onChange={e => setAge(e.target.value)}
                    className="w-full bg-obsidian-950 border border-white/10 rounded-xl px-3.5 py-2 text-sm text-white focus:border-gold-400 focus:outline-none" />
                </div>

                {tournament.showRegistrationEmail === true && (
                  <div>
                    <label htmlFor="registration-email" className="text-xs font-bold text-slate-300 block mb-1">
                      Email (optional)
                    </label>
                    <input id="registration-email"
                      type="email" autoComplete="email"
                      placeholder="player@example.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full bg-obsidian-950 border border-white/10 rounded-xl px-3.5 py-2 text-sm text-white focus:border-gold-400 focus:outline-none"
                    />
                  </div>
                )}
              </div>

              {/* Step 2: Cricket Credentials */}
              <div className="space-y-4 pt-4 border-t border-white/10">
                <span className="text-xs font-bold text-gold-400 block">
                  2. Your game
                </span>

                <fieldset id="your-game" className="scroll-mt-6">
                  <legend className="text-xs font-bold text-slate-300 block mb-2">
                    Role *
                  </legend>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {[
                      { r: 'BATSMAN' as PlayerRole, l: 'Batsman', i: Zap },
                      { r: 'BOWLER' as PlayerRole, l: 'Bowler', i: Shield },
                      { r: 'ALL_ROUNDER' as PlayerRole, l: 'All-Rounder', i: Sparkles },
                      { r: 'WICKET_KEEPER' as PlayerRole, l: 'Wicket Keeper', i: Award },
                    ].map((item) => {
                      const Icon = item.i;
                      const isSel = role === item.r;
                      return (
                        <label key={item.r}
                          className={`cursor-pointer focus-within:ring-2 focus-within:ring-gold-500 p-3 rounded-xl border flex flex-col items-center justify-center gap-1.5 transition-all ${
                            isSel
                              ? 'border-gold-400 bg-gold-500/20 text-gold-300 shadow-glow-gold font-black'
                              : 'border-white/10 bg-white/[0.02] text-slate-400 hover:text-white'
                          }`}
                        >
                          <input type="radio" name="registration-role" required className="sr-only"
                            value={item.r} checked={isSel} onChange={() => setRole(item.r)} />
                          <Icon className="w-4 h-4" />
                          <span className="text-xs">{item.l}</span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="registration-batting" className="text-xs font-bold text-slate-300 block mb-1">
                      Batting Style *
                    </label>
                    <select required id="registration-batting"
                      value={battingStyle}
                      onChange={(e) => setBattingStyle(e.target.value)}
                      className="w-full bg-obsidian-950 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:border-gold-400 focus:outline-none"
                    >
                      <option value="" disabled>Choose batting style</option>
                      <option value="Right Hand Opening Batsman">Right Hand Opening</option>
                      <option value="Right Hand Middle Order">Right Hand Middle Order</option>
                      <option value="Right Hand Explosive Finisher">Right Hand Finisher</option>
                      <option value="Left Hand Opening Batsman">Left Hand Opening</option>
                      <option value="Left Hand Middle Order">Left Hand Middle Order</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor="registration-bowling" className="text-xs font-bold text-slate-300 block mb-1">
                      Bowling Style *
                    </label>
                    <select required id="registration-bowling"
                      value={bowlingStyle}
                      onChange={(e) => setBowlingStyle(e.target.value)}
                      className="w-full bg-obsidian-950 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:border-gold-400 focus:outline-none"
                    >
                      <option value="" disabled>Choose bowling style</option>
                      <option value="Right Arm Fast (Pace)">Right Arm Fast</option>
                      <option value="Right Arm Medium Swing">Right Arm Medium</option>
                      <option value="Right Arm Leg Spin">Right Arm Leg Spin</option>
                      <option value="Right Arm Off Break">Right Arm Off Break</option>
                      <option value="Left Arm Fast (Pace)">Left Arm Fast</option>
                      <option value="Left Arm Orthodox Spin">Left Arm Spin</option>
                      <option value="N/A">N/A (Pure Batsman/Keeper)</option>
                    </select>
                  </div>
                </div>

                {showStats && <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2">
                  <div>
                    <label htmlFor="registration-matches" className="caption text-[11px] font-bold text-slate-400 block mb-1">Matches</label>
                    <input id="registration-matches"
                      type="number" min={0}
                      value={matches}
                      onChange={(e) => setMatches(Number(e.target.value))}
                      className="w-full bg-obsidian-950 border border-white/10 rounded-lg p-1.5 text-xs text-white"
                    />
                  </div>
                  <div>
                    <label htmlFor="registration-runs" className="caption text-[11px] font-bold text-slate-400 block mb-1">Total Runs</label>
                    <input id="registration-runs"
                      type="number" min={0}
                      value={runs}
                      onChange={(e) => setRuns(Number(e.target.value))}
                      className="w-full bg-obsidian-950 border border-white/10 rounded-lg p-1.5 text-xs text-white"
                    />
                  </div>
                  <div>
                    <label htmlFor="registration-wickets" className="caption text-[11px] font-bold text-slate-400 block mb-1">Wickets</label>
                    <input id="registration-wickets"
                      type="number" min={0}
                      value={wickets}
                      onChange={(e) => setWickets(Number(e.target.value))}
                      className="w-full bg-obsidian-950 border border-white/10 rounded-lg p-1.5 text-xs text-white"
                    />
                  </div>
                  <div>
                    <label htmlFor="registration-strike-rate" className="caption text-[11px] font-bold text-slate-400 block mb-1">Strike Rate (SR)</label>
                    <input id="registration-strike-rate"
                      type="number" min={0}
                      step="any"
                      value={strikeRate}
                      onChange={(e) => setStrikeRate(Number(e.target.value))}
                      className="w-full bg-obsidian-950 border border-white/10 rounded-lg p-1.5 text-xs text-white"
                    />
                  </div>
                </div>}
              </div>

              {/* Step 3: Photo Upload */}
              <div className="space-y-3 pt-4 border-t border-white/10">
                <span className="text-xs font-bold text-gold-400 block">
                  3. Your photo *
                </span>
                <div className="p-4 rounded-2xl bg-white/[0.02] border border-dashed border-white/20 flex flex-col sm:flex-row items-center gap-4">
                  <img
                    src={photoUrl || "/player-placeholder.svg"}
                    alt="Preview"
                    className="w-20 h-20 rounded-2xl object-cover border-2 border-gold-400/50 shadow-md"
                  />
                  <div className="flex-1 space-y-1 text-center sm:text-left">
                    <label htmlFor="registration-photo" className="text-xs font-bold text-white">Upload a clear, front-facing photo</label>
                    <p className="caption text-[11px] text-slate-400">Passport-style, shown on the big screen.</p>
                    <input
                      type="file"
                      id="registration-photo"
                      accept="image/*"
                      onChange={handlePhotoUpload}
                      className="max-w-full text-xs text-slate-400 file:mr-3 file:py-1 file:px-3 file:rounded-xl file:border-0 file:text-xs file:font-bold file:bg-gold-500 file:text-black hover:file:bg-gold-400 cursor-pointer pt-1"
                    />
                  </div>
                </div>
              </div>

              {showAadhaar && (
                <section id="aadhaar-upload" className="space-y-3 pt-4 border-t border-white/10">
                  <label htmlFor="aadhaar-photo" className="block text-sm font-bold text-gold-400">
                    Masked Aadhaar card photo ({tournament.aadhaarUpload})
                  </label>
                  <p className="text-sm text-slate-300" id="aadhaar-help">
                    Upload a masked copy with the first 8 digits hidden. The organizer, admins and authorized committee members may view this for identity verification.
                  </p>
                  <input id="aadhaar-photo" type="file" accept="image/jpeg,image/png,image/webp"
                    aria-describedby="aadhaar-help" disabled={submitting || readingAadhaar}
                    required={tournament.aadhaarUpload === 'required' && !aadhaarPhoto}
                    className="w-full text-xs text-slate-300 file:mr-3 file:py-2 file:px-3 file:rounded-xl file:border-0 file:font-bold file:bg-gold-500 file:text-black"
                    onChange={event => {
                      const input = event.currentTarget;
                      const file = input.files?.[0];
                      if (!file) return;
                      setAadhaarPhoto('');
                      setAadhaarError('');
                      const fail = () => {
                        input.value = '';
                        setReadingAadhaar(false);
                        setAadhaarError('Choose a valid JPG, PNG or WebP photo up to 10 MB.');
                      };
                      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 10485760) return fail();
                      setReadingAadhaar(true);
                      processUploadedImage(file, 1600, url => {
                        setAadhaarPhoto(url);
                        setReadingAadhaar(false);
                      }, fail);
                    }} />
                  {readingAadhaar && <p role="status">Preparing photo…</p>}
                  {aadhaarError && <p role="alert" className="text-red-300">{aadhaarError}</p>}
                  {aadhaarPhoto && <>
                    <img src={aadhaarPhoto} className="max-h-44 rounded-xl" alt="Aadhaar upload preview" />
                    <button type="button" disabled={submitting} className="btn btn-ghost" onClick={() => {
                      setAadhaarPhoto('');
                      (document.getElementById('aadhaar-photo') as HTMLInputElement).value = '';
                    }}>Remove Aadhaar photo</button>
                  </>}
                </section>
              )}

              {/* Step 4: Dynamically Generated Custom Questions! */}
              {customFields.length > 0 && (
                <div className="space-y-4 pt-4 border-t border-white/10">
                  <span className="text-xs font-bold text-gold-400 block">
                    4. Additional Tournament Details
                  </span>

                  <div className="space-y-3">
                    {customFields.map((field) => {
                      if (!field.enabled) return null;
                      const val = customValues[field.id] ?? '';
                      const inputId = `registration-custom-${field.id}`;

                      return (
                        <div key={field.id}>
                          <label htmlFor={inputId} className="text-xs font-bold text-slate-300 block mb-1">
                            {field.label} {field.required && <span className="text-red-400">*</span>}
                          </label>

                          {field.helpText && (
                            <span className="caption text-[11px] text-slate-400 block mb-1">
                              {field.helpText}
                            </span>
                          )}

                          {field.type === 'text' && (
                            <input
                              type="text"
                              id={inputId}
                              required={field.required}
                              placeholder={field.placeholder || ''}
                              value={val}
                              onChange={(e) => handleCustomFieldChange(field.id, e.target.value)}
                              className="w-full bg-obsidian-950 border border-white/10 rounded-xl px-3.5 py-2 text-xs text-white focus:border-gold-400 focus:outline-none"
                            />
                          )}

                          {field.type === 'number' && (
                            <input
                              type="number"
                              id={inputId}
                              required={field.required}
                              placeholder={field.placeholder || ''}
                              value={val}
                              onChange={(e) => handleCustomFieldChange(field.id, e.target.value)}
                              className="w-full bg-obsidian-950 border border-white/10 rounded-xl px-3.5 py-2 text-xs text-white focus:border-gold-400 focus:outline-none font-mono"
                            />
                          )}

                          {field.type === 'select' && (
                            <select
                              id={inputId}
                              required={field.required}
                              value={val}
                              onChange={(e) => handleCustomFieldChange(field.id, e.target.value)}
                              className="w-full bg-obsidian-950 border border-white/10 rounded-xl px-3.5 py-2 text-xs text-white focus:border-gold-400 focus:outline-none"
                            >
                              <option value="">-- Select Option --</option>
                              {field.options?.map((opt) => (
                                <option key={opt} value={opt}>
                                  {opt}
                                </option>
                              ))}
                            </select>
                          )}

                          {field.type === 'textarea' && (
                            <textarea
                              rows={2}
                              id={inputId}
                              required={field.required}
                              placeholder={field.placeholder || ''}
                              value={val}
                              onChange={(e) => handleCustomFieldChange(field.id, e.target.value)}
                              className="w-full bg-obsidian-950 border border-white/10 rounded-xl p-3 text-xs text-white focus:border-gold-400 focus:outline-none resize-none"
                            />
                          )}

                          {field.type === 'checkbox' && (
                            <label className="flex items-center gap-2 text-xs text-slate-300 font-semibold cursor-pointer">
                              <input
                                type="checkbox"
                                id={inputId}
                                required={field.required}
                                checked={!!val}
                                onChange={(e) => handleCustomFieldChange(field.id, e.target.checked)}
                                className="rounded text-gold-500"
                              />
                              <span>I agree to the tournament rules.</span>
                            </label>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Step 5: Google Pay Payment & Verification */}
              {isPaymentRequired && (
                <div className="p-6 rounded-3xl bg-gradient-to-b from-obsidian-900 via-obsidian-900 to-obsidian-950 border-2 border-gold-400/40 shadow-glow-gold/30 space-y-6 relative overflow-hidden">
                  {/* Glowing header banner */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-white/10">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-blue-500 via-emerald-400 to-yellow-400 p-0.5 shadow">
                        <div className="w-full h-full bg-obsidian-950 rounded-[14px] flex items-center justify-center">
                          <Smartphone className="w-5 h-5 text-gold-400" />
                        </div>
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="caption text-[11px] font-black px-2 py-0.5 rounded-full bg-gold-500/20 text-gold-300 border border-gold-400/30">
                            STEP 5 • OFFICIAL PAYMENT
                          </span>
                          {paymentRequired && (
                            <span className="caption text-[11px] font-extrabold px-2 py-0.5 rounded-full bg-red-500/20 text-red-400 border border-red-500/30">
                              Mandatory
                            </span>
                          )}
                        </div>
                        <h3 className="text-lg font-black text-white font-display mt-0.5">
                          UPI Payment & Verification
                        </h3>
                      </div>
                    </div>

                    <div className="text-right">
                      <span className="caption text-[11px] text-slate-400 font-bold block">
                        Registration Fee
                      </span>
                      <span className="text-2xl font-black text-gold-400 font-mono">
                        ₹{regFee}
                      </span>
                    </div>
                  </div>

                  <p className="text-xs text-slate-300 leading-relaxed">
                    Transfer <strong>₹{regFee}</strong> to the <strong>Google Pay Scanner</strong> or <strong>Mobile Number</strong> below, then upload your transaction screenshot. Your registration is approved automatically after submission.
                  </p>

                  {/* Payment Details & QR Layout */}
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-stretch">
                    {/* Left: Google Pay QR Scanner Card (md:col-span-5) */}
                    <div className="md:col-span-5 p-4 rounded-2xl bg-obsidian-950 border border-white/10 flex flex-col items-center justify-between text-center relative group">
                      <div className="w-full flex items-center justify-between caption text-[11px] font-bold text-slate-400 mb-2">
                        <span className="flex items-center gap-1 text-gold-400">
                          <QrCode className="w-3.5 h-3.5" /> Scan & Pay with Any UPI App
                        </span>
                        <span className="text-emerald-400 font-mono font-bold">ALL UPI APPS</span>
                      </div>

                      {/* QR Box with Scan animation / Border */}
                      <div className="relative p-3 bg-white rounded-2xl shadow-2xl border-2 border-white/40 my-1 group-hover:scale-[1.02] transition-transform">
                        {activeQrUrl ? <img
                          src={activeQrUrl}
                          alt="Google Pay QR Code"
                          className="w-44 h-44 sm:w-48 sm:h-48 object-contain rounded-xl"
                          onError={(e) => {
                            (e.currentTarget as HTMLImageElement).src = `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 200 200"><rect width="200" height="200" fill="white"/><text x="50%" y="45%" text-anchor="middle" font-family="sans-serif" font-weight="bold" font-size="14" fill="black">GOOGLE PAY QR</text><text x="50%" y="60%" text-anchor="middle" font-family="sans-serif" font-weight="black" font-size="16" fill="%2310b981">₹${regFee}</text></svg>`;
                          }}
                        /> : <p className="w-44 p-4 text-sm text-slate-800">Payment QR unavailable. Contact the organizer for payment details.</p>}
                        <div className="absolute inset-x-3 top-3 h-0.5 bg-gradient-to-r from-transparent via-cyan-400 to-transparent opacity-75 animate-pulse" />
                      </div>

                      {/* Payee Info */}
                      <div className="w-full mt-3 pt-2 border-t border-white/10">
                        <span className="caption text-[11px] text-slate-400 block">
                          Payee Name
                        </span>
                        <span className="text-xs font-black text-white truncate block">
                          {gpayName}
                        </span>
                      </div>

                      {/* Deep Link Button for Mobile Users */}
                      {paymentLinks ? <>
                      <a
                        href={paymentLinks.googlePay}
                        className="w-full mt-2.5 py-2.5 px-3 rounded-xl bg-gradient-to-r from-blue-600 via-indigo-600 to-blue-500 hover:from-blue-500 hover:to-indigo-500 text-white font-black text-xs flex items-center justify-center gap-2 shadow active:scale-95 transition-all"
                      >
                        <Smartphone className="w-3.5 h-3.5" />
                        <span>Pay ₹{regFee.toLocaleString('en-IN')} with Google Pay</span>
                        <ExternalLink className="w-3 h-3 opacity-80" />
                      </a>
                      <div className="grid grid-cols-2 gap-2 w-full mt-2">
                        {(['BHIM', 'Paytm'] as const).map((app) => {
                          const link = app === 'BHIM' ? paymentLinks.bhim : paymentLinks.paytm;
                          const className = `py-3 px-2 rounded-xl text-white text-center text-xs font-black ${app === 'BHIM' ? 'bg-orange-600 hover:bg-orange-500' : 'bg-sky-600 hover:bg-sky-500'}`;
                          return link ? <a key={app} href={link} className={className}>Pay ₹{regFee.toLocaleString('en-IN')} with {app}</a> : <button key={app} type="button" onClick={() => setManualPaymentApp(app)} className={className}>{app} — QR / UPI ID</button>;
                        })}
                      </div>
                      {manualPaymentApp && <div role="status" className="w-full p-3 rounded-xl bg-white/5 text-xs text-slate-200 leading-relaxed">
                        Open {manualPaymentApp} manually → Send / Pay to UPI ID → enter <strong className="break-all">{upiId}</strong> → pay <strong>₹{regFee.toLocaleString('en-IN')}</strong> to {gpayName}. You can also scan this QR from another screen. Return here to upload the payment screenshot.
                      </div>}
                      {/Android/i.test(navigator.userAgent) && <a href={paymentLinks.upi} className="w-full py-2.5 text-center text-xs font-bold text-gold-300 underline">Pay with another UPI app</a>}
                      <p className="text-center"><Hint text="Buttons open your UPI app. If one does not open, scan the QR or copy the UPI ID, then come back and upload the screenshot." label="Payment help" /></p>
                      </> : <p className="mt-3 text-xs text-amber-300">Direct payment requires a valid UPI ID and a positive registration fee. Contact the organizer or use the displayed mobile number in your payment app.</p>}
                    </div>

                    {/* Right: GPay Number, UPI ID and Screenshot Upload (md:col-span-7) */}
                    <div className="md:col-span-7 flex flex-col justify-between space-y-4">
                      {/* 1. Google Pay Number & UPI copy rows */}
                      <div className="space-y-2.5">
                        {/* GPay Mobile Number */}
                        <div className="p-3 rounded-2xl bg-obsidian-950 border border-white/10 flex items-center justify-between">
                          <div>
                            <span className="caption text-[11px] text-slate-400 font-bold block">
                              Google Pay Number (Mobile)
                            </span>
                            <span className="text-sm font-black text-gold-400 font-mono tracking-wider">
                              {gpayNumber}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleCopyText(gpayNumber, 'gpay')}
                            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-white/10 hover:bg-white/15 text-slate-200 border border-white/10 active:scale-95 transition-all cursor-pointer"
                          >
                            {copiedGpay ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-emerald-400" />
                                <span className="text-emerald-400">Copied!</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" />
                                <span>Copy No.</span>
                              </>
                            )}
                          </button>
                        </div>

                        {/* UPI ID */}
                        <div className="p-3 rounded-2xl bg-obsidian-950 border border-white/10 flex items-center justify-between">
                          <div>
                            <span className="caption text-[11px] text-slate-400 font-bold block">
                              Google Pay UPI ID (VPA)
                            </span>
                            <span className="text-xs font-bold text-white font-mono truncate max-w-[200px] block">
                              {upiId}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleCopyText(upiId, 'upi')}
                            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-white/10 hover:bg-white/15 text-slate-200 border border-white/10 active:scale-95 transition-all cursor-pointer"
                          >
                            {copiedUpi ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-emerald-400" />
                                <span className="text-emerald-400">Copied!</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" />
                                <span>Copy UPI</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>

                      {/* 2. Mandatory Screenshot Upload Box */}
                      <div className="space-y-2">
                        <label className="text-xs font-bold text-slate-200 flex items-center justify-between">
                          <span className="flex items-center gap-1.5">
                            <ImageIcon className="w-4 h-4 text-emerald-400" />
                            Upload Payment Screenshot
                          </span>
                          <span className="caption text-[11px] font-extrabold text-amber-400">
                            * {paymentRequired ? 'Mandatory' : 'Optional'}
                          </span>
                        </label>

                        {paymentScreenshotUrl ? (
                          /* Uploaded Preview */
                          <div className="p-3 rounded-2xl bg-emerald-500/10 border-2 border-emerald-500/40 flex flex-col sm:flex-row items-center gap-3">
                            <img
                              src={paymentScreenshotUrl}
                              alt="Payment Screenshot"
                              className="w-20 h-20 sm:w-24 sm:h-24 rounded-xl object-contain bg-black/60 border border-emerald-400/40 shadow"
                            />
                            <div className="flex-1 text-center sm:text-left space-y-1">
                              <span className="inline-flex items-center gap-1 text-xs font-black text-emerald-400">
                                <CheckCircle2 className="w-4 h-4" />
                                Screenshot uploaded successfully!
                              </span>
                              <p className="caption text-[11px] text-slate-300">
                                The tournament committee can verify your payment screenshot and UTR. Player registration is approved automatically.
                              </p>
                              <label className="inline-block text-xs font-bold text-gold-400 hover:text-gold-300 underline cursor-pointer mt-1">
                                <span>Replace Screenshot</span>
                                <input
                                  type="file"
                                  accept="image/*"
                                  onChange={handlePaymentScreenshotUpload}
                                  className="hidden"
                                />
                              </label>
                            </div>
                          </div>
                        ) : (
                          /* Dropzone to Upload */
                          <label className="flex flex-col items-center justify-center p-5 rounded-2xl border-2 border-dashed border-gold-400/50 hover:border-gold-400 bg-gold-500/[0.03] hover:bg-gold-500/[0.07] cursor-pointer transition-all text-center group">
                            <div className="w-12 h-12 rounded-2xl bg-gold-500/10 border border-gold-400/30 flex items-center justify-center text-gold-400  transition-transform mb-2">
                              <Upload className="w-6 h-6" />
                            </div>
                            <span className="text-xs font-black text-white group-hover:text-gold-300 transition-colors">
                              Upload payment screenshot
                            </span>
                            <span className="caption text-[11px] text-slate-400 mt-0.5">
                              Google Pay Payment Success screen (JPG, PNG)
                            </span>
                            <span className="caption text-[11px] text-amber-400/90 font-semibold mt-2 px-2.5 py-0.5 rounded-full bg-amber-500/10 border border-amber-500/20">
                              {paymentRequired ? '⚠️ Screenshot required to complete registration' : 'Payment screenshot is optional'}
                            </span>
                            <input
                              type="file"
                              accept="image/*"
                              required={paymentRequired}
                              onChange={handlePaymentScreenshotUpload}
                              className="hidden"
                            />
                          </label>
                        )}
                      </div>

                      {/* 3. Transaction UTR / Ref Number */}
                      <div>
                        <label htmlFor="registration-utr" className="text-xs font-bold text-slate-300 block mb-1">
                          UTR number (optional)
                        </label>
                        <input id="registration-utr"
                          type="text" inputMode="numeric"
                          value={paymentUtr}
                          onChange={(e) => setPaymentUtr(e.target.value)}
                          placeholder="12-digit UPI reference"
                          className="w-full bg-obsidian-950 border border-white/10 rounded-xl px-3.5 py-2 text-xs font-mono text-white focus:border-gold-400 focus:outline-none"
                        />
                        <span className="caption text-[11px] text-slate-500 mt-1 block"></span>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Submit Button */}
              <div className="pt-4 border-t border-white/10 space-y-3">
                <p className="text-xs leading-relaxed text-slate-300">
                  The organizer may share your registration details and uploads with authorized tournament committee members for verification.
                </p>
                {submitError && <p role="alert" className="text-sm text-rose-400">{submitError}</p>}
                {paymentRequired && !paymentScreenshotUrl && (
                  <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center gap-2.5 text-xs text-amber-300">
                    <AlertCircle className="w-5 h-5 text-amber-400 shrink-0" />
                    <span>
                      <strong>Payment Screenshot Required:</strong> Please transfer ₹{regFee} to the Google Pay scanner above and upload the screenshot to submit.
                    </span>
                  </div>
                )}

                {!isUploadedImage(photoUrl) && <p role="status" className="text-xs text-amber-300">Add your photo to submit.</p>}
                <button
                  type="submit"
                  disabled={submitting || readingAadhaar || !!duplicateMobile || !isUploadedImage(photoUrl) || (paymentRequired && !paymentScreenshotUrl)}
                  className={`w-full py-4 rounded-2xl font-black text-sm flex items-center justify-center gap-2 transition-all ${
                    paymentRequired && !paymentScreenshotUrl
                      ? 'bg-white/10 text-slate-500 cursor-not-allowed border border-white/10 opacity-70'
                      : 'bg-gold-500 hover:bg-gold-400 text-black shadow-glow-gold active:scale-95 cursor-pointer'
                  }`}
                >
                  {paymentRequired && !paymentScreenshotUrl ? (
                    <>
                      <Lock className="w-4 h-4 text-amber-400" />
                      <span>Upload Screenshot to Submit</span>
                    </>
                  ) : (
                    <>
                      <span>{submitting ? 'Saving registration…' : 'Submit Official Registration'}</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
                <p className="caption text-[11px] text-slate-500 text-center"></p>
              </div>
            </form>
          </div>

          {/* Right Live 3D Auction Card Preview (5 Columns) */}
          <div className="lg:col-span-5 sticky top-6 space-y-4">
            <div className="p-4 rounded-2xl glass-panel border border-white/10 text-center">
              <span className="text-xs font-black text-gold-400 flex items-center justify-center gap-1.5 mb-1">
                <Sparkles className="w-4 h-4 text-gold-400" />
                LIVE 3D AUCTION CARD PREVIEW
              </span>
              <p className="caption text-[11px] text-slate-400">
                Your auction card
              </p>
            </div>

            <div className="flex justify-center">
              {previewPlayer ? <PlayerCard3D player={previewPlayer} showStats={showStats} isBigStage={false} /> : (
                <p className="text-sm text-slate-300">Choose your role to preview your card.</p>
              )}
            </div>
          </div>
        </div>
      </main>

      <footer className="p-4 border-t border-white/5 text-center text-xs text-slate-500 font-medium">
        {tournament.name} • Player Registration Powered by Cricket Auction Pro 2026
      </footer>
    </div>
  );
};
