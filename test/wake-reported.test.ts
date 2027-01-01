// The end of a wake is told to the brain until it has heard it: otherwise it takes them to be in that turn for half an hour.
import { expect, test } from "vitest";
import { tellUntilHeard } from "../src/self-wake.js";

const clock = () => { let t = 0; const waits: number[] = []; return { waits, now: () => t, wait: async (ms: number) => { waits.push(ms); t += ms; } }; };
const go = () => false;

test("heard at once: told once, no waiting", async () => {
  const c = clock(); let n = 0;
  expect(await tellUntilHeard(async () => { n++; return { outcome: "acted" }; }, go, c.wait, c.now)).toEqual({ outcome: "acted" });
  expect([n, c.waits]).toEqual([1, []]);
});

test("nobody answers, then a connection breaks, then it is heard", async () => {
  const c = clock(); let n = 0;
  const r = await tellUntilHeard(async () => { n++; if (n === 1) return null; if (n === 2) throw new Error("Connection closed"); return { outcome: "acted" }; }, go, c.wait, c.now);
  expect(r).toEqual({ outcome: "acted" });
  expect(c.waits).toEqual([2000, 5000]);
});

test("'that wake is already finished' is an answer too", async () => {
  const c = clock(); let n = 0;
  await tellUntilHeard(async () => (++n === 1 ? null : { ok: false }), go, c.wait, c.now);
  expect(n).toBe(2);
});

test("it ends when the host stops, and after half an hour", async () => {
  const c = clock(); let n = 0;
  expect(await tellUntilHeard(async () => { n++; return null; }, () => n >= 2, c.wait, c.now)).toBeNull();
  expect(n).toBe(2);
  const d = clock();
  await expect(tellUntilHeard(async () => { throw new Error("gone"); }, go, d.wait, d.now)).rejects.toThrow("gone");
  expect(d.now()).toBeLessThanOrEqual(31 * 60_000);
  expect(d.waits.length).toBeLessThan(70);
});
