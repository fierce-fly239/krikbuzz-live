import { createServer } from "node:http";
import { config } from "./config.js";
import { commentate } from "./ai/commentary.js";
import { latestSummary } from "./ai/summary.js";
import { createApp } from "./app.js";
import { findMatch } from "./balls.js";
import { migrate, pool } from "./db.js";
import { seedDemoUsers } from "./auth.js";
import { attachHub, publish } from "./hub.js";
import { sendWicketAlerts } from "./alerts.js";
import { leaderboard } from "./predictions.js";
import { DEMO_MATCH_ID, simulator } from "./simulator.js";
import type { LeaderboardMessage } from "../shared/messages.js";

await migrate();
await seedDemoUsers();
await simulator.ensureMatch();

const server = createServer(createApp());
const closeHub = attachHub(server);
simulator.on("ball", (ball) => {
  publish(ball.matchId, ball); // first the score, then the words
  if (ball.wicketKind) sendWicketAlerts(ball).catch((err) => console.error("[alerts]", err));
  commentate(ball)
    .then((line) => publish(ball.matchId, line))
    .catch((err) => console.error("[commentary]", err));
});
simulator.on("innings", () => {
  findMatch(DEMO_MATCH_ID)
    .then((match) => latestSummary(match, true))
    .then((summary) => summary && publish(DEMO_MATCH_ID, summary))
    .catch((err) => console.error("[summary]", err));
});
simulator.on("over", (over) => {
  leaderboard(DEMO_MATCH_ID)
    .then((rows) => {
      const message: LeaderboardMessage = { type: "leaderboard", matchId: DEMO_MATCH_ID, over, leaderboard: rows };
      publish(DEMO_MATCH_ID, message);
    })
    .catch((err) => console.error("[leaderboard]", err));
});

server.listen(config.port, () => {
  console.log(`Krikbuzz Live listening on :${config.port}`);
  simulator.start();
});

let shuttingDown = false;
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    if (shuttingDown) return;
    shuttingDown = true;
    closeHub();
    void simulator.stop().finally(() => {
      server.close(() => void pool.end().then(() => process.exit(0)));
      // Don't let a stuck socket keep a deploy waiting.
      setTimeout(() => process.exit(0), 5000).unref();
    });
  });
}
