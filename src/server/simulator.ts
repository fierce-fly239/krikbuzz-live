import { EventEmitter } from "node:events";
import { applyDelivery, buildScorecard, positionOf, type Scorecard } from "../shared/cricket.js";
import { toMessage, type BallMessage, type BallRow } from "./balls.js";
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
class Simulator extends EventEmitter<{ ball: [BallMessage] }> {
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

  /** Waits for the lock in the background, then resumes from the last stored ball. */
  start(): void {
    const tryLock = async () => {
      if (this.stopped) return;
      const client = await pool.connect();
      const { rows } = await client.query<{ ok: boolean }>("SELECT pg_try_advisory_lock($1) AS ok", [LOCK_KEY]);
      if (!rows[0].ok) {
        client.release();
        this.timers.push(setTimeout(() => void tryLock().catch(logError), 2000));
        return;
      }
      // If this connection dies, Postgres drops the lock with it; stop bowling so another instance can take over.
      client.on("error", (err) => {
        logError(err);
        this.lockClient = null;
        this.clearTimers();
        client.release(err);
        if (!this.stopped) this.timers.push(setTimeout(() => void tryLock().catch(logError), 2000));
      });
      this.lockClient = client;
      await this.resume();
      console.log(`Simulator bowling: loop ${this.loop}, ball ${this.idx + 1}/${script.deliveries.length}`);
      this.timers.push(setInterval(() => this.tick(), BALL_INTERVAL_MS));
      this.timers.push(setInterval(() => void storageGuard().catch(logError), GUARD_EVERY_MS));
      void storageGuard().catch(logError);
    };
    void tryLock().catch((err) => {
      logError(err);
      this.timers.push(setTimeout(() => this.start(), 5000));
    });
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

    const client = await pool.connect();
    let row: BallRow;
    try {
      await client.query("BEGIN");
      const seq = await client.query<{ last_seq: string }>(
        "UPDATE matches SET last_seq = last_seq + 1 WHERE id = $1 RETURNING last_seq",
        [DEMO_MATCH_ID],
      );
      const inserted = await client.query<BallRow>(
        `INSERT INTO balls (match_id, seq, loop, script_idx, innings, over_no, ball_no, batter, non_striker, bowler,
           runs_bat, extras, extra_type, wicket_kind, player_out, fielder, total_runs, total_wickets, legal_balls)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING *`,
        [DEMO_MATCH_ID, seq.rows[0].last_seq, this.loop, this.idx, d.innings, over, ball, d.batter, d.nonStriker,
          d.bowler, d.runsBat, d.extras, d.extraType, d.wicketKind, d.playerOut, d.fielder,
          inn.runs, inn.wickets, inn.legalBalls],
      );
      await client.query("COMMIT");
      row = inserted.rows[0];
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }

    this.card = next;
    this.idx += 1;
    const message = toMessage(row);
    this.emit("ball", message);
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
export const demoScript = script;
