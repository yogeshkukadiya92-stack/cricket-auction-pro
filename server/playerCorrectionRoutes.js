import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { projectMedia, compactLiveState, recordMediaPath } from './recordMedia.js';
import { correctPlayer } from '../shared/playerCorrection.js';
import { hasRegisteredMobile } from './registrationIdentity.js';
import { normalizeMobile } from '../shared/registrationValidation.js';
import { approveRegistration } from '../shared/playerApproval.js';
import { compressRecordImages, compressUploadedImage } from './imageCompression.js';
import { decodeDataImage } from '../shared/playerAccess.js';

export function registerPlayerCorrectionRoutes(app, { pool, requireUser, owns, publishAuctionUpdate = () => {} }) {
app.patch('/api/tournaments/:id/players/:playerId/details', requireUser, async (req, res) => {
  const { id, playerId } = req.params;
  const { name, mobile, lotOrder, photoUrl, auctionHistoryHidden } = req.body || {};
  const changes = {};
  if (name !== undefined) {
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 100) {
      return res.status(400).json({ error: 'Enter a player name of up to 100 characters.' });
    }
    changes.name = name.trim();
  }
  if (mobile !== undefined) {
    if (typeof mobile !== 'string' || (mobile.trim() &&
        (!/^\+?[\d\s()-]+$/.test(mobile.trim()) || !/^[6-9]\d{9}$/.test(normalizeMobile(mobile))))) {
      return res.status(400).json({ error: 'Enter a valid 10-digit Indian mobile number.' });
    }
    changes.mobile = normalizeMobile(mobile);
  }
  if (lotOrder !== undefined) {
    if (!Number.isSafeInteger(lotOrder) || lotOrder < 1) {
      return res.status(400).json({ error: 'Enter a positive whole number for the player number.' });
    }
    changes.lotOrder = lotOrder;
  }
  if (auctionHistoryHidden !== undefined) {
    if (typeof auctionHistoryHidden !== 'boolean') return res.status(400).json({ error: 'Invalid auction history visibility.' });
    changes.auctionHistoryHidden = auctionHistoryHidden;
  }
  if (photoUrl !== undefined) {
    try {
      const image = typeof photoUrl === 'string' && photoUrl.length <= 2_000_000 && decodeDataImage(photoUrl);
      if (!image) throw new Error('Invalid image');
      const { format } = await sharp(image.buffer, { limitInputPixels: 40_000_000 }).metadata();
      if (image.mime !== `image/${format}`) throw new Error('Invalid image format');
      changes.photoUrl = await compressUploadedImage(photoUrl);
      changes.photoRevision = createHash('sha256').update(changes.photoUrl).digest('hex').slice(0, 16);
    } catch {
      return res.status(400).json({ error: 'Choose a valid JPG, PNG or WebP photo.' });
    }
  }
  if (!Object.keys(changes).length) return res.status(400).json({ error: 'No player details to update.' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // The transactional ownership check locks the tournament, as registration and auction mutations do.
    if (!await owns(id, req.user.id, client)) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Tournament not found' });
    }
    const existing = await client.query("SELECT data->>'mobile' AS mobile FROM players WHERE tournament_id=$1 AND id=$2 FOR UPDATE", [id, playerId]);
    if (!existing.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Player not found' });
    }
    if (changes.mobile && changes.mobile !== normalizeMobile(existing.rows[0].mobile) &&
        await hasRegisteredMobile(client, id, changes.mobile)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'This mobile number is already registered in this tournament.' });
    }
    await client.query('UPDATE players SET data=data || $3::jsonb WHERE tournament_id=$1 AND id=$2', [id, playerId, JSON.stringify(changes)]);
    await client.query('COMMIT');
    if (changes.photoUrl) {
      changes.photoUrl = recordMediaPath('players', { tournamentId: id, id: playerId, photoRevision: changes.photoRevision }, 'photoUrl');
    }
    if (changes.photoUrl || changes.auctionHistoryHidden !== undefined) publishAuctionUpdate(id);
    res.set('Cache-Control', 'no-store').json({ changes });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
});

app.put('/api/tournaments/:id/players/:playerId/batting-score', requireUser, async (req, res) => {
  const { id, playerId } = req.params;
  if (!await owns(id, req.user.id)) return res.status(404).json({ error: 'Tournament not found' });
  const { matches, runs, wickets, average, strikeRate } = req.body || {};
  const counts = wickets == null ? [matches, runs] : [matches, runs, wickets];
  if (!counts.every(n => Number.isSafeInteger(n) && n >= 0)
      || ![average, strikeRate].every(n => n === null || (Number.isFinite(n) && n >= 0))) {
    return res.status(400).json({ error: 'Enter valid tournament scores' });
  }
  const score = { matches, runs, wickets, average, strikeRate };
  const result = await pool.query("UPDATE players SET data=jsonb_set(data,'{battingScore}',COALESCE(NULLIF(data->'battingScore','null'::jsonb),'{}'::jsonb) || $3::jsonb) WHERE tournament_id=$1 AND id=$2 RETURNING data->'battingScore' AS score", [id, playerId, JSON.stringify(score)]);
  if (!result.rowCount) return res.status(404).json({ error: 'Player not found' });
  res.json({ score: result.rows[0].score });
});

