import { getAuctionBasePrice } from '../shared/auctionBasePrice.js';
import { createHash } from 'node:crypto';
import { prepareConditionalJson, sendPreparedJson } from './conditionalJson.js';
import { publicProjection, publicImageProjection, publicImageUrl } from './publicDirectoryRoutes.js';

const tournamentFields = ['id','name','season','year','city','ground','status','rules','registrationOpen','defaultBasePrice'];
const teamFields = ['id','name','shortCode','colorHex','totalPurse','remainingPurse'];
const playerFields = ['id','name','role','status','soldToTeamId','soldPrice','saleBonus','basePrice','usesTournamentBasePrice','category','lotOrder','battingStyle','bowlingStyle','stats','battingScore','approvalStatus'];

export function registerPublicSummaryRoutes(app, { pool }) {
  const snapshots = new Map();
  const rosters = new Map();
  app.get('/api/public/tournaments/:id/summary', async (req, res) => {
    const id = req.params.id;
    let entry = snapshots.get(id);
    if (!entry || entry.expires <= Date.now()) {
      entry = { expires: Infinity, snapshot: loadSummary(id) };
      snapshots.set(id, entry);
      if (snapshots.size > 32) snapshots.delete(snapshots.keys().next().value);
      try { await entry.snapshot; }
      catch (error) {
        if (snapshots.get(id) === entry) snapshots.delete(id);
        throw error;
      }
      finally { entry.expires = Date.now() + 500; }
    }
    const snapshot = await entry.snapshot;
    if (!snapshot) return res.status(404).json({ error: 'Tournament not found' });
    res.set('Cache-Control', 'no-store');
    const { rosterVersion } = snapshot;
    const unchangedRoster = req.query.rosterVersion === rosterVersion;
    return sendPreparedJson(req, res, unchangedRoster ? snapshot.delta : snapshot.full());
  });

  async function loadSummary(id) {
    const { rows: [source] } = await pool.query(`
      SELECT t.xmin::text AS tournament_version,
        (SELECT md5(coalesce(string_agg(id || ':' || xmin::text, ',' ORDER BY id),'')) FROM players WHERE tournament_id=$1) AS players_version,
        (SELECT md5(coalesce(string_agg(id || ':' || xmin::text, ',' ORDER BY id),'')) FROM teams WHERE tournament_id=$1) AS teams_version,
        live.data AS live_state
      FROM tournaments t LEFT JOIN tournament_live_state live ON live.tournament_id=t.id WHERE t.id=$1
    `, [id]);
    if (!source) {
      rosters.delete(id);
      return null;
    }
    const version = [source.tournament_version, source.players_version, source.teams_version].join(':');
    let cached = rosters.get(id);
    if (cached?.version !== version) {
      const roster = await loadRoster(id);
      if (!roster) return null;
      cached = { version, roster, rosterVersion: createHash('sha256').update(JSON.stringify(roster)).digest('base64url') };
      rosters.set(id, cached);
      if (rosters.size > 32) rosters.delete(rosters.keys().next().value);
    }
    const { roster, rosterVersion } = cached;
    const { teams, players } = roster;
    const state = source.live_state || {};
    const liveState = {
      auctionPaused: Boolean(state.auctionPaused),
      currentPlayerId: state.currentPlayerId || '',
      currentBid: state.currentBid || 0,
      deadlineAt: state.deadlineAt ?? null,
      leadingTeam: state.leadingTeam ? { id: state.leadingTeam.id } : null,
      bidsHistory: (state.bidsHistory || []).slice(0, 10).map(b => ({
        id: b.id, playerId: b.playerId, teamId: b.teamId,
        teamName: teams.find(t => t.id === b.teamId)?.name || b.teamName, amount: b.amount, timestamp: b.timestamp,
      })),
      lastEvent: state.lastEvent ? {
        id: state.lastEvent.id, type: state.lastEvent.type, timestamp: state.lastEvent.timestamp, price: state.lastEvent.price,
        player: players.find(p => p.id === state.lastEvent.player?.id) || null,
        team: teams.find(t => t.id === state.lastEvent.team?.id) || null,
      } : null,
    };
    let full;
    return {
      rosterVersion,
      full: () => full ??= prepareConditionalJson({ success: true, ...roster, rosterVersion, liveState }),
      delta: prepareConditionalJson({ success: true, rosterVersion, liveState }),
    };
  }

  async function loadRoster(id) {
    const root = `/api/public/tournaments/${encodeURIComponent(id)}/players-directory`;
    const result = await pool.query(`SELECT jsonb_build_object(${publicProjection(tournamentFields)}) AS data, ${publicImageProjection('logoUrl')} FROM tournaments WHERE id=$1`, [id]);
    if (!result.rowCount) return null;
    const { userId, creatorEmail, customFields, gpayNumber, upiId, gpayQrUrl, ...tournament } = result.rows[0].data;
    tournament.logoUrl = publicImageUrl(result.rows[0], `${root}/logo`);
    const [teamRows, playerRows] = await Promise.all([
      pool.query(`SELECT jsonb_build_object(${publicProjection(teamFields)}) AS data, ${publicImageProjection('logo')} FROM teams WHERE tournament_id=$1`, [id]),
      pool.query(`SELECT jsonb_build_object(${publicProjection(playerFields)}) AS data, ${publicImageProjection('photoUrl')} FROM players WHERE tournament_id=$1`, [id]),
    ]);
    for (const row of playerRows.rows) row.data.photoUrl = publicImageUrl(row, `${root}/${encodeURIComponent(row.data.id)}/photo`);
    for (const row of teamRows.rows) row.data.logo = publicImageUrl(row, `${root}/teams/${encodeURIComponent(row.data.id)}/logo`);
    const teams = teamRows.rows.map(({ data: t }) => ({ id: t.id, name: t.name, shortCode: t.shortCode, logo: t.logo, colorHex: t.colorHex, totalPurse: t.totalPurse, remainingPurse: t.remainingPurse }));
    const players = playerRows.rows.filter(({ data: p }) => !p.approvalStatus || p.approvalStatus === 'APPROVED').map(({ data: p }) => ({ id: p.id, name: p.name, photoUrl: p.photoUrl, role: p.role, status: p.status, soldToTeamId: p.soldToTeamId, soldPrice: p.soldPrice, saleBonus: p.saleBonus, basePrice: getAuctionBasePrice(p, tournament.defaultBasePrice), category: p.category, lotOrder: p.lotOrder, battingStyle: p.battingStyle, bowlingStyle: p.bowlingStyle, battingScore: p.battingScore, stats: p.stats || { matches: 0, runs: 0, wickets: 0, strikeRate: 0 } }));
    const registrationPlayers = playerRows.rows.map(({ data: p }) => ({ id: p.id, name: p.name, photoUrl: p.photoUrl, role: p.role, approvalStatus: p.approvalStatus || 'APPROVED', status: p.status, basePrice: getAuctionBasePrice(p, tournament.defaultBasePrice), soldPrice: p.soldPrice, soldToTeamId: p.soldToTeamId }));
    const registrationStats = { total: playerRows.rows.length, pending: registrationPlayers.filter(p => p.approvalStatus === 'PENDING').length, approved: players.length, rejected: registrationPlayers.filter(p => p.approvalStatus === 'REJECTED').length };
    return { tournament, teams, players, registrationPlayers, registrationStats };
  }

  return id => snapshots.delete(id);
}
