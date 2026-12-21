# Krikbuzz Live

A live cricket match centre with AI: live scoreboard, ball-by-ball feed, over predictions with a
leaderboard, fan chat and "Ask the match".

Work in progress (India AI Open, Round 2). Setup, feature status and the AI usage log are filled
in as the build goes.

## Run locally

```bash
cp .env.example .env   # then fill in the values
npm install
npm run build && npm start   # http://localhost:3000
```

For development, run `npm run dev:server` and `npm run dev:client` (Vite proxies `/api` and `/ws`).
