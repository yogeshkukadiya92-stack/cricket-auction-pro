import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import compression from 'compression';
import { registerAuctionUpdates } from '../server/auctionUpdates.js';
import { registerAuctionRoutes } from '../server/auctionRoutes.js';

test('auction rehearsal: bid, undo, safe selection, sold once, unsold, recall and reset', async t => {
  let players = [{ id:'p2',tournamentId:'t1',name:'Player Two',status:'AVAILABLE',basePrice:100,lotOrder:2 },{ id:'p1',tournamentId:'t1',name:'Player One',status:'AVAILABLE',basePrice:100,photoUrl:'/one.png',lotOrder:1 }];
  let teams = [{ id:'k11',tournamentId:'t1',name:'Karma 11',totalPurse:1000,remainingPurse:1000 }];
  let tournamentBasePrice = 100;
  const queries = [];
  let state = {}; const rules = { minPlayersPerTeam:2,maxPlayersPerTeam:2,minimumPlayerReserve:100 };
  const pool = { query: async (_sql, [now]) => ({
    rows: state.deadlineAt && state.deadlineAt <= now ? [{ tournament_id: 't1', revision: state.revision }] : [],
  }), connect: async () => {
    let before;
    return { release(){}, query: async(sql,values=[]) => {
      queries.push(sql);
      if(sql==='BEGIN'){before=structuredClone({players,teams,state});return{rows:[]};}
      if(sql==='COMMIT')return{rows:[]};
      if(sql==='ROLLBACK'){({players,teams,state}=before);return{rows:[]};}
      if(sql.includes("data->'rules'"))return{rows:[{rules, base_price:tournamentBasePrice}]};
      if(sql.includes("AS approval FROM players"))return{rows:players.filter(p=>p.id===values[1]).map(p=>({status:p.status,approval:p.approvalStatus}))};
      if(sql.startsWith('SELECT id FROM players'))return{rows:players
        .filter(p=>['AVAILABLE','IN_AUCTION'].includes(p.status)&&(!p.approvalStatus||p.approvalStatus==='APPROVED'))
        .map(p=>({id:p.id}))};
      if(sql.startsWith('SELECT')&&sql.includes('FROM players'))return{rows:players.map(data=>({data:structuredClone(data)}))};
      if(sql.startsWith('SELECT')&&sql.includes('FROM teams'))return{rows:teams.filter(team=>!values[1] || (Array.isArray(values[1]) ? values[1].includes(team.id) : team.id===values[1])).map(data=>({data:structuredClone(data)}))};
      if(sql.startsWith('SELECT')&&sql.includes('FROM tournament_live_state'))return{rows:[{data:structuredClone(state)}]};
      if(sql.startsWith('SELECT'))return{rows:[{id:'t1'}]};
      if(sql.startsWith('UPDATE players p')) { const patches=JSON.parse(values[1]); players=players.map(p=>{const patch=patches.find(x=>x.id===p.id);if(!patch)return p;const {soldPrice,soldToTeamId,saleBonus,...rest}=p;return {...rest,...patch};}); }
      else if(sql.startsWith('UPDATE teams t')) { const patches=JSON.parse(values[1]); teams=teams.map(team=>({...team,...patches.find(x=>x.id===team.id)})); }
      else if(sql.startsWith('UPDATE players'))players=players.map(p=>p.id===values[1]?values[2]:p);
      else if(sql.startsWith('UPDATE teams'))teams=teams.map(team=>team.id===values[1]?values[2]:team);
      else if(sql.startsWith('INSERT INTO tournament_live_state'))state=values[1];
      else throw new Error(sql);
      return{rows:[]};
    }};
  }};
  const app = express();
  app.use(compression({ threshold: 0 }));
  app.use(express.json());
  const auth = {
    requireUser: (req, _res, next) => { req.user = { id: 'owner' }; next(); },
    owns: async id => id === 't1',
  };
  const publishAuctionUpdate = registerAuctionUpdates(app, auth);
  const expireLots = registerAuctionRoutes(app, { pool, ...auth, publishAuctionUpdate });
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
  const command=async(action,extra={})=>{const response=await fetch(`http://127.0.0.1:${server.address().port}/api/tournaments/t1/auction`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action,playerId:state.currentPlayerId,...extra})});return{status:response.status,data:await response.json()};};
  app.use((error,_req,res,_next)=>res.status(error.status||500).json({error:error.message}));
  const base = `http://127.0.0.1:${server.address().port}/api/tournaments`;
  assert.equal((await fetch(`${base}/other/auction-updates`)).status, 404);
  const stream = await fetch(`${base}/t1/auction-updates`, { signal: AbortSignal.timeout(2000) });
  assert.match(stream.headers.get('content-type'), /text\/event-stream/);
  const reader = stream.body.getReader();
  try {
    const decoder = new TextDecoder();
    const readEvent = async () => {
      let event = '';
      while (!event.includes('\n\n')) {
        const { done, value } = await reader.read();
        assert.equal(done, false);
        event += decoder.decode(value, { stream: true });
      }
      return event;
    };
    assert.match(await readEvent(), /event: ready/);
    assert.equal((await command('SELECT', { playerId: 'p1' })).status, 200);
    assert.match(await readEvent(), /event: auction-change/);
    assert.equal(state.currentPlayerId, 'p1');
    assert.equal(queries.at(-1), 'COMMIT');
    assert.equal((await command('BID', { teamId: 'k11', amount: 100 })).status, 200);
    assert.match(await readEvent(), /event: auction-bid/);
    assert.equal(queries.at(-1), 'COMMIT');
    assert.equal((await command('UNDO')).status, 200);
    assert.match(await readEvent(), /event: auction-change/);
  } finally {
    await reader.cancel().catch(() => {});
  }
  tournamentBasePrice = 500;
  assert.equal((await command('BID', { teamId: 'k11', amount: 100 })).status, 409);
  assert.equal((await command('BID', { teamId: 'k11', amount: 500 })).status, 200);
  await command('UNDO');
  tournamentBasePrice = 100;
  assert.equal((await command('BID',{teamId:'k11',amount:100})).status,200);
  assert.equal((await command('SELECT',{playerId:'p1'})).data.liveState.currentBid,100,'Clicking the selected lot preserves bids');
  assert.equal((await command('SELECT',{playerId:'p2'})).status,409);
  assert.equal((await command('ACCELERATE',{discountPercent:50})).status,409);
  assert.equal((await command('BID',{teamId:'k11',amount:950})).status,409,'Squad reserve enforced');
  const raises = {
    revision: state.revision,
    bids: [150, 200].map(amount => ({ id: `bid-${amount}`, playerId: 'p1', teamId: 'k11', amount })),
  };
  assert.equal((await command('BID_BATCH', raises)).status, 200);
  assert.equal((await command('BID_BATCH', raises)).status, 200);
  assert.deepEqual(state.bidsHistory.map(bid => bid.amount), [200, 150, 100]);
  assert.equal((await command('UNDO', { bidId: 'bid-150' })).status, 409);
  assert.equal(state.currentBid, 200);
  queries.length = 0;
  assert.equal((await command('UNDO', { bidId: 'bid-200' })).status, 200);
  assert.ok(queries.filter(sql => sql.includes('FROM players') || sql.includes('FROM teams')).every(sql => sql.includes('AND id=$2')));
  assert.equal(state.currentBid, 150);
  assert.equal(state.leadingTeam.id, 'k11');
  await command('UNDO');
  assert.equal(state.currentBid, 100);
  assert.equal((await command('SOLD',{teamId:'k11',amount:100})).status,200);
  assert.equal(teams[0].remainingPurse,900);assert.equal(players.find(p=>p.id==='p1').status,'SOLD');assert.equal(state.currentPlayerId,'p2','The only remaining eligible lot is selected');
  assert.equal((await command('SOLD',{playerId:'p1',teamId:'k11',amount:100})).status,409);assert.equal(teams[0].remainingPurse,900);
  const reverse = { soldPlayerId: 'p1', teamId: 'k11', amount: 100, newStatus: 'AVAILABLE' };
  assert.equal((await command('REVERSE_SALE', { ...reverse, amount: 200 })).status, 409);
  assert.equal((await command('REVERSE_SALE', reverse)).status, 200);
  assert.equal(state.currentPlayerId, 'p2');
  assert.equal(teams[0].remainingPurse, 1000);
  assert.equal(players.find(p => p.id === 'p1').soldToTeamId, undefined);
  assert.equal((await command('REVERSE_SALE', reverse)).status, 409);
  assert.equal(teams[0].remainingPurse, 1000);
  await command('SELECT', { playerId: 'p1' });
  await command('BID', { teamId: 'k11', amount: 100 });
  await command('SOLD', { teamId: 'k11', amount: 100 });
  assert.equal((await command('REVERSE_SALE', { ...reverse, newStatus: 'UNSOLD' })).status, 200);
  assert.equal(players.find(p => p.id === 'p1').status, 'UNSOLD');
  assert.equal((await command('UNSOLD')).status,200);assert.equal(players.find(p=>p.id==='p2').status,'UNSOLD');
  await command('ACCELERATE',{discountPercent:50});assert.equal(players.find(p=>p.id==='p2').basePrice,50);
  assert.ok(players.every(p => p.status === 'AVAILABLE'));
  await command('UNSOLD');await command('UNSOLD');await command('ACCELERATE',{discountPercent:50});assert.equal(players.find(p=>p.id==='p2').basePrice,50,'Repeat rounds do not compound the discount');
  await command('RESET');assert.equal(teams[0].remainingPurse,1000);assert.ok(players.every(p=>p.status==='AVAILABLE'));assert.equal(players.find(p=>p.id==='p2').basePrice,100,'Reset restores the original base price');assert.equal(players.find(p=>p.id==='p1').photoUrl,'/one.png');
  rules.maxPlayersPerTeam = 1;
  rules.minPlayersPerTeam = 1;
  await command('SELECT', { playerId: 'p1' });
  for (const newStatus of ['AVAILABLE', 'UNSOLD']) {
    assert.equal((await command('BID', { teamId: 'k11', amount: 1001 })).status, 409);
    assert.equal((await command('BID', { teamId: 'k11', amount: 1000 })).status, 200);
    assert.equal((await command('SOLD', { teamId: 'k11', amount: 1000 })).status, 200);
    assert.equal(teams[0].remainingPurse, 0);
    assert.equal((await command('BID', { teamId: 'k11', amount: 100 })).status, 409);
    const correction = { soldPlayerId: 'p1', teamId: 'k11', amount: 1000, newStatus };
    assert.equal((await command('REVERSE_SALE', correction)).status, 200);
    assert.equal((await command('REVERSE_SALE', correction)).status, 409);
    assert.equal(teams[0].remainingPurse, 1000);
    assert.equal(players.filter(p => p.status === 'SOLD' && p.soldToTeamId === 'k11').length, 0);
    assert.equal((await command('BID', { teamId: 'k11', amount: 1000 })).status, 200);
    await command('UNDO');
    if (newStatus === 'AVAILABLE') await command('SELECT', { playerId: 'p1' });
  }

  await command('RESET');
  rules.timerSeconds = 50;
  await command('SELECT', { playerId: 'p1' });
  assert.ok(state.deadlineAt > Date.now() + 45000, 'Opening window uses the configured duration');
  state.deadlineAt = Date.now() + 4000;
  assert.equal((await command('BID', { teamId: 'k11', amount: 100 })).status, 200);
  assert.ok(state.deadlineAt > Date.now() + 45000, 'First accepted bid starts a fresh window');
  state.deadlineAt = Date.now() + 4000;
  assert.equal((await command('BID', { teamId: 'k11', amount: 200 })).status, 200);
  assert.ok(state.deadlineAt > Date.now() + 45000, 'A higher bid restarts the window');
  state.deadlineAt = Date.now() - 1;
  assert.equal((await command('BID', { teamId: 'k11', amount: 300 })).status, 409);
  await expireLots();
  await expireLots();
  assert.equal(state.lastEvent.type, 'SOLD');
  assert.equal(state.lastEvent.price, 200);
  assert.equal(teams[0].remainingPurse, 800, 'Automatic sale charges the purse once');

  assert.equal(state.currentPlayerId, 'p2');
  assert.equal(state.deadlineAt, undefined, 'The next lot waits for the host to open bidding');
  await command('SELECT', { playerId: 'p2' });
  state.deadlineAt = Date.now() - 1;
  await expireLots();
  assert.equal(state.lastEvent.type, 'UNSOLD');
  assert.equal(players.find(p => p.id === 'p2').status, 'UNSOLD');
  assert.equal(teams[0].remainingPurse, 800);

  const changePurse = (expectedAmount, amount) => command('ADJUST_PURSE', { teamId: 'k11', expectedAmount, amount });
  assert.equal((await changePurse(1000, 1100)).status, 200);
  assert.equal((await changePurse(1000, 1100)).status, 409);
  assert.equal((await changePurse(1100, 1050)).status, 200);
  assert.equal((await changePurse(1050, 100)).status, 409);
  assert.equal(teams[0].remainingPurse, 850);

  await command('RESET');
  const setBonus = (playerId, expectedAmount, amount) => command('SET_PLAYER_BONUS', { teamId: 'k11', playerId, expectedAmount, amount });
  await command('SELECT', { playerId: 'p1' });
  assert.equal((await setBonus('p2', 0, 200)).status, 409);
  assert.equal((await setBonus('p1', 0, 200)).status, 200);
  assert.equal(teams[0].remainingPurse, 1050);
  assert.equal((await command('SELECT', { playerId: 'p2' })).status, 200);
  assert.equal((await command('BID', { teamId: 'k11', amount: 1200 })).status, 409);
  await command('SELECT', { playerId: 'p1' });
  assert.equal((await setBonus('p1', 0, 200)).status, 200);
  assert.equal((await command('BID', { teamId: 'k11', amount: 1200 })).status, 200);
  assert.equal((await setBonus('p1', 200, 0)).status, 409);
  assert.equal((await changePurse(1050, 900)).status, 409);
  assert.equal((await command('SOLD', { teamId: 'k11', amount: 1200 })).status, 200);
  assert.equal(state.playerBonuses, undefined);
  assert.equal(players.find(p => p.id === 'p1').saleBonus, 200);
  assert.equal(teams[0].remainingPurse, 50);
  assert.equal((await command('REVERSE_SALE', { ...reverse, amount: 1200 })).status, 200);
  assert.equal(teams[0].remainingPurse, 1050);
  assert.equal(players.find(p => p.id === 'p1').saleBonus, undefined);

  await command('RESET');
  assert.equal(state.currentPlayerId, '');
  assert.equal(state.auctionStarted, undefined);
  state.currentPlayerId = 'p1'; // A legacy staged lot with no bids or timer.
  players.push({ id: 'pending', status: 'AVAILABLE', approvalStatus: 'PENDING' });
  assert.equal((await command('START')).status, 200);
  assert.equal(state.auctionStarted, true);
  assert.equal(state.currentPlayerId, 'p2');
  const startedRevision = state.revision;
  assert.equal((await command('START')).status, 200);
  assert.equal(state.revision, startedRevision, 'Retrying Start keeps the running lot');
  assert.equal((await command('DRAW', { playerId: 'p1' })).status, 409, 'Stale desks cannot skip the current lot');
  assert.equal((await command('DRAW')).status, 200);
  assert.equal(state.currentPlayerId, 'p1');
  assert.equal((await command('UNSOLD')).status, 200);
  assert.equal(state.currentPlayerId, 'p2');
  assert.equal((await command('DRAW')).status, 409, 'Draw cannot repeat the current lot or select ineligible players');

});
