import { useEffect, useState } from "react";
import { BUCKETS, openOver, type Bucket, type LastBall } from "../../src/shared/predictions";
import type { LeaderboardRow, Prediction } from "../../src/shared/messages";
import { api, type User } from "./api";

const LABEL: Record<Bucket, string> = { "0-5": "0–5", "6-10": "6–10", "11+": "11+" };

interface Props {
  matchId: string;
  teams: [string, string];
  last: LastBall | undefined;
  firstInningsRuns: number;
  /** A new leaderboard means an over was just scored, so the fan's own points are fetched again. */
  leaderboard: LeaderboardRow[] | null;
  user: User | null;
  onLogin: () => void;
}

export function Predict({ matchId, teams, last, firstInningsRuns, leaderboard, user, onLogin }: Props) {
  const [mine, setMine] = useState<Prediction[]>([]);
  const [standing, setStanding] = useState<LeaderboardRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const path = `/api/matches/${encodeURIComponent(matchId)}/predictions`;
  const userId = user?.id;

  useEffect(() => {
    if (!userId) {
      setMine([]);
      setStanding(null);
      return;
    }
    let stale = false;
    api<{ standing: LeaderboardRow | null; predictions: Prediction[] }>(`${path}/me`)
      .then((r) => {
        if (stale) return;
        setMine(r.predictions);
        setStanding(r.standing);
      })
      .catch(() => undefined); // the picks shown stay as they are; the next over tries again
    return () => void (stale = true);
  }, [path, userId, leaderboard]);

  const open = openOver(last, firstInningsRuns);
  const key = `${open.loop}-${open.innings}-${open.over}`;
  useEffect(() => setError(""), [key]);

  const picked = mine.find((p) => p.loop === open.loop && p.innings === open.innings && p.over === open.over);
  const waiting = mine.find((p) => p.points === null && p !== picked && p.loop === last?.loop && p.innings === last.innings && p.over === last.over);
  const scored = mine.find((p) => p.points !== null);

  async function pick(bucket: Bucket) {
    if (!user) return onLogin();
    setBusy(true);
    setError("");
    try {
      const { prediction } = await api<{ prediction: Prediction }>(path, { body: { innings: open.innings, over: open.over, bucket } });
      setMine((prev) => [prediction, ...prev]);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const batting = teams[open.innings - 1];
  return (
    <section className="card predict" aria-labelledby="predict-title">
      <h3 id="predict-title">Predict over {open.over}</h3>
      <p className="muted">
        How many runs will {batting} score{open.loop !== (last?.loop ?? 1) ? " in the next match" : ""}? Locks at the over's first ball.
      </p>
      <div className="buckets" role="group" aria-label={`Runs in over ${open.over}`}>
        {BUCKETS.map((b) => (
          <button key={b} className="bucket" aria-pressed={picked?.bucket === b} disabled={busy || !!picked} onClick={() => void pick(b)}>
            {LABEL[b]}<span className="sr-only"> runs</span>
          </button>
        ))}
      </div>
      <div className="predict-status" aria-live="polite">
        {!user && <p>Tap a range to log in and play. 10 points if you're right, 3 if you're one off.</p>}
        {error && <p className="error">{error}</p>}
        {picked && <p>You said <strong>{LABEL[picked.bucket]}</strong> for over {picked.over}. Good luck!</p>}
        {waiting && <p>Over {waiting.over} is on: you said <strong>{LABEL[waiting.bucket]}</strong>.</p>}
        {scored && (
          <p>
            Over {scored.over} went for {scored.runs}. You said {LABEL[scored.bucket]}: <strong>+{scored.points} points</strong>
          </p>
        )}
        {standing && <p className="muted">You're #{standing.rank} with {standing.points} points.</p>}
      </div>
    </section>
  );
}

export function Leaderboard({ rows, failed, onRetry, user }: { rows: LeaderboardRow[] | null; failed: boolean; onRetry: () => void; user: User | null }) {
  return (
    <section className="card" aria-labelledby="board-title">
      <h3 id="board-title">Leaderboard</h3>
      {rows === null ? (
        failed ? <LoadFailed what="the leaderboard" onRetry={onRetry} /> : <p className="muted" role="status">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="muted">No predictions yet. Be the first!</p>
      ) : (
        <table className="board">
          <caption className="sr-only">Prediction leaderboard</caption>
          <thead><tr><th scope="col">Fan</th><th scope="col">Right</th><th scope="col">Points</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.userId} className={r.userId === user?.id ? "me" : undefined}>
                <th scope="row">{r.rank}. {r.name}{r.userId === user?.id && " (you)"}</th>
                <td>{r.correct}/{r.predictions}</td>
                <td><strong>{r.points}</strong></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

export function LoadFailed({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <p role="alert">
      Couldn't load {what}. <button className="link" onClick={onRetry}>Try again</button>
    </p>
  );
}
