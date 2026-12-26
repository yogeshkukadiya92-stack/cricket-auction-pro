import { committeeSchema, registerCommitteeRoutes } from './committeeRoutes.js';
import {sendLotAlerts} from './mobilePlayer.js';
import { registerLiveFeed } from "./liveFeed.js";
import { registrationPayment } from '../shared/registrationPayment.js';
import { mediaColumns, projectMedia, restoreMedia, compactLiveState, registerRecordMedia } from './recordMedia.js';
import { bootstrapPlayersSql, projectPlayerMedia, restorePlayerMedia, registerBootstrapMedia } from './bootstrapMedia.js';
import compression from 'compression';
import { sendConditionalJson } from './conditionalJson.js';
import { mountStaticFrontend } from './staticFrontend.js';
import { registerSnapshotRoutes } from './snapshotRoutes.js';
import { getWhatsAppConfiguration, startSoldWhatsAppWorker } from './soldWhatsApp.js';
import { registerAuctionRoutes } from './auctionRoutes.js';
import { registerAuctionUpdates } from './auctionUpdates.js';
import { hasRegisteredMobile, ALREADY_REGISTERED, registerRegistrationIdentityRoutes } from './registrationIdentity.js';
import { registerPlayerCorrectionRoutes } from './playerCorrectionRoutes.js';
import { prepareAadhaar } from './registrationAadhaar.js';
import { compressRecordImages } from './imageCompression.js';
import { registerPublicSummaryRoutes } from './publicSummaryRoutes.js';
import { approveRegistration, migrateAutomaticApproval } from '../shared/playerApproval.js';
import { registerPublicDirectoryRoutes } from './publicDirectoryRoutes.js';
import { registerOrganizerAccountRoutes } from './organizerAccountRoutes.js';
import { registerRegistrationRoutes } from './registrationRoutes.js';
import { normalizeMobile, isUploadedImage, hasRegistrationDeadlinePassed } from '../shared/registrationValidation.js';
import { migratePlayerAccounts, provisionPlayerAccount, registerPlayerRoutes } from './playerRoutes.js';
import express from 'express';
import cookieParser from 'cookie-parser';
import bcrypt from 'bcryptjs';
import pg from 'pg';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 10, connectionTimeoutMillis: 5000, statement_timeout: 15000, idleTimeoutMillis: 30000 });
const app = express();
app.disable('x-powered-by');
// Compress large bootstrap responses and static bundles during transfer.
// Level 4 keeps the origin CPU low on big roster payloads with almost no
// size penalty versus the default level.
app.use(compression({ threshold: 1024, level: 4 }));
app.set('trust proxy', 1);
// Backups embed uploaded photos, so a restore can be far larger than a normal save.
app.use('/api/db/import', express.json({ limit: '200mb' }));
app.use(express.json({ limit: '6mb' }));
app.use((_req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=()' });
  next();
});
app.use(cookieParser());
const cookieName = '__Host-cap_session';
const hashToken = (value) => createHash('sha256').update(value).digest('hex');
const sessionAge = 7 * 24 * 60 * 60 * 1000;
const rate = new Map();
const bad = (res, status, error) => res.status(status).json({ success: false, error });
const object = (value) => value && typeof value === 'object' && !Array.isArray(value);

const safeImage = value => !value || typeof value === 'string' && value.length <= 2_000_000 && (
  /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(value) ||
  /^https?:\/\/[^\s]+$/.test(value) || /^\/(?!\/)[^\s]*$/.test(value)
);

