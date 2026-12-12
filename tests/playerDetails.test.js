import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import sharp from 'sharp';
import { registerPlayerCorrectionRoutes } from '../server/playerCorrectionRoutes.js';
import { projectMedia, restoreMedia } from '../server/recordMedia.js';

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
  const publishedUpdates = [];
  registerPlayerCorrectionRoutes(app, {
    publishAuctionUpdate: id => publishedUpdates.push(id),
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

  assert.equal((await patch({ auctionHistoryHidden: 'true' })).status, 400);
  assert.equal((await patch({ auctionHistoryHidden: true }, 'other')).status, 404);
  assert.deepEqual(await (await patch({ auctionHistoryHidden: true })).json(), { changes: { auctionHistoryHidden: true } });
  assert.equal(player.auctionHistoryHidden, true);
  assert.deepEqual(await (await patch({ auctionHistoryHidden: false })).json(), { changes: { auctionHistoryHidden: false } });
  assert.equal(player.auctionHistoryHidden, false);
  assert.deepEqual(publishedUpdates, ['t1', 't1']);

  assert.equal((await patch({ photoUrl: 'data:image/png;base64,bm90IGFuIGltYWdl', name: 'Invalid update' })).status, 400);
  assert.equal(player.name, 'Ravi');
  const png = await sharp({ create: { width: 1, height: 1, channels: 3, background: '#ff0000' } }).png().toBuffer();
  const photoUrl = `data:image/png;base64,${png.toString('base64')}`;
  assert.equal((await patch({ photoUrl }, 'other')).status, 404);
  const photoResponse = await patch({ photoUrl });
  assert.equal(photoResponse.status, 200);
  const { changes } = await photoResponse.json();
  assert.match(changes.photoUrl, /^\/api\/tournaments\/t1\/players\/p1\/media\/photoUrl\?v=[a-f0-9]{16}$/);
  assert.equal(player.photoUrl, photoUrl);
  assert.equal(player.paymentStatus, 'VERIFIED');
  assert.equal(player.soldPrice, 500);
  const projected = projectMedia('players', { data: { ...player, tournamentId: 't1', id: 'p1' } });
  assert.equal(projected.photoUrl, changes.photoUrl);
  assert.equal(restoreMedia('players', projected, player).photoUrl, photoUrl);
});
