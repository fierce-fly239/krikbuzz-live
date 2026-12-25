import { once } from "node:events";
import { connect } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "../../src/server/db";
import { dbUp, startApi } from "./helpers";

describe.skipIf(!dbUp)("realtime hub", () => {
  let api: Awaited<ReturnType<typeof startApi>>;
  beforeAll(async () => void (api = await startApi()));
  afterAll(() => api?.stop());

  const seqs = (messages: { seq: number }[]) => messages.map((m) => m.seq);

  it("replays every missed ball in order, then live ones", async () => {
    for (let i = 0; i < 5; i++) await api.bowl(1);
    const s = await api.socket("&since=2");
    await s.waitFor("synced");
    const { message } = await api.bowl(4);
    api.publish(message);
    expect(seqs(await s.waitFor("ball", 4))).toEqual([3, 4, 5, 6]);
  });

  it("fills the gap when balls were bowled by another instance", async () => {
    const s = await api.socket("&since=6");
    await s.waitFor("synced");
    await api.bowl(1); // stored, but this instance never announced them
    await api.bowl(2);
    api.publish((await api.bowl(0)).message);
    expect(seqs(await s.waitFor("ball", 3))).toEqual([7, 8, 9]);
    api.publish((await api.bowl(0)).message);
    expect(seqs(await s.waitFor("ball", 4))).toEqual([7, 8, 9, 10]);
  });

  it("survives odd messages and callers that hang up during the handshake", async () => {
    const s = await api.socket();
    for (const odd of ["null", "1", "[]", "{", '{"type":"ping"}']) s.ws.send(odd);
    expect(await s.waitFor("pong")).toHaveLength(1);

    const { hostname, port } = new URL(api.base);
    for (let i = 0; i < 20; i++) {
      const raw = connect(Number(port), hostname);
      raw.on("error", () => undefined);
      await once(raw, "connect");
      raw.write(`GET /ws?matchId=${api.matchId} HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`);
      setTimeout(() => raw.resetAndDestroy(), i % 4);
    }
    await new Promise((r) => setTimeout(r, 200));
    expect((await api.call("GET", "/balls?since=0")).status).toBe(200);
  });

  it("refuses a body that is too large", async () => {
    expect((await api.call("POST", "/ask", undefined, { question: "x".repeat(20_000) })).status).toBe(413);
  });

  it("replays a long absence in full, with balls bowled meanwhile still in order", async () => {
    // 1,500 more balls: several replay pages.
    await pool.query(
      `INSERT INTO balls SELECT match_id, seq + n, 2, n, innings, over_no, ball_no, batter, non_striker, bowler, runs_bat, extras,
              extra_type, wicket_kind, player_out, fielder, total_runs, total_wickets, legal_balls, now(), NULL
         FROM balls, generate_series(1, 1500) n WHERE match_id = $1 AND seq = 10`,
      [api.matchId],
    );
    await pool.query("UPDATE matches SET last_seq = 1510 WHERE id = $1", [api.matchId]);
    const s = await api.socket("&since=0");
    api.publish((await api.bowl(6)).message);
    expect(seqs(await s.waitFor("ball", 1511))).toEqual(Array.from({ length: 1511 }, (_, i) => i + 1));

    const { body } = await api.call("GET", "/balls?since=0");
    expect(seqs(body.balls)).toEqual(Array.from({ length: 1511 }, (_, i) => i + 1));
    expect((await api.call("GET", "/balls?since=1511")).body).toEqual({ balls: [] });
  });
});
