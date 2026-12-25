import { playerNumberQuery } from '../shared/playerNumber.js';
import { sendConditionalJson } from './conditionalJson.js';
import { mediaColumns, projectMedia } from './recordMedia.js';

// Both URLs require an organizer session; search and pagination retain ownership checks.
export function registerRegistrationRoutes(app, { pool, requireUser, owns }) {
  app.get('/api/tournaments/:id/registrations/:playerId/aadhaar', requireUser, async (req, res) => {
    res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin' });
    if (!await owns(req.params.id, req.user.id)) return res.sendStatus(403);
    const result = await pool.query('SELECT photo FROM registration_aadhaar WHERE tournament_id=$1 AND player_id=$2', [req.params.id, req.params.playerId]);
    if (!result.rowCount) return res.sendStatus(404);
    res.type('image/jpeg').send(result.rows[0].photo);
  });

  app.get(['/api/tournaments/:id/registrations', '/api/public/tournaments/:id/registrations'], requireUser, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!await owns(req.params.id, req.user.id)) return res.status(403).json({ error: 'Only the tournament organizer can view form responses' });
    const result = await pool.query('SELECT data FROM tournaments WHERE id=$1', [req.params.id]);
    if (!result.rowCount) return res.status(404).json({ error: 'Tournament not found' });
    const page = Math.max(0, Math.min(10000, Number.parseInt(req.query.page, 10) || 0));
    const pageSize = 25;
    const search = String(req.query.q || '').trim().slice(0, 100);
    const pattern = search ? `%${search.replace(/[\\%_]/g, '\\$&')}%` : '';
    const lot = playerNumberQuery(search);
    const matches = "($2::text='' OR data->>'lotOrder'=$3 OR data->>'name' ILIKE $2 OR data->>'mobile' ILIKE $2 OR data->>'email' ILIKE $2 OR data->>'city' ILIKE $2)";
    const [counts, rows] = await Promise.all([
      pool.query(`SELECT count(*)::int AS total, count(*) FILTER (WHERE ${matches})::int AS matched FROM players WHERE tournament_id=$1`, [req.params.id, pattern, lot]),
      pool.query(`SELECT ${mediaColumns('players')}, EXISTS(SELECT 1 FROM registration_aadhaar a WHERE a.tournament_id=players.tournament_id AND a.player_id=players.id) AS has_aadhaar FROM players WHERE tournament_id=$1 AND ${matches} ORDER BY data->>'registeredAt' DESC NULLS LAST, id LIMIT $4 OFFSET $5`, [req.params.id, pattern, lot, pageSize, page * pageSize]),
    ]);
    const tournament = result.rows[0].data;
    const { total, matched } = counts.rows[0];
    sendConditionalJson(req, res, { tournament: { name: tournament.name, season: tournament.season, customFields: tournament.customFields || [] }, players: rows.rows.map(row => ({ ...projectMedia('players', row), hasAadhaar: row.has_aadhaar })), total, matched, page, pageSize, hasMore: (page + 1) * pageSize < matched });
  });
}
