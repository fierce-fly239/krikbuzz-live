import type { Delivery } from "./cricket.js";

/** A ball as sent over WebSocket and REST. Same shape everywhere, so replayed and live balls look identical. */
export interface BallMessage extends Delivery {
  type: "ball";
  seq: number;
  matchId: string;
  loop: number;
  over: number;
  ball: number;
  /** Innings totals after this ball. */
  score: { runs: number; wickets: number; legalBalls: number };
  at: string;
}

export interface MatchInfo { id: string; title: string; teams: [string, string]; lastSeq: number }
