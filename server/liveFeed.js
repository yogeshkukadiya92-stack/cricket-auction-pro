// Link-only tournaments remain unlisted unless explicitly published.
export function registerLiveFeed(
  app,
  pool,
  published = process.env.PUBLIC_AUCTION_IDS || "",
) {
  const ids = published
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  let cached;
  app.get("/api/public/auctions/live", async (_req, res) => {
    if (!cached || cached.until < Date.now()) {
      cached = {
        until: Date.now() + 2000,
        result: pool.query(
          `
        SELECT t.id, t.data->>'name' AS name, t.data->>'city' AS city,
          t.data->>'season' AS season, t.data#>>'{rules,currency}' AS currency,
          l.data->'auctionPaused' AS paused, p.data->>'name' AS player,
          p.data->>'lotOrder' AS lot, l.data->'currentBid' AS bid, team.data->>'name' AS team
        FROM tournaments t
        LEFT JOIN tournament_live_state l ON l.tournament_id=t.id
        LEFT JOIN players p ON p.tournament_id=t.id AND p.id=l.data->>'currentPlayerId'
          AND coalesce(p.data->>'approvalStatus','') IN ('','APPROVED')
        LEFT JOIN teams team ON team.tournament_id=t.id AND team.id=l.data#>>'{leadingTeam,id}'
        WHERE (t.data->>'visibility'='PUBLIC' OR (t.data->>'visibility' IS NULL AND t.id=ANY($1::text[])))
          AND coalesce(t.data->>'status','') <> 'COMPLETED'
          AND (t.data->>'status'='LIVE' OR coalesce(l.data->>'currentPlayerId','') <> '')
        ORDER BY t.id`,
          [ids],
        ),
      };
    }
    const { rows } = await cached.result;
    return res.json({ auctions: rows });
  });
}
