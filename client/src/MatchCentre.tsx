import { useMemo, useRef } from "react";
import {
  buildScorecard, describeBall, formatOvers, MAX_LEGAL_BALLS, requiredRate, runRate,
  type InningsCard, type Scorecard,
} from "../../src/shared/cricket";
import type { BallMessage, SummaryMessage } from "../../src/shared/messages";
import type { User } from "./api";
import { Alerts } from "./Alerts";
import { Ask } from "./Ask";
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

const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

interface Props { matchId: string; user: User | null; onLogin: () => void }

export function MatchCentre({ matchId, user, onLogin }: Props) {
  const { data, status, error, retry, chat, leaderboard, summary, sideError, retrySide } = useMatchFeed(matchId);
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
        {status === "reconnecting" && data.balls.length > 0 && (
          <p className="stale" role="status">No connection. This is the score at {clock(data.balls.at(-1)!.at)}; it catches up by itself.</p>
        )}
        {current && <Alerts matchId={matchId} loop={data.balls[0].loop} />}
      </section>
      {current && (
        <>
          <Crease inn={current} />
          <ThisOver balls={data.balls} inn={current} />
          {summary && <Summary summary={summary} loop={data.balls[0].loop} />}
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
      <Ask matchId={matchId} />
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
      <Announcer card={card} inn={inn} />
    </>
  );
}

/** Tells screen readers the score after every over and wicket. Every ball would talk over the rest of the page. */
function Announcer({ card, inn }: { card: Scorecard; inn: InningsCard }) {
  const text = `${inn.battingTeam} ${inn.runs} for ${inn.wickets} after ${formatOvers(inn.legalBalls)} overs.${card.result ? ` ${card.result}.` : ""}`;
  const moment = `${inn.innings}-${Math.floor(inn.legalBalls / 6)}-${inn.wickets}-${inn.complete}`;
  const said = useRef({ moment, text });
  if (said.current.moment !== moment) said.current = { moment, text };
  return <p className="sr-only" aria-live="polite" aria-atomic="true">{said.current.text}</p>;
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

function Summary({ summary: s, loop }: { summary: SummaryMessage; loop: number }) {
  return (
    <section className="card summary" aria-labelledby="summary-title" aria-live="polite">
      <h3 id="summary-title">{s.loop === loop ? "Innings summary" : "Last match"}: {s.team} {s.score}</h3>
      <p>{s.text}</p>
      <ul>{s.highlights.map((h) => <li key={h}>{h}</li>)}</ul>
    </section>
  );
}

function BallFeed({ balls }: { balls: BallMessage[] }) {
  const recent = balls.slice(-30).reverse();
  return (
    <section className="card feed" aria-labelledby="feed-title">
      <h3 id="feed-title">Ball by ball</h3>
      <ol tabIndex={0} aria-label="Latest balls">
        {recent.map((b) => (
          <li key={b.seq}>
            <span className="feed-pos">{b.over - 1}.{b.ball}</span>
            <span className={chipClass(b)}>{ballChip(b)}</span>
            <span>{b.commentary ?? describeBall(b)}</span>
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
