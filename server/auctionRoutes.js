import { patchAuctionPlayers, patchAuctionTeams } from './auctionPatches.js';
import { mediaColumns, projectMedia, compactLiveState } from './recordMedia.js';
import { randomUUID } from 'node:crypto';
import { getAuctionBasePrice } from '../shared/auctionBasePrice.js';
import { getBidBudget, withSlotReserve } from '../shared/auctionBudget.js';

export function registerAuctionRoutes(app, { pool, requireUser, owns }) {
// Auction commands serialize on the tournament row, so two devices cannot
// accept stale bids or deduct a winning team's purse more than once.
app.post('/api/tournaments/:id/auction', requireUser, async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (!await owns(req.params.id, req.user.id, client)) throw Object.assign(new Error('Tournament not found'), { status: 404 });
    await client.query('SELECT id FROM tournaments WHERE id=$1 FOR UPDATE', [req.params.id]);
    const live = await client.query('SELECT data FROM tournament_live_state WHERE tournament_id=$1', [req.params.id]);
    let state = compactLiveState(live.rows[0]?.data, req.params.id);
    if (!state.currentPlayerId) state = { ...state, currentPlayerId: '', currentBid: 0, leadingTeam: null, bidsHistory: [] };
    const command = req.body || {};
    if (command.action === 'UNDO') {
      const failUndo = message => { throw Object.assign(new Error(message), { status: 409 }); };
      if (!state.currentPlayerId || command.playerId !== state.currentPlayerId) failUndo('Auction lot changed; refresh and try again');
      const selected = await client.query("SELECT data->>'status' AS status, data->>'approvalStatus' AS approval FROM players WHERE tournament_id=$1 AND id=$2", [req.params.id, command.playerId]);
      const player = selected.rows[0];
      if (!player || !['AVAILABLE', 'IN_AUCTION'].includes(player.status) || (player.approval && player.approval !== 'APPROVED')) failUndo('Auction lot changed; refresh and try again');
      const [latest, ...history] = state.bidsHistory || [];
      if (command.bidId && latest?.id !== command.bidId) failUndo('Latest bid changed. Review the current bid before undoing.');
      const previous = history[0];
      let leadingTeam = null;
      if (previous) {
        const result = await client.query(`SELECT ${mediaColumns('teams')} FROM teams WHERE tournament_id=$1 AND id=$2`, [req.params.id, previous.teamId]);
        if (result.rows[0]) leadingTeam = projectMedia('teams', result.rows[0]);
      }
      state = { ...state, revision: randomUUID(), tournamentId: req.params.id, bidsHistory: history, currentBid: previous?.amount || 0, leadingTeam };
      await client.query('INSERT INTO tournament_live_state(tournament_id,data) VALUES($1,$2) ON CONFLICT(tournament_id) DO UPDATE SET data=excluded.data', [req.params.id, state]);
      await client.query('COMMIT');
      return res.json({ success: true, liveState: state });
    }
    // Selection needs one eligible record, not every player and team (and their media).
    if (command.action === 'SELECT') {
      if (command.playerId !== state.currentPlayerId) {
        if (state.currentBid > 0) throw Object.assign(new Error('Finish or undo the current bidding before switching players or starting another round'), { status: 409 });
        const selected = await client.query("SELECT data->>'status' AS status, data->>'approvalStatus' AS approval FROM players WHERE tournament_id=$1 AND id=$2", [req.params.id, command.playerId]);
        const player = selected.rows[0];
        if (!player || !['AVAILABLE', 'IN_AUCTION'].includes(player.status) || (player.approval && player.approval !== 'APPROVED')) throw Object.assign(new Error('Player is not available for auction'), { status: 409 });
        state = { revision: randomUUID(), tournamentId: req.params.id, currentPlayerId: command.playerId, currentBid: 0, leadingTeam: null, bidsHistory: [] };
        await client.query('INSERT INTO tournament_live_state(tournament_id,data) VALUES($1,$2) ON CONFLICT(tournament_id) DO UPDATE SET data=excluded.data', [req.params.id, state]);
      }
      await client.query('COMMIT');
      return res.json({ success: true, liveState: state });
    }
    const playerRows = await client.query(`SELECT ${mediaColumns('players')} FROM players WHERE tournament_id=$1`, [req.params.id]);
    const teamRows = await client.query(`SELECT ${mediaColumns('teams')} FROM teams WHERE tournament_id=$1`, [req.params.id]);
    // Lots run in lot order, whatever order the database returns rows in.
    let players = playerRows.rows.map(row => projectMedia('players', row)).sort((a, b) => (a.lotOrder || 0) - (b.lotOrder || 0)), teams = teamRows.rows.map(row => projectMedia('teams', row));
    const body = req.body || {};
    const fail = message => { throw Object.assign(new Error(message), { status: 409 }); };
    const settings = await client.query("SELECT data->'rules' AS rules, (data->'defaultBasePrice') AS base_price FROM tournaments WHERE id=$1", [req.params.id]);
    const rules = settings.rows[0]?.rules || {};
    const tournamentBasePrice = settings.rows[0]?.base_price;
    const eligible = p => p && (!p.approvalStatus || p.approvalStatus === 'APPROVED') && ['AVAILABLE','IN_AUCTION'].includes(p.status);
    if (['SELECT', 'ACCELERATE'].includes(body.action) && state.currentBid > 0 && (body.action !== 'SELECT' || body.playerId !== state.currentPlayerId)) fail('Finish or undo the current bidding before switching players or starting another round');
    if (body.action === 'SELECT' && body.playerId === state.currentPlayerId) {
      // Re-selecting the current lot must never clear accepted bids.
    } else if (body.action === 'ACCELERATE') {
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
      await patchAuctionPlayers(client, req.params.id, players.filter(p => recalledIds.has(p.id)));
      state = { currentPlayerId: recalled[0].id, currentBid: 0, leadingTeam: null, bidsHistory: [] };
    } else if (body.action === 'REVERSE_SALE') {
      const player = players.find(p => p.id === body.soldPlayerId);
      if (!player || player.status !== 'SOLD' || player.soldToTeamId !== body.teamId || player.soldPrice !== body.amount) fail('Sale changed. Review the player before correcting it.');
      if (!['AVAILABLE', 'UNSOLD'].includes(body.newStatus)) fail('Choose Available or Unsold');
      const { soldPrice, soldToTeamId, ...record } = player;
      const team = teams.find(t => t.id === soldToTeamId);
      if (!team || !Number.isFinite(team.remainingPurse) || !Number.isFinite(soldPrice) || soldPrice < 0) fail('Sale or purse details are missing');
      const corrected = { ...record, status: body.newStatus };
      const refunded = { ...team, remainingPurse: team.remainingPurse + soldPrice };
      await patchAuctionPlayers(client, req.params.id, [corrected]);
      await patchAuctionTeams(client, req.params.id, [refunded]);
      players = players.map(p => p.id === player.id ? corrected : p);
      teams = teams.map(t => t.id === team.id ? refunded : t);
      if (state.lastEvent?.player?.id === player.id) delete state.lastEvent;
      if (!state.currentPlayerId && eligible(corrected)) state.currentPlayerId = corrected.id;
    } else if (body.action === 'RESET') {
      players = players.map(p => {
        const { soldPrice, soldToTeamId, originalBasePrice, originalCategory, ...rest } = p;
        return { ...rest, status: 'AVAILABLE', basePrice: originalBasePrice ?? p.basePrice, ...(originalCategory ? { category: originalCategory } : {}) };
      });
      teams = teams.map(t => ({ ...t, remainingPurse: t.totalPurse }));
      await patchAuctionPlayers(client, req.params.id, players);
      await patchAuctionTeams(client, req.params.id, teams);
      state = { currentPlayerId: '', currentBid: 0, leadingTeam: null, bidsHistory: [] };
    } else if (body.action === 'SELECT') {
      const player = players.find(p => p.id === body.playerId);
      if (!eligible(player)) fail('Player is not available for auction');
      state = { currentPlayerId: player.id, currentBid: 0, leadingTeam: null, bidsHistory: [] };
    } else {
      const player = players.find(p => p.id === state.currentPlayerId);
      if (!eligible(player) || body.playerId !== player.id) fail('Auction lot changed; refresh and try again');
      const basePrice = getAuctionBasePrice(player, tournamentBasePrice);
      if (body.action === 'BID' || body.action === 'BID_BATCH') {
        const batch = body.action === 'BID_BATCH';
        const entries = batch ? body.bids : [body];
        if (!Array.isArray(entries) || !entries.length) fail('No bids to save');
        if (batch && entries.every(entry => state.bidsHistory.some(record => record.id === entry.id))) {
          await client.query('COMMIT');
          return res.json({ success: true, liveState: state });
        }
        if (batch && body.revision !== (state.revision || '')) fail('Auction changed on another device. Review the latest bid.');
        for (const entry of entries) {
          if (batch && (typeof entry.id !== 'string' || entry.playerId !== player.id)) fail('Invalid queued bid');
          const team = teams.find(t => t.id === entry.teamId);
          const amount = entry.amount;
          if (!team || !Number.isFinite(amount) || amount < basePrice || amount <= state.currentBid) fail('Bid must exceed the current bid and meet the base price');
          const budget = getBidBudget(team, players, withSlotReserve(rules, basePrice));
          if (budget.squadComplete) fail(`Squad complete — ${team.name} has reached the maximum of ${rules.maxPlayersPerTeam || 15} players`);
          if (amount > budget.maxBid) fail(`Maximum bid reached. Maximum bid is ${budget.maxBid}; ${budget.reserve} must remain reserved for the squad`);
          if (players.filter(p => p.status === 'SOLD' && p.soldToTeamId === team.id).length >= (rules.maxPlayersPerTeam || 15)) fail('Squad complete — no further players or bids allowed');
          const record = { id: batch ? entry.id : randomUUID(), playerId: player.id, teamId: team.id, teamName: team.name, amount, timestamp: Date.now() };
          state = { ...state, currentBid: amount, leadingTeam: team, bidsHistory: [record, ...(state.bidsHistory || [])] };
        }
      } else if (body.action === 'SOLD' || body.action === 'UNSOLD') {
        if (body.action === 'SOLD') {
          const winner = teams.find(t => t.id === state.leadingTeam?.id);
          if (!winner || !state.currentBid || body.amount !== state.currentBid || body.teamId !== winner.id) fail('Winning bid changed; review it before marking sold');
          const budget = getBidBudget(winner, players, withSlotReserve(rules, basePrice));
          if (budget.squadComplete) fail("Squad complete — no further players or bids allowed");
          if (state.currentBid > budget.maxBid) fail(`Winning bid exceeds the current maximum of ${budget.maxBid}; undo the bid or update squad rules`);
          if (budget.bought >= (rules.maxPlayersPerTeam || 15)) fail('Squad complete — no further players or bids allowed');
          const sold = { ...player, status: 'SOLD', soldToTeamId: winner.id, soldPrice: state.currentBid };
          const updatedTeam = { ...winner, remainingPurse: winner.remainingPurse - state.currentBid };
          await client.query("UPDATE players SET data=(data - 'soldPrice' - 'soldToTeamId') || ($3::jsonb - 'photoUrl' - 'paymentScreenshotUrl' - 'customData') WHERE tournament_id=$1 AND id=$2", [req.params.id, player.id, sold]);
          await client.query("UPDATE teams SET data=data || ($3::jsonb - 'logo') WHERE tournament_id=$1 AND id=$2", [req.params.id, winner.id, updatedTeam]);
          players = players.map(p => p.id === sold.id ? sold : p);
          teams = teams.map(t => t.id === winner.id ? updatedTeam : t);
        } else {
          const unsold = { ...player, status: 'UNSOLD' };
          await client.query("UPDATE players SET data=(data - 'soldPrice' - 'soldToTeamId') || ($3::jsonb - 'photoUrl' - 'paymentScreenshotUrl' - 'customData') WHERE tournament_id=$1 AND id=$2", [req.params.id, player.id, unsold]);
          players = players.map(p => p.id === player.id ? unsold : p);
        }
        const lastEvent = { id: randomUUID(), type: body.action, player, team: state.leadingTeam, price: state.currentBid, timestamp: Date.now() };
        const next = players.find(eligible);
        state = { currentPlayerId: next?.id || '', currentBid: 0, leadingTeam: null, bidsHistory: [], lastEvent };
      } else throw Object.assign(new Error('Unknown auction command'), { status: 400 });
    }
    state.revision = randomUUID();
    state.tournamentId = req.params.id;
    await client.query('INSERT INTO tournament_live_state(tournament_id,data) VALUES($1,$2) ON CONFLICT(tournament_id) DO UPDATE SET data=excluded.data', [req.params.id, state]);
    await client.query('COMMIT');
    const changesPlayers = ['SOLD', 'UNSOLD', 'RESET', 'ACCELERATE', 'REVERSE_SALE'].includes(body.action);
    res.json({ success: true, liveState: state, ...(changesPlayers ? { players, teams } : {}) });
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
});

}
