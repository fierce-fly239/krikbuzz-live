import { createECDH, createHash } from "node:crypto";
import { sendNotification, WebPushError } from "web-push";
import { describeBall, formatOvers } from "../shared/cricket.js";
import type { BallMessage } from "../shared/messages.js";
import { config } from "./config.js";
import { pool } from "./db.js";
import { HttpError } from "./errors.js";

// Push services want a key pair that stays the same. Deriving it from the JWT secret means no extra secret to store.
const ecdh = createECDH("prime256v1");
ecdh.setPrivateKey(createHash("sha256").update(`wicket alerts ${config.jwtSecret}`).digest());
const vapidDetails = {
  subject: "https://krikbuzz-live-woiv.onrender.com",
  publicKey: ecdh.getPublicKey("base64url"),
  privateKey: ecdh.getPrivateKey("base64url"),
};
export const alertsPublicKey = vapidDetails.publicKey;

const MAX_SUBSCRIBERS = 1000;
// The server posts to the address a browser gives us, so only the real push services are allowed.
const PUSH_HOSTS = /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/;

export function isPushEndpoint(endpoint: string): boolean {
  const url = URL.parse(endpoint);
  return url?.protocol === "https:" && url.port === "" && PUSH_HOSTS.test(url.hostname);
}

export interface Subscription { endpoint: string; keys: { p256dh: string; auth: string } }

/** Alerts last for the replay being played and the next one. Returns the last replay covered. */
export async function subscribe(matchId: string, s: Subscription): Promise<number> {
  const { rows } = await pool.query<{ until_loop: number }>(
    `INSERT INTO wicket_alerts (endpoint, match_id, p256dh, auth, until_loop)
     SELECT $1, $2, $3, $4, coalesce((SELECT loop FROM balls WHERE match_id = $2 ORDER BY seq DESC LIMIT 1), 1) + 1
      WHERE (SELECT count(*) FROM wicket_alerts) < $5 OR EXISTS (SELECT 1 FROM wicket_alerts WHERE endpoint = $1)
     ON CONFLICT (endpoint) DO UPDATE SET match_id = $2, p256dh = $3, auth = $4, until_loop = excluded.until_loop
     RETURNING until_loop`,
    [s.endpoint, matchId, s.keys.p256dh, s.keys.auth, MAX_SUBSCRIBERS],
  );
  if (!rows[0]) throw new HttpError(503, "Wicket alerts are full right now, try again later");
  return rows[0].until_loop;
}

export async function unsubscribe(endpoint: string): Promise<void> {
  await pool.query("DELETE FROM wicket_alerts WHERE endpoint = $1", [endpoint]);
}

export async function sendWicketAlerts(ball: BallMessage): Promise<void> {
  await pool.query("DELETE FROM wicket_alerts WHERE match_id = $1 AND until_loop < $2", [ball.matchId, ball.loop]);
  const { rows } = await pool.query<{ endpoint: string; p256dh: string; auth: string }>(
    "SELECT endpoint, p256dh, auth FROM wicket_alerts WHERE match_id = $1",
    [ball.matchId],
  );
  const payload = JSON.stringify({
    title: `Wicket! ${ball.score.runs}/${ball.score.wickets} (${formatOvers(ball.score.legalBalls)} ov)`,
    body: describeBall(ball),
  });
  await Promise.all(rows.map(async ({ endpoint, p256dh, auth }) => {
    try {
      // Old news after a minute, so the push service should not keep it longer.
      await sendNotification({ endpoint, keys: { p256dh, auth } }, payload, { vapidDetails, TTL: 60, urgency: "high", timeout: 10_000 });
    } catch (err) {
      const status = err instanceof WebPushError ? err.statusCode : 0;
      if (status === 404 || status === 410) await unsubscribe(endpoint); // the browser took the permission back
      else console.error("[alerts]", status || (err as Error).message);
    }
  }));
}
