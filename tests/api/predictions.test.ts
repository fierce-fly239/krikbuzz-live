import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "../../src/server/db";
import { dbUp, startApi } from "./helpers";

describe.skipIf(!dbUp)("predictions API", () => {
  let api: Awaited<ReturnType<typeof startApi>>;
  beforeAll(async () => void (api = await startApi()));
  afterAll(() => api?.stop());

  const predict = (token: string | undefined, over: number, bucket = "6-10", innings = 1) =>
    api.call("POST", "/predictions", token, { innings, over, bucket });

  it("needs a login and a valid body", async () => {
    const fan = await api.user();
    expect((await predict(undefined, 1)).status).toBe(401);
    expect((await predict(fan.token, 1, "7-9")).status).toBe(400);
    expect((await predict(fan.token, 21)).status).toBe(400);
    expect((await predict(fan.token, 1, "6-10", 3)).status).toBe(400);
  });

  it("keeps one prediction out of ten sent at the same moment", async () => {
    const fan = await api.user();
    const results = await Promise.all(Array.from({ length: 10 }, () => predict(fan.token, 1)));
    const codes = results.map((r) => r.status).sort();
    expect(codes).toEqual([201, ...Array(9).fill(409)]);
  });

  it("only takes the next over", async () => {
    const fan = await api.user();
    expect((await predict(fan.token, 2)).status).toBe(409);
    expect((await predict(fan.token, 1, "0-5", 2)).status).toBe(409);
  });

  it("scores the over when it ends, once, and ranks the fans", async () => {
    const [right, near, far] = [await api.user(), await api.user(), await api.user()];
    await predict(right.token, 1, "11+");
    await predict(near.token, 1, "6-10");
    await predict(far.token, 1, "0-5");

    // Over 1: wide + 4 + 4 + 1 + 0 + 2 + 0 = 12 runs from 7 deliveries.
    await api.bowl("wd");
    expect((await predict((await api.user()).token, 1)).status).toBe(409); // a wide locks it too
    for (const runs of [4, 4, 1, 0, 2]) expect((await api.bowl(runs)).finishedOver).toBeNull();
    expect((await api.bowl(0)).finishedOver).toMatchObject({ over: 1, runs: 12 });

    const { leaderboard } = (await api.call("GET", "/leaderboard")).body;
    const row = (id: number) => leaderboard.find((r: { userId: number }) => r.userId === id);
    expect(row(right.id)).toMatchObject({ rank: 1, points: 10, correct: 1, predictions: 1 });
    expect(row(near.id)).toMatchObject({ points: 3, correct: 0 });
    expect(row(far.id)).toMatchObject({ points: 0 });
    expect(JSON.stringify(leaderboard)).not.toContain("@test.local");

    const mine = (await api.call("GET", "/predictions/me", right.token)).body;
    expect(mine.predictions[0]).toEqual({ loop: 1, innings: 1, over: 1, bucket: "11+", runs: 12, points: 10 });
    expect(mine.standing.points).toBe(10);
  });

  it("refuses a prediction sent while the over's first ball is still being stored", async () => {
    const fan = await api.user();
    const ball = await pool.connect();
    await ball.query("BEGIN");
    await ball.query("UPDATE matches SET last_seq = last_seq + 1 WHERE id = $1", [api.matchId]);
    await ball.query(
      `INSERT INTO balls SELECT match_id, seq + 1, loop, script_idx + 1, innings, 2, 1, batter, non_striker, bowler, runs_bat,
              extras, extra_type, wicket_kind, player_out, fielder, total_runs, total_wickets, 7, now()
         FROM balls WHERE match_id = $1 ORDER BY seq DESC LIMIT 1`,
      [api.matchId],
    );
    let answered = false;
    const pending = predict(fan.token, 2).finally(() => (answered = true));
    await new Promise((r) => setTimeout(r, 200));
    expect(answered).toBe(false); // waits for the ball instead of slipping in before it
    await ball.query("COMMIT");
    ball.release();
    expect((await pending).status).toBe(409);
    expect((await predict(fan.token, 3)).status).toBe(201);
  });
});
