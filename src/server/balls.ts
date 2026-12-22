import type { Delivery, ExtraType, WicketKind } from "../shared/cricket.js";
import { pool } from "./db.js";

export interface BallRow {
  match_id: string; seq: string; loop: number; script_idx: number;
  innings: 1 | 2; over_no: number; ball_no: number;
  batter: string; non_striker: string; bowler: string;
  runs_bat: number; extras: number; extra_type: ExtraType | null;
  wicket_kind: WicketKind | null; player_out: string | null; fielder: string | null;
  total_runs: number; total_wickets: number; legal_balls: number;
  created_at: Date;
}

/** The ball as sent over WebSocket and REST. Same shape everywhere, so replay and live look identical. */
export interface BallMessage extends Delivery {
  type: "ball";
  seq: number;
  matchId: string;
  loop: number;
  over: number;
  ball: number;
  score: { runs: number; wickets: number; legalBalls: number };
  at: string;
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
    at: r.created_at.toISOString(),
  };
}

export const BALLS_PAGE = 1000;

/** Balls after `since`, oldest first, at most `limit`. */
export async function ballsSince(matchId: string, since: number, limit = BALLS_PAGE): Promise<BallMessage[]> {
  const { rows } = await pool.query<BallRow>(
    "SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq LIMIT $3",
    [matchId, since, limit],
  );
  return rows.map(toMessage);
}

export interface MatchRow { id: string; title: string; team_a: string; team_b: string; last_seq: string }

export async function getMatch(id: string): Promise<MatchRow | null> {
  const { rows } = await pool.query<MatchRow>("SELECT id, title, team_a, team_b, last_seq FROM matches WHERE id = $1", [id]);
  return rows[0] ?? null;
}

/** Every ball of the loop now being played: enough to rebuild the full scorecard. */
export async function currentLoopBalls(matchId: string): Promise<BallMessage[]> {
  const { rows } = await pool.query<BallRow>(
    `SELECT * FROM balls
      WHERE match_id = $1 AND loop = (SELECT max(loop) FROM balls WHERE match_id = $1)
      ORDER BY seq`,
    [matchId],
  );
  return rows.map(toMessage);
}
