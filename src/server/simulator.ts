import { EventEmitter } from "node:events";
import { applyDelivery, buildScorecard, positionOf, type Scorecard } from "../shared/cricket.js";
import { recordBall, type BallMessage, type FinishedOver } from "./balls.js";
import { DEMO_SEED, generateMatch } from "./cricket/script.js";
import { pool } from "./db.js";

export const DEMO_MATCH_ID = "demo";
export const BALL_INTERVAL_MS = 3000;
// Any fixed number works; it just has to be the same on every instance.
const LOCK_KEY = 4_242_026;
const GUARD_EVERY_MS = 60 * 60 * 1000;

const script = generateMatch(DEMO_SEED);

/**
 * Bowls the scripted demo match forever, one ball every 3 s.
 * Only one instance may bowl: it holds a Postgres advisory lock, so during a deploy the new
 * instance waits until the old one lets go, and seq numbers never clash.
 */
class Simulator extends EventEmitter<{ ball: [BallMessage]; over: [FinishedOver]; innings: [] }> {
  private loop = 0;
  private idx = 0; // next scripted delivery
  private card: Scorecard = buildScorecard(script.teams, []);
  private chain: Promise<unknown> = Promise.resolve();
  private timers: NodeJS.Timeout[] = [];
  private lockClient: import("pg").PoolClient | null = null;
  private stopped = false;

  get running() {
    return this.lockClient !== null;
  }

  async ensureMatch(): Promise<void> {
    await pool.query(
      `INSERT INTO matches (id, title, team_a, team_b) VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING`,
      [DEMO_MATCH_ID, `${script.teams[0]} vs ${script.teams[1]} (demo T20)`, script.teams[0], script.teams[1]],
    );
  }

  /** Waits for the lock in the background, then resumes from the last stored ball. Any failure is retried. */
  start(): void {
    if (this.stopped) return;
    this.takeOver().catch((err) => {
      logError(err);
      this.startIn(5000);
    });
  }

  private startIn(ms: number): void {
    if (!this.stopped) this.timers.push(setTimeout(() => this.start(), ms));
  }

  private async takeOver(): Promise<void> {
    const client = await pool.connect();
    let lost = false;
    // Closing the connection also frees the lock, so this or another instance can take it again.
    const lose = (err: Error) => {
      if (lost) return;
      lost = true;
      logError(err);
      this.lockClient = null;
      this.clearTimers();
      client.release(err);
      this.startIn(2000);
    };
    client.on("error", lose);
    try {
      const { rows } = await client.query<{ ok: boolean }>("SELECT pg_try_advisory_lock($1) AS ok", [LOCK_KEY]);
      if (!rows[0].ok) {
        client.off("error", lose);
        client.release();
        this.startIn(2000);
        return;
      }
      await this.resume();
    } catch (err) {
      return lose(err as Error);
    }
    if (lost) return;
    this.lockClient = client;
    if (this.stopped) return void (await this.stop());
    console.log(`Simulator bowling: loop ${this.loop}, ball ${this.idx + 1}/${script.deliveries.length}`);
    this.timers.push(setInterval(() => this.tick(), BALL_INTERVAL_MS));
    this.timers.push(setInterval(() => void storageGuard().catch(logError), GUARD_EVERY_MS));
    void storageGuard().catch(logError);
  }

  /** Picks up after the last stored ball. The script is fixed, so the scorecard is rebuilt from it. */
  private async resume(): Promise<void> {
    const { rows } = await pool.query<{ loop: number; script_idx: number }>(
      "SELECT loop, script_idx FROM balls WHERE match_id = $1 ORDER BY seq DESC LIMIT 1",
      [DEMO_MATCH_ID],
    );
    const last = rows[0];
    if (!last) {
      this.loop = 1;
      this.idx = 0;
    } else if (last.script_idx + 1 >= script.deliveries.length) {
      this.loop = last.loop + 1;
      this.idx = 0;
    } else {
      this.loop = last.loop;
      this.idx = last.script_idx + 1;
    }
    this.card = buildScorecard(script.teams, script.deliveries.slice(0, this.idx));
  }

  private tick(): void {
    // Skip a beat rather than pile up writes if the database is slow.
    if (this.busy) return;
    void this.bowl(1).catch(logError);
  }

  private busy = false;

  /** Bowls the next `count` balls now, in order. Used by the timer and by the admin simulate endpoint. */
  bowl(count: number): Promise<BallMessage[]> {
    const run = this.chain.then(async () => {
      this.busy = true;
      try {
        const out: BallMessage[] = [];
        for (let i = 0; i < count && this.running; i++) out.push(await this.bowlOne());
        return out;
      } finally {
        this.busy = false;
      }
    });
    this.chain = run.catch(() => undefined);
    return run;
  }

  private async bowlOne(): Promise<BallMessage> {
    if (this.idx >= script.deliveries.length) {
      this.loop += 1;
      this.idx = 0;
      this.card = buildScorecard(script.teams, []);
    }
    const d = script.deliveries[this.idx];
    const { over, ball } = positionOf(this.card, d);
    const next = applyDelivery(structuredClone(this.card), d);
    const inn = next.innings[d.innings - 1];

    const { message, finishedOver } = await recordBall({
      matchId: DEMO_MATCH_ID, loop: this.loop, scriptIdx: this.idx, over, ball, delivery: d, inn,
    }).catch(async (err) => {
      // The ball may have been stored even though the answer got lost, so ask the database where we are.
      await this.resume().catch(logError);
      throw err;
    });

    this.card = next;
    this.idx += 1;
    this.emit("ball", message);
    if (finishedOver) this.emit("over", finishedOver);
    if (inn.complete) this.emit("innings");
    return message;
  }

  private clearTimers(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.clearTimers();
    await this.chain;
    if (this.lockClient) {
      await this.lockClient.query("SELECT pg_advisory_unlock($1)", [LOCK_KEY]).catch(() => undefined);
      this.lockClient.release();
      this.lockClient = null;
    }
  }
}

/**
 * Keeps the free 1 GB database from filling up: a ball every 3 s is ~29k rows a day.
 * Deletes balls of finished loops older than 24 h. Seq numbers are never reused.
 */
export async function storageGuard(): Promise<number> {
  const { rowCount } = await pool.query(
    `DELETE FROM balls
      WHERE match_id = $1
        AND loop < (SELECT max(loop) FROM balls WHERE match_id = $1)
        AND created_at < now() - interval '24 hours'`,
    [DEMO_MATCH_ID],
  );
  return rowCount ?? 0;
}

function logError(err: unknown) {
  console.error("[simulator]", err);
}

export const simulator = new Simulator();
