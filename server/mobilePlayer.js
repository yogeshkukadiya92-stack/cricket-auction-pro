import bcrypt from "bcryptjs";
import { isValidPlayerPassword } from "../shared/playerAccess.js";

const smsReady = () =>
  Boolean(
    process.env.TWILIO_ACCOUNT_SID &&
    process.env.TWILIO_AUTH_TOKEN &&
    process.env.TWILIO_VERIFY_SERVICE_SID,
  );
export async function verifyNumber(mobile, code) {
  const {
    TWILIO_ACCOUNT_SID: sid,
    TWILIO_AUTH_TOKEN: secret,
    TWILIO_VERIFY_SERVICE_SID: service,
  } = process.env;
  const response = await fetch(
    "https://verify.twilio.com/v2/Services/" +
      encodeURIComponent(service) +
      (code ? "/VerificationCheck" : "/Verifications"),
    {
      method: "POST",
      signal: AbortSignal.timeout(8000),
      headers: {
        Authorization:
          "Basic " + Buffer.from(sid + ":" + secret).toString("base64"),
      },
      body: new URLSearchParams({
        To: "+91" + mobile,
        ...(code ? { Code: code } : { Channel: "sms" }),
      }),
    },
  );
  return (
    response.ok &&
    (await response.json()).status === (code ? "approved" : "pending")
  );
}

export function mobilePlayerRoutes(
  app,
  { pool, limit, bad, readMobile, requirePlayer, createSession },
) {
  const sent = new Map();
  app.get("/api/mobile/options", (_req, res) =>
    res.json({ sms: smsReady(), push: !!process.env.EXPO_ACCESS_TOKEN }),
  );
  app.post("/api/mobile/otp", limit, async (req, res) => {
    const mobile = readMobile(req.body?.mobile);
    if (!mobile || !smsReady())
      return bad(res, 400, "SMS verification unavailable");
    const now = Date.now();
    for (const [key, time] of sent) if (time < now - 60000) sent.delete(key);
    if (sent.has(mobile))
      return bad(res, 429, "Wait one minute before requesting a new code.");
    sent.set(mobile, now);
    if (!(await verifyNumber(mobile)))
      return bad(res, 503, "SMS delivery unavailable");
    res.json({ success: true });
  });
  app.post("/api/mobile/verify", limit, async (req, res) => {
    const mobile = readMobile(req.body?.mobile),
      { code, password } = req.body || {};
    if (
      !mobile ||
      !smsReady() ||
      !isValidPlayerPassword(password) ||
      !/^\d{4,10}$/.test(String(code || ""))
    )
      return bad(res, 400, "Check the code and password.");
    if (!(await verifyNumber(mobile, String(code))))
      return bad(res, 400, "Invalid or expired code");
    const account = await pool.query(
      `INSERT INTO player_accounts(mobile,password_hash) VALUES($1,$2)
      ON CONFLICT(mobile) DO UPDATE SET password_hash=excluded.password_hash WHERE player_accounts.status='ACTIVE' RETURNING mobile`,
      [mobile, await bcrypt.hash(password, 12)],
    );
    if (!account.rowCount) return bad(res, 403, "Account blocked");
    await pool.query("DELETE FROM player_sessions WHERE mobile=$1", [mobile]);
    res.json({ token: await createSession(mobile) });
  });
  app.post("/api/mobile/alerts", requirePlayer, async (req, res) => {
    const token = req.body?.token;
    if (!process.env.EXPO_ACCESS_TOKEN)
      return bad(res, 503, "Alerts unavailable");
    if (
      token !== null &&
      !/^Expo(nent)?PushToken\[[a-zA-Z0-9_-]{8,200}\]$/.test(token)
    )
      return bad(res, 400, "Invalid push token");
    if (token)
      await pool.query(
        "UPDATE player_sessions SET push_token=NULL WHERE push_token=$1",
        [token],
      );
    await pool.query(
      "UPDATE player_sessions SET push_token=$1 WHERE token_hash=$2",
      [token, req.playerTokenHash],
    );
    res.json({ success: true });
  });
}

// Run after commit, outside the auction transaction. No push service call on bids.
export async function sendLotAlerts(pool, id) {
  if (!process.env.EXPO_ACCESS_TOKEN) return;
  const { rows } = await pool.query(
    `SELECT s.push_token, t.data->>'name' AS name,
    CASE WHEN p.id=l.data->>'currentPlayerId' THEN 'Your lot is live' ELSE l.data#>>'{lastEvent,type}' END AS status,
    coalesce(l.data#>>'{lastEvent,id}','') AS event,l.data->>'currentPlayerId' AS lot
    FROM tournament_live_state l JOIN tournaments t ON t.id=l.tournament_id
    JOIN players p ON p.tournament_id=t.id AND p.id IN (l.data->>'currentPlayerId',l.data#>>'{lastEvent,player,id}')
    JOIN player_sessions s ON s.mobile=p.data->>'mobile' AND s.expires_at>now() AND s.push_token IS NOT NULL
    JOIN player_accounts a ON a.mobile=s.mobile AND a.status='ACTIVE'
    WHERE t.id=$1`,
    [id],
  );
  for (const row of rows) {
    const key = JSON.stringify([id, row.status, row.event, row.status === "Your lot is live" ? row.lot : null]);
    const claim = await pool.query(
      "UPDATE player_sessions SET push_event=$1 WHERE push_token=$2 AND push_event IS DISTINCT FROM $1",
      [key, row.push_token],
    );
    if (!claim.rowCount) continue;
    await fetch("https://exp.host/--/api/v2/push/send", {
      method: "POST",
      signal: AbortSignal.timeout(7000),
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + process.env.EXPO_ACCESS_TOKEN,
      },
      body: JSON.stringify({
        to: row.push_token,
        title: row.name,
        body: row.status,
        data: { tournamentId: id },
        sound: "default",
      }),
    });
  }
}
