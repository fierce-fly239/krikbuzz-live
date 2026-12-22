import { Router } from "express";
import { z } from "zod";
import { buildScorecard, formatOvers, runRate } from "../../shared/cricket.js";
import { requireAuth, requireRole } from "../auth.js";
import { BALLS_PAGE, ballsSince, currentLoopBalls, getMatch, type MatchRow } from "../balls.js";
import { HttpError } from "../errors.js";
import { pool } from "../db.js";
import { simulator, DEMO_MATCH_ID } from "../simulator.js";

export const matchesRouter = Router();

async function findMatch(id: string): Promise<MatchRow> {
  const match = await getMatch(id);
  if (!match) throw new HttpError(404, "No such match");
  return match;
}

function matchInfo(m: MatchRow) {
  return { id: m.id, title: m.title, teams: [m.team_a, m.team_b] as [string, string], lastSeq: Number(m.last_seq) };
}

/** Score summary of the loop now being played, for the match list. */
async function summary(m: MatchRow) {
  const { rows } = await pool.query<{ innings: number; total_runs: number; total_wickets: number; legal_balls: number }>(
    "SELECT innings, total_runs, total_wickets, legal_balls FROM balls WHERE match_id = $1 ORDER BY seq DESC LIMIT 1",
    [m.id],
  );
  const last = rows[0];
  if (!last) return null;
  return {
    innings: last.innings,
    battingTeam: last.innings === 1 ? m.team_a : m.team_b,
    runs: last.total_runs,
    wickets: last.total_wickets,
    overs: formatOvers(last.legal_balls),
    runRate: runRate(last.total_runs, last.legal_balls),
  };
}

matchesRouter.get("/", async (_req, res) => {
  const { rows } = await pool.query<MatchRow>("SELECT id, title, team_a, team_b, last_seq FROM matches ORDER BY created_at");
  const matches = await Promise.all(rows.map(async (m) => ({ ...matchInfo(m), status: "live", score: await summary(m) })));
  res.json({ matches });
});

/** Everything a fan needs to open the match: info, full scorecard and every ball of the current loop. */
matchesRouter.get("/:id", async (req, res) => {
  const match = await findMatch(req.params.id);
  const balls = await currentLoopBalls(match.id);
  const info = matchInfo(match);
  res.json({ match: { ...info, lastSeq: balls.at(-1)?.seq ?? info.lastSeq }, scorecard: buildScorecard(info.teams, balls), balls });
});

const sinceQuery = z.object({
  since: z.coerce.number().int("since must be a whole number").min(0, "since can't be negative").default(0),
});

/** Every ball after `since`, oldest first. Pages of 1000: if `more` is true, ask again from the last seq. */
matchesRouter.get("/:id/balls", async (req, res) => {
  const { since } = sinceQuery.parse(req.query);
  const match = await findMatch(req.params.id);
  const balls = await ballsSince(match.id, since, BALLS_PAGE + 1);
  const more = balls.length > BALLS_PAGE;
  res.json({ balls: more ? balls.slice(0, BALLS_PAGE) : balls, more });
});

const simulateBody = z.object({
  balls: z.number().int().min(1).max(60).default(1),
}).default({ balls: 1 });

/** Admin only: bowl the next balls of the demo match right now (they still fan out to every fan). */
matchesRouter.post("/:id/simulate", requireAuth, requireRole("admin"), async (req, res) => {
  const { balls } = simulateBody.parse(req.body ?? {});
  const match = await findMatch(String(req.params.id));
  if (match.id !== DEMO_MATCH_ID) throw new HttpError(400, "Only the demo match is simulated");
  if (!simulator.running) throw new HttpError(503, "Simulator is starting, try again in a few seconds");
  res.json({ balls: await simulator.bowl(balls) });
});
