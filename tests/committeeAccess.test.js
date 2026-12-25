import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import express from 'express';
import { committeeSchema, registerCommitteeRoutes } from '../server/committeeRoutes.js';

test('Committee links scope responses, restrict attachments and expire', {skip:!process.env.PERF_TEST_DATABASE_URL}, async t => {
  const pool = new pg.Client({connectionString:process.env.PERF_TEST_DATABASE_URL});
  await pool.connect();
  t.after(async () => { await pool.query('ROLLBACK'); await pool.end(); });
  await pool.query(`BEGIN;
    CREATE SCHEMA committee_test_${process.pid};
    SET LOCAL search_path TO committee_test_${process.pid};
    CREATE TABLE tournaments(id text PRIMARY KEY,data jsonb);
    CREATE TABLE players(tournament_id text,id text,data jsonb);
    CREATE TABLE registration_aadhaar(tournament_id text,player_id text,photo bytea);
    ${committeeSchema}
    INSERT INTO tournaments VALUES ('a','{"name":"Cup"}'),('b','{}');
    INSERT INTO players VALUES
      ('a','1','{"name":"Test","registrationSource":"FORM","paymentUtr":"123","mobile":"9000000000","paymentScreenshotUrl":"data:image/png;base64,AAAA","customData":{"city":"Rajkot"}}'),
      ('b','2','{"name":"Private","registrationSource":"FORM"}'),
      ('a','3','{"name":"Manual","registrationSource":"MANUAL"}');
    INSERT INTO registration_aadhaar VALUES ('a','1','abc');`);
  const app = express();
  app.use(express.json());
  registerCommitteeRoutes(app,{pool,requireUser:(req,res,next)=>{
    if(!req.headers.owner) return res.sendStatus(401);
    req.user={id:req.headers.owner}; next();
  },owns:async (id,user)=>id===user,limit:(_req,_res,next)=>next()});
  const server=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  t.after(()=>server.close());
  const url='http://127.0.0.1:'+server.address().port+'/api';
  const manage=(body={},owner='a',method='POST')=>fetch(url+'/tournaments/a/committee',{
    method,headers:{owner,'Content-Type':'application/json'},body:JSON.stringify(body)
  });
  const read=({token,pin},query='')=>fetch(url+'/committee'+query,{headers:{authorization:'Bearer '+token+'.'+pin}});
  assert.equal((await manage({},'')).status,401);
  assert.equal((await manage({},'b')).status,403);
  const first=await (await manage()).json();
  assert.equal((await read({...first,pin:'00000000'})).status,403);
  const list=await (await read(first)).json();
  assert.deepEqual(list.players.map(p=>p.id),['1']);
  assert.equal(list.players[0].mobile,undefined);
  for(const id of ['2','3']) assert.equal((await read(first,'?player='+id)).status,404);
  const hidden=(await (await read(first,'?player=1')).json()).player;
  assert.equal(hidden.customData.city,'Rajkot');
  for(const key of ['paymentScreenshotUrl','paymentUtr','aadhaarPhoto']) assert.equal(hidden[key],undefined);
  const next=await (await manage({aadhaar:true,payment:true})).json();
  assert.equal((await read(first)).status,403);
  const full=(await (await read(next,'?player=1')).json()).player;
  assert.ok(full.aadhaarPhoto && full.paymentScreenshotUrl);
  await manage({},'a','DELETE');
  assert.equal((await read(next,'?player=1')).status,403);
  const last=await (await manage()).json();
  await pool.query("UPDATE committee_links SET expires_at=now()-interval '1 minute'");
  assert.equal((await read(last)).status,403);
});
