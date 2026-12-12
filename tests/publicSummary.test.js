import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { registerAuctionUpdates } from '../server/auctionUpdates.js';
import { registerPublicSummaryRoutes } from '../server/publicSummaryRoutes.js';

test('summary keeps live state and totals exact while excluding embedded images and private form fields', async t => {
  const app = express();
  let rosterReads = 0;
  let rosterVersion = '1';
  let currentBid = 25000;
  let remainingPurse = 75000;
  const pool = { query: async (sql, params) => {
    assert.deepEqual(params, ['t1']);
    if (sql.includes('AS tournament_version')) return { rows: [{ tournament_version: '1', players_version: '1', teams_version: rosterVersion, live_state: { currentPlayerId: 'p0', currentBid, leadingTeam: { id: 'team1' }, bidsHistory: [{ id: 'bid1', playerId: 'p0', teamId: 'team1', amount: 25000 }], lastEvent: { id: 'ev1', type: 'SOLD', player: { id: 'p0', photoUrl: 'data:image/png;base64,PRIVATE' }, team: { id: 'team1' } } } }] };
    rosterReads++;
    assert.ok(sql.includes('jsonb_build_object'), 'Only public metadata is read');
    assert.ok(sql.includes("LIKE 'data:image/%'"), 'Embedded images must not be transferred by summary queries');
    for (const field of ['mobile', 'email', 'paymentScreenshotUrl', 'customData', 'paymentUtr', 'photoUrl', 'logo', 'logoUrl']) {
      assert.ok(!sql.includes(`data->'${field}'`), `No raw ${field} in projected data`);
    }
    if (sql.includes('FROM tournaments')) return { rowCount: 1, rows: [{ data: { id: 't1', name: 'League', defaultBasePrice: 100000, rules: { currency: 'INR' } }, uploaded_image: true }] };
    if (sql.includes('FROM teams')) return { rows: [{ data: { id: 'team1', name: 'Team', remainingPurse }, uploaded_image: true }] };
    return { rows: Array.from({ length: 35 }, (_, i) => ({ data: { id: `p${i}`, name: `Player ${i}`, role: 'BATSMAN', approvalStatus: 'APPROVED', status: i === 0 ? 'IN_AUCTION' : 'AVAILABLE', basePrice: 20000 }, uploaded_image: true })) };
  } };
  const invalidatePublicSummary = registerPublicSummaryRoutes(app, { pool });
  const publish = registerAuctionUpdates(app, {
    requireUser: (_req, res) => res.sendStatus(401),
    owns: async () => false,
    exists: async id => id === 't1',
    invalidatePublicSummary,
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const url = `http://127.0.0.1:${server.address().port}/api/public/tournaments/t1/summary`;
  const response = await fetch(url);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const text = await response.text();
  assert.ok(text.length < 35000);
  assert.ok(!text.includes('base64'));
  const data = JSON.parse(text);
  assert.equal(data.players.length, 35);
  assert.equal(data.players[0].basePrice, 100000);
  assert.equal(data.registrationStats.total, 35);
  assert.equal(data.liveState.currentBid, 25000);
  assert.equal(data.liveState.lastEvent.player.photoUrl, data.players[0].photoUrl);
  assert.equal(data.liveState.bidsHistory[0].teamName, 'Team');
  assert.match(data.players[0].photoUrl, /\/p0\/photo$/);
  assert.match(data.teams[0].logo, /\/teams\/team1\/logo$/);
  assert.match(data.tournament.logoUrl, /\/logo$/);
  assert.equal(rosterReads, 3);
  const streamUrl = url.replace('/summary', '/auction-updates');
  assert.equal((await fetch(streamUrl.replace('/t1/', '/unknown/'))).status, 404);
  assert.equal((await fetch(streamUrl.replace('/public', ''))).status, 401);
  const stream = await fetch(streamUrl, { signal: AbortSignal.timeout(3000) });
  assert.match(stream.headers.get('content-type'), /text\/event-stream/);
  const reader = stream.body.getReader();
  const decoder = new TextDecoder();
  assert.match(decoder.decode((await reader.read()).value), /event: ready/);

  currentBid = 30000;
  publish('t1', { bidOnly: true });
  assert.equal(decoder.decode((await reader.read()).value), 'event: auction-bid\ndata: {}\n\n');
  const bidUpdate = await (await fetch(`${url}?rosterVersion=${data.rosterVersion}`)).json();
  assert.equal(bidUpdate.liveState.currentBid, 30000);
  assert.equal(bidUpdate.players, undefined);
  assert.equal(rosterReads, 3, 'A bid reloads live state without rebuilding the roster');

  rosterVersion = '2';
  remainingPurse = 45000;
  publish('t1');
  assert.equal(decoder.decode((await reader.read()).value), 'event: auction-change\ndata: {}\n\n');
  await reader.cancel();
  const saleUpdate = await (await fetch(`${url}?rosterVersion=${data.rosterVersion}`)).json();
  assert.equal(saleUpdate.teams[0].remainingPurse, 45000);
  assert.notEqual(saleUpdate.rosterVersion, data.rosterVersion);
  assert.equal(rosterReads, 6, 'A purse update invalidates the roster');

});
