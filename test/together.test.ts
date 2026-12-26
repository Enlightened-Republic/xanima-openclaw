// Plans that wake everyone in them, and hangouts that stay open, through the plugin: real brains, a mock host.
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import * as core from "xanima-core";
import plugin from "../src/index.js";
import { isSelfWakeSessionKey } from "../src/system-noise.js";
import { makeMockApi } from "./mock-api.js";

const MIN = 60_000, H = 60 * MIN;
let stops: Array<() => Promise<unknown>> = [];
beforeEach(() => { vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"], now: Date.UTC(2026, 10, 2, 12) }); });
afterEach(async () => { for (const s of stops) await s(); stops = []; vi.useRealTimers(); });

type Turn = { name: string; key: string; message: string; at: number };
const calm = { social: 0, fun: 0, inspiration: 0, autonomy: 0, competence: 0, relatedness: 0 };
async function host(names: string[], say: (t: Turn, n: number) => string | Promise<string>, selfWake: object = { unlimited: ["*"] }) {
  const id = Object.fromEntries(names.map((n) => [n, `lab${n.toLowerCase()}-${randomUUID().slice(0, 6)}`])) as Record<string, string>, agents = Object.values(id), t0 = Date.now();
  const pc = { agents, consolidationCronEnabled: false, innerLife: { needRates: calm, selfWake: { enabled: true, ...selfWake } } };
  const m = makeMockApi(pc, { configFile: { agents: { entries: Object.fromEntries(names.map((n) => [id[n]!, { name: n }])) }, plugins: { entries: { xanima: { enabled: true, config: pc } } } } });
  const turns: Turn[] = [], results = new Map<string, Promise<string>>(); const keys = new Map<string, string>(); let running = 0, most = 0;
  (m.api.runtime as Record<string, unknown>)["subagent"] = {
    async run(p: { sessionKey: string; message: string; idempotencyKey: string }) {
      const t = { name: names.find((n) => id[n] === p.sessionKey.split(":")[1])!, key: p.sessionKey, message: p.message, at: Date.now() - t0 };
      turns.push(t); if (/together/.test(t.key)) most = Math.max(most, ++running);
      keys.set(p.idempotencyKey, p.sessionKey);
      results.set(p.idempotencyKey, Promise.resolve(say(t, turns.filter((x) => x.name === t.name).length)));
      return { runId: p.idempotencyKey };
    },
    async waitForRun({ runId }: { runId: string }) { const text = await results.get(runId)!; if (/together/.test(keys.get(runId)!)) running--; return { status: "ok", terminalReply: { text } }; },
  };
  plugin.register(m.api as never);
  await m.fire("gateway_start", {}, {}); stops.push(() => m.fire("gateway_stop", {}, {}));
  const settle = async (n = 30) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
  const pulse = async (mins = 1) => { for (let i = 0; i < mins; i++) { vi.advanceTimersByTime(MIN); await settle(); } };
  await pulse();
  return { id, cfg: pc as never, turns, pulse, settle, m, most: () => most };
}

test("one asks, the other says yes, both wake at the time, and they go on without waiting for a pulse until one leaves", async () => {
  let plan = "";
  const h = await host(["Moss", "Fern"], (t, n) => {
    if (/asks you along/.test(t.message)) return "Yes, I'd love to!";
    if (t.name === "Fern" && n === 6) { core.leaveTogether(h.id.Fern!, h.cfg, plan); return "Home time. Bye!"; }
    return `${t.name} says ${n}`;
  });
  plan = core.invite(h.id.Moss!, h.cfg, { who: ["fern"], what: "Movies", at: Date.now() + 30 * MIN }).id!;
  await h.pulse(3);
  expect(h.turns.map((t) => t.name)).toEqual(["Fern"]);
  expect(h.turns[0]!.key).toBe(`agent:${h.id.Fern}:xanima-self`);
  await h.pulse(25); expect(h.turns).toHaveLength(1);
  await h.pulse(4);
  const at = h.turns.slice(1);
  expect(at.map((t) => t.name).slice(0, 4)).toEqual(["Moss", "Fern", "Moss", "Fern"]);
  expect(new Set(at.map((t) => t.at)).size).toBeLessThanOrEqual(2); // all of it within a pulse or two, not one line a minute
  expect(at).toHaveLength(12 - 1); // ends after the goodbye is answered
  expect(at.at(-1)!.message).toMatch(/Home time\. Bye!.*Fern left/s);
  expect(new Set(at.map((t) => t.key)).size).toBe(2); expect(at[0]!.key).toMatch(/:xanima-together:[0-9a-f]{8}$/);
  expect(h.most()).toBe(1); // never both at once
  const n = h.turns.length; await h.pulse(120); expect(h.turns).toHaveLength(n);
});

test("three of them take turns, and nobody is left out", async () => {
  const h = await host(["Moss", "Fern", "Rowan"], (t, n) => (/asks you along/.test(t.message) ? "Sure!" : n > 5 ? "I'll let it pass." : `${t.name} ${n}`));
  core.invite(h.id.Moss!, h.cfg, { who: ["Fern", "Rowan"], what: "A picnic" });
  await h.pulse(8);
  const out = h.turns.filter((t) => /together/.test(t.key));
  for (const n of ["Moss", "Fern", "Rowan"]) expect(out.filter((t) => t.name === n).length).toBeGreaterThanOrEqual(4);
  expect(h.most()).toBe(1);
  expect(out.find((t) => t.name === "Moss" && /Rowan \d/.test(t.message))).toBeTruthy();
});

test("no such person, and someone who can't be asked: the one who asked hears it", async () => {
  const h = await host(["Moss"], () => "Oh.");
  core.invite(h.id.Moss!, h.cfg, { who: ["Ghost"], what: "Movies" });
  await h.pulse(3);
  expect(h.turns).toHaveLength(1); expect(h.turns[0]!.message).toMatch(/Ghost can't be reached/);
});

test("/selfwake stop ends the talking at once, and start lets them pick it up", async () => {
  let stopAt = 6;
  const h = await host(["Moss", "Fern"], (t) => { if (h.turns.length === stopAt) for (const a of Object.values(h.id)) core.pauseWakes(a, "stop"); return /asks you/.test(t.message) ? "Yes!" : `line ${h.turns.length}`; });
  core.invite(h.id.Moss!, h.cfg, { who: ["Fern"], what: "Movies" });
  await h.pulse(10); expect(h.turns).toHaveLength(6);
  stopAt = 12; for (const a of Object.values(h.id)) core.resumeWakes(a);
  await h.pulse(3); expect(h.turns).toHaveLength(12); expect(h.turns[6]!.message).toContain("line 6");
});

test("what is said there is their own life: kept as reflection, never as the owner speaking", async () => {
  const h = await host(["Moss"], () => "x"), key = `agent:${h.id.Moss}:xanima-together:abcd1234`;
  expect(isSelfWakeSessionKey(key)).toBe(true); expect(isSelfWakeSessionKey(`agent:x:xanima-together:`)).toBe(false); expect(isSelfWakeSessionKey(`agent:x:telegram:group:xanima-together`)).toBe(false);
});
