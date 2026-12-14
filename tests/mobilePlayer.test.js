import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import cookieParser from "cookie-parser";
import pg from "pg";
import {
  migratePlayerAccounts,
  provisionPlayerAccount,
  registerPlayerRoutes,
} from "../server/playerRoutes.js";
import { sendLotAlerts } from "../server/mobilePlayer.js";
test(
  "native player sessions, website cookie isolation, OTP and opt-in alerts",
  { skip: !process.env.PERF_TEST_DATABASE_URL },
  async (t) => {
    const pool = new pg.Client({
      connectionString: process.env.PERF_TEST_DATABASE_URL,
    });
    await pool.connect();
    t.after(async () => {
      await pool.query("ROLLBACK");
      await pool.end();
    });
    await pool.query(
      `BEGIN; CREATE SCHEMA player_qa_${process.pid}; SET LOCAL search_path=player_qa_${process.pid}`,
    );
    await pool.query(`CREATE TEMP TABLE player_profiles(mobile text PRIMARY KEY,data jsonb);
 CREATE TEMP TABLE players(tournament_id text,id text,data jsonb);
 CREATE TEMP TABLE tournaments(id text,data jsonb);
 CREATE TEMP TABLE tournament_live_state(tournament_id text,data jsonb);
 CREATE TEMP TABLE teams(tournament_id text,id text,data jsonb);
 INSERT INTO tournaments VALUES('x','{"id":"x","name":"Cup","status":"LIVE"}');
 INSERT INTO tournament_live_state VALUES('x','{"currentPlayerId":"p"}');
 INSERT INTO players VALUES('x','p','{"id":"p","name":"Test","mobile":"9000000001"}')`);
    process.env.EXPO_ACCESS_TOKEN = "fixture";
    await migratePlayerAccounts(pool);
    const app = express();
    app.use(express.json(), cookieParser());
    registerPlayerRoutes(app, {
      pool,
      limit: (_r, _s, next) => next(),
      bad: (r, c, error) => r.status(c).json({ error }),
    });
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    t.after(() => server.close());
    const url = "http://127.0.0.1:" + server.address().port + "/api/";
    const http = global.fetch;
    const req = (path, body, headers = {}) =>
      http(url + path, {
        method: body ? "POST" : "GET",
        headers: { "content-type": "application/json", ...headers },
        body: body && JSON.stringify(body),
      });
    const mobile = "9000000001",
      password = "Sample1234";
    await provisionPlayerAccount(pool, mobile);
    assert.equal((await (await req("player/auth/check", {mobile})).json()).next, "SETUP");
    for (const password of ["123", "cap-player-placeholder-password"]) {
      assert.equal((await req("player/auth/login", {mobile, password})).status, 401);
    }
    const web = await req("player/auth/setup", { mobile, password });
    assert.equal(web.status, 201);
    assert.ok(web.headers.get("set-cookie").includes("HttpOnly"));
    assert.equal((await web.json()).token, undefined);
    await provisionPlayerAccount(pool, mobile);
    const native = { "X-Player-Client": "native" };
    const login = await req("player/auth/login", { mobile, password }, native);
    assert.equal(login.headers.get("set-cookie"), null);
    const headers = { Authorization: "Bearer " + (await login.json()).token };
    const me = await (await req("player/me", null, headers)).json();
    assert.equal(me.registrations[0].playerId, "p");
    await pool.query(`INSERT INTO tournaments VALUES('private','{"visibility":"PRIVATE","status":"LIVE"}');
      INSERT INTO players VALUES('private','q','{"name":"Hidden","mobile":"9000000002"}');
      INSERT INTO player_profiles(mobile,data) VALUES ('9000000001','{"name":"Test"}'),('9000000002','{"name":"Hidden"}')`);
    const directory = await (
      await req("players", null, { ...headers, ...native })
    ).json();
    assert.deepEqual(
      directory.players.map((p) => p.name),
      ["Test"],
    );
    const website = await (
      await req("players", null, {
        Cookie: web.headers.get("set-cookie").split(";")[0],
      })
    ).json();
    assert.equal(website.players.length, 2);
    assert.equal(
      (
        await req(
          "mobile/alerts",
          { token: "ExpoPushToken[local_fixture]" },
          headers,
        )
      ).status,
      200,
    );
    let notifications = 0;
    process.env.TWILIO_VERIFY_SERVICE_SID = "test";
    process.env.TWILIO_ACCOUNT_SID = "test";
    process.env.TWILIO_AUTH_TOKEN = "test";
    t.mock.method(global, "fetch", async (url, options) => {
      if (url.startsWith("https://exp.host/")) {
        notifications++;
        return Response.json({ data: { status: "ok" } });
      }
      assert.ok(url.startsWith("https://verify.twilio.com/"));
      return Response.json({
        status: options.body.get("Code") === "123456" ? "approved" : "pending",
      });
    });
    await sendLotAlerts(pool, "x");
    await sendLotAlerts(pool, "x");
    assert.equal(notifications, 1);
    assert.equal((await req("mobile/otp", { mobile })).status, 200);
    assert.equal((await req("mobile/otp", { mobile })).status, 429);
    assert.equal(
      (await req("mobile/verify", { mobile, password, code: "444444" })).status,
      400,
    );
    const reset = await req("mobile/verify", {
      mobile,
      password,
      code: "123456",
    });
    assert.equal(reset.status, 200);
    assert.equal((await req("player/me", null, headers)).status, 401);
    const auth = { Authorization: "Bearer " + (await reset.json()).token };
    assert.equal((await req("player/auth/logout", {}, auth)).status, 200);
    assert.equal((await req("player/me", null, auth)).status, 401);
  },
);