async function migrate() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS organizers (
      id uuid PRIMARY KEY, name text NOT NULL, email text NOT NULL UNIQUE,
      password_hash text NOT NULL, role text NOT NULL DEFAULT 'ORGANIZER',
      status text NOT NULL DEFAULT 'ACTIVE', created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash text PRIMARY KEY, organizer_id uuid NOT NULL REFERENCES organizers(id) ON DELETE CASCADE,
      expires_at timestamptz NOT NULL
    );
    CREATE INDEX IF NOT EXISTS sessions_organizer_idx ON sessions(organizer_id);
    CREATE TABLE IF NOT EXISTS tournaments (
      id text PRIMARY KEY, organizer_id uuid NOT NULL REFERENCES organizers(id) ON DELETE CASCADE,
      data jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS tournaments_organizer_idx ON tournaments(organizer_id);
    ${committeeSchema}
    CREATE TABLE IF NOT EXISTS teams (
      tournament_id text NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
      id text NOT NULL, data jsonb NOT NULL, PRIMARY KEY(tournament_id,id)
    );
    CREATE TABLE IF NOT EXISTS players (
      tournament_id text NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
      id text NOT NULL, data jsonb NOT NULL, PRIMARY KEY(tournament_id,id)
    );
    CREATE TABLE IF NOT EXISTS registration_aadhaar (
      tournament_id text NOT NULL, player_id text NOT NULL, photo bytea NOT NULL,
      PRIMARY KEY (tournament_id, player_id),
      FOREIGN KEY (tournament_id, player_id) REFERENCES players(tournament_id, id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS player_profiles (
      mobile text PRIMARY KEY, data jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS deleted_players (
      tournament_id text NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
      id text NOT NULL, data jsonb NOT NULL, deleted_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(tournament_id,id)
    );
    CREATE TABLE IF NOT EXISTS organizer_settings (
      organizer_id uuid PRIMARY KEY REFERENCES organizers(id) ON DELETE CASCADE,
      rules jsonb, live_state jsonb
    );
    CREATE TABLE IF NOT EXISTS tournament_live_state (
      tournament_id text PRIMARY KEY REFERENCES tournaments(id) ON DELETE CASCADE,
      data jsonb NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sold_whatsapp_outbox (
      event_id uuid PRIMARY KEY, tournament_id text NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
      player_id text NOT NULL, payload jsonb, status text NOT NULL DEFAULT 'pending',
      attempts integer NOT NULL DEFAULT 0, available_at timestamptz NOT NULL DEFAULT now(), claimed_at timestamptz
    );
    CREATE INDEX IF NOT EXISTS sold_whatsapp_pending_idx ON sold_whatsapp_outbox(available_at) WHERE status='pending';
    UPDATE tournaments t SET data=jsonb_set(t.data,'{rules}',s.rules)
      FROM organizer_settings s WHERE s.organizer_id=t.organizer_id AND s.rules IS NOT NULL AND NOT (t.data ? 'rules');
  `);
  await migrateAutomaticApproval(pool);
  const existingPlayers = await pool.query("SELECT p.tournament_id,p.id,p.data FROM players p LEFT JOIN player_profiles pp ON pp.mobile=p.data->>'mobile' WHERE p.data->>'mobile' IS NOT NULL AND (pp.mobile IS NULL OR p.data->>'mobile' !~ '^[6-9][0-9]{9}$') ORDER BY p.data->>'registeredAt' NULLS FIRST");
  for (const {data: player, tournament_id: tournamentId, id: playerId} of existingPlayers.rows) {
    await savePlayerProfile(pool, player);
    const normalized = normalizeMobile(player.mobile);
    if (/^[6-9]\d{9}$/.test(normalized) && normalized !== player.mobile) await pool.query("UPDATE players SET data=jsonb_set(data,'{mobile}',$3::jsonb) WHERE tournament_id=$1 AND id=$2", [tournamentId, playerId, JSON.stringify(normalized)]);
  }
  await pool.query("CREATE INDEX IF NOT EXISTS players_mobile_lookup ON players ((data->>'mobile'))");
  await migratePlayerAccounts(pool);
}

async function savePlayerProfile(client, player) {
  const mobile = normalizeMobile(player.mobile);
  if (!/^[6-9]\d{9}$/.test(mobile)) return;
  const data = { name: player.name, photoUrl: player.photoUrl, role: player.role, battingStyle: player.battingStyle, bowlingStyle: player.bowlingStyle, city: player.city, email: player.email, stats: player.stats, registeredAt: player.registeredAt || '1970-01-01T00:00:00.000Z' };
  await client.query("INSERT INTO player_profiles(mobile,data) VALUES($1,$2) ON CONFLICT(mobile) DO UPDATE SET data=excluded.data,updated_at=now() WHERE excluded.data->>'registeredAt' >= coalesce(player_profiles.data->>'registeredAt','') AND player_profiles.data IS DISTINCT FROM excluded.data", [mobile, data]);
}

// Each route has its own budget per address. Everyone at a venue often shares one
// public IP, so a crowd registering must not lock the organizer out of signing in.
const openRouteLimit = /registration-check|\/register$|player-profile/;
function limit(req, res, next) {
  const now = Date.now();
  if (rate.size > 50_000) for (const [key, entry] of rate) if (now > entry.reset) rate.delete(key);
  const route = req.route?.path || req.path;
  const key = `${req.ip}|${route}`;
  const entry = rate.get(key) || { count: 0, reset: now + 15 * 60_000 };
  if (now > entry.reset) { entry.count = 0; entry.reset = now + 15 * 60_000; }
  rate.set(key, entry);
  if (++entry.count > (openRouteLimit.test(route) ? 600 : 30)) return bad(res, 429, 'Too many attempts. Please try later.');
  next();
}

app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    if (process.env.APP_ORIGIN && req.get('origin') !== process.env.APP_ORIGIN) return bad(res, 403, 'Invalid request origin');
    if (!req.is('application/json')) return bad(res, 415, 'JSON is required');
  }
  next();
});

async function session(res, user) {
  const token = randomBytes(32).toString('base64url');
  await pool.query('INSERT INTO sessions(token_hash,organizer_id,expires_at) VALUES($1,$2,now()+interval \'7 days\')', [hashToken(token), user.id]);
  res.cookie(cookieName, token, { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: sessionAge });
  res.json({ success: true, user: { id: user.id, name: user.name, email: user.email, role: user.role, status: user.status } });
}

async function requireUser(req, res, next) {
  const token = req.cookies[cookieName];
  if (!token) return bad(res, 401, 'Please sign in');
  const result = await pool.query(`SELECT o.id,o.name,o.email,o.role,o.status FROM sessions s JOIN organizers o ON o.id=s.organizer_id WHERE s.token_hash=$1 AND s.expires_at>now() AND o.status='ACTIVE'`, [hashToken(token)]);
  if (!result.rowCount) return bad(res, 401, 'Please sign in');
  req.user = result.rows[0];
  next();
}

function requireAdmin(req, res, next) {
  if (req.user.role !== 'ADMIN') return bad(res, 403, 'Administrator access required');
  next();
}

async function owns(tournamentId, userId, client = pool) {
  const result = await client.query(`SELECT id FROM tournaments WHERE id=$1 AND (organizer_id=$2 OR EXISTS (SELECT 1 FROM organizers WHERE id=$2 AND role='ADMIN'))${client !== pool ? ' FOR UPDATE' : ''}`, [tournamentId, userId]);
  return result.rowCount > 0;
}

app.post('/api/auth/register', limit, async (req, res) => {
  const name = String(req.body?.name || '').trim();
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (!name || name.length > 100 || !/^\S+@\S+\.\S+$/.test(email) || email.length > 255 || (!/^\d{5}$/.test(password) && password.length < 12) || password.length > 128) return bad(res, 400, 'Enter a name, valid email and password of exactly 5 digits or at least 12 characters');
  try {
    const result = await pool.query('INSERT INTO organizers(id,name,email,password_hash) VALUES($1,$2,$3,$4) RETURNING id,name,email,role,status', [randomUUID(), name, email, await bcrypt.hash(password, 12)]);
    await session(res, result.rows[0]);
  } catch (error) {
    if (error.code === '23505') return bad(res, 409, 'Email already registered');
    throw error;
  }
});

app.post('/api/auth/login', limit, async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const result = await pool.query('SELECT * FROM organizers WHERE email=$1', [email]);
  if (!result.rowCount || !await bcrypt.compare(String(req.body?.password || ''), result.rows[0].password_hash)) return bad(res, 401, 'Invalid email or password');
  if (req.body?.loginAs === 'ADMIN' && result.rows[0].role !== 'ADMIN') return bad(res, 403, 'Administrator account required. Use Organizer Login for your account.');
  if (result.rows[0].status !== 'ACTIVE') return bad(res, 403, 'Account is blocked');
  await session(res, result.rows[0]);
});

registerOrganizerAccountRoutes(app, { pool, requireUser, limit, bcrypt, hashToken, cookieName });

app.get('/api/auth/me', requireUser, (req, res) => res.json({ success: true, user: req.user }));
app.post('/api/auth/logout', requireUser, async (req, res) => {
  await pool.query('DELETE FROM sessions WHERE token_hash=$1', [hashToken(req.cookies[cookieName])]);
  res.clearCookie(cookieName, { httpOnly: true, secure: true, sameSite: 'lax', path: '/' });
  res.json({ success: true });
});

app.get('/api/admin/users', requireUser, requireAdmin, async (_req, res) => {
  const result = await pool.query(`SELECT o.id,o.name,o.email,o.role,o.status,o.created_at,
    count(t.id)::integer AS tournaments_count FROM organizers o
    LEFT JOIN tournaments t ON t.organizer_id=o.id
    GROUP BY o.id ORDER BY o.created_at DESC`);
  res.json({ success: true, users: result.rows.map(({ created_at, tournaments_count, ...user }) => ({ ...user, createdAt: created_at, tournamentsCount: tournaments_count })) });
});

app.get('/api/admin/stats', requireUser, requireAdmin, async (_req, res) => {
  const result = await pool.query(`SELECT
    (SELECT count(*)::integer FROM organizers WHERE role='ORGANIZER') AS users_count,
    (SELECT count(*)::integer FROM tournaments) AS tournaments_count,
    (SELECT count(*)::integer FROM tournaments WHERE data->>'status'='LIVE') AS live_tournaments_count,
    (SELECT count(*)::integer FROM teams) AS teams_count,
    (SELECT count(*)::integer FROM players) AS players_count,
    (SELECT count(*)::integer FROM players WHERE data->>'status'='SOLD') AS sold_players_count`);
  const { users_count, tournaments_count, live_tournaments_count, teams_count, players_count, sold_players_count } = result.rows[0];
  res.json({ success: true, stats: { usersCount: users_count, tournamentsCount: tournaments_count, liveTournamentsCount: live_tournaments_count, teamsCount: teams_count, playersCount: players_count, soldPlayersCount: sold_players_count } });
});

app.post('/api/admin/toggle-user', requireUser, requireAdmin, async (req, res) => {
  if (!/^[0-9a-f-]{36}$/i.test(String(req.body?.userId || ''))) return bad(res, 400, 'Invalid organizer');
  const result = await pool.query(`UPDATE organizers SET status=CASE WHEN status='ACTIVE' THEN 'BLOCKED' ELSE 'ACTIVE' END
    WHERE id=$1 AND role='ORGANIZER' RETURNING status`, [req.body?.userId]);
  if (!result.rowCount) return bad(res, 404, 'Organizer not found');
  if (result.rows[0].status === 'BLOCKED') await pool.query('DELETE FROM sessions WHERE organizer_id=$1', [req.body.userId]);
  res.json({ success: true, status: result.rows[0].status });
});

app.post('/api/admin/users', requireUser, requireAdmin, limit, async (req, res) => {
  const name = String(req.body?.name || '').trim();
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (!name || name.length > 100 || !/^\S+@\S+\.\S+$/.test(email) || email.length > 255 || (!/^\d{5}$/.test(password) && password.length < 12) || password.length > 128) return bad(res, 400, 'Enter a name, valid email and password of exactly 5 digits or at least 12 characters');
  try {
    const result = await pool.query("INSERT INTO organizers(id,name,email,password_hash) VALUES($1,$2,$3,$4) RETURNING id,name,email,role,status,created_at", [randomUUID(), name, email, await bcrypt.hash(password, 12)]);
    const { created_at, ...user } = result.rows[0];
    res.json({ success: true, user: { ...user, createdAt: created_at, tournamentsCount: 0 } });
  } catch (error) {
    if (error.code === '23505') return bad(res, 409, 'Email already registered');
    throw error;
  }
});

app.post('/api/admin/assign-tournament', requireUser, requireAdmin, async (req, res) => {
  const tournamentId = String(req.body?.tournamentId || '');
  const userId = String(req.body?.userId || '');
  if (!tournamentId || tournamentId.length > 160 || !/^[0-9a-f-]{36}$/i.test(userId)) return bad(res, 400, 'Choose a tournament and an account');
  const owner = await pool.query('SELECT id,email FROM organizers WHERE id=$1', [userId]);
  if (!owner.rowCount) return bad(res, 404, 'Account not found');
  // $2 (uuid column) and $3 (json text) are separate params: Postgres rejects one param used as two types.
  const result = await pool.query(`UPDATE tournaments SET organizer_id=$2::uuid,
    data=jsonb_set(jsonb_set(COALESCE(data,'{}'::jsonb),'{userId}',to_jsonb($3::text)),'{creatorEmail}',to_jsonb($4::text)), updated_at=now()
    WHERE id=$1 RETURNING id`, [tournamentId, owner.rows[0].id, String(owner.rows[0].id), owner.rows[0].email]);
  if (!result.rowCount) return bad(res, 404, 'Tournament not found');
  res.json({ success: true, userId: owner.rows[0].id, creatorEmail: owner.rows[0].email });
});

app.get('/api/ping', (_req, res) => res.json({ ok: true }));

registerBootstrapMedia(app, { pool, requireUser, owns });
registerRecordMedia(app, { pool, requireUser, owns });

app.get('/api/db/bootstrap', requireUser, async (req, res) => {
  const id = req.user.id;
  const [tournaments, teams, players, settings] = await Promise.all([
    pool.query(`SELECT ${mediaColumns('tournaments')} FROM tournaments WHERE organizer_id=$1 OR $2 ORDER BY updated_at DESC`, [id, req.user.role === 'ADMIN']),
    pool.query(`SELECT ${mediaColumns('teams', 'tm')} FROM teams tm JOIN tournaments t ON t.id=tm.tournament_id WHERE t.organizer_id=$1 OR $2`, [id, req.user.role === 'ADMIN']),
    pool.query(bootstrapPlayersSql, [id, req.user.role === 'ADMIN']),
    pool.query('SELECT rules,live_state FROM organizer_settings WHERE organizer_id=$1', [id]),
  ]);
  res.set('Cache-Control', 'private, no-cache');
  // A revalidated roster (304) is a few hundred bytes instead of megabytes,
  // which matters for phones on venue Wi-Fi.
  sendConditionalJson(req, res, { success: true, dbType: 'PostgreSQL', tournaments: tournaments.rows.map(row => projectMedia('tournaments', row)), teams: teams.rows.map(row => projectMedia('teams', row)), players: players.rows.map(projectPlayerMedia), rules: settings.rows[0]?.rules || null, liveState: settings.rows[0]?.live_state || null });
});

app.post('/api/tournaments/:id/player-profile', requireUser, limit, async (req, res) => {
  if (!await owns(req.params.id, req.user.id)) return bad(res, 404, 'Tournament not found');
  const mobile = normalizeMobile(req.body?.mobile);
  if (!/^[6-9]\d{9}$/.test(mobile)) return bad(res, 400, 'Enter a valid 10-digit mobile number');
  const profile = await pool.query('SELECT data FROM player_profiles WHERE mobile=$1', [mobile]);
  res.set('Cache-Control', 'no-store');
  res.json({ profile: profile.rows[0]?.data || null });
});

app.get('/api/tournaments/:id/players/:playerId/history', requireUser, async (req, res) => {
  if (!await owns(req.params.id, req.user.id)) return bad(res, 404, 'Tournament not found');
  res.set('Cache-Control', 'no-store');
  const result = await pool.query('SELECT data FROM players WHERE tournament_id=$1 AND id=$2', [req.params.id, req.params.playerId]);
  const mobile = normalizeMobile(result.rows[0]?.data.mobile);
  if (!mobile) return res.json({ history: [] });

  const rows = await pool.query(`
    SELECT p.id AS player_id, p.tournament_id, p.data->>'status' AS status,
           p.data->'soldPrice' AS price, t.data->>'name' AS tournament,
           t.data->>'season' AS season, t.data->'rules'->>'currency' AS currency,
           tm.data->>'name' AS team
    FROM players p
    JOIN tournaments t ON t.id=p.tournament_id
    LEFT JOIN teams tm ON tm.tournament_id=p.tournament_id AND tm.id=p.data->>'soldToTeamId'
    WHERE p.data->>'mobile'=$2 AND p.tournament_id<>$1 AND p.data->>'status' IN ('SOLD', 'UNSOLD')
    ORDER BY t.data->>'year' DESC NULLS LAST, t.data->>'startDate' DESC NULLS LAST, t.id, p.id
  `, [req.params.id, mobile]);

  res.json({ history: rows.rows.map(row => ({
    playerId: row.player_id,
    tournamentId: row.tournament_id,
    tournament: row.tournament,
    season: row.season,
    status: row.status,
    team: row.status === 'SOLD' ? row.team : null,
    price: row.status === 'SOLD' && Number.isFinite(row.price) && row.price > 0 ? row.price : null,
    currency: row.currency || 'INR',
  })) });
});

const invalidatePublicSummary = registerPublicSummaryRoutes(app, { pool });
const emitAuctionUpdate = registerAuctionUpdates(app, {
  requireUser,
  owns,
  exists: async id => (await pool.query('SELECT 1 FROM tournaments WHERE id=$1', [id])).rowCount > 0,
  invalidatePublicSummary,
});
function publishAuctionUpdate(id, options) {
  emitAuctionUpdate(id, options);
  if (process.env.EXPO_ACCESS_TOKEN && !options?.bidOnly) {
    sendLotAlerts(pool,id).catch(()=>console.warn('Player notification failed'));
  }
}
registerPlayerCorrectionRoutes(app, { pool, requireUser, owns, publishAuctionUpdate });

app.get('/api/tournaments/:id/live', requireUser, async (req, res) => {
  if (!await owns(req.params.id, req.user.id)) return bad(res, 404, 'Tournament not found');
  const result = await pool.query('SELECT data FROM tournament_live_state WHERE tournament_id=$1', [req.params.id]);
  res.set('Cache-Control', 'private, no-store');
  sendConditionalJson(req, res, { success: true, liveState: compactLiveState(result.rows[0]?.data, req.params.id) });
});

const whatsAppConfig = getWhatsAppConfiguration();
registerAuctionRoutes(app, { pool, requireUser, owns, publishAuctionUpdate, soldWhatsAppEnabled: Boolean(whatsAppConfig) });
if (whatsAppConfig) startSoldWhatsAppWorker(pool, whatsAppConfig);
registerSnapshotRoutes(app, { pool, requireUser, owns });

async function saveTournament(client, tournament, user) {
  if (!object(tournament) || typeof tournament.id !== 'string' || !tournament.id || tournament.id.length > 160 || typeof tournament.name !== 'string' || !tournament.name.trim()) throw Object.assign(new Error('Invalid tournament'), { status: 400 });
  if (tournament.defaultBasePrice !== undefined && (!Number.isSafeInteger(tournament.defaultBasePrice) || tournament.defaultBasePrice <= 0)) throw Object.assign(new Error('Invalid minimum base price'), { status: 400 });
  if (!safeImage(tournament.gpayQrUrl)) throw Object.assign(new Error('Invalid payment QR image'), { status: 400 });
  let owner = user;
  if (user.role === 'ADMIN') {
    const existing = await client.query('SELECT o.id,o.email FROM tournaments t JOIN organizers o ON o.id=t.organizer_id WHERE t.id=$1', [tournament.id]);
    if (existing.rowCount) owner = existing.rows[0];
  }
  const previous = await client.query('SELECT data FROM tournaments WHERE id=$1', [tournament.id]);
  const restored = restoreMedia('tournaments', tournament, previous.rows[0]?.data);
  const data = await compressRecordImages({ ...restored, userId: owner.id, creatorEmail: owner.email }, ['logoUrl', 'gpayQrUrl']);
  const result = await client.query(`INSERT INTO tournaments(id,organizer_id,data) VALUES($1,$2,$3) ON CONFLICT(id) DO UPDATE SET data=CASE WHEN tournaments.data ? 'rules' THEN jsonb_set(excluded.data,'{rules}',tournaments.data->'rules') ELSE excluded.data END,updated_at=now() WHERE tournaments.organizer_id=$2 RETURNING id`, [data.id, owner.id, data]);
  if (!result.rowCount) throw Object.assign(new Error('Tournament belongs to another organizer'), { status: 403 });
}

async function saveEntries(client, table, entries, userId, importing = false) {
  if (!Array.isArray(entries) || entries.length > 10000) throw Object.assign(new Error('Invalid records'), { status: 400 });
  const checkedTournaments = new Set();
  for (const item of entries) {
    if (!object(item) || typeof item.id !== 'string' || !item.id || typeof item.tournamentId !== 'string' || (!checkedTournaments.has(item.tournamentId) && !await owns(item.tournamentId, userId, client))) throw Object.assign(new Error('Record is outside your tournament'), { status: 403 });
    checkedTournaments.add(item.tournamentId);
    if (typeof item.name !== 'string' || !item.name.trim() || item.name.length > 100) throw Object.assign(new Error('Record name is required and must be at most 100 characters'), { status: 400 });
    if (table === 'teams' && (!Number.isFinite(item.totalPurse) || item.totalPurse <= 0 || !Number.isFinite(item.remainingPurse))) throw Object.assign(new Error('Invalid team purse'), { status: 400 });
    if (table === 'players' && (!Number.isFinite(item.basePrice) || item.basePrice < 0 || !['AVAILABLE','IN_AUCTION','SOLD','UNSOLD'].includes(item.status))) throw Object.assign(new Error('Invalid player price or status'), { status: 400 });
    if (table === 'players' && (!safeImage(item.photoUrl) || !safeImage(item.paymentScreenshotUrl))) throw Object.assign(new Error('Invalid player image or receipt'), { status: 400 });
    let data = table === 'players' && item.mobile ? { ...item, mobile: normalizeMobile(item.mobile) } : item;
    if (table === 'players') data = approveRegistration(data);
    if (table === 'players' && !importing) {
      const archived = await client.query('SELECT id FROM deleted_players WHERE tournament_id=$1 AND id=$2', [item.tournamentId, item.id]);
      if (archived.rowCount) continue;
      const existing = await client.query('SELECT data FROM players WHERE tournament_id=$1 AND id=$2', [item.tournamentId, item.id]);
      const previous = existing.rows[0]?.data;
      data = restorePlayerMedia(data, previous);
      if (previous && ['SOLD','UNSOLD'].includes(previous.status)) data = { ...data, status: previous.status, soldPrice: previous.soldPrice, saleBonus: previous.saleBonus, soldToTeamId: previous.soldToTeamId };
      else if (item.status === 'SOLD') throw Object.assign(new Error('Use the auction desk to mark a player sold'), { status: 400 });
    }
    if (table === 'teams') {
      const previous = await client.query('SELECT data FROM teams WHERE tournament_id=$1 AND id=$2', [item.tournamentId, item.id]);
      data = restoreMedia('teams', data, previous.rows[0]?.data);
    }
    if (table === 'teams' && !importing) {
      const spent = await client.query("SELECT coalesce(sum((data->>'soldPrice')::numeric - coalesce((data->>'saleBonus')::numeric,0)),0) AS spent FROM players WHERE tournament_id=$1 AND data->>'soldToTeamId'=$2 AND data->>'status'='SOLD'", [item.tournamentId, item.id]);
      const remainingPurse = item.totalPurse - Number(spent.rows[0].spent);
      if (remainingPurse < 0) throw Object.assign(new Error('Team purse cannot be less than its purchases'), { status: 400 });
      data = { ...data, remainingPurse };
    }
    data = await compressRecordImages(data, table === 'players' ? ['photoUrl', 'paymentScreenshotUrl'] : ['logo']);
    await client.query(`INSERT INTO ${table}(tournament_id,id,data) VALUES($1,$2,$3) ON CONFLICT(tournament_id,id) DO UPDATE SET data=excluded.data`, [item.tournamentId, item.id, data]);
    if (table === 'players') await savePlayerProfile(client, data);
  }
}

app.post('/api/db/sync', requireUser, async (req, res) => {
  const body = req.body || {};
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    let teamPurses;
    const tournaments = [...(Array.isArray(body.tournaments) ? body.tournaments : []), ...(body.tournament ? [body.tournament] : [])];
    for (const item of tournaments) await saveTournament(client, item, req.user);
    await saveEntries(client, 'teams', [...(Array.isArray(body.teams) ? body.teams : []), ...(body.team ? [body.team] : [])], req.user.id);
    await saveEntries(client, 'players', [...(Array.isArray(body.players) ? body.players : []), ...(body.player ? [body.player] : [])], req.user.id);
    if (body.rules) {
      const r = body.rules;
      if (r?.minimumPlayerReserve !== undefined && (!Number.isSafeInteger(r.minimumPlayerReserve) || r.minimumPlayerReserve <= 0)) throw Object.assign(new Error("Invalid minimum player reserve"), { status: 400 });
      if (!object(r) || !Number.isFinite(r.pursePerTeam) || r.pursePerTeam <= 0 || !Number.isInteger(r.minPlayersPerTeam) || !Number.isInteger(r.maxPlayersPerTeam) || r.minPlayersPerTeam < 1 || r.maxPlayersPerTeam < r.minPlayersPerTeam) throw Object.assign(new Error('Invalid auction rules'), { status: 400 });
      if (body.tournamentId) {
        if (!await owns(body.tournamentId, req.user.id, client)) throw Object.assign(new Error('Rules are outside your tournament'), { status: 403 });
        await client.query("UPDATE tournaments SET data=jsonb_set(data,'{rules}',$2::jsonb),updated_at=now() WHERE id=$1", [body.tournamentId, JSON.stringify(body.rules)]);
        if (body.applyPurseToTeams === true) {
          const amount = r.pursePerTeam;
          if (!Number.isSafeInteger(amount) || body.tournament?.id !== body.tournamentId || body.tournament.totalPursePerTeam !== amount) {
            throw Object.assign(new Error('Invalid tournament purse'), { status: 400 });
          }
          const { rows } = await client.query(`
            WITH spending AS (
              SELECT data->>'soldToTeamId' AS team_id,
                sum((data->>'soldPrice')::numeric - coalesce((data->>'saleBonus')::numeric, 0)) AS spent
              FROM players WHERE tournament_id=$1 AND data->>'status'='SOLD'
              GROUP BY data->>'soldToTeamId'
            ), purses AS (
              SELECT t.id, $2::numeric - coalesce(s.spent, 0) AS remaining
              FROM teams t LEFT JOIN spending s ON s.team_id=t.id WHERE t.tournament_id=$1
            )
            UPDATE teams t SET data=t.data || jsonb_build_object('totalPurse', $2::numeric, 'remainingPurse', p.remaining)
            FROM purses p WHERE t.tournament_id=$1 AND t.id=p.id
            RETURNING t.id, t.data->'totalPurse' AS "totalPurse", t.data->'remainingPurse' AS "remainingPurse"
          `, [body.tournamentId, amount]);
          if (rows.some(team => team.remainingPurse < 0)) {
            throw Object.assign(new Error('The new purse is below what a team has already spent.'), { status: 400 });
          }
          teamPurses = rows;
        }
      }
      if (!body.tournamentId) await client.query('INSERT INTO organizer_settings(organizer_id,rules) VALUES($1,$2) ON CONFLICT(organizer_id) DO UPDATE SET rules=excluded.rules', [req.user.id, body.rules]);
    }
    if (body.liveState) {
      const tournamentId = body.liveState.tournamentId;
      if (!await owns(tournamentId, req.user.id, client)) throw Object.assign(new Error('Live state is outside your tournament'), { status: 403 });
      await client.query('INSERT INTO tournament_live_state(tournament_id,data) VALUES($1,$2) ON CONFLICT(tournament_id) DO UPDATE SET data=excluded.data', [tournamentId, { ...body.liveState, deadlineAt: null }]);
    }
    await client.query('COMMIT');
    if (teamPurses) publishAuctionUpdate(body.tournamentId);
    res.json({ success: true, teamPurses });
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
});

app.delete('/api/tournaments/:id', requireUser, async (req, res) => {
  const removed = await pool.query("DELETE FROM tournaments WHERE id=$1 AND (organizer_id=$2 OR EXISTS (SELECT 1 FROM organizers WHERE id=$2 AND role='ADMIN'))", [req.params.id, req.user.id]);
  if (!removed.rowCount) return bad(res, 404, 'Tournament not found');
  res.json({ success: true });
});
for (const [route, table] of [['teams', 'teams'], ['players', 'players']]) {
  app.delete(`/api/${route}/:id`, requireUser, async (req, res) => {
    const tournamentId = req.query.tournamentId;
    if (typeof tournamentId !== 'string' || !await owns(tournamentId, req.user.id)) return bad(res, 404, 'Tournament not found');
    const sold = await pool.query(table === 'teams'
      ? "SELECT id FROM players WHERE tournament_id=$1 AND data->>'soldToTeamId'=$2 AND data->>'status'='SOLD'"
      : "SELECT id FROM players WHERE tournament_id=$1 AND id=$2 AND data->>'status'='SOLD'", [tournamentId, req.params.id]);
    if (sold.rowCount) return bad(res, 409, 'Reset the auction before deleting sold records');
    const result = table === 'players'
      ? await pool.query(`WITH removed AS (DELETE FROM players WHERE tournament_id=$1 AND id=$2 RETURNING tournament_id,id,data) INSERT INTO deleted_players(tournament_id,id,data) SELECT tournament_id,id,data FROM removed ON CONFLICT(tournament_id,id) DO UPDATE SET data=excluded.data,deleted_at=now() RETURNING id`, [tournamentId, req.params.id])
      : await pool.query(`DELETE FROM ${table} WHERE tournament_id=$1 AND id=$2 RETURNING id`, [tournamentId, req.params.id]);
    if (!result.rowCount) return bad(res, 404, 'Record not found');
    res.json({ success: true });
  });
}

app.get('/api/public/tournaments/:id', async (req, res) => {
  const result = await pool.query(`SELECT ${mediaColumns('tournaments')} FROM tournaments WHERE id=$1`, [req.params.id]);
  if (!result.rowCount) return bad(res, 404, 'Tournament not found');
  const { userId, creatorEmail, ...tournament } = projectMedia('tournaments', result.rows[0]);
  res.json({ success: true, tournament });
});
registerPublicDirectoryRoutes(app, { pool });
registerCommitteeRoutes(app, { pool, requireUser, owns, limit });
registerRegistrationRoutes(app, { pool, requireUser, owns });

registerRegistrationIdentityRoutes(app, { pool, limit });

app.post('/api/public/tournaments/:id/register', limit, async (req, res) => {
  const result = await pool.query('SELECT data FROM tournaments WHERE id=$1', [req.params.id]);
  if (!result.rowCount || result.rows[0].data.registrationOpen === false) return bad(res, 404, 'Registration is closed');
  const player = req.body?.player;
  if (!object(player) || typeof player.name !== 'string' || !player.name.trim() || typeof player.mobile !== 'string' || !player.mobile.trim()) return bad(res, 400, 'Name and mobile are required');
  const tournament = result.rows[0].data;
  if (hasRegistrationDeadlinePassed(tournament.registrationDeadline)) return bad(res, 400, 'Registration deadline has passed');
  if (player.name.trim().length > 100 || !/^\+?[\d\s()-]{7,20}$/.test(player.mobile.trim())) return bad(res, 400, 'Enter a valid name and mobile number');
  if (!['BATSMAN', 'BOWLER', 'ALL_ROUNDER', 'WICKET_KEEPER'].includes(player.role)) return bad(res, 400, 'Invalid player role');
  if ([player.battingStyle, player.bowlingStyle].some(style => typeof style !== 'string' || !style.trim())) return bad(res, 400, 'Choose your batting and bowling styles');
  if (!Number.isInteger(player.age) || player.age < 1 || player.age > 120) return bad(res, 400, 'Enter your age in whole years from 1 to 120');
  if (tournament.showRegistrationStats === false) player.stats = { matches: 0, runs: 0, wickets: 0, strikeRate: 0 };
  if (!object(player.stats) || ['matches','runs','wickets','strikeRate'].some(key => !Number.isFinite(player.stats[key]) || player.stats[key] < 0)) return bad(res, 400, 'Enter valid non-negative player statistics');
  if (!safeImage(player.photoUrl) || !safeImage(player.paymentScreenshotUrl)) return bad(res, 400, 'Invalid photo or payment receipt');
  if (!isUploadedImage(player.photoUrl)) return bad(res, 400, 'Player photo upload is required');
  if (registrationPayment(tournament).required && !isUploadedImage(player.paymentScreenshotUrl)) return bad(res, 400, 'Payment receipt is required');
  for (const field of tournament.customFields || []) {
    const value = player.customData?.[field.id];
    if (field.enabled && field.required && (value === undefined || value === null || value === false || String(value).trim() === '')) return bad(res, 400, `${field.label} is required`);
  }
  const mobile = normalizeMobile(player.mobile);
  if (!/^[6-9]\d{9}$/.test(mobile)) return bad(res, 400, "Enter a valid 10-digit Indian mobile number");
  const aadhaar = await prepareAadhaar(tournament.aadhaarUpload, req.body.aadhaarPhoto);
  if (aadhaar.error) return bad(res, 400, aadhaar.error);
  const { soldToTeamId, soldPrice, aadhaarPhoto, ...safePlayer } = player;
  if (tournament.showRegistrationEmail !== true) delete safePlayer.email;
  const payment = registrationPayment(tournament);
  if (!payment.enabled) { safePlayer.paymentScreenshotUrl = ''; safePlayer.paymentUtr = ''; }
  const compressedPlayer = await compressRecordImages(safePlayer, ['photoUrl', 'paymentScreenshotUrl']);
  const registered = { ...compressedPlayer, registrationSource: 'FORM', mobile, basePrice: tournament.defaultBasePrice || 20000, usesTournamentBasePrice: true, paymentAmount: payment.amount, id: randomUUID(), tournamentId: req.params.id, approvalStatus: 'APPROVED', status: 'AVAILABLE', paymentStatus: payment.enabled ? 'PENDING' : 'EXEMPT', registeredAt: new Date().toISOString() };
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Serialize registration checks for this tournament to reject concurrent duplicates.
    await client.query('SELECT id FROM tournaments WHERE id=$1 FOR UPDATE', [req.params.id]);
    if (await hasRegisteredMobile(client, req.params.id, mobile)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ success: false, code: 'ALREADY_REGISTERED', error: ALREADY_REGISTERED });
    }
    await client.query('INSERT INTO players(tournament_id,id,data) VALUES($1,$2,$3)', [req.params.id, registered.id, registered]);
    if (aadhaar.photo) await client.query('INSERT INTO registration_aadhaar(tournament_id,player_id,photo) VALUES($1,$2,$3)', [req.params.id, registered.id, aadhaar.photo]);
    await savePlayerProfile(client, registered);
    await provisionPlayerAccount(client, mobile);
    await client.query('COMMIT');
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
  res.status(201).json({ success: true, player: registered });
});

app.get('/api/db/export', requireUser, async (req, res) => {
  const id = req.user.id;
  const [tournaments, teams, players] = await Promise.all([
    pool.query('SELECT data FROM tournaments WHERE organizer_id=$1 OR $2', [id, req.user.role === 'ADMIN']),
    pool.query('SELECT x.data FROM teams x JOIN tournaments t ON x.tournament_id=t.id WHERE t.organizer_id=$1 OR $2', [id, req.user.role === 'ADMIN']),
    pool.query('SELECT x.data FROM players x JOIN tournaments t ON x.tournament_id=t.id WHERE t.organizer_id=$1 OR $2', [id, req.user.role === 'ADMIN']),
  ]);
  const live = await pool.query("SELECT x.tournament_id,x.data FROM tournament_live_state x JOIN tournaments t ON t.id=x.tournament_id WHERE t.organizer_id=$1 OR $2", [id, req.user.role === 'ADMIN']);
  res.set('Content-Disposition', 'attachment; filename="cricket_auction_backup.json"');
  res.json({ exportedAt: new Date().toISOString(), engine: 'PostgreSQL', liveStates: live.rows.map(x => ({ ...x.data, tournamentId: x.tournament_id })), tournaments: tournaments.rows.map(x=>x.data), teams: teams.rows.map(x=>x.data), players: players.rows.map(x=>x.data) });
});
app.post('/api/db/import', requireUser, async (req, res) => {
  const data = req.body;
  if (!Array.isArray(data?.tournaments) || !Array.isArray(data?.teams) || !Array.isArray(data?.players)) return bad(res, 400, 'Invalid backup');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const t of data.tournaments) {
      let owner = req.user;
      if (req.user.role === 'ADMIN') {
        const found = await client.query('SELECT id,email FROM organizers WHERE id=$1', [t.userId]);
        if (!found.rowCount) throw Object.assign(new Error('Backup organizer is missing; restore into its original installation'), { status: 400 });
        owner = found.rows[0];
      }
      await saveTournament(client, t, owner);
      if (t.rules) await client.query("UPDATE tournaments SET data=jsonb_set(data,'{rules}',$2::jsonb) WHERE id=$1", [t.id, JSON.stringify(t.rules)]);
      await saveEntries(client, 'teams', data.teams.filter(x => x.tournamentId === t.id), owner.id, true);
      await saveEntries(client, 'players', data.players.filter(x => x.tournamentId === t.id), owner.id, true);
    }
    for (const state of data.liveStates || []) {
      if (!object(state) || !await owns(state.tournamentId, req.user.id, client)) throw Object.assign(new Error('Invalid backup live state'), { status: 400 });
      await client.query('INSERT INTO tournament_live_state(tournament_id,data) VALUES($1,$2) ON CONFLICT(tournament_id) DO UPDATE SET data=excluded.data', [state.tournamentId, { ...state, deadlineAt: null }]);
    }
    if (data.teams.some(x => !data.tournaments.some(t => t.id === x.tournamentId)) || data.players.some(x => !data.tournaments.some(t => t.id === x.tournamentId))) throw Object.assign(new Error('Backup contains orphan records'), { status: 400 });
    await client.query('COMMIT');
    res.json({ success: true });
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
});

registerLiveFeed(app, pool);
registerPlayerRoutes(app, { pool, limit, bad });
app.get('/api/health', async (_req, res) => { await pool.query('SELECT 1'); res.json({ ok: true }); });
app.all('/api/*path', (_req, res) => bad(res, 404, 'Not found'));
const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist');
mountStaticFrontend(app, dist);
app.use((error, _req, res, _next) => { if (!error.status || error.status >= 500) console.error(error); bad(res, error.status || 500, error.status ? error.message : 'Server error'); });

await migrate();
await pool.query('DELETE FROM sessions WHERE expires_at<now()');
app.listen(Number(process.env.PORT || 3000), '0.0.0.0', () => console.log('Cricket Auction Pro ready'));
