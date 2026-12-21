import { createServer } from "node:http";
import { config } from "./config.js";
import { createApp } from "./app.js";
import { migrate, pool } from "./db.js";
import { seedDemoUsers } from "./auth.js";

await migrate();
await seedDemoUsers();

const server = createServer(createApp());
server.listen(config.port, () => {
  console.log(`Krikbuzz Live listening on :${config.port}`);
});

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    server.close(() => void pool.end().then(() => process.exit(0)));
  });
}
