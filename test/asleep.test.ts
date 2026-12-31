/** Really asleep in a world: what of the host's is left out, what still gets through, and that going on sleeping ends no sleep. */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as core from "xanima-core";
import plugin from "../src/index.js";
import { facing } from "../src/residents/town.js";
import { World, sleepsOn } from "../src/world.js";
import { makeMockApi } from "./mock-api.js";

let senses: object, did: string[], up: boolean, finished: object | undefined, url: string, close: () => void;
beforeEach(async () => {
  senses = { sleep: { hours: 0, asleep: true, minutesLeft: 300 } }; did = []; up = true; finished = undefined;
  const srv = createServer((q, r) => { let b = ""; q.on("data", (d) => { b += d; }).on("end", () => {
    const j = JSON.parse(b);
    if (!up) { r.statusCode = 500; r.end(); return; }
    if (j.op === "do") did.push(j.what);
    r.end(JSON.stringify(j.op === "where" ? { place: "home", senses, ...(finished ? { finished } : {}) } : { ok: true, did: j.what }));
  }); });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`; close = () => { srv.closeAllConnections(); srv.close(); };
});
afterEach(() => { vi.useRealTimers(); close(); });

const awake = { sleep: { hours: 3 } }, CHECK = "Follow the heartbeat monitor scratch context when provided.";
async function host() {
  const pc = { agents: ["labmoss", "labfern"], consolidationCronEnabled: false, innerLife: { selfWake: { enabled: true, agents: ["labmoss"], world: { url, quietJobs: ["Town eyes patrol", "j-7"] } } } };
  const m = makeMockApi(pc, { configFile: { agents: { entries: { labmoss: {}, labfern: {} } }, plugins: { entries: { xanima: { enabled: true, config: pc } } } } });
  plugin.register(m.api as never);
  return (trigger: string, cleanedBody: string, more: object = {}) => m.fire("before_agent_reply", { cleanedBody }, { agentId: "labmoss", sessionKey: "agent:labmoss:main", trigger, ...more }).then((r) => JSON.stringify(r ?? null).includes('"handled":true'));
}
it("a check-in is left out while they sleep, and only then", async () => {
  const left = await host();
  expect(await left("heartbeat", CHECK)).toBe(true);
  expect(await left("heartbeat", CHECK, { agentId: "labfern", sessionKey: "agent:labfern:main" })).toBe(false); // not one of those who live there
  senses = awake; expect(await left("heartbeat", CHECK)).toBe(false);
  senses = {}; expect(await left("heartbeat", CHECK)).toBe(false);
});
it("somebody who writes, what came of something, and a reminder get through", async () => {
  const left = await host();
  for (const t of ["user", "manual"]) expect(await left(t, "are you up?")).toBe(false);
  for (const p of ["An async command completion event was triggered. Handle it.", "An async command you ran earlier has completed.", "A scheduled reminder has been triggered. The reminder is:\nfeed the cat", "A scheduled cron event was triggered, but no event content was found."]) expect(await left("heartbeat", p)).toBe(false);
});
it("a job runs as always, but for those the owner named", async () => {
  const left = await host();
  expect(await left("cron", "[cron:j-1 Morning news] Read the news.", { jobId: "j-1" })).toBe(false);
  expect(await left("cron", "[cron:j-2 Town eyes patrol] Look around.", { jobId: "j-2" })).toBe(true);
  expect(await left("cron", "[cron:j-7 Something] Look around.", { jobId: "j-7" })).toBe(true);
  expect(await left("cron", "[cron:j-1 Morning news] After the Town eyes patrol, read.", { jobId: "j-1" })).toBe(false);
  senses = awake; expect(await left("cron", "[cron:j-2 Town eyes patrol] Look around.", { jobId: "j-2" })).toBe(false);
});

let plan: core.Intent | null;
const world = () => new World({ live: () => ({ url }), moves: { list: () => [], keep: () => null, used: () => true }, intent: { get: () => core.readIntent(plan), keep: (_a, x) => { plan = x; } }, habits: { get: () => null, practise: () => {}, tool: () => {} }, later: vi.fn(), log: { warn: vi.fn() } });
it("without an answer from the world they sleep on until it would have been over", async () => {
  const w = world(); expect(await w.sleepsNow("labmoss")).toBe(true);
  up = false; vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 4 * 3600_000 }); expect(await w.sleepsNow("labmoss")).toBe(true);
  vi.setSystemTime(Date.now() + 2 * 3600_000); expect(await w.sleepsNow("labmoss")).toBe(false);
  await w.close();
});
it("going on sleeping is no new act, and getting up is", async () => {
  plan = null; const w = world();
  for (const what of ["stay curled up asleep", "keep sleeping", "go back to sleep", "sleep on until morning", "stay in bed until I wake up", "just stay asleep, then tell me"]) expect(await w.act("labmoss", { what }, what)).toMatchObject({ ok: true });
  expect(did).toEqual([]);
  await w.act("labmoss", { what: "get up" }, "a1"); senses = awake; await w.act("labmoss", { what: "go back to sleep" }, "a2"); // awake it is one
  expect(did).toEqual(["get up", "go back to sleep"]);
  await w.close();
});
it("knows the words for it", () => {
  for (const s of ["stay awake in bed", "get up", "go to bed", "go to sleep on the sofa", "keep the bed warm for Wren", "stay by the pond", "stop sleeping", "sleep at Wren's"]) expect(sleepsOn(s), s).toBe(false);
});
it("the next step of a plan keeps until they are up", async () => {
  plan = { id: "p", acts: ["sit down", "make tea"], at: 0 } as core.Intent; finished = { id: "p", what: "sit down", ok: true };
  const w = world(); await w.goOn("labmoss"); expect(did).toEqual([]);
  senses = awake; await w.goOn("labmoss"); expect(did).toEqual(["make tea"]);
  await w.close();
});
it("a text on a silent phone comes in unheard, an alarm doesn't, and what the town says of sleep and phone reaches the brain", () => {
  const at = { place: "home", texts: [{ id: "t1", from: "Ann", says: "you up?" }], alerts: [{ id: "a1", kind: "alarm", says: "7 am" }] };
  const says = (phone: object) => (core.readWhereabouts(facing({ ...at, senses: { sleep: { hours: 0, asleep: true }, phone } } as never).where)!);
  expect(says({ silent: true, unread: 1 }).heard!.map((h) => h.says)).toEqual(["(alarm) 7 am"]);
  expect(says({ silent: true, unread: 1 }).senses).toMatchObject({ sleep: { asleep: true }, phone: { silent: true, unread: 1 } });
  expect(says({ unread: 1 }).heard).toHaveLength(2);
});
