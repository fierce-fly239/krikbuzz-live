import { createECDH, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sendNotification, WebPushError } from "web-push";
import { isPushEndpoint, sendWicketAlerts } from "../../src/server/alerts";
import { pool } from "../../src/server/db";
import { dbUp, startApi } from "./helpers";

vi.mock("web-push", async (original) => ({ ...(await original<object>()), sendNotification: vi.fn() }));

describe("push endpoints", () => {
  it("accepts only real push services over https", () => {
    expect(isPushEndpoint("https://fcm.googleapis.com/fcm/send/abc")).toBe(true);
    expect(isPushEndpoint("https://web.push.apple.com/abc")).toBe(true);
    for (const bad of ["http://fcm.googleapis.com/x", "https://localhost/x", "https://evil-fcm.googleapis.com.evil.com/x", "https://xfcm.googleapis.com/x", "https://fcm.googleapis.com:8080/x", "nope"])
      expect(isPushEndpoint(bad), bad).toBe(false);
  });
});

describe.skipIf(!dbUp)("wicket alerts API", () => {
  let api: Awaited<ReturnType<typeof startApi>>;
  beforeAll(async () => void (api = await startApi()));
  afterAll(async () => {
    await pool.query("DELETE FROM wicket_alerts WHERE match_id = $1", [api.matchId]);
    await api.stop();
  });

  const browser = () => {
    const ecdh = createECDH("prime256v1");
    ecdh.generateKeys();
    return {
      endpoint: `https://fcm.googleapis.com/fcm/send/${randomBytes(12).toString("hex")}`,
      keys: { p256dh: ecdh.getPublicKey("base64url"), auth: randomBytes(16).toString("base64url") },
    };
  };
  const subscribed = async (endpoint: string) =>
    (await pool.query("SELECT 1 FROM wicket_alerts WHERE endpoint = $1", [endpoint])).rowCount === 1;

  it("subscribes, sends each wicket, forgets dead browsers and stops after the next replay", async () => {
    const [ok, gone] = [browser(), browser()];
    const { message } = await api.bowl(1);
    expect((await api.call("POST", "/alerts", undefined, ok)).body).toEqual({ untilLoop: 2 });
    await api.call("POST", "/alerts", undefined, gone);

    const send = vi.mocked(sendNotification).mockImplementation(async ({ endpoint }) => {
      if (endpoint === gone.endpoint) throw new WebPushError("gone", 410, {}, "", endpoint);
      return { statusCode: 201, body: "", headers: {} };
    });
    await sendWicketAlerts({ ...message, wicketKind: "bowled", playerOut: "x" });
    expect(send).toHaveBeenCalledTimes(2);
    expect(JSON.parse(send.mock.calls[0][1] as string).title).toMatch(/^Wicket! 1\/0/);
    expect(await subscribed(ok.endpoint)).toBe(true);
    expect(await subscribed(gone.endpoint)).toBe(false);

    await sendWicketAlerts({ ...message, loop: 3 });
    expect(await subscribed(ok.endpoint)).toBe(false);
  });

  it("refuses other addresses and bad keys, and unsubscribes", async () => {
    const b = browser();
    expect((await api.call("POST", "/alerts", undefined, { ...b, endpoint: "https://localhost/x" })).status).toBe(400);
    expect((await api.call("POST", "/alerts", undefined, { ...b, keys: { ...b.keys, auth: "abc" } })).status).toBe(400);
    await api.call("POST", "/alerts", undefined, b);
    expect((await api.call("DELETE", "/alerts", undefined, { endpoint: b.endpoint })).status).toBe(200);
    expect(await subscribed(b.endpoint)).toBe(false);
  });
});
