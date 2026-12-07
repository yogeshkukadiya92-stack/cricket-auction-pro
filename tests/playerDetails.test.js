import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { registerPlayerCorrectionRoutes } from '../server/playerCorrectionRoutes.js';

test('organizers can edit player details without changing the sale or registration data', async t => {
  const player = {
    name: 'Aman', mobile: '9876543210', lotOrder: 12, status: 'SOLD',
    soldPrice: 500, soldToTeamId: 'team-1', paymentStatus: 'VERIFIED', photoUrl: '/photo.png',
  };
  const query = async (sql, values) => {
    if (['BEGIN', 'ROLLBACK', 'COMMIT'].includes(sql) || sql.startsWith('SELECT id FROM tournaments')) return {};
    if (sql.includes('FOR UPDATE')) return { rowCount: 1, rows: [{ mobile: player.mobile }] };
    if (sql.includes('UNION ALL')) return { rows: [{ mobile: player.mobile }, { mobile: '9876543219' }] };
    assert.match(sql, /^UPDATE players SET data=data \|\|/);
    assert.deepEqual(values.slice(0, 2), ['t1', 'p1']);
    Object.assign(player, JSON.parse(values[2]));
  };
  const app = express();
  app.use(express.json());
  registerPlayerCorrectionRoutes(app, {
    pool: { connect: async () => ({ query, release() {} }) },
    requireUser: (req, res, next) => {
      if (!req.headers['x-user']) return res.sendStatus(401);
      req.user = { id: req.headers['x-user'] };
      next();
    },
    owns: async (id, userId) => id === 't1' && userId === 'owner',
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const patch = (details, user = 'owner') => fetch(
    `http://127.0.0.1:${server.address().port}/api/tournaments/t1/players/p1/details`,
    { method: 'PATCH', headers: { 'content-type': 'application/json', 'x-user': user }, body: JSON.stringify(details) },
  );

  assert.equal((await patch({ name: 'Ravi' }, '')).status, 401);
  assert.equal((await patch({ name: 'Ravi' }, 'other')).status, 404);
  assert.equal((await patch({ lotOrder: 2.5 })).status, 400);
  assert.equal((await patch({ mobile: '1234' })).status, 400);
  assert.equal((await patch({ mobile: '9876543219' })).status, 409);
  const response = await patch({ name: ' Ravi ', mobile: '+91 9876543218', lotOrder: 15, soldPrice: 0 });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { changes: { name: 'Ravi', mobile: '9876543218', lotOrder: 15 } });
  assert.deepEqual(player, {
    name: 'Ravi', mobile: '9876543218', lotOrder: 15, status: 'SOLD',
    soldPrice: 500, soldToTeamId: 'team-1', paymentStatus: 'VERIFIED', photoUrl: '/photo.png',
  });
});
