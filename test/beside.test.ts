/** A job, a check-in or a chat somewhere else doesn't make them deaf to who stands beside them. */
import { createServer } from "node:http";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SelfWaker, selfWakeSessionKey } from "../src/self-wake.js";
import { World } from "../src/world.js";

const MIN = 60_000, ME = "labmoss", JOB = `agent:${ME}:cron:patrol:run:1`, OWN = selfWakeSessionKey(ME);
let w: World, me: any, heard: object[], asked: string[], ran: string[], claims: number, kind: string, close: () => void, at: number, open: Array<() => void>;
const settle = () => new Promise((ok) => setImmediate(() => setTimeout(ok, 30)));
const knock = (id = "k1") => { heard = [{ id, from: "Fern", says: "knock knock", toYou: true }]; };
/** The ears, every four seconds of a clock of our own. */
const pass = async (ms: number) => { for (const end = at + ms; at < end; at += 4000) { await me.listen(ME); if (ran.length || at + 4000 >= end) await settle(); } };
beforeEach(async () => {
  at = Date.now(); vi.spyOn(Date, "now").mockImplementation(() => at);
  heard = []; asked = []; ran = []; claims = 0; kind = "contact"; open = [];
  const srv = createServer((q, r) => { let b = ""; q.on("data", (d) => { b += d; }).on("end", () => { asked.push(JSON.parse(b).op); r.end(JSON.stringify({ ok: true, did: "waved", place: "the pond", heard })); }); });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok)); close = () => { srv.closeAllConnections(); srv.close(); };
  w = new World({ live: () => ({ url: `http://127.0.0.1:${(srv.address() as { port: number }).port}` }), moves: { list: () => [], keep: () => null, used: () => true }, intent: { get: () => null, keep: () => true }, habits: { get: () => null, practise: () => true, tool: () => true }, later: vi.fn(), log: { warn: vi.fn(), info: vi.fn() } } as never);
  const store = { finish: async () => ({ outcome: "acted" }), claim: async () => { claims++; return heard.length || kind === "idle" ? { wake: { id: `w${claims}`, kind, reason: "spoken to by Fern", prompt: "Fern knocks", urge: 1, line: 1 } } : null; } };
  const rt = { run: async (o: { sessionKey: string }) => { ran.push(o.sessionKey); heard = []; me.turnStarted(ME, o.sessionKey); return { runId: "r" }; }, waitForRun: () => new Promise((ok) => open.push(() => ok({ status: "ok", terminalReply: { text: "" } }))) };
  me = new SelfWaker({ agents: () => [ME], isOn: () => true, store, log: { warn: vi.fn(), info: vi.fn() }, world: w, runtime: () => rt, pulseMs: MIN } as never);
  me.isBusy(ME); // makes what all registrations share
  const g = (globalThis as any)[Object.getOwnPropertySymbols(globalThis).find((s) => (globalThis as any)[s]?.inTurn instanceof Map)!]; g.owner = me; g.inTurn.clear();
});
afterEach(async () => { for (const f of open) f(); await settle(); await w.close(); vi.restoreAllMocks(); close(); });

it("a knock in the middle of a job of ten minutes is answered within one round of the ears, and once", async () => {
  me.turnStarted(ME, JOB);
  await pass(4 * MIN); expect(ran).toEqual([]);
  knock(); await pass(8000); expect(ran).toEqual([OWN]);
  open.pop()!(); await settle(); await me.noteTurn(ME, { sessionKey: OWN }, true);
  await pass(5 * MIN); await me.noteTurn(ME, { sessionKey: JOB, trigger: "cron" }, true); await settle(); expect(ran).toEqual([OWN]);
});
it("the same in a check-in and in a chat somewhere else", async () => {
  for (const s of [`agent:${ME}:main:heartbeat`, `agent:${ME}:telegram:direct:1`]) {
    ran = []; me.turnStarted(ME, s); knock(s); await pass(8000); expect(ran).toEqual([OWN]);
    open.pop()!(); await settle(); await me.noteTurn(ME, { sessionKey: OWN }, true); await me.noteTurn(ME, { sessionKey: s }, true); await settle();
  }
});
it("a turn that does something in the world has the say there, and who was called is asked the moment it ends, after a check-in too", async () => {
  me.turnStarted(ME, JOB); await w.act(ME, { what: "wave" }, "a1", JOB);
  await me.listen(ME); knock(); await pass(8000); await me.nudge([ME]); expect(ran).toEqual([]);
  await me.noteTurn(ME, { sessionKey: JOB, trigger: "heartbeat" }, true); await settle(); expect(ran).toEqual([OWN]);
});
it("no second waking beside one of their own", async () => {
  me.turnStarted(ME, OWN); knock(); await pass(8000); await me.pulse(); await settle(); expect(ran).toEqual([]);
});
it("by themselves, or for a text, they don't wake while a job runs, but the pulse asks for whoever was spoken to", async () => {
  kind = "idle"; me.turnStarted(ME, JOB); await me.pulse(); me.called.add(ME); await me.pulse(); await me.nudge([ME]); await settle(); expect(claims).toBe(0);
  kind = "contact"; me.turnStarted(ME, OWN); knock(); me.near.add(ME); await me.pulse(); await settle(); expect(ran).toEqual([]);
  await me.noteTurn(ME, { sessionKey: OWN }, true); await settle(); if (!ran.length) await me.pulse(); await settle(); expect(ran).toEqual([OWN]); expect(me.near.size).toBe(0);
});
