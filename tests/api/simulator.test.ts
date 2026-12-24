import { afterAll, describe, expect, it, vi } from "vitest";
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
});
