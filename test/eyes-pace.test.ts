/** While nothing before them changes a picture every few seconds is enough, and the first change makes it one each second again. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Eyes } from "../src/eyes.js";

let shown: { grey: number; who?: string[]; moving?: boolean; strangers?: number }, asked: number[], calm: number | undefined, e: Eyes, id: string;
beforeEach(() => {
  vi.useFakeTimers({ now: 1e9 }); shown = { grey: 90, who: ["Ann"] }; asked = []; calm = undefined; id = `pace-${Math.random()}`;
  const world = { has: () => true, act: async () => ({ ok: false }), see: async () => { asked.push(Date.now()); return { id: "p", jpeg: "x", moving: false, blocked: false, ...shown, grey: Buffer.from(Array.from({ length: 768 }, (_, i) => (i < 384 ? shown.grey : 200))).toString("base64") }; } };
  e = new Eyes({ live: () => ({ glance: { url: "http://127.0.0.1:1", model: "m" }, ...(calm === undefined ? {} : { calmSeconds: calm }) }), agents: () => [id], isOn: () => true, world, store: { see: async () => ({ look: false, view: null }), inFront: () => ({ text: "" }) }, log: { warn() {}, info() {} }, nudge() {} } as never);
  e.open();
});
afterEach(() => { e.close(); vi.useRealTimers(); });
const during = async (s: number) => { const n = asked.length; await vi.advanceTimersByTimeAsync(s * 1000); return asked.length - n; };

it("one each second at first, then one in three", async () => {
  expect(await during(10)).toBe(10); await during(3); expect(await during(60)).toBe(20);
});
it("whoever comes along is in the next picture, and then it is quick again", async () => {
  await during(30); shown.who = ["Ann", "Bo"]; await during(3); expect(await during(9)).toBe(9);
  await during(30); shown.strangers = 1; await during(3); expect(await during(9)).toBe(9);
  await during(30); shown.grey = 10; await during(3); expect(await during(9)).toBe(9);
});
it("on their way it stays quick", async () => { shown.moving = true; expect(await during(60)).toBe(60); });
it("a turn doesn't wait for it", async () => { await during(31); const n = asked.length; vi.setSystemTime(Date.now() + 2000); void e.before(id); await vi.advanceTimersByTimeAsync(1); expect(asked.length).toBe(n + 1); });
it("can be switched off", async () => { calm = 0; expect(await during(60)).toBe(60); });
