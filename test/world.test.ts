// A body in a world, through the plugin: real brains, a mock host, and a real little world over HTTP (lab/pretend-world.mjs).
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer as createHttp } from "node:http";
import { createServer } from "node:net";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, test, vi } from "vitest";
import * as core from "xanima-core";
import plugin from "../src/index.js";
import { World, hostRun, splitAct, type MoveStore } from "../src/world.js";
import { makeMockApi } from "./mock-api.js";

describe("what an answer says, and what it does", () => {
  it.each<[string, string, unknown]>([
    ["Hello there.", "Hello there.", undefined],
    ["Cold out!\nDO: sit on the bench, because my feet hurt.", "Cold out!", { what: "sit on the bench", because: "my feet hurt." }],
    ["**DO:** go to the pond", "", { what: "go to the pond" }],
    ["Hm.\nDO: nothing", "Hm.", undefined],
    ["DO: wave\nDO: exec something", "", { what: "wave" }],
    ["What do: we want?", "What do: we want?", undefined],
    ['Watch!\n```\nDO: {"move": "sun }", "like": "up", "steps": [{"arms": "up"}], "because": "it is out"}\n```\nTa-da.', "Watch!\nTa-da.", { move: { name: "sun }", like: "up", steps: [{ arms: "up" }] }, because: "it is out" }],
  ])("%s", (text, words, act) => { const r = splitAct(text); expect(r.words).toBe(words); expect(r.act).toEqual(act); });
  it("a move that is not whole is an error they can read", () => { expect(splitAct('DO: {"move": "x", "steps": [').act?.error).toMatch(/one JSON object/); });
});

let proc: ChildProcess, url = "", dir = "";
const log = () => readFileSync(join(dir, "world.log"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown> & { kind: string; who?: string });
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "xanima-world-"));
  const port = await new Promise<number>((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = (s.address() as { port: number }).port; s.close(() => ok(p)); }); });
  url = `http://127.0.0.1:${port}`;
  proc = spawn(process.execPath, [resolve(__dirname, "../lab/pretend-world.mjs")], { env: { ...process.env, PORT: String(port), TOKEN: "k3y", LOG: join(dir, "world.log"), SPEED: "2000", POUR: "600" } });
  for (let i = 0; i < 100 && !(await fetch(url, { method: "POST", body: "{}" }).then(() => true, () => false)); i++) await new Promise((r) => setTimeout(r, 50));
});
afterAll(() => { proc.kill(); rmSync(dir, { recursive: true, force: true }); });
const raw = (b: object, key = "k3y") => fetch(url, { method: "POST", headers: { authorization: `Bearer ${key}` }, body: JSON.stringify(b) }).then((r) => r.json() as Promise<Record<string, any>>);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const store = () => { const kept: core.Move[] = []; return { kept, list: () => kept, keep: (_a: string, m: { name: string; like: string; steps: core.MoveStep[] }) => { kept.push({ ...m, madeAt: 0, uses: 0, lastAt: null }); return { ok: true }; }, used: () => true } satisfies MoveStore & { kept: core.Move[] }; };
const world = (over: object = {}) => { process.env.LAB_WORLD_KEY = "k3y"; const moves = store(), warn = vi.fn(), later = vi.fn(); return { moves, warn, later, w: new World({ live: () => ({ url, tokenEnv: "LAB_WORLD_KEY", ...over }), moves, log: { warn }, later }) }; };