app.get('/api/tournaments/:id/deleted-players', requireUser, async (req, res) => {
  if (!await owns(req.params.id, req.user.id)) return res.status(404).json({ error: 'Tournament not found' });
  res.set('Cache-Control', 'no-store');
  const rows = await pool.query("SELECT jsonb_build_object('id',id,'name',data->'name','role',data->'role','lotOrder',data->'lotOrder') AS data,deleted_at FROM deleted_players WHERE tournament_id=$1 ORDER BY deleted_at DESC,id", [req.params.id]);
  res.json({ players: rows.rows.map(r => ({ ...r.data, deletedAt: r.deleted_at })) });
});
app.post('/api/tournaments/:id/player-correction', requireUser, async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (!await owns(req.params.id, req.user.id, client)) throw new Error('Tournament not found');
    const tournament = await client.query('SELECT data FROM tournaments WHERE id=$1 FOR UPDATE', [req.params.id]);
    const { action, playerId, teamId, amount, expectedStatus } = req.body || {};
    if (!['SOLD','UNSOLD','AVAILABLE','DELETE','RESTORE'].includes(action)) throw new Error('Invalid correction');
    const rows = await client.query("SELECT CASE WHEN id=$2 THEN data ELSE data - 'photoUrl' - 'paymentScreenshotUrl' - 'customData' END AS data FROM players WHERE tournament_id=$1", [req.params.id, playerId]);
    if (expectedStatus !== undefined && rows.rows.find(r => r.data.id === playerId)?.data.status !== expectedStatus) {
      throw new Error('The player status has changed. Refresh the list and try again.');
    }
    const teamRows = await client.query('SELECT data FROM teams WHERE tournament_id=$1', [req.params.id]);
    let changedPlayer = null;
    let changedTeams = teamRows.rows.map(r => r.data);
    if (action === 'DELETE' && !rows.rows.some(r => r.data.id === playerId)) {
      const archived = await client.query('SELECT data FROM deleted_players WHERE tournament_id=$1 AND id=$2', [req.params.id, playerId]);
      if (!archived.rowCount) throw new Error('Player not found. Refresh the player list and try again.');
      // A repeated click or retried request must not refund a sold player twice.
    } else if (action === 'RESTORE') {
      const archived = await client.query('SELECT data FROM deleted_players WHERE tournament_id=$1 AND id=$2', [req.params.id, playerId]);
      if (!archived.rowCount || rows.rows.some(r => r.data.id === playerId)) throw new Error('Deleted player unavailable or already restored');
      const original = archived.rows[0].data;
      if (rows.rows.some(r => normalizeMobile(r.data.mobile) && normalizeMobile(r.data.mobile) === normalizeMobile(original.mobile))) throw new Error('Mobile number already registered');
      const { soldPrice, soldToTeamId, saleBonus, ...restored } = original;
      changedPlayer = await compressRecordImages(approveRegistration({ ...restored, status: 'AVAILABLE' }), ['photoUrl', 'paymentScreenshotUrl']);
      await client.query('INSERT INTO players(tournament_id,id,data) VALUES($1,$2,$3)', [req.params.id, playerId, changedPlayer]);
      await client.query('DELETE FROM deleted_players WHERE tournament_id=$1 AND id=$2', [req.params.id, playerId]);
    } else {
      const result = correctPlayer(rows.rows.map(r => r.data), teamRows.rows.map(r => r.data), playerId, action, teamId, amount, tournament.rows[0].data.rules || {});
      changedTeams = result.teams;
      changedPlayer = action === 'DELETE' ? null : result.player;
      for (const team of result.teams) await client.query('UPDATE teams SET data=$3 WHERE tournament_id=$1 AND id=$2', [req.params.id, team.id, team]);
      if (action === 'DELETE') {
        const original = rows.rows.find(r => r.data.id === playerId).data;
        await client.query('INSERT INTO deleted_players(tournament_id,id,data) VALUES($1,$2,$3) ON CONFLICT(tournament_id,id) DO UPDATE SET data=excluded.data,deleted_at=now()', [req.params.id, playerId, original]);
        await client.query('DELETE FROM players WHERE tournament_id=$1 AND id=$2', [req.params.id, playerId]);
      } else await client.query('UPDATE players SET data=$3 WHERE tournament_id=$1 AND id=$2', [req.params.id, playerId, result.player]);
    }
    // Remove stale bids and selection for the corrected player.
    await client.query("UPDATE tournament_live_state SET data=(data - 'deadlineAt' - 'pausedRemainingMs' - 'playerBonuses') || '{\"currentPlayerId\":\"\",\"currentBid\":0,\"leadingTeam\":null,\"bidsHistory\":[],\"lastEvent\":null}'::jsonb WHERE tournament_id=$1 AND data->>'currentPlayerId'=$2", [req.params.id, playerId]);
    const live = await client.query('SELECT data FROM tournament_live_state WHERE tournament_id=$1', [req.params.id]);
    await client.query('COMMIT');
    res.set('Cache-Control', 'no-store');
    publishAuctionUpdate(req.params.id);
    res.json({ success: true, player: changedPlayer && projectMedia('players', {data:changedPlayer}), removedPlayerId: action === 'DELETE' ? playerId : null, teams: changedTeams.map(data => projectMedia('teams', {data})), liveState: compactLiveState(live.rows[0]?.data, req.params.id) });
  } catch (err) { await client.query('ROLLBACK'); res.status(409).json({ error: err.message }); }
  finally { client.release(); }
});

}
