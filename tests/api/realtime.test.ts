import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp, startApi } from "./helpers";

describe.skipIf(!dbUp)("realtime hub", () => {
  let api: Awaited<ReturnType<typeof startApi>>;
  beforeAll(async () => void (api = await startApi()));
  afterAll(() => api?.stop());

  const seqs = (messages: { seq: number }[]) => messages.map((m) => m.seq);

  it("replays every missed ball in order, then live ones", async () => {
    for (let i = 0; i < 5; i++) await api.bowl(1);
    const s = await api.socket("&since=2");
    await s.waitFor("synced");
    const { message } = await api.bowl(4);
    api.publish(message);
    expect(seqs(await s.waitFor("ball", 4))).toEqual([3, 4, 5, 6]);
  });

  it("fills the gap when balls were bowled by another instance", async () => {
    const s = await api.socket("&since=6");
    await s.waitFor("synced");
    await api.bowl(1); // stored, but this instance never announced them
    await api.bowl(2);
    api.publish((await api.bowl(0)).message);
    expect(seqs(await s.waitFor("ball", 3))).toEqual([7, 8, 9]);
    api.publish((await api.bowl(0)).message);
    expect(seqs(await s.waitFor("ball", 4))).toEqual([7, 8, 9, 10]);
  });
});
