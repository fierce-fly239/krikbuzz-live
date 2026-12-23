import { useMemo } from "react";
import {
  buildScorecard, formatOvers, MAX_LEGAL_BALLS, requiredRate, runRate,
  type InningsCard, type Scorecard,
} from "../../src/shared/cricket";
import type { BallMessage } from "../../src/shared/messages";
import type { User } from "./api";
import { Chat } from "./Chat";
import { Leaderboard, Predict } from "./Predict";
import { useMatchFeed, type FeedStatus } from "./useMatchFeed";

const STATUS_TEXT: Record<FeedStatus, string> = {
  loading: "Loading",
  syncing: "Catching up",
  live: "Live",
  reconnecting: "Reconnecting…",
  error: "Offline",
};

interface Props { matchId: string; user: User | null; onLogin: () => void }

export function MatchCentre({ matchId, user, onLogin }: Props) {
  const { data, status, error, retry, chat, leaderboard, sideError, retrySide } = useMatchFeed(matchId);
  const card = useMemo(() => (data ? buildScorecard(data.match.teams, data.balls) : null), [data]);

  if (!data || !card) {
    return status === "error" ? (
      <section className="card" role="alert">
        <h2>Couldn't load the match</h2>
        <p className="muted">{error}</p>
        <button onClick={retry}>Try again</button>
      </section>
    ) : (
      <section className="card skeleton" aria-busy="true">
        <p role="status">Loading the match…</p>
      </section>
    );
  }

  const current = card.innings.at(-1);
  return (
    <>
      <section className="card score" aria-labelledby="score-title">
        <div className="score-top">
          <h2 id="score-title">{data.match.teams[0]} vs {data.match.teams[1]}</h2>
          <span className={`pill pill-${status}`}>{STATUS_TEXT[status]}</span>
        </div>
        {current ? <ScoreLine card={card} inn={current} /> : <p className="muted">The match is about to start.</p>}
      </section>
      {current && (
        <>
          <Crease inn={current} />
          <ThisOver balls={data.balls} inn={current} />
        </>
      )}
      <Predict
        matchId={matchId}
        teams={data.match.teams}
        last={data.balls.at(-1)}
        firstInningsRuns={card.innings[0]?.runs ?? 0}
        leaderboard={leaderboard}
        user={user}
        onLogin={onLogin}
      />
      {current && <BallFeed balls={data.balls} />}
      <Chat matchId={matchId} messages={chat} failed={sideError} onRetry={retrySide} user={user} onLogin={onLogin} />
      <Leaderboard rows={leaderboard} failed={sideError} onRetry={retrySide} user={user} />
      {current && <FullScorecard card={card} />}
    </>
  );
}

function ScoreLine({ card, inn }: { card: Scorecard; inn: InningsCard }) {
  const overs = formatOvers(inn.legalBalls);
  const first = card.innings[0];
  const rrr = requiredRate(card);
  const need = card.target !== null && inn.innings === 2 ? card.target - inn.runs : null;
  const ballsLeft = MAX_LEGAL_BALLS - inn.legalBalls;
  return (
    <>
      <p className="score-main">
        <span className="team">{inn.battingTeam}</span>
        <span className="runs">{inn.runs}/{inn.wickets}</span>
        <span className="overs">({overs} ov)</span>
      </p>
      <p className="score-sub">
        CRR {runRate(inn.runs, inn.legalBalls).toFixed(2)}
        {rrr !== null && <> · RRR {rrr.toFixed(2)}</>}
        {inn.innings === 2 && <> · {first.battingTeam} {first.runs}/{first.wickets}</>}
      </p>
      {card.result ? (
        <p className="result">{card.result}. The next match starts shortly.</p>
      ) : need !== null && need > 0 ? (
        <p className="chase">Need {need} off {ballsLeft} ball{ballsLeft === 1 ? "" : "s"}</p>
      ) : null}
      {/* Read out by screen readers when the score changes. */}
      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {inn.battingTeam} {inn.runs} for {inn.wickets} after {overs} overs.
        {card.result ? ` ${card.result}.` : ""}
      </p>
    </>
  );
}

function Crease({ inn }: { inn: InningsCard }) {
  const bat = (name: string | null) => inn.batters.find((b) => b.name === name);
  const striker = bat(inn.striker);
  const other = bat(inn.nonStriker);
  const bowler = inn.bowlers.find((b) => b.name === inn.bowler);
  return (
    <section className="card crease" aria-label="At the crease">
      <ul>
        {[striker, other].map((b, i) =>
          b ? (
            <li key={b.name}>
              <span>{b.name}{i === 0 && <span aria-label=" on strike"> *</span>}</span>
              <strong>{b.runs} ({b.balls})</strong>
            </li>
          ) : (
            <li key={i} className="muted">New batter</li>
          ),
        )}
      </ul>
      {bowler && (
        <p className="bowler">
          <span>{bowler.name}</span>
          <strong>{formatOvers(bowler.legalBalls)}-{bowler.runs}-{bowler.wickets}</strong>
        </p>
      )}
    </section>
  );
}

