import type { Delivery, ExtraType, InningsCard, WicketKind } from "../shared/cricket.js";
import type { BallMessage } from "../shared/messages.js";
import type { OverRef } from "../shared/predictions.js";
import { pool } from "./db.js";
import { HttpError } from "./errors.js";
import { scoreOver } from "./predictions.js";

export type { BallMessage };

export interface BallRow {
  match_id: string; seq: string; loop: number; script_idx: number;
  innings: 1 | 2; over_no: number; ball_no: number;
  batter: string; non_striker: string; bowler: string;
  runs_bat: number; extras: number; extra_type: ExtraType | null;
  wicket_kind: WicketKind | null; player_out: string | null; fielder: string | null;
  total_runs: number; total_wickets: number; legal_balls: number;
  commentary: string | null;
  created_at: Date;
}

export function toMessage(r: BallRow): BallMessage {
  return {
    type: "ball",
    seq: Number(r.seq),
    matchId: r.match_id,
    loop: r.loop,
    innings: r.innings,
    over: r.over_no,
    ball: r.ball_no,
    batter: r.batter,
    nonStriker: r.non_striker,
    bowler: r.bowler,
    runsBat: r.runs_bat,
    extras: r.extras,
    extraType: r.extra_type,
    wicketKind: r.wicket_kind,
    playerOut: r.player_out,
    fielder: r.fielder,
    score: { runs: r.total_runs, wickets: r.total_wickets, legalBalls: r.legal_balls },
    commentary: r.commentary,
    at: r.created_at.toISOString(),
  };
}

const PAGE = 1000;

/**
 * Every ball after `since`, oldest first, a page at a time.
 * The next page is read only when the caller asks for it, so a day of balls never sits in memory at once.
 */
export async function* ballsAfter(matchId: string, since: number, pageSize = PAGE): AsyncGenerator<BallMessage[]> {
  for (let cursor = since; ; ) {
    const { rows } = await pool.query<BallRow>(
      "SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq LIMIT $3",
      [matchId, cursor, pageSize],
    );
    if (rows.length) yield rows.map(toMessage);
    if (rows.length < pageSize) return;
    cursor = Number(rows[rows.length - 1].seq);
  }
}

export interface MatchRow { id: string; title: string; team_a: string; team_b: string; last_seq: string }

export async function getMatch(id: string): Promise<MatchRow | null> {
  const { rows } = await pool.query<MatchRow>("SELECT id, title, team_a, team_b, last_seq FROM matches WHERE id = $1", [id]);
  return rows[0] ?? null;
}

/** getMatch for API routes: an unknown match is a 404. */
export async function findMatch(id: string): Promise<MatchRow> {
  const match = await getMatch(id);
  if (!match) throw new HttpError(404, "No such match");
  return match;
}

export interface NewBall {
  matchId: string; loop: number; scriptIdx: number; over: number; ball: number;
  delivery: Delivery;
  /** The innings after this ball. */
  inn: InningsCard;
}
export type FinishedOver = OverRef & { runs: number };

/**
 * Stores one ball and hands out its seq in the same transaction, so seq has no gaps or repeats.
 * If the ball ends an over, that over's predictions are scored in the same transaction too:
 * a crash can never leave an over bowled but unscored, or scored twice.
 */
export async function recordBall(b: NewBall): Promise<{ message: BallMessage; finishedOver: FinishedOver | null }> {
  const { delivery: d, inn } = b;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // This row lock also holds back predictions (FOR SHARE in predictions.ts) until the ball is stored.
    const seq = await client.query<{ last_seq: string }>(
      "UPDATE matches SET last_seq = last_seq + 1 WHERE id = $1 RETURNING last_seq",
      [b.matchId],
    );
    const inserted = await client.query<BallRow>(
      `INSERT INTO balls (match_id, seq, loop, script_idx, innings, over_no, ball_no, batter, non_striker, bowler,
         runs_bat, extras, extra_type, wicket_kind, player_out, fielder, total_runs, total_wickets, legal_balls)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING *`,
      [b.matchId, seq.rows[0].last_seq, b.loop, b.scriptIdx, d.innings, b.over, b.ball, d.batter, d.nonStriker,
        d.bowler, d.runsBat, d.extras, d.extraType, d.wicketKind, d.playerOut, d.fielder,
        inn.runs, inn.wickets, inn.legalBalls],
    );
    const overDone = inn.complete || inn.legalBalls === b.over * 6;
    const finishedOver = overDone
      ? await scoreOver(client, b.matchId, { loop: b.loop, innings: d.innings, over: b.over })
      : null;
    await client.query("COMMIT");
    return { message: toMessage(inserted.rows[0]), finishedOver };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** Every ball of the newest `loops` plays of the match, oldest first. */
export async function ballsOfLastLoops(matchId: string, loops: number): Promise<BallMessage[]> {
  const { rows } = await pool.query<BallRow>(
    `SELECT * FROM balls
      WHERE match_id = $1 AND loop > (SELECT max(loop) FROM balls WHERE match_id = $1) - $2
      ORDER BY seq`,
    [matchId, loops],
  );
  return rows.map(toMessage);
}

/** Every ball of the loop now being played: enough to rebuild the full scorecard. */
export const currentLoopBalls = (matchId: string) => ballsOfLastLoops(matchId, 1);
