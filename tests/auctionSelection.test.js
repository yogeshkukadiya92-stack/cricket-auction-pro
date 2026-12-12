import test from 'node:test';
import assert from 'node:assert/strict';
import { registerAuctionRoutes } from '../server/auctionRoutes.js';

test('selection reads only target eligibility, preserves bids and rejects unavailable lots', async () => {
  let handler, state = {}, status = 'AVAILABLE';
  const queries = [];
  const client = { release() {}, async query(sql, args) {
    queries.push(sql);
    if (sql.includes('FROM tournament_live_state')) return { rows: [{ data: state }] };
    if (sql.includes('AS approval FROM players')) return { rows: [{ status, approval: 'APPROVED' }] };
    if (sql.startsWith('INSERT INTO tournament_live_state')) state = args[1];
    return { rows: [] };
  } };
  registerAuctionRoutes({ post(_path, _auth, fn) { handler = fn; } }, { pool: { connect: async () => client }, requireUser() {}, owns: async () => true });
  const select = playerId => handler({ params: { id: 't1' }, user: { id: 'owner' }, body: { action: 'SELECT', playerId } }, { json(value) { return value; } });
  assert.equal((await select('p1')).liveState.currentPlayerId, 'p1');
  assert.ok(!queries.some(sql => sql.includes('FROM teams') || sql.includes('customData')), 'No roster or media projection needed');
  state = { ...state, currentBid: 100 };
  assert.equal((await select('p1')).liveState.currentBid, 100);
  await assert.rejects(select('p2'), /Finish or undo/);
  state = { ...state, currentBid: 0 };
  status = 'SOLD';
  await assert.rejects(select('p2'), /not available/);
});

test('cached bids commit together, retry once and detect competing desks', async () => {
  let handler, state = { currentPlayerId: 'p', currentBid: 0, bidsHistory: [] };
  const client = { release() {}, async query(sql, args) {
    if (sql.includes('FROM tournament_live_state')) return { rows: [{ data: state }] };
    if (sql.includes('FROM players')) return { rows: [{ data: { id: 'p', status: 'AVAILABLE', basePrice: 5 } }] };
    if (sql.includes('FROM teams')) return { rows: [{ data: { id: 't', name: 'Team', remainingPurse: 100 } }] };
    if (sql.startsWith('INSERT INTO tournament_live_state')) state = args[1];
    return { rows: [] };
  } };
  registerAuctionRoutes({ post(_path, _auth, fn) { handler = fn; } }, { pool: { connect: async () => client }, requireUser() {}, owns: async () => true });
  const submit = (amounts, revision = '') => handler({ params: { id: 'cup' }, user: { id: 'owner' },
    body: { action: 'BID_BATCH', revision, playerId: 'p', bids: amounts.map(amount => ({ id: String(amount), playerId: 'p', teamId: 't', amount })) },
  }, { json() {} });
  await assert.rejects(submit([5, 4]), /exceed/);
  assert.equal(state.currentBid, 0);
  await submit([5, 10]);
  await submit([5, 10]);
  assert.deepEqual(state.bidsHistory.map(bid => bid.amount), [10, 5]);
  await assert.rejects(submit([15]), /another device/);
});

test('stopping freezes a live lot and resuming keeps its bids and remaining time', async () => {
  const originalDeadline = Date.now() + 60_000;
  const bid = { id: 'b1', playerId: 'p', teamId: 't', amount: 10 };
  const { command, expire } = auctionDesk({
    auctionStarted: true, currentPlayerId: 'p', currentBid: 10,
    bidsHistory: [bid], deadlineAt: originalDeadline, revision: 'before-pause',
  });
  const stopped = (await command('PAUSE')).liveState;
  assert.equal(stopped.auctionPaused, true);
  assert.equal(stopped.deadlineAt, null);
  assert.ok(stopped.pausedRemainingMs > 0 && stopped.pausedRemainingMs <= 60_000);
  assert.deepEqual(stopped.bidsHistory, [bid]);
  assert.equal((await command('PAUSE')).liveState.revision, stopped.revision);
  for (const action of ['BID', 'BID_BATCH', 'SOLD', 'UNSOLD', 'UNDO', 'SELECT', 'DRAW', 'ACCELERATE', 'SET_MODE']) {
    await assert.rejects(command(action), /Auction is paused|Resume the auction/);
  }
  await expire();
  const resumedAt = Date.now();
  const resumed = (await command('RESUME')).liveState;
  assert.equal(resumed.auctionPaused, false);
  assert.equal(resumed.currentPlayerId, 'p');
  assert.equal(resumed.currentBid, 10);
  assert.deepEqual(resumed.bidsHistory, [bid]);
  assert.ok(resumed.deadlineAt >= resumedAt + stopped.pausedRemainingMs);
  assert.equal((await command('RESUME')).liveState.revision, resumed.revision);
});

test('single-laptop mode keeps lots open for manual settlement across bids and breaks', async () => {
  const { command } = auctionDesk();
  const started = (await command('START', { manualAuction: true })).liveState;
  assert.equal(started.auctionStarted, true);
  assert.equal(started.manualAuction, true);
  assert.equal(started.deadlineAt, null);

  await command('BID', { teamId: 't', amount: 10 });
  await command('PAUSE');
  const resumed = (await command('RESUME')).liveState;
  assert.equal(resumed.currentBid, 10);
  assert.equal(resumed.deadlineAt, null);

  const sold = await command('SOLD', { teamId: 't', amount: 10 });
  assert.equal(sold.players[0].status, 'SOLD');
  assert.equal(sold.teams[0].remainingPurse, 90);
  assert.equal(sold.liveState.manualAuction, true);
});

function auctionDesk(initialState = {}) {
  let handler;
  let state = initialState;
  const client = { release() {}, async query(sql, args) {
    if (sql.includes('FROM tournament_live_state')) return { rows: [{ data: state }] };
    if (sql.startsWith('SELECT id FROM players')) return { rows: [{ id: 'p' }] };
    if (sql.includes('FROM players')) return { rows: [{ data: { id: 'p', status: 'AVAILABLE', basePrice: 5 } }] };
    if (sql.includes('FROM teams')) return { rows: [{ data: { id: 't', name: 'Team', remainingPurse: 100 } }] };
    if (sql.startsWith('INSERT INTO tournament_live_state')) state = args[1];
    return { rows: [] };
  } };
  const expire = registerAuctionRoutes({ post(_path, _auth, fn) { handler = fn; } }, {
    pool: { connect: async () => client, query: async () => ({ rows: [{ tournament_id: 'cup', revision: initialState.revision }] }) },
    requireUser() {},
    owns: async () => true,
  });
  const command = (action, extra = {}) => handler({
    params: { id: 'cup' }, user: { id: 'owner' }, body: { action, playerId: 'p', ...extra },
  }, { json: value => value });
  return { command, expire };
}
