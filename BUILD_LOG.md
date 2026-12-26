# Build log

Every bug hit while building, what broke, why, and the fix.

## 21 Dec 2026

- **Aiven project name taken.** Creating the project as `krikbuzz-live` failed with "New project name is not available".
  Aiven project names are global across all accounts. Fix: named it `krikbuzz-live-vk`.
- **First commit of the server did not build on its own.** `app.ts` imported `routes/auth.ts`, which landed one
  commit later. Harmless for the deploy (Render builds the tip), noted so history reads honestly.

## 22 Dec 2026

- **`vitest` found no tests.** It picked up `vite.config.ts`, whose `root` is `client/`, so it searched only there.
  Fix: a separate `vitest.config.ts` with the repo root and `tests/**/*.test.ts`.
- **Shared scoring code outside the server build.** The client and server both need the scoring rules, but the
  server `tsconfig` had `rootDir: src/server`. Fix: `rootDir: src`, build `src/server` and `src/shared` into `dist/`.
- **Crease showed the wrong bowler.** It took the last bowler in the bowling card, which is ordered by first
  appearance, not the bowler of the current over. Spotted on the live link at 11.4 overs. Fix: the scorecard now
  tracks `bowler` (who bowled the last ball) and the crease reads that; covered by a unit test.
- **Two instances bowling at once.** Render starts the new instance before stopping the old one on every deploy,
  so two simulators could hand out balls together. Fix: only the holder of a Postgres advisory lock bowls; the
  other waits and takes over when the lock is freed. Tested locally: second instance answers `503` to simulate,
  takes over within 2 s of the first stopping, and the seq has no gaps or duplicates.

## 23 Dec 2026

- **Fans on the new instance missed balls during a deploy.** For a few seconds both instances run and only the old
  one bowls, so a fan connected to the new one got nothing and then jumped ahead when it took over. Found while
  re-reading the hub. Fix: when a live ball is more than one ahead of what a fan has, the hub sends the missing
  balls from the database first. Covered by a test that stores balls without announcing them.
- **Two processes creating tables at the same time crashed one of them** (`duplicate key value violates unique
  constraint "pg_class_relname_nsp_index"`). `CREATE TABLE IF NOT EXISTS` is not safe in parallel. Showed up when
  three API test files started together; two Render instances could hit it too. Fix: the migration takes a
  Postgres advisory lock first.
- **`f*cking` got past the word list.** The check compared the whole word with `fuck`, so any ending after a starred
  word escaped. The API test caught it. Fix: compare letter by letter over the length of the banned word.

## 24 Dec 2026

- **The live match stood still for 28 hours.** Ball 886 was bowled on 23 Dec at 11:47 and ball 887 on 24 Dec at 16:01.
  Spotted because the live seq was far lower than two days of bowling should give. The keep-awake job at
  cron-job.org had switched itself off after more than 25 failures in a row, so Render put the free service to
  sleep. The pings failed because a sleeping service answers with Render's loading page, which is bigger than the
  64 KB cron-job.org accepts: the ping keeps the app awake but could not wake it up.
- **A database restart crashed the server.** `pg` reports a dropped idle connection as an `error` event on the pool,
  and with no listener Node exits. Found while looking for other ways the match could stop. Fix: listen and log;
  the pool opens a new connection by itself. Checked by restarting Postgres under the running app.
- **One failed retry stopped the simulator for good.** After losing its lock connection it tried again once, 2 s later;
  if the database was still down, nothing tried after that. Fix: every failure schedules another try, and a
  half-finished takeover closes its connection so it can't hold the lock against itself. Queries now time out after
  15 s instead of hanging. Covered by a test that fails on the old code.
- **"What happened in the last over?" was sent to the AI.** The rule for "what happened" (last ball) matched first and
  left "last over" unexplained. Caught by a unit test. Fix: the two rules now read the whole phrase.
- **The AI refused a question it could answer.** "Which over was the most expensive?" got a refusal because the prompt
  said "never calculate" and the model read comparing as calculating. Fix: the prompt allows finding the most or least of
  something listed, and this question is now answered straight from the data.
- **Gemini's free quota ran out in a minute of testing.** The real limits are 15 calls a minute and 500 a day. Fix:
  commentary makes at most 6 calls a minute, a ball whose line is rejected 3 times keeps its plain line, and a slow
  Gemini answer is dropped after 4 s in favour of Groq.
- **Two dot balls in a row showed the same commentary line.** Lines are cached by the ball's facts, and those two balls
  had identical facts. Seen on the live page. Fix: the ball's position is part of the cache key; a test checks that all
  243 balls have different keys.

## 25 Dec 2026

- **A fan on a slow phone could be cut off in the middle of a long replay.** The hub drops a fan with more than 1 MB
  waiting to be sent, and the replay sent every page at once, so a few hours of missed balls could pass that limit.
  Found while re-reading the hub before the 50-fan test. Fix: the replay sends 500 balls, waits until they have left,
  then reads the next 500.
- **`/balls?since=` stopped at 1,000 balls.** The brief says every ball after `since`. Fix: the answer is written out page
  by page, so it is complete without holding a day of balls in memory. Covered by a test with 1,511 balls.
- **A phone that slept could show an old score as "Live".** After a network change the socket can look open while nothing
  arrives. Fix: the client pings every 10 s and reconnects when it has heard nothing for 25 s, or at once when the fan
  comes back to the app.
- **The push library had no default export.** `web-push` 4 only has named exports, but its type package still describes
  version 3, so TypeScript was happy and the server would have crashed on the first wicket. A test caught it. Fix: named
  imports.
- **The reconnect check failed because of the check itself.** After a reconnect the script kept the old socket, so the new
  one was never dropped and its balls were counted twice. Fix in `scripts/live-check.ts`; the server was right.
- **One WebSocket message could crash the server for everyone.** Sending the text `null` is valid JSON, and reading `.type`
  of it threw inside an event handler. A caller that hung up during the handshake could do the same, because that socket
  had no error listener. Found in a review of the finished code. Fix: both handled; a test sends odd messages and cuts 20
  handshakes short.
- **The match could freeze if the database's answer to one ball got lost.** The ball was stored but the simulator thought
  it was not, so it tried to store the same ball again and hit the unique key every 3 s. Fix: after any error it reads the
  last stored ball again. Covered by a test that loses the answer to a `COMMIT`.
- **Smaller ones from the same review.** A real player's name at the start of a sentence passed the AI check. An over the
  chase never reached counted as a wrong prediction. A body over 10 KB got 500 instead of 413. Opening an API address in
  the browser replaced the saved offline page. Sign-up had no limit. All fixed.

## 26 Dec 2026

- **Ask refused questions the data can answer.** "Which bowler has the best figures?", "Who has hit the most sixes?", "How many
  wides?" and "How many dot balls?" all got a refusal on the live link. No rule matched, so they went to the model, which may
  not count or give opinions. Fix: these are now answered straight from the stored balls. A tie names every player level.
- **The match paused for 80 seconds at 09:53.** The server log shows the database connection dropping. The app reconnected by
  itself and went on from the next ball, with no seq skipped or used twice. No change needed: this is the retry fixed on 24 Dec
  doing its job.
