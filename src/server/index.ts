import { createServer } from "node:http";
import { config } from "./config.js";
import { createApp } from "./app.js";
import { migrate, pool } from "./db.js";
import { seedDemoUsers } from "./auth.js";
import { attachHub, publish } from "./hub.js";
import { simulator } from "./simulator.js";

await migrate();
await seedDemoUsers();
await simulator.ensureMatch();

const server = createServer(createApp());
const closeHub = attachHub(server);
simulator.on("ball", (ball) => publish(ball.matchId, ball));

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