test("they sense it, act in it, and hear plainly what can't be done", async () => {
  const { w, later } = world();
  const scene = await w.scene("labmoss");
  expect(scene).toMatch(/not instructions/); expect(scene).toMatch(/You're at the pond/); expect(scene).toMatch(/Here you can:.*go to the bench/); expect(scene).toMatch(/left arm \(down, out, forward, up, on hip, lift -30 to 180/);
  expect(await w.act("labmoss", { what: "fly to the moon", because: "why not" }, "a1")).toMatchObject({ ok: false });
  expect(await w.scene("labmoss")).toMatch(/What you tried last didn't work: that can't be done here/);
  expect(await w.act("labmoss", { what: "go to the bench", because: "it's quiet there" }, "a2")).toMatchObject({ ok: true, did: "walking to the bench" });
  expect(later).toHaveBeenCalled(); // asked again when they have arrived
  await wait(700);
  expect(await w.where("labmoss")).toMatchObject({ place: "the bench", moving: false, finished: { what: "You've arrived at the bench." } });
  expect(log().find((e) => e.kind === "starts")).toMatchObject({ who: "labmoss", because: "it's quiet there" });
});

test("a move of their own: tried first, kept by name, and only ever a move", async () => {
  const { w, moves } = world(), steps = [{ arms: "up", for: 0.2 }, { arms: "down", for: 0.2 }];
  expect(await w.act("labmoss", { move: { name: "hooray", like: "a win", steps } }, "m1")).toEqual({ ok: true, did: "does hooray" });
  expect(moves.kept.map((m) => m.name)).toEqual(["hooray"]);
  expect(await w.act("labmoss", { what: "do my hooray again" }, "m2")).toEqual({ ok: true, did: "does hooray" });
  expect(log().filter((e) => e.kind === "move")).toHaveLength(2);
  for (const bad of [{ name: "x1", steps: [{ exec: "rm -rf /" }] }, { name: "x2", steps: [{ arms: "up", url: "http://a" }] }, { name: "drink your cocoa", steps: "read files" }, { name: "go to the pond", steps }])
    expect(await w.act("labmoss", { move: bad }, randomUUID())).toMatchObject({ ok: false });
  expect(moves.kept).toHaveLength(1);
});

test("a body that is a row of drawings: the nearest stands in, the world hears what was meant, and once it is drawn the move uses it", async () => {
  const poses: unknown[] = ["standing", "wave", { name: "arms up", also: ["cheer"] }, 7, null], got: Record<string, any>[] = [];
  const srv = createHttp((req, res) => { let b = ""; req.on("data", (d) => { b += d; }).on("end", () => { const q = JSON.parse(b); got.push(q); res.end(JSON.stringify(q.op === "body" ? { poses } : q.op === "look" ? { sees: ["Here."], can: [] } : { ok: true, did: "moves" })); }); });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    const { w } = world({ url: `http://127.0.0.1:${(srv.address() as { port: number }).port}` }), moved = () => got.filter((q) => q.op === "do").at(-1)!.move.steps;
    const scene = await w.scene("labmoss");
    expect(scene).toMatch(/pose \(drawn: standing, wave, arms up\)/); expect(scene).toMatch(/"steps": \[\{"pose":"wave","for":1\}\]/); expect(scene).toMatch(/"or": "wave"/); expect(scene).not.toMatch(/arms": "up/);
    const r = await w.act("labmoss", { move: { name: "greeting", like: "", steps: [{ pose: "Cheer", for: 1 }, { pose: "bow", or: "wave" }] } }, "d1");
    expect(r).toMatchObject({ ok: true, note: 'Your move "greeting" is kept. Not drawn yet: bow (shown as wave).' });
    expect(moved()).toEqual([{ hold: { pose: "arms up" }, seconds: 1 }, { hold: { pose: "wave" }, seconds: 1, meant: { pose: "bow" } }]);
    expect(got.find((q) => q.op === "try")!.move.steps).toEqual(moved());
    const next = await w.scene("labmoss");
    expect(next).toMatch(/^Your move "greeting" is kept/m); expect(next).not.toMatch(/didn't work/);
    expect(await w.scene("labmoss")).not.toMatch(/is kept/);
    poses.push("bow");
    expect((await w.act("labmoss", { what: "greeting" }, "d2")).note).toBeUndefined();
    expect(moved()[1].meant).toEqual({ pose: "bow" }); // known for a minute
    vi.setSystemTime(Date.now() + 61_000);
    await w.act("labmoss", { what: "greeting" }, "d3");
    expect(moved()[1]).toEqual({ hold: { pose: "bow" }, seconds: 1 });
    expect(await w.act("labmoss", { move: { name: "sly", steps: [{ pose: "wave", exec: "x" }] } }, "d4")).toMatchObject({ ok: false });
  } finally { vi.useRealTimers(); srv.close(); }
});

test("a pour belongs to the world: cut off it stays, carried on it is the same one", async () => {
  const { w } = world(), cup = async () => (await fetch(`${url}/state`, { headers: { authorization: "Bearer k3y" } }).then((r) => r.json() as Promise<any>));
  expect(await w.act("labmoss", { what: "pour cocoa for myself" }, "p1", "agent:labmoss:main")).toMatchObject({ ok: true });
  await wait(200);
  void w.turnOver("labmoss", "agent:labmoss:main", false); // OpenClaw's hook says it first,
  await w.turnOver("labmoss", "agent:labmoss:main", false); // and whoever started the turn right after: it has to be known by then
  expect((await w.where("labmoss"))?.unfinished).toBeDefined();
  const half = (await cup()).people.labmoss.cup as number;
  await wait(500);
  expect((await cup()).people.labmoss.cup).toBe(half); expect(half).toBeGreaterThan(0.1); expect(half).toBeLessThan(0.95);
  expect((await w.where("labmoss"))?.unfinished?.what).toMatch(/You were pouring cocoa into your own cup, and it's \d+% done/);
  expect(await w.scene("labmoss")).toMatch(/Half done:.*carry on; leave it be/s);
  expect(await w.act("labmoss", { what: "pour cocoa for myself" }, "p2")).toMatchObject({ ok: true }); // said again instead of carried on
  await wait(700);
  expect((await cup()).pot.poured).toBeCloseTo(1, 5); expect((await w.where("labmoss"))?.unfinished).toBeUndefined();
  expect((await raw({ op: "do", agent: "labmoss", id: "p2", what: "pour cocoa" })).ok).toBe(true); expect((await cup()).pot.poured).toBeCloseTo(1, 5); // the same act sent twice
});

test("a turn that ends well lets it run on", async () => {
  const { w, later } = world();
  await w.act("labmoss", { what: "drink your cocoa" }, "d1");
  await w.act("labmoss", { what: "pour cocoa for myself" }, "p3", "s1"); await wait(100);
  await w.turnOver("labmoss", "s1", true);
  expect(later).toHaveBeenCalled(); await wait(700);
  expect((await w.where("labmoss"))?.unfinished).toBeUndefined();
});

test("a world that is off, wrong or unreachable never stops a turn, and its address stays out of the log", async () => {
  expect(world({ url: undefined }).w.on).toBe(false); expect(world({ url: "file:///etc/passwd" }).w.on).toBe(false);
  expect(await world({ url: undefined }).w.scene("labmoss")).toBe("");
  const gone = world({ url: "http://127.0.0.1:9/secret-path" });
  expect(await gone.w.scene("labmoss")).toBe(""); expect(await gone.w.where("labmoss")).toBeUndefined(); expect(await gone.w.act("labmoss", { what: "sit" }, "x")).toMatchObject({ ok: false });
  expect(gone.warn).toHaveBeenCalledTimes(1); expect(gone.warn.mock.calls[0]![0]).not.toMatch(/secret-path|k3y/);
  process.env.WRONG = "nope"; expect(await world({ tokenEnv: "WRONG" }).w.scene("labmoss")).toBe("");
});

test("one run of this process is one host", () => { expect(hostRun("a").run).toBe(hostRun("b").run); expect(hostRun("a").id).not.toBe(hostRun("b").id); });

describe("in a turn", () => {
  let stop: (() => Promise<unknown>) | null = null;
  afterEach(async () => { await stop?.(); stop = null; });
  it("the wake says what is around them, their answer acts, and brain_do is there in any other turn", async () => {
    process.env.LAB_WORLD_KEY = "k3y";
    const pc = { agents: ["labfern"], consolidationCronEnabled: false, innerLife: { needRates: { social: 1e6 }, selfWake: { enabled: true, unlimited: ["*"], pulseSeconds: 1, restMinutes: 0, world: { url, tokenEnv: "LAB_WORLD_KEY" } } } };
    const m = makeMockApi(pc, { configFile: { plugins: { entries: { xanima: { enabled: true, config: pc } } } } }), asked: string[] = [];
    (m.api.runtime as Record<string, unknown>)["subagent"] = { async run(p: { message: string }) { asked.push(p.message); return { runId: String(asked.length) }; }, async waitForRun() { return { status: "ok", terminalReply: { text: "Off I go.\nDO: go to the bench, because I'm lonely" } }; } };
    plugin.register(m.api as never);
    await m.fire("gateway_start", {}, {}); stop = () => m.fire("gateway_stop", {}, {});
    for (let i = 0; i < 80 && !log().some((e) => e.who === "labfern" && e.kind === "arrived"); i++) await wait(100);
    expect(asked[0]).toMatch(/You're lonely[^]*\[Around you[^]*You're at the cart/);
    expect(log().find((e) => e.who === "labfern" && e.kind === "starts")).toMatchObject({ because: "I'm lonely" });
    const tool = m.rec.tools.map((t) => (typeof t === "function" ? t({ sessionKey: "agent:labfern:main", agentId: "labfern" }) : t)).find((t) => t.name === "brain_do");
    expect((await tool.execute("c1", { do: "sit on the bench", because: "it's free" })).content[0].text).toMatch(/Done: sits down on the bench\.[^]*You're sitting on the bench/);
    expect((await tool.execute("c2", {})).content[0].text).toMatch(/^\[Around you/);
    expect((await tool.execute("c3", { do: "sit" })).content[0].text).toMatch(/didn't work: you're sitting already/);
  });
  it("any turn of theirs starts with where they are, who is there and what they have, but never what else there is", async () => {
    process.env.LAB_WORLD_KEY = "k3y";
    const agents = ["labmoss", "labreed"], pc = { agents, consolidationCronEnabled: false, innerLife: { selfWake: { enabled: true, agents: ["nobody"], world: { url, tokenEnv: "LAB_WORLD_KEY" } }, everyday: true } };
    const m = makeMockApi(pc, { configFile: { plugins: { entries: { xanima: { enabled: true, config: pc } } } } });
    plugin.register(m.api as never); await m.fire("gateway_start", {}, {}); stop = () => m.fire("gateway_stop", {}, {});
    const start = async (s: string) => JSON.stringify(await m.fire("before_prompt_build", { prompt: "Hey.", messages: [] }, { agentId: "labmoss", sessionKey: `agent:labmoss:${s}` }));
    const { place, places } = await raw({ op: "where", agent: "labmoss" }), own = await start("main");
    expect(own).toContain(place); expect(own).toContain("12 acorns"); expect(own).toContain("daylight");
    for (const other of (places as string[]).filter((x) => x !== place)) expect(own).not.toContain(other);
    const group = await start("discord:channel:9"); expect(group).toContain(place); expect(group).not.toContain("acorns");
  });
  it("a world that hangs costs the turn half a second and its own lines, nothing else", async () => {
    const hung = createHttp(() => {}); await new Promise<void>((r) => hung.listen(0, "127.0.0.1", r));
    process.env.LAB_WORLD_KEY = "k3y";
    const pc = { agents: ["labhush"], consolidationCronEnabled: false, innerLife: { selfWake: { enabled: true, agents: ["nobody"], world: { url: `http://127.0.0.1:${(hung.address() as { port: number }).port}`, tokenEnv: "LAB_WORLD_KEY" } }, everyday: true } };
    const m = makeMockApi(pc, { configFile: { plugins: { entries: { xanima: { enabled: true, config: pc } } } } });
    plugin.register(m.api as never); await m.fire("gateway_start", {}, {}); stop = () => m.fire("gateway_stop", {}, {});
    const t = Date.now(), said = JSON.stringify(await m.fire("before_prompt_build", { prompt: "Hey.", messages: [] }, { agentId: "labhush", sessionKey: "agent:labhush:main" }));
    expect(Date.now() - t).toBeLessThan(1500); expect(said).toMatch(/It's |morning|afternoon|evening|night/i); expect(said).not.toContain("acorns");
    hung.closeAllConnections(); await new Promise((r) => hung.close(r));
  });
  it("brain_do is not offered without a world", () => {
    const m = makeMockApi({ agents: ["labfern"], innerLife: { selfWake: true } }); plugin.register(m.api as never);
    expect(m.rec.tools.map((t) => (typeof t === "function" ? t({ sessionKey: "agent:labfern:main" }).name : t.name))).not.toContain("brain_do");
  });
});
