import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { registerLiveFeed } from "../server/liveFeed.js";

test(
  "live feed limits discovery and exposes only auction fields",
  { skip: !process.env.PERF_TEST_DATABASE_URL },
  async (t) => {
    const db = new pg.Client({
      connectionString: process.env.PERF_TEST_DATABASE_URL,
    });
    await db.connect();
    t.after(() => db.end());
    await db.query(`
    CREATE TEMP TABLE tournaments(id text,data jsonb);
    CREATE TEMP TABLE tournament_live_state(tournament_id text,data jsonb);
    CREATE TEMP TABLE players(tournament_id text,id text,data jsonb);
    CREATE TEMP TABLE teams(tournament_id text,id text,data jsonb);
    INSERT INTO tournaments VALUES
      ('a','{"visibility":"PUBLIC","status":"LIVE","name":"Cup","mobile":"hidden"}'),
      ('b','{"visibility":"PRIVATE","status":"LIVE"}'),
      ('c','{"status":"LIVE"}'),
      ('d','{"status":"COMPLETED","visibility":"PUBLIC"}'),
      ('e','{"status":"LIVE"}');
    INSERT INTO tournament_live_state VALUES
      ('a','{"currentPlayerId":"p","leadingTeam":{"id":"t"},"currentBid":500}'),
      ('d','{"currentPlayerId":"p"}');
    INSERT INTO teams VALUES ('a','t','{"name":"Royals"}');
    INSERT INTO players VALUES ('a','p','{"name":"Raj","mobile":"hidden"}');
  `);
    let handler;
    registerLiveFeed(
      {
        get(path, fn) {
          assert.equal(path, "/api/public/auctions/live");
          handler = fn;
        },
      },
      db,
      "b,e",
    );
    const { auctions } = await handler({}, { json: (value) => value });
    assert.deepEqual(
      auctions.map((a) => a.id),
      ["a", "e"],
    );
    assert.equal(auctions[0].team, "Royals");
    assert.equal(auctions[0].player, "Raj");
    assert.equal(auctions[0].bid, 500);
    assert.ok(!JSON.stringify(auctions).includes("hidden"));
  },
);
