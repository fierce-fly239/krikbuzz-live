import { afterAll, describe, expect, it, vi } from "vitest";
import type { PoolClient } from "pg";
import { pool } from "../../src/server/db";
import { simulator } from "../../src/server/simulator";
import { dbUp } from "./helpers";

// Uses the real demo match in the local database. Skipped while a local server is bowling it.
const free = dbUp && (await pool.query("SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND objid = 4242026")).rowCount === 0;

describe.skipIf(!free)("simulator recovery", () => {
  afterAll(async () => {
    await simulator.stop();
    await pool.end();
  });

  it("bowls again after the database drops it and the first retry fails too", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await simulator.ensureMatch();
    simulator.start();
    await vi.waitFor(() => expect(simulator.running).toBe(true), 5000);
    const [before] = await simulator.bowl(1);

    await pool.query("SELECT pg_terminate_backend(pid) FROM pg_locks WHERE locktype = 'advisory' AND objid = 4242026");
    vi.spyOn(pool, "connect").mockRejectedValueOnce(new Error("database is restarting") as never);
    await vi.waitFor(() => expect(simulator.running).toBe(false), 2000);
    await vi.waitFor(() => expect(simulator.running).toBe(true), { timeout: 12_000, interval: 200 });
    const [after] = await simulator.bowl(1);
    expect(after.seq).toBeGreaterThan(before.seq);
  }, 25_000);

  it("goes on when a ball was stored but the database's answer got lost", async () => {
    const realConnect = pool.connect.bind(pool) as () => Promise<PoolClient>;
    vi.spyOn(pool, "connect").mockImplementationOnce((async () => {
      const client = await realConnect();
      const query = client.query.bind(client) as (...args: unknown[]) => Promise<unknown>;
      client.query = (async (...args: unknown[]) => {
        const result = await query(...args);
        if (args[0] !== "COMMIT") return result;
        client.query = query as never;
        throw new Error("answer lost");
      }) as never;
      return client;
    }) as never);
    await expect(simulator.bowl(1)).rejects.toThrow("answer lost");
    const { rows } = await pool.query("SELECT last_seq FROM matches WHERE id = 'demo'");
    const [next] = await simulator.bowl(1);
    expect(next.seq).toBe(Number(rows[0].last_seq) + 1);
  });
});
