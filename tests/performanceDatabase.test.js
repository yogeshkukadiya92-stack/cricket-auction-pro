import { bootstrapPlayersSql, projectPlayerMedia } from '../server/bootstrapMedia.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import express from 'express';
import { startSoldWhatsAppWorker } from '../server/soldWhatsApp.js';
import { registerAuctionRoutes } from '../server/auctionRoutes.js';
import { registerSnapshotRoutes } from '../server/snapshotRoutes.js';
import { registerPublicDirectoryRoutes } from '../server/publicDirectoryRoutes.js';
import { registerPublicSummaryRoutes } from '../server/publicSummaryRoutes.js';
import { registerRegistrationRoutes } from '../server/registrationRoutes.js';
import { registerRecordMedia, mediaColumns, projectMedia, restoreMedia } from '../server/recordMedia.js';

// Run against a disposable local PostgreSQL instance; never use the production URL.
test('PostgreSQL: large roster payloads, concurrent bids, settlement, pagination and media preservation', {skip:!process.env.PERF_TEST_DATABASE_URL}, async t => {
  const schema = `auction_perf_${process.pid}`;
  const admin = new pg.Pool({connectionString:process.env.PERF_TEST_DATABASE_URL});
  await admin.query(`CREATE SCHEMA ${schema}`);
  const pool = new pg.Pool({connectionString:process.env.PERF_TEST_DATABASE_URL,options:`-c search_path=${schema}`,max:5});
  t.after(async()=>{await pool.end();await admin.query(`DROP SCHEMA ${schema} CASCADE`);await admin.end();});
  await pool.query(`CREATE TABLE tournaments(id text PRIMARY KEY,organizer_id text,data jsonb NOT NULL);
    CREATE TABLE players(tournament_id text,id text,data jsonb NOT NULL,PRIMARY KEY(tournament_id,id));
    CREATE TABLE registration_aadhaar(tournament_id text,player_id text,photo bytea);
    CREATE TABLE teams(tournament_id text,id text,data jsonb NOT NULL,PRIMARY KEY(tournament_id,id));
    CREATE TABLE tournament_live_state(tournament_id text PRIMARY KEY,data jsonb NOT NULL);
    CREATE TABLE sold_whatsapp_outbox(event_id uuid PRIMARY KEY,tournament_id text,player_id text,payload jsonb,status text DEFAULT 'pending',
      attempts integer DEFAULT 0, available_at timestamptz DEFAULT now(), claimed_at timestamptz);`);
  const image='data:image/png;base64,'+randomBytes(20000).toString('base64');
  await pool.query('INSERT INTO tournaments VALUES($1,$2,$3)',['t1','owner',{id:'t1',name:'Test League',logoUrl:image,gpayQrUrl:image,rules:{minPlayersPerTeam:2,maxPlayersPerTeam:15,minimumPlayerReserve:100}}]);
  const teams=[{id:'a',tournamentId:'t1',name:'Team A',logo:image,totalPurse:100000,remainingPurse:100000},{id:'b',tournamentId:'t1',name:'Team B',logo:image,totalPurse:100000,remainingPurse:100000,soldWhatsApp:{enabled:true,group:'https://chat.whatsapp.com/TestGroup',cricHeroes:'https://cricheroes.com/invite-team/test'}}];
  for(const team of teams)await pool.query('INSERT INTO teams VALUES($1,$2,$3)',['t1',team.id,team]);
  const players=Array.from({length:1000},(_,i)=>({id:`p${String(i).padStart(4,'0')}`,tournamentId:'t1',name:`Player ${i}`,lotOrder:i+1001,mobile:`90000${String(i).padStart(5,'0')}`,status:'AVAILABLE',basePrice:100,photoUrl:image,paymentScreenshotUrl:image}));
  players[0].customData={uploaded:image,available:false};
  await pool.query('INSERT INTO players SELECT $1,x->>\'id\',x FROM jsonb_array_elements($2::jsonb) x',['t1',JSON.stringify(players)]);
  const roster = (await pool.query(bootstrapPlayersSql, ['owner', false])).rows.map(projectPlayerMedia);
  assert.equal(roster.length, 1000);
  assert.ok(!JSON.stringify(roster).includes('base64'));
  assert.equal(roster.find(p => p.id === players[0].id).customData.available, false);
  assert.equal((await pool.query(bootstrapPlayersSql, ['other', false])).rowCount, 0);
  const owns=async(id,user,client=pool)=>!!(await client.query('SELECT id FROM tournaments WHERE id=$1 AND organizer_id=$2'+(client!==pool?' FOR UPDATE':''),[id,user])).rowCount;
  const requireUser=(req,res,next)=>{if(!req.headers['x-user'])return res.sendStatus(401);req.user={id:req.headers['x-user']};next();};
  const app=express();app.use(express.json());
  registerAuctionRoutes(app, { pool, requireUser, owns, soldWhatsAppEnabled: true });
  for(const mount of [registerSnapshotRoutes,registerRegistrationRoutes,registerRecordMedia]) mount(app,{pool,requireUser,owns});
  registerPublicDirectoryRoutes(app,{pool});
  let summaryQueries = 0;
  registerPublicSummaryRoutes(app, { pool: { query: (...args) => {
    summaryQueries++;
    return pool.query(...args);
  } } });
  const submissions = [];
  app.post('/mock-whatsapp', (req, res) => {
    submissions.push({ authorization: req.headers.authorization, message: req.body });
    res.json({ messages: [{ id: 'test-message' }] });
  });
  app.use((error,_req,res,_next)=>res.status(error.status||500).json({error:error.message}));
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  t.after(()=>{server.closeAllConnections();server.close();});
  const base=`http://127.0.0.1:${server.address().port}`;
  const get=async(path,extra={})=>fetch(base+path,{headers:{'x-user':'owner',...extra}});
  const command=async(action,extra={})=>{const response=await fetch(base+'/api/tournaments/t1/auction',{method:'POST',headers:{'content-type':'application/json','x-user':'owner'},body:JSON.stringify({action,playerId:'p0000',...extra})});return {status:response.status,data:await response.json()};};
  const rawBytes=Buffer.byteLength(JSON.stringify((await pool.query('SELECT data FROM players WHERE tournament_id=$1',['t1'])).rows.map(r=>r.data)));
  const start=performance.now();let response=await get('/api/tournaments/t1/snapshot');const initial=await response.json();const snapshotMs=performance.now()-start;
  const leanBytes=Buffer.byteLength(JSON.stringify(initial));assert.ok(leanBytes<rawBytes/20);assert.equal(initial.players.length,1000);assert.ok(!JSON.stringify(initial).includes('base64'));
  const customUrl=initial.players.find(p=>p.id==='p0000').customData.uploaded;
  assert.equal((await(await get(customUrl)).arrayBuffer()).byteLength,20000);
  assert.equal((await get(customUrl,{'x-user':'other'})).status,404);
  response=await get(`/api/tournaments/t1/snapshot?playersVersion=${initial.versions.players}&teamsVersion=${initial.versions.teams}`);
  const unchanged=await response.json();assert.equal(unchanged.players,undefined);assert.equal(unchanged.teams,undefined);
  const validator=response.headers.get('etag');assert.equal((await get(`/api/tournaments/t1/snapshot?playersVersion=${initial.versions.players}&teamsVersion=${initial.versions.teams}`,{'If-None-Match':validator})).status,304);
  assert.equal((await command('SELECT')).status,200);
  const publicUrl = base + '/api/public/tournaments/t1/summary';
  const rosterStarted = performance.now();
  const publicInitial = await (await fetch(publicUrl)).json();
  const rosterMs = performance.now() - rosterStarted;
  assert.equal(publicInitial.players.length, 1000);
  assert.equal(summaryQueries, 4);
  const timings=[];
  for(let i=1;i<=10;i++){const now=performance.now();assert.equal((await command('BID',{teamId:'a',amount:100*i})).status,200);timings.push(performance.now()-now);}
  await new Promise(resolve => setTimeout(resolve, 550));
  const publicStarted = performance.now();
  const publicDelta = await (await fetch(`${publicUrl}?rosterVersion=${publicInitial.rosterVersion}`)).json();
  const publicDeltaMs = performance.now() - publicStarted;
  assert.equal(publicDelta.liveState.currentBid, 1000);
  assert.equal(publicDelta.players, undefined);
  assert.equal(summaryQueries, 5, 'Bid refresh uses one lightweight query');
  const concurrent=await Promise.all([command('BID',{teamId:'a',amount:1100}),command('BID',{teamId:'b',amount:1200})]);
  assert.ok(concurrent.every(r=>[200,409].includes(r.status)));
  const settleStarted = performance.now();
  const settled = await command('SOLD',{teamId:'b',amount:1200,compactSettlement:true});
  const settlementMs = performance.now() - settleStarted;
  const settlementBytes = Buffer.byteLength(JSON.stringify(settled.data));
  assert.equal(settled.status,200);
  assert.equal(settled.data.players,undefined);
  assert.equal(settled.data.teams,undefined);
  assert.deepEqual(settled.data.playerChanges.map(player=>[player.id,player.status]),[['p0000','SOLD']]);
  assert.deepEqual(settled.data.teamChanges.map(team=>[team.id,team.remainingPurse]),[['b',98800]]);
  assert.ok(settlementBytes<10000);
  assert.equal((await command('SOLD',{teamId:'b',amount:1200})).status,409);
  const { rows: notifications } = await pool.query('SELECT status, payload FROM sold_whatsapp_outbox');
  assert.deepEqual(notifications, [{
    status: 'pending',
    payload: { to: '919000000000', values: ['Player 0', 'Test League', 'Team B', '₹1,200', 'https://chat.whatsapp.com/TestGroup', 'https://cricheroes.com/invite-team/test'] },
  }]);
  let stored=(await pool.query('SELECT data FROM players WHERE id=$1',['p0000'])).rows[0].data;
  assert.equal(stored.photoUrl,image);assert.equal(stored.paymentScreenshotUrl,image);assert.equal(stored.customData.uploaded,image);assert.equal(stored.status,'SOLD');
  assert.equal((await pool.query('SELECT data FROM teams WHERE id=$1',['b'])).rows[0].data.remainingPurse,98800);
  const unsold = await command('UNSOLD',{playerId:settled.data.liveState.currentPlayerId,compactSettlement:true});
  assert.equal(unsold.status,200);
  assert.equal(unsold.data.playerChanges[0].status,'UNSOLD');
  assert.deepEqual(unsold.data.teamChanges,[]);
  assert.equal((await command('ACCELERATE',{discountPercent:50})).status,200);
  assert.equal((await command('RESET')).status,200);
  assert.deepEqual((await pool.query('SELECT status, payload FROM sold_whatsapp_outbox')).rows, [{ status: 'cancelled', payload: null }]);
  assert.equal((await command('SELECT')).status, 200);
  assert.equal((await command('BID', { teamId: 'b', amount: 300 })).status, 200);
  await pool.query("UPDATE tournament_live_state SET data=jsonb_set(data,'{deadlineAt}','1')");
  assert.equal((await command('SOLD', { teamId: 'b', amount: 300 })).status, 200);
  assert.equal((await pool.query("SELECT count(*)::int AS count FROM sold_whatsapp_outbox WHERE status='pending'")).rows[0].count, 1);
  const worker = startSoldWhatsAppWorker(pool, { url: base + '/mock-whatsapp', token: 'test-token', template: 'sold', language: 'en' });
  try {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      if ((await pool.query("SELECT 1 FROM sold_whatsapp_outbox WHERE status='accepted' AND payload IS NULL")).rowCount) break;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.equal((await pool.query("SELECT 1 FROM sold_whatsapp_outbox WHERE status='accepted' AND payload IS NULL")).rowCount, 1);
    assert.deepEqual(submissions, [{
      authorization: 'Bearer test-token',
      message: {
        messaging_product: 'whatsapp', to: '919000000000', type: 'template',
        template: { name: 'sold', language: { code: 'en' }, components: [{
          type: 'body', parameters: ['Player 0', 'Test League', 'Team B', '₹300', 'https://chat.whatsapp.com/TestGroup', 'https://cricheroes.com/invite-team/test'].map(text => ({ type: 'text', text })),
        }] },
      },
    }]);
  } finally {
    clearInterval(worker);
  }
  assert.equal((await command('RESET')).status, 200);
  stored=(await pool.query('SELECT data FROM players WHERE id=$1',['p0000'])).rows[0].data;
  assert.equal(stored.photoUrl,image);assert.equal(stored.paymentScreenshotUrl,image);assert.equal(stored.customData.uploaded,image);assert.equal(stored.soldPrice,undefined);assert.equal(stored.status,'AVAILABLE');
  response=await get('/api/tournaments/t1/registrations?page=0');const page1=await response.json();const page2=await(await get('/api/tournaments/t1/registrations?page=1')).json();
  assert.equal(page1.total,1000);assert.equal(page1.players.length,25);assert.equal(page2.players.length,25);assert.equal(page1.players.some(p=>page2.players.some(q=>p.id===q.id)),false);
  assert.equal((await(await get('/api/tournaments/t1/registrations?q=Player%20999')).json()).matched,1);
  for (const route of ['/api/tournaments/t1/registrations', '/api/public/tournaments/t1/players-directory']) {
    for (const query of ['1999', '#1999']) {
      const matches = await (await get(`${route}?q=${encodeURIComponent(query)}`)).json();
      assert.equal(matches.matched, 1);
      assert.equal(matches.players[0].lotOrder, 1999);
    }
  }
  assert.equal((await fetch(base+'/api/tournaments/t1/registrations',{headers:{'x-user':'other'}})).status,403);
  const tourRow=(await pool.query(`SELECT ${mediaColumns('tournaments')} FROM tournaments WHERE id=$1`,['t1'])).rows[0];const projected=projectMedia('tournaments',tourRow);assert.ok(!JSON.stringify(projected).includes('base64'));assert.equal(restoreMedia('tournaments',projected,(await pool.query('SELECT data FROM tournaments')).rows[0].data).gpayQrUrl,image);
  const logo=await fetch(base+projected.logoUrl);assert.equal(logo.status,200);assert.equal((await logo.arrayBuffer()).byteLength,20000);
  assert.equal((await get('/api/tournaments/t1/teams/a/media/logo',{'x-user':'other'})).status,404);
  const plan=(await pool.query('EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) SELECT id FROM players WHERE tournament_id=$1',['t1'])).rows[0]['QUERY PLAN'][0];
  timings.sort((a,b)=>a-b);
  console.log(JSON.stringify({dataset:1000,rawRosterBytes:rawBytes,optimizedSnapshotBytes:leanBytes,snapshotMs,rosterMs,publicDeltaMs,settlementMs,settlementBytes,bidMedianMs:timings[5],bidMaxMs:timings.at(-1),databaseReadMs:plan['Execution Time'],plan:plan.Plan['Node Type']}));
});
