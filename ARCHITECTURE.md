# Architecture

One Node service does everything: it serves the web app, the API and the WebSocket hub, and bowls the demo match. Postgres
is the only thing that remembers.

```mermaid
flowchart LR
  subgraph Phone
    UI[React app]
    SW[Service worker<br/>offline scorecard, alerts]
  end
  subgraph Render["Node service (Render)"]
    API[Express API]
    HUB[WebSocket hub]
    SIM[Simulator<br/>1 ball / 3 s]
    AI[AI layer<br/>facts, check, cache]
  end
  DB[(Postgres<br/>Aiven)]
  LLM[Gemini, then Groq]
  PUSH[Browser push services]
  UI -- "REST: login, predict, chat, ask" --> API
  UI <-- "WS: balls, commentary, chat, leaderboard" --> HUB
  SIM -- "1. store ball + score over" --> DB
  SIM -- "2. ball" --> HUB
  SIM -- "3. after the ball" --> AI
  AI -- "line, summary" --> HUB
  AI <--> LLM
  AI <-- cache --> DB
  API <--> DB
  HUB -- "missed balls" --> DB
  SIM -- wicket --> PUSH --> SW
```

## Life of a ball

1. The simulator takes the next delivery of a scripted match. In **one transaction** it raises `matches.last_seq` by one,
   stores the ball with that seq and, if the over is finished, scores that over's predictions.
2. After the commit, the ball goes to every fan's socket. The JSON is built once, not once per fan.
3. Only then is the commentary line looked up or written, and sent as its own message with the same seq. A slow AI can
   never hold up the score.

The client keeps every ball of the match and works out the scorecard from them with the **same code** the server uses
(`src/shared/cricket.ts`), so the two can't disagree.

## How a reconnecting fan gets missed balls

The client remembers the seq of its last ball and reconnects with `/ws?matchId=demo&since=<seq>`. The hub then:

1. puts the fan in the room **first**, marked as replaying, so live messages wait in that fan's queue;
2. reads the stored balls after `since` and sends them, 500 at a time, waiting until each batch has left;
3. sends the queue, skipping any ball the replay already covered, and says `synced`.

Joining before reading means no ball can fall between the two; comparing seqs means none comes twice. If a live ball is
ever more than one ahead of what a fan has (for a few seconds in each deploy the old server bowls while fans join the new
one), the hub runs the same catch-up for that fan.

The client pings every 10 s and reconnects after 25 s of silence, because a phone that changed network can hold a socket
that looks open but is dead.

## Data model

| Table | Key | Notes |
|---|---|---|
| `users` | `id`, unique `email` | bcrypt hash; `role` is `fan` or `admin` |
| `matches` | `id` | `last_seq`: the last ball number handed out |
| `balls` | `(match_id, seq)`, unique `(match_id, loop, script_idx)` | one row per delivery with the totals after it; `loop` is the replay of the demo match |
| `predictions` | `(match_id, user_id, loop, innings, over_no)` | this key is what makes a second prediction impossible |
| `chat_messages` | `id` | blocked messages are never stored |
| `ai_cache` | hash of the facts | checked AI text, written once and reused |
| `wicket_alerts` | browser push address | ends by itself after the next replay |

`seq` is raised inside the transaction that stores the ball, not taken from a Postgres sequence, because a sequence leaves
a gap when a transaction fails and a gap would look like a missed ball.

A ball every 3 s is about 29,000 rows a day, and the free database holds 1 GB. Once an hour the balls of finished replays
older than 24 hours are deleted. Seq never starts again.

## Predictions: locking and no doubles

Storing a ball locks the match row (`UPDATE`). A prediction takes the same row `FOR SHARE`, reads which over is open, and
inserts. So a prediction is either stored fully before the over's first ball, or it waits, sees that ball and gets a 409.
There is no moment in between. Ten equal requests at once give one 201 and nine 409s, because of the primary key and not
because of a check in code. Both cases are tests in `tests/api/predictions.test.ts`.

## How the AI is kept from inventing stats

1. **Common questions never reach a model.** "Who is the top scorer?" is matched by a rule and answered from the stored
   balls. If any word in the question is not understood, the rule steps aside.
