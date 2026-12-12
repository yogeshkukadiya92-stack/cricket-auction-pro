import { patchAuctionPlayers, patchAuctionTeams } from './auctionPatches.js';
import { mediaColumns, projectMedia, compactLiveState } from './recordMedia.js';
import { queueSoldWhatsApp } from './soldWhatsApp.js';
import { randomInt, randomUUID } from 'node:crypto';
import { getAuctionBasePrice } from '../shared/auctionBasePrice.js';
import { getBidBudget, withSlotReserve } from '../shared/auctionBudget.js';

const draw = candidates => candidates.length ? candidates[randomInt(candidates.length)] : undefined;
const deadline = (seconds) => Date.now() + Math.ceil(seconds * 1000);

export function registerAuctionRoutes(app, { pool, requireUser, owns, publishAuctionUpdate = () => {}, soldWhatsAppEnabled = false }) {
const execute = async (tournamentId, command, userId) => {
// Auction commands serialize on the tournament row, so two devices cannot
// accept stale bids or deduct a winning team's purse more than once.
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (userId !== undefined && !await owns(tournamentId, userId, client)) throw Object.assign(new Error('Tournament not found'), { status: 404 });
    const tournament = await client.query("SELECT data->>'name' AS name, data->'rules' AS rules, data->'defaultBasePrice' AS base_price FROM tournaments WHERE id=$1 FOR UPDATE", [tournamentId]);
    const live = await client.query('SELECT data FROM tournament_live_state WHERE tournament_id=$1', [tournamentId]);
    let state = compactLiveState(live.rows[0]?.data, tournamentId);
    if (!state.currentPlayerId) state = { ...state, currentPlayerId: '', currentBid: 0, leadingTeam: null, bidsHistory: [] };
    const expired = state.deadlineAt && state.deadlineAt <= Date.now();
    if (command.action === 'EXPIRE' && (!expired || command.revision !== state.revision)) {
      await client.query('COMMIT');
      return { success: true, liveState: state };
    }
    const rules = tournament.rows[0]?.rules || {};
    const timerSeconds = Number.isFinite(rules.timerSeconds) && rules.timerSeconds >= 1 ? rules.timerSeconds : 15;
    const lotDeadline = () => state.manualAuction ? null : deadline(timerSeconds);
    if (['PAUSE', 'RESUME', 'SET_MODE'].includes(command.action)) {
      const paused = Boolean(state.auctionPaused);
      if (!(state.auctionStarted || state.deadlineAt || state.currentBid)) {
        throw Object.assign(new Error('Start the auction first'), { status: 409 });
      }
      if (command.action === 'SET_MODE') {
        if (paused) throw Object.assign(new Error('Resume the auction before changing its mode'), { status: 409 });
        if (typeof command.manualAuction !== 'boolean') throw Object.assign(new Error('Invalid auction mode'), { status: 400 });
      }
      const unchanged = command.action === 'PAUSE' ? paused
        : command.action === 'RESUME' ? !paused
        : Boolean(state.manualAuction) === command.manualAuction;
      if (unchanged) {
        await client.query('COMMIT');
        return { success: true, liveState: state };
      }
      if (expired) throw Object.assign(new Error('Bidding time is up for this player'), { status: 409 });
      if (command.action === 'PAUSE') {
        state.auctionPaused = true;
        state.pausedRemainingMs = state.deadlineAt ? Math.max(1, state.deadlineAt - Date.now()) : null;
        state.deadlineAt = null;
      } else if (command.action === 'RESUME') {
        state.auctionPaused = false;
        state.deadlineAt = state.currentPlayerId && state.pausedRemainingMs ? Date.now() + state.pausedRemainingMs : null;
        delete state.pausedRemainingMs;
      } else {
        state.manualAuction = command.manualAuction;
        state.deadlineAt = state.currentPlayerId ? lotDeadline() : null;
      }
      state.auctionStarted = true;
      state.revision = randomUUID();
      state.tournamentId = tournamentId;
      await client.query('INSERT INTO tournament_live_state(tournament_id,data) VALUES($1,$2) ON CONFLICT(tournament_id) DO UPDATE SET data=excluded.data', [tournamentId, state]);
      await client.query('COMMIT');
      publishAuctionUpdate(tournamentId);
      return { success: true, liveState: state };
    }
    if (state.auctionPaused && !['EXPIRE', 'ADJUST_PURSE', 'REVERSE_SALE', 'RESET'].includes(command.action)) {
      throw Object.assign(new Error('Auction is paused. Resume to continue.'), { status: 409 });
    }
    const tournamentBasePrice = tournament.rows[0]?.base_price;
    if (expired && ['BID', 'BID_BATCH', 'UNDO', 'SELECT', 'DRAW', 'ACCELERATE'].includes(command.action)) {
      throw Object.assign(new Error('Bidding time is up for this player'), { status: 409 });
    }
    if (command.action === 'UNDO') {
      const failUndo = message => { throw Object.assign(new Error(message), { status: 409 }); };
      if (!state.currentPlayerId || command.playerId !== state.currentPlayerId) failUndo('Auction lot changed; refresh and try again');
      const selected = await client.query("SELECT data->>'status' AS status, data->>'approvalStatus' AS approval FROM players WHERE tournament_id=$1 AND id=$2", [tournamentId, command.playerId]);
      const player = selected.rows[0];
      if (!player || !['AVAILABLE', 'IN_AUCTION'].includes(player.status) || (player.approval && player.approval !== 'APPROVED')) failUndo('Auction lot changed; refresh and try again');
      const [latest, ...history] = state.bidsHistory || [];
      if (command.bidId && latest?.id !== command.bidId) failUndo('Latest bid changed. Review the current bid before undoing.');
      const previous = history[0];
      let leadingTeam = null;
      if (previous) {
        const result = await client.query(`SELECT ${mediaColumns('teams')} FROM teams WHERE tournament_id=$1 AND id=$2`, [tournamentId, previous.teamId]);
        if (result.rows[0]) leadingTeam = projectMedia('teams', result.rows[0]);
      }
      state = { ...state, revision: randomUUID(), tournamentId, deadlineAt: lotDeadline(), bidsHistory: history, currentBid: previous?.amount || 0, leadingTeam };
      await client.query('INSERT INTO tournament_live_state(tournament_id,data) VALUES($1,$2) ON CONFLICT(tournament_id) DO UPDATE SET data=excluded.data', [tournamentId, state]);
      await client.query('COMMIT');
      publishAuctionUpdate(tournamentId);
      return { success: true, liveState: state };
    }
    if (command.action === 'START' || command.action === 'DRAW') {
      const starting = command.action === 'START';
      if (starting && (state.auctionStarted || state.deadlineAt || state.currentBid)) {
        await client.query('COMMIT');
        return { success: true, liveState: state };
      }
      if (!starting && command.playerId !== state.currentPlayerId) throw Object.assign(new Error('Auction lot changed; refresh and try again'), { status: 409 });
      if (state.currentBid > 0) throw Object.assign(new Error('Finish or undo the current bidding before switching players'), { status: 409 });
      const { rows: candidates } = await client.query(
        `SELECT id FROM players WHERE tournament_id=$1
          AND data->>'status' IN ('AVAILABLE', 'IN_AUCTION')
          AND COALESCE(NULLIF(data->>'approvalStatus', ''), 'APPROVED') = 'APPROVED'`,
        [tournamentId],
      );
      const next = draw(candidates.filter(player => player.id !== state.currentPlayerId)) ||
        (starting ? candidates.find(player => player.id === state.currentPlayerId) : undefined);
      if (!next) throw Object.assign(new Error(candidates.length ? 'No other eligible player to draw' : 'No eligible players to auction'), { status: 409 });
      if (starting) state.manualAuction = command.manualAuction === true;
      state = { auctionStarted: true, manualAuction: state.manualAuction, revision: randomUUID(), tournamentId, currentPlayerId: next.id, deadlineAt: lotDeadline(), currentBid: 0, leadingTeam: null, bidsHistory: [] };
      await client.query('INSERT INTO tournament_live_state(tournament_id,data) VALUES($1,$2) ON CONFLICT(tournament_id) DO UPDATE SET data=excluded.data', [tournamentId, state]);
      await client.query('COMMIT');
      publishAuctionUpdate(tournamentId);
      return { success: true, liveState: state };
    }
    // Selection only needs the target player's eligibility.
    if (command.action === 'SELECT') {
      const changed = command.playerId !== state.currentPlayerId || (!state.currentBid && !state.deadlineAt && !state.manualAuction);
      if (changed) {
        if (state.currentBid > 0) throw Object.assign(new Error('Finish or undo the current bidding before switching players or starting another round'), { status: 409 });
        const selected = await client.query("SELECT data->>'status' AS status, data->>'approvalStatus' AS approval FROM players WHERE tournament_id=$1 AND id=$2", [tournamentId, command.playerId]);
        const player = selected.rows[0];
        if (!player || !['AVAILABLE', 'IN_AUCTION'].includes(player.status) || (player.approval && player.approval !== 'APPROVED')) throw Object.assign(new Error('Player is not available for auction'), { status: 409 });
        state = { ...(command.playerId === state.currentPlayerId ? { playerBonuses: state.playerBonuses } : {}), auctionStarted: true, manualAuction: state.manualAuction, revision: randomUUID(), tournamentId, currentPlayerId: command.playerId, deadlineAt: lotDeadline(), currentBid: 0, leadingTeam: null, bidsHistory: [] };
        await client.query('INSERT INTO tournament_live_state(tournament_id,data) VALUES($1,$2) ON CONFLICT(tournament_id) DO UPDATE SET data=excluded.data', [tournamentId, state]);
      }
      await client.query('COMMIT');
      if (changed) publishAuctionUpdate(tournamentId);
      return { success: true, liveState: state };
    }
    const body = command.action === 'EXPIRE'
      ? { action: state.currentBid > 0 ? 'SOLD' : 'UNSOLD', playerId: state.currentPlayerId, teamId: state.leadingTeam?.id, amount: state.currentBid }
      : command;
    const fail = message => { throw Object.assign(new Error(message), { status: 409 }); };
    const compactSettlement = body.compactSettlement === true && ['SOLD', 'UNSOLD'].includes(body.action);
    const winnerId = body.action === 'SOLD' ? state.leadingTeam?.id ?? null : null;
    const isBatch = body.action === 'BID_BATCH';
    const isBid = isBatch || body.action === 'BID';
    let bidEntries, bidTeamIds;
    if (isBid) {
      if (!state.currentPlayerId || body.playerId !== state.currentPlayerId) fail('Auction lot changed; refresh and try again');
      bidEntries = isBatch ? body.bids : [body];
      if (!Array.isArray(bidEntries) || !bidEntries.length) fail('No bids to save');
      if (isBatch && bidEntries.some(entry => !entry || typeof entry.id !== 'string' || entry.playerId !== state.currentPlayerId)) fail('Invalid queued bid');
      if (isBatch && bidEntries.every(entry => state.bidsHistory.some(record => record.id === entry.id))) {
        await client.query('COMMIT');
        return { success: true, liveState: state };
      }
      if (isBatch && body.revision !== (state.revision || '')) fail('Auction changed on another device. Review the latest bid.');
      bidTeamIds = [...new Set(bidEntries.map(entry => entry.teamId).filter(id => typeof id === 'string'))];
    }
    // Bid validation only uses the active lot's pricing and each bidding team's sold roster.
    const playerRows = isBid
      ? await client.query(`SELECT CASE WHEN id=$2 THEN jsonb_build_object(
          'id', id, 'status', data->'status', 'approvalStatus', data->'approvalStatus',
          'basePrice', data->'basePrice', 'category', data->'category',
          'usesTournamentBasePrice', data->'usesTournamentBasePrice', 'soldToTeamId', data->'soldToTeamId'
        ) ELSE jsonb_build_object('status', 'SOLD', 'soldToTeamId', data->'soldToTeamId') END AS data
        FROM players WHERE tournament_id=$1
          AND (id=$2 OR (data->>'status'='SOLD' AND data->>'soldToTeamId'=ANY($3::text[])))`,
        [tournamentId, state.currentPlayerId, bidTeamIds])
      : compactSettlement
        ? await client.query(`WITH current_lot AS (
            SELECT ${mediaColumns('players')} FROM players WHERE tournament_id=$1 AND id=$2
          ), roster AS MATERIALIZED (
            SELECT id, data->>'status' AS status, data->>'approvalStatus' AS approval, data->>'soldToTeamId' AS sold_to
            FROM players WHERE tournament_id=$1 AND id<>$2
          )
          SELECT to_jsonb(current_lot) AS record FROM current_lot
          UNION ALL
          SELECT jsonb_build_object('data', jsonb_build_object('id', id, 'status', status, 'approvalStatus', approval, 'soldToTeamId', sold_to))
          FROM roster WHERE status IN ('AVAILABLE', 'IN_AUCTION') OR (status='SOLD' AND sold_to=$3)`,
        [tournamentId, state.currentPlayerId, winnerId])
        : await client.query(`SELECT ${mediaColumns('players')} FROM players WHERE tournament_id=$1`, [tournamentId]);
    const relevantTeamIds = isBid ? bidTeamIds : compactSettlement ? (winnerId ? [winnerId] : []) : null;
    const teamRows = relevantTeamIds
      ? await client.query(`SELECT ${mediaColumns('teams')} FROM teams WHERE tournament_id=$1 AND id=ANY($2::text[])`, [tournamentId, relevantTeamIds])
      : await client.query(`SELECT ${mediaColumns('teams')} FROM teams WHERE tournament_id=$1`, [tournamentId]);
    let players = playerRows.rows.map(row => isBid ? row.data : projectMedia('players', row.record ?? row));
    let teams = teamRows.rows.map(row => projectMedia('teams', row));
    const eligible = p => p && (!p.approvalStatus || p.approvalStatus === 'APPROVED') && ['AVAILABLE','IN_AUCTION'].includes(p.status);
    const bonusFor = teamId => state.playerBonuses?.find(entry => entry.teamId === teamId)?.amount || 0;
    if (body.action === 'ADJUST_PURSE' || body.action === 'SET_PLAYER_BONUS') {
      const team = teams.find(t => t.id === body.teamId);
      if (!team || !Number.isFinite(body.amount)) fail('Select a team and enter a valid amount');
      const player = players.find(p => p.id === state.currentPlayerId);
      const lotBonus = body.action === 'SET_PLAYER_BONUS';
      let updatedTeam = team;
      let bonus = bonusFor(team.id);
      if (lotBonus) {
        if (!eligible(player) || body.playerId !== player.id || expired) fail('Auction lot changed or expired');
        if (body.expectedAmount !== bonus) fail('Player bonus changed. Refresh and try again.');
        if (!Number.isSafeInteger(body.amount) || body.amount < 0 ||
            !Number.isFinite(team.remainingPurse + body.amount) ||
            team.remainingPurse + body.amount > Number.MAX_SAFE_INTEGER) fail('Enter a valid player bonus');
        bonus = body.amount;
      } else {
        if (body.expectedAmount !== team.totalPurse) fail('Team purse changed. Refresh and try again.');
        const delta = body.amount - team.totalPurse;
        const remainingPurse = team.remainingPurse + delta;
        if (!(body.amount > 0 && body.amount <= Number.MAX_SAFE_INTEGER) || !Number.isFinite(remainingPurse) || remainingPurse < 0) fail('Deduction exceeds the available balance or leaves an invalid purse');
        updatedTeam = { ...team, totalPurse: body.amount, remainingPurse };
      }
      if (eligible(player)) {
        const budget = getBidBudget(updatedTeam, players, withSlotReserve(rules, getAuctionBasePrice(player, tournamentBasePrice)), bonus);
        if (state.bidsHistory.some(bid => bid.teamId === team.id && bid.amount > budget.maxBid)) fail('This change would invalidate a bid on the current player');
      }
      if (lotBonus) {
        state.playerBonuses = (state.playerBonuses || []).filter(entry => entry.teamId !== team.id);
        if (bonus) state.playerBonuses.push({ teamId: team.id, amount: bonus });
      } else {
        await patchAuctionTeams(client, tournamentId, [updatedTeam]);
        teams = teams.map(t => t.id === team.id ? updatedTeam : t);
        if (state.leadingTeam?.id === team.id) state.leadingTeam = updatedTeam;
      }
    } else if (body.action === 'ACCELERATE') {
      if (state.currentBid > 0) fail('Finish or undo the current bidding before switching players or starting another round');
      const discount = body.discountPercent;
      if (!Number.isFinite(discount) || discount < 0 || discount > 100) throw Object.assign(new Error('Invalid discount'), { status: 400 });
      const recalled = players.filter(p => p.status === 'UNSOLD' && (!p.approvalStatus || p.approvalStatus === 'APPROVED'));
      if (!recalled.length) fail('No unsold players available');
      const recalledIds = new Set(recalled.map(p => p.id));
      // Discount from the original price, so repeat rounds do not compound and a reset can undo them.
      players = players.map(p => {
        if (!recalledIds.has(p.id)) return p;
        const originalBasePrice = p.originalBasePrice ?? p.basePrice;
        const originalCategory = p.originalCategory ?? p.category;
        const basePrice = getAuctionBasePrice({ ...p, basePrice: originalBasePrice, category: p.originalCategory }, tournamentBasePrice);
        return { ...p, originalBasePrice, originalCategory, status: 'AVAILABLE', category: 'ACCELERATED', basePrice: Math.max(0, Math.round(basePrice * (1 - discount / 100))) };
      });
      await patchAuctionPlayers(client, tournamentId, players.filter(p => recalledIds.has(p.id)));
      state = { auctionStarted: true, manualAuction: state.manualAuction, currentPlayerId: draw(recalled).id, deadlineAt: lotDeadline(), currentBid: 0, leadingTeam: null, bidsHistory: [] };
    } else if (body.action === 'REVERSE_SALE') {
      const player = players.find(p => p.id === body.soldPlayerId);
      if (!player || player.status !== 'SOLD' || player.soldToTeamId !== body.teamId || player.soldPrice !== body.amount) fail('Sale changed. Review the player before correcting it.');
      if (!['AVAILABLE', 'UNSOLD'].includes(body.newStatus)) fail('Choose Available or Unsold');
      const { soldPrice, soldToTeamId, saleBonus, ...record } = player;
      const team = teams.find(t => t.id === soldToTeamId);
      if (!team || !Number.isFinite(team.remainingPurse) || !Number.isFinite(soldPrice) || soldPrice < 0) fail('Sale or purse details are missing');
      if (soldWhatsAppEnabled) await client.query("UPDATE sold_whatsapp_outbox SET status='cancelled',payload=NULL WHERE tournament_id=$1 AND player_id=$2 AND status='pending'", [tournamentId, player.id]);
      const corrected = { ...record, status: body.newStatus };
      const refunded = { ...team, remainingPurse: team.remainingPurse + soldPrice - (saleBonus || 0) };
      await patchAuctionPlayers(client, tournamentId, [corrected]);
      await patchAuctionTeams(client, tournamentId, [refunded]);
      players = players.map(p => p.id === player.id ? corrected : p);
      teams = teams.map(t => t.id === team.id ? refunded : t);
      if (state.lastEvent?.player?.id === player.id) delete state.lastEvent;
      if (state.auctionStarted && !state.currentPlayerId && eligible(corrected)) state.currentPlayerId = corrected.id;
    } else if (body.action === 'RESET') {
      if (soldWhatsAppEnabled) await client.query("UPDATE sold_whatsapp_outbox SET status='cancelled',payload=NULL WHERE tournament_id=$1 AND status='pending'", [tournamentId]);
      players = players.map(p => {
        const { soldPrice, soldToTeamId, originalBasePrice, originalCategory, saleBonus, ...rest } = p;
        return { ...rest, status: 'AVAILABLE', basePrice: originalBasePrice ?? p.basePrice, ...(originalCategory ? { category: originalCategory } : {}) };
      });
      teams = teams.map(t => ({ ...t, remainingPurse: t.totalPurse }));
      await patchAuctionPlayers(client, tournamentId, players);
      await patchAuctionTeams(client, tournamentId, teams);
      state = { currentPlayerId: '', currentBid: 0, leadingTeam: null, bidsHistory: [] };
    } else {
      const player = players.find(p => p.id === state.currentPlayerId);
      if (!eligible(player) || body.playerId !== player.id) fail('Auction lot changed; refresh and try again');
      const basePrice = getAuctionBasePrice(player, tournamentBasePrice);
      if (isBid) {
        const budgetRules = withSlotReserve(rules, basePrice);
        for (const entry of bidEntries) {
          const team = teams.find(t => t.id === entry.teamId);
          const amount = entry.amount;
          if (!team || !Number.isFinite(amount) || amount < basePrice || amount <= state.currentBid) fail('Bid must exceed the current bid and meet the base price');
          const budget = getBidBudget(team, players, budgetRules, bonusFor(team.id));
          if (budget.squadComplete) fail(`Squad complete — ${team.name} has reached the maximum of ${rules.maxPlayersPerTeam || 15} players`);
          if (amount > budget.maxBid) fail(`Maximum bid reached. Maximum bid is ${budget.maxBid}; ${budget.reserve} must remain reserved for the squad`);
          const record = { id: isBatch ? entry.id : randomUUID(), playerId: player.id, teamId: team.id, teamName: team.name, amount, timestamp: Date.now() };
          state = { ...state, currentBid: amount, leadingTeam: team, bidsHistory: [record, ...(state.bidsHistory || [])] };
        }
        state.deadlineAt = lotDeadline();
      } else if (body.action === 'SOLD' || body.action === 'UNSOLD') {
        const eventId = randomUUID();
        if (body.action === 'SOLD') {
          const winner = teams.find(t => t.id === state.leadingTeam?.id);
          if (!winner || !state.currentBid || body.amount !== state.currentBid || body.teamId !== winner.id) fail('Winning bid changed; review it before marking sold');
          const budget = getBidBudget(winner, players, withSlotReserve(rules, basePrice), bonusFor(winner.id));
          if (budget.squadComplete) fail("Squad complete — no further players or bids allowed");
          if (state.currentBid > budget.maxBid) fail(`Winning bid exceeds the current maximum of ${budget.maxBid}; undo the bid or update squad rules`);
          if (budget.bought >= (rules.maxPlayersPerTeam || 15)) fail('Squad complete — no further players or bids allowed');
          const saleBonus = Math.min(state.currentBid, bonusFor(winner.id));
          const sold = { ...player, status: 'SOLD', soldToTeamId: winner.id, soldPrice: state.currentBid, ...(saleBonus ? { saleBonus } : {}) };
          const updatedTeam = { ...winner, remainingPurse: winner.remainingPurse - (state.currentBid - saleBonus) };
          await client.query("UPDATE players SET data=(data - 'soldPrice' - 'soldToTeamId') || ($3::jsonb - 'photoUrl' - 'paymentScreenshotUrl' - 'customData') WHERE tournament_id=$1 AND id=$2", [tournamentId, player.id, sold]);
          await client.query("UPDATE teams SET data=data || ($3::jsonb - 'logo') WHERE tournament_id=$1 AND id=$2", [tournamentId, winner.id, updatedTeam]);
          if (soldWhatsAppEnabled) await queueSoldWhatsApp(client, tournamentId, tournament.rows[0], sold, winner, eventId);
          players = players.map(p => p.id === sold.id ? sold : p);
          teams = teams.map(t => t.id === winner.id ? updatedTeam : t);
        } else {
          const unsold = { ...player, status: 'UNSOLD' };
          await client.query("UPDATE players SET data=(data - 'soldPrice' - 'soldToTeamId') || ($3::jsonb - 'photoUrl' - 'paymentScreenshotUrl' - 'customData') WHERE tournament_id=$1 AND id=$2", [tournamentId, player.id, unsold]);
          players = players.map(p => p.id === player.id ? unsold : p);
        }
        const lastEvent = { id: eventId, type: body.action, player, team: state.leadingTeam, price: state.currentBid, timestamp: Date.now() };
        const next = draw(players.filter(eligible));
        state = { auctionStarted: true, manualAuction: state.manualAuction, currentPlayerId: next?.id || '', currentBid: 0, leadingTeam: null, bidsHistory: [], lastEvent };
      } else throw Object.assign(new Error('Unknown auction command'), { status: 400 });
    }
    state.revision = randomUUID();
    state.tournamentId = tournamentId;
    await client.query('INSERT INTO tournament_live_state(tournament_id,data) VALUES($1,$2) ON CONFLICT(tournament_id) DO UPDATE SET data=excluded.data', [tournamentId, state]);
    await client.query('COMMIT');
    publishAuctionUpdate(tournamentId, { bidOnly: isBid });
    if (compactSettlement) {
      return { success: true, liveState: state, playerChanges: players.filter(player => player.id === body.playerId), teamChanges: teams };
    }
    const changesPlayers = ['SOLD', 'UNSOLD', 'RESET', 'ACCELERATE', 'REVERSE_SALE'].includes(body.action);
    return { success: true, liveState: state, ...(changesPlayers ? { players, teams } : body.action === 'ADJUST_PURSE' ? { teams } : {}) };
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
};
app.post('/api/tournaments/:id/auction', requireUser, async (req, res) => {
  if (req.body?.action === 'EXPIRE') return res.status(400).json({ error: 'Unknown auction command' });
  return res.json(await execute(req.params.id, req.body || {}, req.user.id));
});

return async function expireLots() {
  const { rows } = await pool.query(
    "SELECT tournament_id, data->>'revision' AS revision FROM tournament_live_state WHERE (data->'deadlineAt') <= to_jsonb($1::bigint) AND jsonb_typeof(data->'deadlineAt') = 'number'",
    [Date.now()],
  );
  for (const { tournament_id, revision } of rows) {
    try { await execute(tournament_id, { action: 'EXPIRE', revision }); }
    catch (error) { console.error('Could not settle expired auction lot', tournament_id, error.message); }
  }
};
}