export function ballChip(b: BallMessage): string {
  if (b.wicketKind) return "W";
  if (b.extraType === "wd") return `${b.extras}wd`;
  if (b.extraType === "nb") return `nb${b.runsBat ? `+${b.runsBat}` : ""}`;
  if (b.extraType === "lb" || b.extraType === "b") return `${b.extras}${b.extraType}`;
  return b.runsBat === 0 ? "•" : String(b.runsBat);
}

const chipClass = (b: BallMessage) =>
  `chip chip-${b.wicketKind ? "w" : b.runsBat >= 4 && !b.extraType ? "b" : "n"}`;

function describe(b: BallMessage): string {
  const who = `${b.bowler} to ${b.batter}`;
  if (b.wicketKind) {
    const how = b.wicketKind === "caught" ? `caught${b.fielder ? ` by ${b.fielder}` : ""}` : b.wicketKind;
    return `${who}, OUT! ${b.playerOut} ${how}.`;
  }
  if (b.extraType === "wd") return `${who}, wide.`;
  if (b.extraType === "nb") return `${who}, no-ball${b.runsBat ? `, ${b.runsBat} off the bat` : ""}.`;
  if (b.extraType === "lb") return `${who}, ${b.extras} leg bye${b.extras === 1 ? "" : "s"}.`;
  if (b.extraType === "b") return `${who}, ${b.extras} bye${b.extras === 1 ? "" : "s"}.`;
  if (b.runsBat === 4) return `${who}, FOUR!`;
  if (b.runsBat === 6) return `${who}, SIX!`;
  if (b.runsBat === 0) return `${who}, no run.`;
  return `${who}, ${b.runsBat} run${b.runsBat === 1 ? "" : "s"}.`;
}

function ThisOver({ balls, inn }: { balls: BallMessage[]; inn: InningsCard }) {
  // The over in progress, or the one just finished if the next hasn't started.
  const inInnings = balls.filter((b) => b.innings === inn.innings);
  const lastOver = inInnings.at(-1)?.over;
  const over = inInnings.filter((b) => b.over === lastOver);
  if (!over.length) return null;
  return (
    <section className="card this-over" aria-label={`Over ${lastOver}`}>
      <h3>Over {lastOver}</h3>
      <ol className="chips">
        {over.map((b) => (
          <li key={b.seq} className={chipClass(b)}>
            {ballChip(b)}
          </li>
        ))}
      </ol>
    </section>
  );
}

function BallFeed({ balls }: { balls: BallMessage[] }) {
  const recent = balls.slice(-30).reverse();
  return (
    <section className="card feed" aria-labelledby="feed-title">
      <h3 id="feed-title">Ball by ball</h3>
      <ol>
        {recent.map((b) => (
          <li key={b.seq}>
            <span className="feed-pos">{b.over - 1}.{b.ball}</span>
            <span className={chipClass(b)}>{ballChip(b)}</span>
            <span>{describe(b)}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function FullScorecard({ card }: { card: Scorecard }) {
  return (
    <section className="card" aria-labelledby="card-title">
      <h3 id="card-title">Scorecard</h3>
      {card.innings.map((inn) => (
        <details key={inn.innings} open={inn === card.innings.at(-1)}>
          <summary>
            {inn.battingTeam} {inn.runs}/{inn.wickets} ({formatOvers(inn.legalBalls)} ov)
          </summary>
          <div className="table-wrap">
            <table>
              <caption className="sr-only">{inn.battingTeam} batting</caption>
              <thead><tr><th scope="col">Batter</th><th scope="col">R</th><th scope="col">B</th><th scope="col">4s</th><th scope="col">6s</th></tr></thead>
              <tbody>
                {inn.batters.map((b) => (
                  <tr key={b.name}>
                    <th scope="row">{b.name}<small>{b.out ?? (b.name === inn.striker || b.name === inn.nonStriker ? "not out" : "")}</small></th>
                    <td>{b.runs}</td><td>{b.balls}</td><td>{b.fours}</td><td>{b.sixes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="muted">Extras {inn.extras}</p>
            <table>
              <caption className="sr-only">{inn.bowlingTeam} bowling</caption>
              <thead><tr><th scope="col">Bowler</th><th scope="col">O</th><th scope="col">R</th><th scope="col">W</th><th scope="col">Econ</th></tr></thead>
              <tbody>
                {inn.bowlers.map((b) => (
                  <tr key={b.name}>
                    <th scope="row">{b.name}</th>
                    <td>{formatOvers(b.legalBalls)}</td><td>{b.runs}</td><td>{b.wickets}</td>
                    <td>{runRate(b.runs, b.legalBalls).toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      ))}
    </section>
  );
}
