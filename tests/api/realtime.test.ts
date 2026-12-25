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
