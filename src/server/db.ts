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
});

export async function migrate(): Promise<void> {
  await pool.query(readSchema());
}
