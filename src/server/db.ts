import pg from "pg";
import { config, readSchema } from "./config.js";

// Strip sslmode from the URL so the explicit ssl option below decides verification.
const url = new URL(config.databaseUrl);
url.searchParams.delete("sslmode");

export const pool = new pg.Pool({
  connectionString: url.toString(),
  ssl: config.databaseCa ? { ca: config.databaseCa, rejectUnauthorized: true } : undefined,
  max: 10,
  // Notices a dead connection (and so a lost simulator lock) instead of hanging on it.
  keepAlive: true,
  // Fail and retry rather than wait forever on a database that has gone away.
  connectionTimeoutMillis: 10_000,
  query_timeout: 15_000,
});
// Without a listener, an idle connection dropped by a database restart would crash the whole server.
pool.on("error", (err) => console.error("[db] idle connection lost:", err.message));

export async function migrate(): Promise<void> {
  // One statement batch = one transaction. The lock stops two instances from creating the same table at once.
  await pool.query(`SELECT pg_advisory_xact_lock(4242027);\n${readSchema()}`);
}
