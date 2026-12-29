/** Staying with what they do: `brain_do` answers when it is over or somebody turns to them, and what ends after their turn wakes them. */
import { createServer } from "node:http";
import * as core from "xanima-core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SelfWaker, selfWakeSessionKey } from "../src/self-wake.js";
import { World } from "../src/world.js";

let w: World, me: SelfWaker, did: string[], act: { id: string; what: string; until: number } | null, heard: object[], long: number, present: boolean, it0: core.Intent | null, close: () => void, wrong: string;
const mine = selfWakeSessionKey("labmoss"), chat = "agent:labmoss:main";
beforeEach(async () => {
  did = []; act = null; heard = []; long = 1200; present = true; it0 = null; wrong = "";
  const srv = createServer((q, r) => { let b = ""; q.on("data", (d) => { b += d; }).on("end", () => {
    const j = JSON.parse(b), left = act ? act.until - Date.now() : 0;
    if (j.op === "do") { did.push(j.what); if (/^say/.test(j.what)) { r.end(JSON.stringify({ ok: true, did: j.what })); return; } act = { id: j.id, what: j.what, until: Date.now() + (/^go/.test(j.what) ? long : 0) }; r.end(JSON.stringify({ ok: true, did: j.what, ...(/^go/.test(j.what) ? { readyIn: long } : {}) })); return; }
    r.end(JSON.stringify(j.op === "where" ? { place: act && left <= 0 && /^go/.test(act.what) ? "the pond" : "the road", moving: left > 0, ...(left > 0 ? { readyIn: left } : act ? { finished: { id: act.id, what: act.what, ...(wrong ? { ok: false, what: wrong } : {}) } } : {}), senses: {}, heard } : { ok: true, sees: ["a bench"], can: ["sit on the bench"] }));
  }); });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok)); close = () => { srv.closeAllConnections(); srv.close(); };
  w = new World({ live: () => ({ url: `http://127.0.0.1:${(srv.address() as { port: number }).port}`, present }) as never, moves: { list: () => [], keep: () => null, used: () => true }, intent: { get: () => core.readIntent(it0), keep: (_a: string, x: core.Intent | null) => { it0 = x && structuredClone(x); return true; } }, habits: { get: () => null, practise: () => true, tool: () => true }, later: vi.fn(), log: { warn: vi.fn() } } as never);
  me = new SelfWaker({ agents: () => ["labmoss"], isOn: () => true, store: { hear: async (_a: string, x: any) => `${x.heard[0].from} says to you: "${x.heard[0].says}"` }, log: { warn: vi.fn(), info: vi.fn() }, world: w, runtime: () => undefined, pulseMs: 60_000 } as never);
});
afterEach(async () => { await w.close(); close(); });
const go = async (what: string | undefined, session = mine) => { const t = Date.now(), r = await me.doTool("labmoss", session, String(Math.random()), what ? { do: what } : {}); return { ...r, ms: Date.now() - t }; };

it("answers when it is over, with where they are, and the rest of a plan is done by then", async () => {
  const r = await go("go to the pond, then sit on the bench");
  expect(did).toEqual(["go to the pond", "sit on the bench"]); expect(r.ms).toBeGreaterThan(1100); expect(r.text).toMatch(/^go to the pond\./i); expect(r.text).toContain("sit on the bench"); expect(r.text).not.toMatch(/still going on|follows by itself/);
  expect(it0).toBeNull(); // they know, so nothing wakes them for it
  expect((await go("go to the pond")).text).toContain("Where you are: the pond.");
});
it("what went wrong on the way is told right there", async () => {
  wrong = "the gate is locked"; const r = await go("go to the pond, then sit on the bench"); expect(did).toHaveLength(1); expect(r.text).toContain("the gate is locked"); expect(it0).toBeNull();
});
it("somebody who turns to them is answered at once, and what they do goes on", async () => {
  long = 60_000; setTimeout(() => { heard = [{ id: "h1", from: "Ann", says: "wait up!", toYou: true }]; }, 600);
  const r = await go("go to the pond"); expect(r.ms).toBeLessThan(2500); expect(r.text).toContain('Ann says to you: "wait up!"'); expect(r.text).toMatch(/^You're at it/); expect(act!.until).toBeGreaterThan(Date.now());
});
it("waiting for somebody is a thing to do", async () => {
  setTimeout(() => { heard = [{ id: "h2", from: "Ann", says: "ready?", toYou: true }]; }, 600);
  const r = await go("wait here for a bit"); expect(did).toEqual([]); expect(r.text).toContain("ready?");
});
it("a chat is answered at once, and what it began wakes them when it is over", async () => {
  long = 2100; const r = await go("go to the pond", chat); expect(r.ms).toBeLessThan(500); expect(it0).toMatchObject({ tell: true }); await w.turnOver("labmoss", chat, true);
  await new Promise((ok) => setTimeout(ok, 2300)); await w.goOn("labmoss"); expect(it0).toMatchObject({ tell: true, end: { ok: true } });
  await w.told("labmoss"); it0 = null; await go("sit on the bench", chat); expect(it0).not.toHaveProperty("tell"); // that took no time
});
it("words on the way leave the way as it is", async () => {
  long = 2100; await go("go to the pond, then sit on the bench", chat); await go('say to Ann: "nearly there"', chat);
  expect(did).toHaveLength(2); expect(it0).toMatchObject({ acts: ["go to the pond", "sit on the bench"], at: 0, tell: true });
});
it("not for ever in one turn, and not without the setting", async () => {
  for (let i = 0; i < 24; i++) await go("sit on the bench");
  expect((await go("go to the pond")).ms).toBeLessThan(500);
  present = false; me = new SelfWaker({ ...(me as any).o } as never); it0 = null; act = null; expect((await go("go to the pond")).ms).toBeLessThan(500); expect(it0).not.toHaveProperty("tell");
}, 40_000);
