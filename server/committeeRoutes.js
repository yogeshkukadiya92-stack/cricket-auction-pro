import { createHash, randomBytes, randomInt } from 'node:crypto';
import { isUploadedImage } from '../shared/registrationValidation.js';

export const committeeSchema = `
    CREATE TABLE IF NOT EXISTS committee_links (
      tournament_id text PRIMARY KEY REFERENCES tournaments(id) ON DELETE CASCADE,
      token_hash text UNIQUE NOT NULL, access_hash text NOT NULL,
      aadhaar boolean NOT NULL, payment boolean NOT NULL, expires_at timestamptz NOT NULL,
      failures integer NOT NULL DEFAULT 0, locked_until timestamptz
    );
`;

const digest = value => createHash('sha256').update(value).digest('hex');
const fields = ['name','lotOrder','mobile','age','email','city','role','battingStyle','bowlingStyle',
  'category','basePrice','approvalStatus','stats','customData','registeredAt'];
const registration = "COALESCE(p.data->>'registrationSource', CASE WHEN p.data ? 'registeredAt' THEN 'FORM' END)='FORM'";

export function registerCommitteeRoutes(app, { pool, requireUser, owns, limit }) {
  const path = '/api/tournaments/:id/committee';
  const owner = async (req, res, next) => {
    if (!await owns(req.params.id, req.user.id)) return res.sendStatus(403);
    next();
  };
  app.get(path, requireUser, owner, async (req, res) => {
    const result = await pool.query('SELECT expires_at AS "expiresAt", aadhaar, payment FROM committee_links WHERE tournament_id=$1 AND expires_at>now()', [req.params.id]);
    res.json(result.rows[0] || {});
  });
  app.post(path, requireUser, owner, limit, async (req, res) => {
    const token = randomBytes(32).toString('base64url');
    const pin = String(randomInt(10000000, 100000000));
    const result = await pool.query(`INSERT INTO committee_links(tournament_id,token_hash,access_hash,aadhaar,payment,expires_at)
      VALUES($1,$2,$3,$4,$5,now()+interval '24 hours')
      ON CONFLICT(tournament_id) DO UPDATE SET token_hash=excluded.token_hash,access_hash=excluded.access_hash,
      aadhaar=excluded.aadhaar,payment=excluded.payment,expires_at=excluded.expires_at,failures=0,locked_until=NULL
      RETURNING expires_at AS "expiresAt", aadhaar, payment`,
      [req.params.id, digest(token), digest(token + '.' + pin), req.body?.aadhaar === true, req.body?.payment === true]);
    res.json({ ...result.rows[0], token, pin });
  });
  app.delete(path, requireUser, owner, async (req, res) => {
    await pool.query('DELETE FROM committee_links WHERE tournament_id=$1', [req.params.id]);
    res.json({ success: true });
  });

  // No organizer cookie or tournament ID is accepted as committee authorization.
  app.get('/api/committee', async (req, res) => {
    res.set({ 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' });
    const denied = () => res.status(403).json({error:'Invalid link or PIN, or access has ended. After five wrong attempts wait 15 minutes.'});
    const match = /^Bearer ([\w-]{43})\.(\d{8})$/.exec(req.get('authorization') || '');
    if (!match) return denied();
    const tokenHash = digest(match[1]);
    const accessHash = digest(match[1] + '.' + match[2]);
    const auth = await pool.query(`SELECT tournament_id, aadhaar, payment, expires_at FROM committee_links
      WHERE token_hash=$1 AND access_hash=$2 AND expires_at>now() AND (locked_until IS NULL OR locked_until<=now())`, [tokenHash, accessHash]);
    if (!auth.rowCount) {
      await pool.query(`UPDATE committee_links SET failures=(failures+1)%5,
        locked_until=CASE WHEN failures>=4 THEN now()+interval '15 minutes' END
        WHERE token_hash=$1 AND expires_at>now() AND (locked_until IS NULL OR locked_until<=now())`, [tokenHash]);
      return denied();
    }
    const { tournament_id: id, payment, aadhaar, expires_at: expiresAt } = auth.rows[0];
    if (req.query.check) return res.json({expiresAt});
    if (!req.query.player) {
      const players = await pool.query(`SELECT p.id,p.data->>'name' AS name,p.data->>'role' AS role,p.data->>'lotOrder' AS "lotOrder"
        FROM players p WHERE p.tournament_id=$1 AND ${registration} ORDER BY lower(p.data->>'name'),p.id`, [id]);
      const t = await pool.query("SELECT data->>'name' AS name,data->>'season' AS season FROM tournaments WHERE id=$1", [id]);
      return res.json({ tournament:t.rows[0], players:players.rows, expiresAt, payment, aadhaar });
    }
    const result = await pool.query(`SELECT p.data, t.data->'customFields' AS questions,
      CASE WHEN $3 THEN (SELECT photo FROM registration_aadhaar WHERE tournament_id=p.tournament_id AND player_id=p.id) END AS photo
      FROM players p JOIN tournaments t ON t.id=p.tournament_id WHERE p.tournament_id=$1 AND p.id=$2 AND ${registration}`,
      [id, String(req.query.player), aadhaar]);
    if (!result.rowCount) return res.status(404).json({error:'Registration unavailable.'});
    const {data, questions, photo} = result.rows[0];
    const player = Object.fromEntries(fields.map(key => [key, data[key]]));
    if (isUploadedImage(data.photoUrl)) player.photoUrl = data.photoUrl;
    if (payment) {
      for (const key of ['paymentStatus','paymentAmount','paymentUtr']) player[key] = data[key];
      if (isUploadedImage(data.paymentScreenshotUrl)) player.paymentScreenshotUrl = data.paymentScreenshotUrl;
    }
    if (aadhaar && photo) player.aadhaarPhoto = 'data:image/jpeg;base64,' + photo.toString('base64');
    res.json({ player, questions:(questions || []).map(({id,label}) => ({id,label})) });
  });
}
