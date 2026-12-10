import { formatAuctionPrice } from '../shared/auctionCurrency.js';
import { normalizeMobile } from '../shared/registrationValidation.js';
import { normalizeSaleInviteLink } from '../shared/saleInviteLinks.js';

export function getWhatsAppConfiguration(env = process.env) {
  const { WHATSAPP_PHONE_NUMBER_ID: phoneId, WHATSAPP_ACCESS_TOKEN: token,
    WHATSAPP_SOLD_TEMPLATE: template, WHATSAPP_TEMPLATE_LANGUAGE: language = 'en',
    WHATSAPP_GRAPH_API_VERSION: version } = env;
  if (!/^\d+$/.test(phoneId || '') || !token || !/^[a-z0-9_]+$/.test(template || '') || !/^v\d+\.\d+$/.test(version || '')) return null;
  return { url: `https://graph.facebook.com/${version}/${phoneId}/messages`, token, template, language };
}

export async function queueSoldWhatsApp(client, tournamentId, tournament, player, team, eventId) {
  if (team.soldWhatsApp?.enabled !== true) return;
  const group = normalizeSaleInviteLink(team.soldWhatsApp.group, 'whatsapp');
  const cricHeroes = normalizeSaleInviteLink(team.soldWhatsApp.cricHeroes, 'cricheroes');
  const mobile = normalizeMobile(player.mobile);
  if (!group || !cricHeroes || !/^[6-9]\d{9}$/.test(mobile)) {
    console.warn('Sold WhatsApp skipped: missing invite link or valid mobile', tournamentId, player.id);
    return;
  }
  const values = [player.name, tournament.name, team.name, formatAuctionPrice(player.soldPrice, tournament.rules?.currency), group, cricHeroes];
  const payload = { to: `91${mobile}`, values: values.map(value => String(value).replace(/\s+/g, ' ').trim()) };
  await client.query(
    'INSERT INTO sold_whatsapp_outbox(event_id,tournament_id,player_id,payload) VALUES($1,$2,$3,$4)',
    [eventId, tournamentId, player.id, payload],
  );
}

export function startSoldWhatsAppWorker(pool, config) {
  let active = false;
  return setInterval(async () => {
    if (active) return;
    active = true;
    try {
      const { rows } = await pool.query(`
        UPDATE sold_whatsapp_outbox SET status='sending', claimed_at=now()
        WHERE event_id IN (
          SELECT event_id FROM sold_whatsapp_outbox WHERE status='pending' AND available_at <= now()
          ORDER BY available_at LIMIT 10 FOR UPDATE SKIP LOCKED
        ) RETURNING event_id, payload
      `);
      await Promise.allSettled(rows.map(async ({ event_id: id, payload }) => {
        let status = 'uncertain';
        let retry = false;
        try {
          const response = await fetch(config.url, {
            method: 'POST',
            headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json' },
            signal: AbortSignal.timeout(10_000),
            body: JSON.stringify({
              messaging_product: 'whatsapp', to: payload.to, type: 'template',
              template: { name: config.template, language: { code: config.language },
                components: [{ type: 'body', parameters: payload.values.map(text => ({ type: 'text', text })) }] },
            }),
          });
          retry = response.status === 429;
          status = response.ok ? 'accepted' : response.status < 500 ? 'failed' : 'uncertain';
          await response.body?.cancel();
        } catch {
          console.warn('Sold WhatsApp submission could not be confirmed', id);
        }
        try {
          const result = await pool.query(`
            UPDATE sold_whatsapp_outbox SET
              status=CASE WHEN $3 AND attempts < 2 THEN 'pending' ELSE $2 END,
              payload=CASE WHEN $3 AND attempts < 2 THEN payload ELSE NULL END,
              attempts=attempts+1, available_at=now()+interval '30 seconds'
            WHERE event_id=$1 AND status='sending' RETURNING status
          `, [id, status, retry]);
          if (['failed', 'uncertain'].includes(result.rows[0]?.status)) console.warn('Sold WhatsApp', result.rows[0].status, id);
        } catch {
          console.error('Could not record sold WhatsApp submission outcome', id);
        }
      }));
      await pool.query("UPDATE sold_whatsapp_outbox SET status='uncertain', payload=NULL WHERE status='sending' AND claimed_at < now()-interval '2 minutes'");
    } catch (error) {
      console.error('Could not process sold WhatsApp queue', error.code || error.name);
    } finally {
      active = false;
    }
  }, 1000).unref();
}
