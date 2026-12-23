// Prediction rules shared by the server (which enforces them) and the client (which shows them).
import { MAX_LEGAL_BALLS, MAX_WICKETS, OVERS } from "./cricket.js";
import type { BallMessage } from "./messages.js";

export const BUCKETS = ["0-5", "6-10", "11+"] as const;
export type Bucket = (typeof BUCKETS)[number];

export interface OverRef { loop: number; innings: 1 | 2; over: number }

export const bucketOf = (runs: number): Bucket => (runs <= 5 ? "0-5" : runs <= 10 ? "6-10" : "11+");

/** 10 for the right bucket, 3 for the one next to it, 0 otherwise. */
export function pointsFor(bucket: Bucket, runs: number): number {
  const distance = Math.abs(BUCKETS.indexOf(bucket) - BUCKETS.indexOf(bucketOf(runs)));
  return distance === 0 ? 10 : distance === 1 ? 3 : 0;
}

export type LastBall = Pick<BallMessage, "loop" | "innings" | "over" | "score">;

/**
 * The one over fans can predict now: the next over to start.
 * It opens when the over before it starts and locks when its own first ball is bowled.
 */
export function openOver(last: LastBall | null | undefined, firstInningsRuns: number): OverRef {
  if (!last) return { loop: 1, innings: 1, over: 1 };
  const { runs, wickets, legalBalls } = last.score;
  const inningsDone =
    wickets >= MAX_WICKETS || legalBalls >= MAX_LEGAL_BALLS || (last.innings === 2 && runs > firstInningsRuns);
  if (!inningsDone && last.over < OVERS) return { loop: last.loop, innings: last.innings, over: last.over + 1 };
  return last.innings === 1
    ? { loop: last.loop, innings: 2, over: 1 }
    : { loop: last.loop + 1, innings: 1, over: 1 };
}
