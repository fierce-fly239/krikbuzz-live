import type { Delivery } from "./cricket.js";
import type { Bucket, OverRef } from "./predictions.js";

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
  /** Null until the line is written; it also arrives on its own as a CommentaryMessage. */
  commentary: string | null;
  at: string;
}

/** Sent after its ball, so writing a line never holds up the score. */
export interface CommentaryMessage { type: "commentary"; seq: number; matchId: string; text: string }

/** Sent when an innings ends. */
export interface SummaryMessage {
  type: "summary"; matchId: string; loop: number; innings: 1 | 2; team: string; score: string; text: string; highlights: string[];
}

export interface MatchInfo { id: string; title: string; teams: [string, string]; lastSeq: number }

export interface LeaderboardRow { rank: number; userId: number; name: string; points: number; predictions: number; correct: number }

/** Pushed to every fan after an over is scored. */
export interface LeaderboardMessage { type: "leaderboard"; matchId: string; over: OverRef & { runs: number }; leaderboard: LeaderboardRow[] }

/** `runs` and `points` stay null until the over is finished. */
export interface Prediction extends OverRef { bucket: Bucket; runs: number | null; points: number | null }

export interface ChatMessage { type: "chat"; id: number; matchId: string; user: { id: number; name: string }; text: string; at: string }
