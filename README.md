# Krikbuzz Live

A live cricket match centre for the phone: live score, ball by ball, AI commentary, over predictions with a leaderboard,
fan chat, and "Ask the match".

**Live:** https://krikbuzz-live-woiv.onrender.com

A demo match (`demo`) is always on: one ball every 3 seconds, day and night. Watching and asking need no login;
predicting and chatting do.

| Test login | Email | Password |
|---|---|---|
| Fan | `fan@krikbuzz.demo` | `fan-demo-123` |
| Admin | `admin@krikbuzz.demo` | `admin-demo-123` |

Or sign up with any email address (no mail is sent).

How it works and why: [ARCHITECTURE.md](ARCHITECTURE.md). Every bug and its fix: [BUILD_LOG.md](BUILD_LOG.md).

## Feature status

| Requirement | Status | Where |
|---|---|---|
| **M1** Sign up, log in, fan and admin roles checked on the server | Done | `src/server/auth.ts`, `routes/auth.ts` |
| **M2** Every ball stored with a seq; runs, wickets, overs (legal balls only), run rate | Done | `src/server/balls.ts`, `src/shared/cricket.ts` |
| **M3** WebSocket to every fan within 1 s; replay from the last `seq` | Done | `src/server/hub.ts`, `client/src/useMatchFeed.ts` |
| **M4** Predict the next over; locked at its first ball; one per fan; 10 / 3 points; live leaderboard | Done | `src/server/predictions.ts`, `src/shared/predictions.ts` |
| **M5** Live chat, 5 messages per 10 s (429), moderation (422) | Done | `src/server/chat.ts`, `wordlist.ts` |
| **M6a** One line of AI commentary per ball, after the ball has gone out | Done, see note | `src/server/ai/commentary.ts` |
| **M6b** Ask the match: answers from stored data, refuses the rest | Done | `src/server/ai/ask.ts`, `grounding.ts` |
| **M7** Phone first; loading, empty and error states; keyboard and screen reader | Done | `client/src` |
| **G1** Two hub instances with Redis pub/sub | Not built, [design here](ARCHITECTURE.md#what-breaks-first-at-100000-fans) | |
| **G2** AI innings summary with 3 highlights | Done | `src/server/ai/summary.ts` |
| **Bonus** Push notifications for wickets | Done | `src/server/alerts.ts`, `client/public/sw.js` |
| **Bonus** Installable app, scorecard works offline | Done | `client/public/sw.js`, `client/src/offline.ts` |
| **Bonus** Ask by voice, answer read out | Done, in browsers with speech recognition (Chrome, Edge, Safari) | `client/src/voice.ts` |

**Note on commentary.** The free AI plan allows 15 calls a minute and a ball falls 20 times a minute. A line that has been
written and checked is kept, so each replay of the demo match has more AI lines. A ball without one yet shows a plain line
built from the same data ("Om Thakur to Arjun Rao, SIX!").

On an iPhone, wicket alerts need the app on the Home Screen first (Share, then Add to Home Screen).

## Run it locally

Needs Node 22 or newer and Docker (or any Postgres).

```bash
docker run -d --name krikbuzz-pg -p 5432:5432 -e POSTGRES_USER=krikbuzz -e POSTGRES_PASSWORD=krikbuzz -e POSTGRES_DB=krikbuzz postgres:17
cp .env.example .env
npm install
npm run build && npm start   # http://localhost:3000
```

The example values work as they are. The AI keys are optional: without them commentary is plain, Ask answers the common
questions from its rules, and chat uses the word list only.

For development, run `npm run dev:server` and `npm run dev:client` in two terminals.

| Variable | What it is |
|---|---|
| `DATABASE_URL`, `DATABASE_CA` | Postgres address, and its CA certificate if it needs TLS |
| `JWT_SECRET` | Long random string that signs logins |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `FAN_EMAIL`, `FAN_PASSWORD` | The two test accounts, created on first start |
| `GEMINI_API_KEY`, `GROQ_API_KEY` | AI, main and backup (optional) |
| `PORT`, `NODE_ENV` | Set by the host in production |

## Tests

```bash
npm test                # unit and API tests; the API ones need the local Postgres
npm run test:contract   # the contest's contract against a running server
npm run live-check      # 50 fans + reconnects against the live link, about a minute
```

`test:contract` uses http://localhost:3000; set `CONTRACT_URL` to test another address.

Live link, 25 Dec 2026 ([full output](docs/live-check.txt)): 20 balls to 50 fans, 1,000 of 1,000 delivered, the last fan
410 ms after the ball was stored at worst. 46 dropped connections, every missed ball replayed once and in order.
Contract: 10 of 10.

## API

| Request | Who | Answer |
|---|---|---|
| `GET /api/health` | anyone | `{ "status": "ok" }` |
| `POST /api/auth/signup` `{email,password,name}` | anyone | `{ token, user }` |
| `POST /api/auth/login` `{email,password}` | anyone | `{ token, user }` |
| `GET /api/matches` | anyone | `{ matches }` |
| `GET /api/matches/:id` | anyone | match, scorecard and balls of the current replay |
| `GET /api/matches/:id/balls?since=<seq>` | anyone | `{ balls }`, every ball after `seq` |
| `WS /ws?matchId=<id>&since=<seq>` | anyone | missed balls in order, then live ones |
| `POST /api/matches/:id/predictions` `{innings,over,bucket}` | logged in | 201, or 409 if locked or already made |
| `GET /api/matches/:id/leaderboard` | anyone | `{ leaderboard }` |
| `POST /api/matches/:id/chat` `{text}` | logged in | 201, 422 for abuse, 429 if too fast |
| `POST /api/matches/:id/ask` `{question}` | anyone | `{ answer }` |
| `GET /api/matches/:id/summary` | anyone | latest innings summary |
| `POST /api/matches/:id/simulate` `{balls?}` | admin | bowls the next balls now |

Send the token as `Authorization: Bearer <token>`. Wrong input is 400, no login 401, wrong role 403.

## AI inside the app

| Used for | What it gets | What checks it | If it fails |
|---|---|---|---|
| Commentary | One ball's data | Every number and player must be in the data; invented shots and outcomes are refused | Plain line |
| Ask the match | A fact sheet of this match and the question | Same check, per player; otherwise it refuses | "Can't work that out right now" |
| Innings summary | The innings' figures | Same check, and exactly 3 highlights | Summary built from the figures |
| Chat moderation | The message text only, never who wrote it | The word list runs first and always | Word list alone |

Models: Gemini Flash-Lite, with Groq (gpt-oss) as backup. On Gemini's free plan Google may use what is sent to improve its
products. Voice questions are turned into text by the browser's own speech service.

## AI usage log

I directed this project and used Claude Code as my coding tool, as the rules allow.

**My part:** I picked the track and level, signed off the stack and hosting, set the rules for the build (free services
only, no secrets in the repo, nothing called done until it is checked), set up the accounts and keys, and decided what
shipped.

**Where AI helped:** writing code, tests and docs, and finding bugs.

**How it was checked:** 139 unit and API tests, 10 contract tests, a 50-fan test on the live link, and a separate code
review. Every bug is in [BUILD_LOG.md](BUILD_LOG.md).

**Where AI is not trusted:** scores, points and the scorecard never come from a model. Anything a model writes about the
match is checked by code before a fan sees it.