2. **The model sees only a fact sheet** made from this match, and is told to reply `CANNOT_ANSWER` for anything else.
3. **The reply is checked by code** (`src/server/ai/grounding.ts`). Every number, in digits or words, must be in the facts.
   In a sentence about a player it must be in *that player's* facts, so one batter's runs can't be given to another. A name
   that isn't in the match fails too: inside a sentence by its capital letter, at the start of one by a list of real
   cricketers. A reply that fails becomes a refusal.
4. Commentary is also checked against the ball: no "four" for a single, no wicket words for a dot ball, and no shots or
   field positions, because the data has none.

What this can't catch: a sentence with the right names and numbers in a wrong relation, such as "best bowling of the
night". The prompt asks for no opinions, and the common questions avoid the model altogether.

## Trade-offs

| Choice | Why | Cost |
|---|---|---|
| One service instead of API, hub and simulator apart | One link, one deploy, no messages between services | Can't grow in pieces; see below |
| Postgres only, no Redis | One instance has nobody to share with; free Redis plans are too small for a ball every 3 s all month | Rate limits live in memory and reset on a restart |
| Always-on Postgres (Aiven) rather than a serverless one | A write every 3 s would never let a serverless database sleep, and its free hours would run out | 1 GB, so old balls are deleted |
| A fixed scripted match, replayed | Commentary is written once and kept, so AI costs almost nothing | A regular could learn the overs by heart and top the leaderboard |
| Plain `ws`, not Socket.IO | The contract is plain WebSocket, and replay by seq is all we need on top | Reconnect logic is ours |
| Full scorecard worked out in the client | A ball is a small message and nothing needs re-sending | The client loads all balls of the match on opening |
| Login token in `localStorage` | The API uses Bearer tokens, as the contract asks | A script on the page could read it, so the Content-Security-Policy allows only our own scripts |
| Free host kept awake by a ping every 5 minutes | No cost | If the ping stops, the app sleeps after 15 minutes and the match pauses until the next visitor |

**Two servers during a deploy.** The host starts the new one before stopping the old one. Only the holder of a Postgres
advisory lock bowls; the other waits and takes over from the last stored ball.

**Limits.** Sign-up 100 per 10 minutes per address, login 20 tries a minute per address and account, Ask 20 a minute per address, chat 5 per 10 s per fan. The
address comes from a proxy header that a determined caller can fake, so these limits stop accidents and simple abuse, not
a real attack.

## What breaks first at 100,000 fans

**The single hub process.** Each ball means 100,000 socket writes from one thread, on a server with a fraction of a CPU.
A ball of about 400 bytes to 100,000 fans is 40 MB every 3 s, which is over 100 Mbit/s for balls alone. Long before that, the
last fan would get the ball later than 1 s, and open sockets would fill the 512 MB of memory.

In the order things would fail, and what I would do:

1. **Hub: many instances with Redis pub/sub (G1).** The simulator runs on its own and publishes each stored ball to a
   channel per match. Every hub instance subscribes once and sends to its own fans, at about 5,000 to 10,000 fans each.
   `publish()` in `hub.ts` is the only function that changes. Replay stays as it is, because it reads from the shared
   store: a fan can reconnect to any instance.
2. **Reconnect storms.** When an instance dies, thousands of fans ask Postgres for the same last balls. I would keep the
   last few hundred balls of each match in a Redis list and go to Postgres only for longer gaps. The client already waits
   a random time before retrying.
3. **Opening the match.** `GET /api/matches/:id` is the same for everyone, so a CDN could keep it for a second or two and
   take nearly all of that load.
4. **Predictions.** They all come in the 18 s before an over starts. Scoring is one `UPDATE` per over, but it runs in the
   transaction that stores the ball. I would move it to a queue, and keep the leaderboard in a Redis sorted set.
5. **Chat.** 100,000 people can't read one room, so fans would be split into rooms, with rate limits kept in Redis and
   moderation behind a queue on a paid AI plan.

Commentary and summaries don't grow with the number of fans: they are written once per ball, not once per fan.
