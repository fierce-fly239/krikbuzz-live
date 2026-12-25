import type { PoolClient } from "pg";
import type { LeaderboardRow, Prediction } from "../shared/messages.js";
import { BUCKETS, openOver, pointsFor, type Bucket, type LastBall, type OverRef } from "../shared/predictions.js";
import type { FinishedOver } from "./balls.js";
import { pool } from "./db.js";
import { HttpError } from "./errors.js";

const LEADERBOARD_SIZE = 20;

/** Last ball of the match plus the first-innings total, which is all openOver needs. */
async function readOpenOver(client: PoolClient, matchId: string): Promise<OverRef> {
  const { rows } = await client.query<{
    loop: number; innings: 1 | 2; over_no: number; total_runs: number; total_wickets: number; legal_balls: number; first_runs: number | null;
  }>(
    `SELECT b.loop, b.innings, b.over_no, b.total_runs, b.total_wickets, b.legal_balls,
            (SELECT max(f.total_runs) FROM balls f WHERE f.match_id = b.match_id AND f.loop = b.loop AND f.innings = 1) AS first_runs
       FROM balls b WHERE b.match_id = $1 ORDER BY b.seq DESC LIMIT 1`,
    [matchId],
  );
  const r = rows[0];
  const last: LastBall | null = r
    ? { loop: r.loop, innings: r.innings, over: r.over_no, score: { runs: r.total_runs, wickets: r.total_wickets, legalBalls: r.legal_balls } }
    : null;
  return openOver(last, r?.first_runs ?? 0);
}

/**
 * Saves a prediction for the next over.
 * FOR SHARE waits for a ball that is being stored right now and holds back the next one, so a prediction
 * is either fully before the over's first ball or sees that ball and is refused.
 */
export async function predict(matchId: string, userId: number, innings: 1 | 2, over: number, bucket: Bucket): Promise<Prediction> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT 1 FROM matches WHERE id = $1 FOR SHARE", [matchId]);
    const open = await readOpenOver(client, matchId);
    if (open.innings !== innings || open.over !== over) {
      throw new HttpError(409, `Over ${over} of innings ${innings} is locked. Open now: innings ${open.innings}, over ${open.over}`);
    }
    const { rowCount } = await client.query(
      `INSERT INTO predictions (match_id, user_id, loop, innings, over_no, bucket) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT DO NOTHING`,
      [matchId, userId, open.loop, innings, over, bucket],
    );
    if (!rowCount) throw new HttpError(409, "You have already predicted this over");
    await client.query("COMMIT");
    return { ...open, bucket, runs: null, points: null };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** Scores every prediction for a finished over. Runs inside the transaction that stores the over's last ball. */
export async function scoreOver(client: PoolClient, matchId: string, o: OverRef): Promise<FinishedOver> {
  const { rows } = await client.query<{ runs: number }>(
    `SELECT sum(runs_bat + extras)::int AS runs FROM balls
      WHERE match_id = $1 AND loop = $2 AND innings = $3 AND over_no = $4`,
    [matchId, o.loop, o.innings, o.over],
  );
  const { runs } = rows[0];
  await client.query(
    `UPDATE predictions SET over_runs = $5,
            points = (CASE bucket WHEN '0-5' THEN $6 WHEN '6-10' THEN $7 ELSE $8 END)::smallint
      WHERE match_id = $1 AND loop = $2 AND innings = $3 AND over_no = $4 AND points IS NULL`,
    [matchId, o.loop, o.innings, o.over, runs, ...BUCKETS.map((b) => pointsFor(b, runs))],
  );
  return { ...o, runs };
}

// Only scored overs count: an over the chase never reached is nobody's mistake.
// Totals run across every replay of the demo match. Ties go to the fan who needed fewer predictions.
const RANKED = `
  SELECT rank() OVER (ORDER BY t.points DESC, t.predictions)::int AS rank, t.user_id AS "userId", u.name, t.points, t.predictions, t.correct
    FROM (SELECT user_id, coalesce(sum(points), 0)::int AS points, count(points)::int AS predictions,
                 (count(*) FILTER (WHERE points = 10))::int AS correct
            FROM predictions WHERE match_id = $1 GROUP BY user_id) t
    JOIN users u ON u.id = t.user_id`;

export async function leaderboard(matchId: string): Promise<LeaderboardRow[]> {
  const { rows } = await pool.query<LeaderboardRow>(`${RANKED} ORDER BY rank, "userId" LIMIT $2`, [matchId, LEADERBOARD_SIZE]);
  return rows;
}

/** A fan's own place on the leaderboard and their latest predictions. */
export async function myPredictions(matchId: string, userId: number): Promise<{ standing: LeaderboardRow | null; predictions: Prediction[] }> {
  const [standing, latest] = await Promise.all([
    pool.query<LeaderboardRow>(`SELECT * FROM (${RANKED}) r WHERE "userId" = $2`, [matchId, userId]),
    pool.query<Prediction>(
      `SELECT loop, innings, over_no AS over, bucket, over_runs AS runs, points FROM predictions
        WHERE match_id = $1 AND user_id = $2 ORDER BY loop DESC, innings DESC, over_no DESC LIMIT 10`,
      [matchId, userId],
    ),
  ]);
  return { standing: standing.rows[0] ?? null, predictions: latest.rows };
}
