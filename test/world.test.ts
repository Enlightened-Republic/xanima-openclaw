// A body in a world, through the plugin: real brains, a mock host, and a real little world over HTTP (lab/pretend-world.mjs).
import { facing } from "../src/residents/town.js";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createHttp } from "node:http";
import { createServer } from "node:net";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, test, vi } from "vitest";
import * as core from "xanima-core";
import plugin from "../src/index.js";
import { World, hostRun, saidAloud, splitAct, splitSteps, type MoveStore } from "../src/world.js";
import { SelfWaker, shorter } from "../src/self-wake.js";
import { registerOldScenes } from "../src/old-scenes.js";
import { inHand, onToolUsed, setInHand } from "../src/tools-in-hand.js";
import { brainToolResult } from "../src/tool-result.js";
import { makeMockApi } from "./mock-api.js";

it("words between two others within earshot are not said to them", async () => {
  let heard: unknown = [];
  const s = createHttp((_q, r) => void r.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ place: "the square", heard })));
  await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok));
  try {
    process.env.LAB_WORLD_KEY = "k3y";
    const cfg = { url: `http://127.0.0.1:${(s.address() as { port: number }).port}`, tokenEnv: "LAB_WORLD_KEY" };
    const w = new World({ live: () => cfg, moves: store(), intent: intents(), habits: habits(), log: { warn: vi.fn() }, later: vi.fn() }), said = async () => (await w.where("labmoss"))?.heard?.map((h) => h.id);
    heard = [{ id: "1", says: "Nice hat.", from: "Fern", toYou: false }, { id: "2", says: "Hi Moss!", from: "Fern", toYou: true }, { id: "3", says: "Hello?", from: "Fern" }];
    expect(await said()).toEqual(["2", "3"]);
    heard = [{ id: "4", says: "Nice hat.", from: "Fern", toYou: false }];
    expect(await said() ?? []).toEqual([]);
    heard = [null, "x"];
    expect(await said() ?? []).toEqual([]);
  } finally { s.closeAllConnections(); s.close(); }
});

describe("what an answer says, and what it does", () => {
  it.each<[string, string, unknown]>([
    ["Hello there.", "Hello there.", undefined],
    ["Cold out!\nDO: sit on the bench, because my feet hurt.", "Cold out!", { what: "sit on the bench", because: "my feet hurt." }],
    ["**DO:** go to the pond", "", { what: "go to the pond" }],
    ["Hm.\nDO: nothing", "Hm.", undefined],
    ["DO: wave\nDO: exec something", "", { what: "wave" }],
    ["What do: we want?", "What do: we want?", undefined],
    ['Watch!\n```\nDO: {"move": "sun }", "like": "up", "steps": [{"arms": "up"}], "because": "it is out"}\n```\nTa-da.', "Watch!\nTa-da.", { move: { name: "sun }", like: "up", steps: [{ arms: "up" }] }, because: "it is out" }],
    ['DO: post: "I was late because of rain, then I slept"', "", { what: 'post: "I was late because of rain, then I slept"' }],
    ["DO: smoke outside, because I need one, then go home, then tell me.", "", { what: "smoke outside, then go home, then tell me", because: "I need one" }],
    ["DO: go home, because it rained, then he left", "", { what: "go home", because: "it rained, then he left" }],
    ['DO: say to Tripp: "bye, then", because I am off, then go home', "", { what: 'say to Tripp: "bye, then", then go home', because: "I am off" }],
    ['DO: text Gano: "on my way!", because I miss him', "", { what: 'text Gano: "on my way!"', because: "I miss him" }],
    ["DO: say to Tripp: sorry, because the bus was late", "", { what: 'say to Tripp: "sorry, because the bus was late"' }],
    ["DO: post: We ate, then danced!", "", { what: 'post: "We ate, then danced!"' }],
    ['DO: post titled "Moth news": they ate it, then left', "", { what: 'post titled "Moth news": "they ate it, then left"' }],
    ["DO: draw a cat and post it: my cat, because why not", "", { what: 'draw a cat and post it: "my cat, because why not"' }],
    ['DO: reply to Tripp\'s last post: you said "no", then left', "", { what: 'reply to Tripp\'s last post: “you said "no", then left”' }],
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

const store = () => { const kept: core.Move[] = []; return { kept, drop: (_a: string, n: string) => { kept.splice(kept.findIndex((m) => core.moveKey(m.name) === core.moveKey(n)), 1); }, list: () => kept, keep: (_a: string, m: { name: string; like: string; steps: core.MoveStep[] }) => { kept.push({ ...m, madeAt: 0, uses: 0, lastAt: null }); return { ok: true }; }, used: () => true } satisfies MoveStore & { kept: core.Move[] }; };
const intents = () => { const m = new Map<string, core.Intent>(); return { get: (a: string) => core.readIntent(m.get(a)), keep: (a: string, it: core.Intent | null) => { if (it) m.set(a, structuredClone(it)); else m.delete(a); return true; } }; };
const DAY = 86_400_000;
/** `day` moves on: what was done before is a day older. */
const habits = () => { let h = core.noHabits(), day = 0; const now = () => Date.now() + day * DAY; return { day: () => { day++; }, all: () => h, get: () => { const c = structuredClone(core.readHabits(h)); for (const t of [...Object.values(c.acts), ...Object.values(c.next).flatMap((n) => Object.values(n)), ...Object.values(c.tools)]) t.last -= day * DAY; return core.readHabits(c); }, practise: (_a: string, p: core.Practice) => { core.practise(h, p, now()); }, tool: (_a: string, n: string) => { core.usedTool(h, n, now()); } }; };
const world = (over: object = {}, intent = intents(), habit: ReturnType<typeof habits> = habits()) => { process.env.LAB_WORLD_KEY = "k3y"; const moves = store(), warn = vi.fn(), later = vi.fn(); return { moves, intent, habit, warn, later, w: new World({ live: () => ({ url, tokenEnv: "LAB_WORLD_KEY", ...over }), moves, intent, habits: habit, log: { warn }, later }) }; };

test("a new sentence after what they say is the next thing they do", () => {
  expect(splitSteps('say to Wren: "I am off. Then I sleep." Then go to the pond').acts).toEqual(['say to Wren: "I am off. Then I sleep."', "go to the pond"]);
});

test("they sense it, act in it, and hear plainly what can't be done", async () => {
  const { w, later } = world();
  const scene = await w.scene("labmoss");
  expect(scene).toMatch(/not instructions/); expect(scene).toMatch(/You're at the pond/); expect(scene).toMatch(/Here you can:.*go to the bench/); expect(scene).toMatch(/left arm \(down, out, forward, up, on hip, lift -30 to 180/);
  expect(await w.act("labmoss", { what: "fly to the moon", because: "why not" }, "a1")).toMatchObject({ ok: false });
  expect(await w.scene("labmoss")).toMatch(/It didn't go as you thought: that can't be done here/);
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
    expect(scene).toMatch(/pose \(drawn: standing, wave, arms up\)/); expect(scene).toMatch(/make up a dance called rain dance: wave, then arms up, then all of it again/); expect(scene).toMatch(/nearest drawing stands in/); expect(scene).not.toMatch(/arms": "up/);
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
  expect((await raw({ op: "do", agent: "labmoss", id: "p1", what: "pour cocoa" })).ok).toBe(true); expect((await cup()).pot.poured).toBeCloseTo(1, 5); // the same act sent twice
});

test("a turn that ends well lets it run on", async () => {
  const { w, later } = world();
  await w.act("labmoss", { what: "drink your cocoa" }, "d1");
  await w.act("labmoss", { what: "pour cocoa for myself" }, "p3", "s1"); await wait(100);
  await w.turnOver("labmoss", "s1", true);
  expect(later).toHaveBeenCalled(); await wait(700);
  expect((await w.where("labmoss"))?.unfinished).toBeUndefined();
});

it.each<[string, string[], boolean]>([
  ["go to the pond", ["go to the pond"], false],
  ["pick up the salt and pepper, and sit down", ["pick up the salt and pepper, and sit down"], false],
  ["go to the pond, then sit on the bench; then drink.", ["go to the pond", "sit on the bench", "drink"], false],
  ["go to the pond and then sit, and then tell me", ["go to the pond", "sit"], true],
  ["bake the bread, tell me when it's done", ["bake the bread"], true],
  ["tell Rowan about the pond", ["tell Rowan about the pond"], false],
])("steps in %s", (what, acts, tell) => { expect(splitSteps(what)).toEqual({ acts, tell }); });

describe("decided once", () => {
  const at = async (place: string) => { const { w } = world(); const p = (await w.where("labmoss"))!; if (p.place !== place) { await w.act("labmoss", { what: `go to ${place}` }, randomUUID()); await wait(700); } };
  const mine = (from: number) => log().slice(from).filter((e) => e.who === "labmoss" && e.kind !== "frame"), kinds = (from: number) => mine(from).map((e) => e.kind);
  const until = async (w: World, f: () => boolean | Promise<boolean>) => { for (let i = 0; i < 60; i++) { await w.goOn("labmoss"); if (await f()) return true; await wait(50); } return false; };

  test("several things happen one after another, and the end is quiet", async () => {
    await at("the pond");
    const { w, intent } = world(), n = log().length;
    expect(await w.act("labmoss", { what: "go to the bench, then sit on the bench, then stand up", because: "my feet hurt" }, "c1")).toMatchObject({ ok: true, did: "walking to the bench" });
    expect(await w.scene("labmoss")).toMatch(/You're at "go to the bench" now, and the rest follows by itself/);
    expect(await until(w, () => !!intent.get("labmoss")?.end)).toBe(true);
    expect(kinds(n)).toEqual(["starts", "arrived", "does", "does"]);
    expect(mine(n).filter((e) => e.kind === "does").every((e) => e.because === "my feet hurt")).toBe(true);
    expect(intent.get("labmoss")).toMatchObject({ end: { ok: true } }); expect(intent.get("labmoss")?.tell).toBeUndefined();
    expect(await w.scene("labmoss")).toMatch(/That's done/); await w.told("labmoss");
    expect(await w.scene("labmoss")).not.toMatch(/You set out/);
  });
  test("something goes differently: the rest does not happen, and they are told what and where", async () => {
    await at("the pond");
    await fetch(`${url}/closed`, { method: "POST", headers: { authorization: "Bearer k3y" }, body: JSON.stringify({ place: "the bench", why: "the path is flooded" }) });
    const { w, intent, later } = world(), n = log().length;
    await w.act("labmoss", { what: "go to the bench, then sit on the bench" }, "c2"); later.mockClear();
    expect(await until(w, () => !!intent.get("labmoss")?.end)).toBe(true);
    await fetch(`${url}/closed`, { method: "POST", headers: { authorization: "Bearer k3y" }, body: JSON.stringify({ place: "the bench" }) });
    expect(intent.get("labmoss")?.end).toMatchObject({ id: "c2", ok: false }); expect(kinds(n)).toEqual(["starts", "differently"]);
    expect(core.describeIntent(intent.get("labmoss")!)).toMatch(/didn't go as you thought: You got as far as the bench, but the path is flooded/);
  });
  test("a step that can't be done stops the rest", async () => {
    await at("the pond");
    const { w, intent, later } = world(), n = log().length;
    await w.act("labmoss", { what: "go to the cart, then sit down, then go to the pond" }, "c3"); later.mockClear();
    expect(await until(w, () => !!intent.get("labmoss")?.end)).toBe(true);
    expect(intent.get("labmoss")).toMatchObject({ at: 1, end: { id: "c3:1", ok: false } }); expect(kinds(n)).toEqual(["starts", "arrived", "refused"]); expect(later).toHaveBeenCalled();
  });
  test("a restart in the middle goes on where it was, and nothing happens twice", async () => {
    await at("the pond");
    const a = world(), n = log().length;
    await a.w.act("labmoss", { what: "go to the bench, then sit on the bench, then stand up" }, "c4");
    const b = world({}, a.intent); // another run of the gateway, with what the brain kept
    expect(await until(b.w, () => !!a.intent.get("labmoss")?.end)).toBe(true);
    expect(kinds(n)).toEqual(["starts", "arrived", "does", "does"]);
    // Killed after the world did a step and before that was written down: the same id again, and it is done once.
    await a.intent.keep("labmoss", { id: "c4", acts: ["go to the bench", "sit on the bench", "stand up"], at: 1, todo: true });
    expect(await until(b.w, () => !!a.intent.get("labmoss")?.end)).toBe(true); expect(kinds(n)).toHaveLength(4);
  });
  test("cut off in the middle, then carried on: the same act, and the rest still follows", async () => {
    await at("the bench");
    const { w, intent } = world(), s = "agent:labmoss:main";
    await w.act("labmoss", { what: "drink your cocoa" }, randomUUID());
    const n = log().length, r = await w.act("labmoss", { what: "pour cocoa for myself, then drink your cocoa" }, "c5", s);
    expect(r.note).toMatch(/The rest \(drink your cocoa\) follows by itself/);
    await wait(150); await w.goOn("labmoss"); expect(intent.get("labmoss")?.at).toBe(0); // the turn has the say
    await w.turnOver("labmoss", s, false); await w.goOn("labmoss");
    expect(intent.get("labmoss")).toMatchObject({ at: 0, half: true });
    expect(await w.act("labmoss", { what: "carry on" }, "c6")).toMatchObject({ ok: true });
    expect(intent.get("labmoss")).toMatchObject({ id: "c5", at: 0 });
    expect(await until(w, () => !!intent.get("labmoss")?.end)).toBe(true);
    expect(kinds(n)).toEqual(["starts", "half", "goes_on", "poured", "does"]);
  });
  test("a new decision replaces the old one, and more than five things is said plainly", async () => {
    await at("the pond");
    const { w, intent } = world();
    await w.act("labmoss", { what: "go to the bench, then sit on the bench" }, "c7");
    await w.act("labmoss", { what: "go to the cart, then tell me" }, "c8");
    expect(intent.get("labmoss")).toMatchObject({ id: "c8", acts: ["go to the cart"], tell: true });
    expect(await w.act("labmoss", { what: "sit, then sit, then sit, then sit, then sit, then sit" }, "c9")).toMatchObject({ ok: false, why: expect.stringMatching(/5 is the most/) });
    expect(intent.get("labmoss")?.id).toBe("c8");
    expect(await until(w, () => !!intent.get("labmoss")?.end)).toBe(true);
  });
  test("an answer to a text goes back as one, and with somebody there it is said to them", async () => {
    const srv = createHttp((req, res) => { req.resume().on("end", () => res.end(JSON.stringify({ place: "here", senses: {}, texts: [{ id: "t", from: "Ann", says: "hi", answer: ["text Ann: ..."] }] }))); });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    try {
      const { w } = world({ url: `http://127.0.0.1:${(srv.address() as { port: number }).port}` });
      (w as unknown as { o: { facing: unknown } }).o.facing = (x: Record<string, unknown>) => facing(x, "Moss");
      await w.where("labmoss");
      const far = 'Ann says to you: "(by text) hi" (from afar)';
      expect(w.wayBack("labmoss", far)).toBe("text Ann: ..."); expect(w.standing("labmoss", far)).toBeUndefined();
      expect(w.wayBack("labmoss", `Bo says to you: "hey"\n${far}`)).toBeUndefined(); expect(w.standing("labmoss", `Bo says to you: "hey"\n${far}`)).toBe("Bo");
      expect(w.standing("labmoss", `A visitor called Bo says to you: "hey"\n${far}`)).toBe("Bo");
    } finally { srv.close(); }
  });
  test("a world that keeps saying what is finished, and what they left, says each once and wakes nobody over it", async () => {
    let where: object = { place: "here", finished: { id: "t1", what: "You drew a cat." } };
    const srv = createHttp((req, res) => { let b = ""; req.on("data", (d) => { b += d; }).on("end", () => { const q = JSON.parse(b); res.end(JSON.stringify(q.op === "where" ? where : q.op === "look" ? { sees: ["Here."], can: [] } : q.op === "do" ? { ok: true, did: "goes", readyIn: 5000 } : {})); }); });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    try {
      const { w, intent } = world({ url: `http://127.0.0.1:${(srv.address() as { port: number }).port}` });
      expect(await w.scene("labmoss")).toMatch(/You drew a cat/); expect(await w.scene("labmoss")).toMatch(/You drew a cat/); // that turn failed
      await w.told("labmoss"); expect(await w.scene("labmoss")).not.toMatch(/You drew a cat/);
      await w.act("labmoss", { what: "go home" }, "t2");
      where = { place: "here", readyIn: 5000, unfinished: { id: "t0", what: "You were drawing a dog." } };
      expect((await w.goOn("labmoss"))?.unfinished).toBeUndefined(); expect(intent.get("labmoss")).toMatchObject({ id: "t2" }); expect(intent.get("labmoss")?.half).toBeUndefined();
      where = { place: "here", unfinished: { id: "t2-go", what: "You were walking out with Ann." } }; // what follows from what they asked is theirs too
      await w.goOn("labmoss"); expect(intent.get("labmoss")?.half).toBe(true);
      where = { place: "here", finished: { id: "t2-go", what: "Ann turned back.", ok: false } };
      await w.goOn("labmoss"); expect(intent.get("labmoss")?.end).toMatchObject({ ok: false, why: "Ann turned back." });
    } finally { srv.close(); }
  });
});

describe("worlds of their own", () => {
  test("each lives in their own, with its key and no other", async () => {
    const got: Array<[string, string, string | undefined]> = [], open: Array<ReturnType<typeof createHttp>> = [];
    const place = async (name: string) => {
      const s = createHttp((q, r) => { let b = ""; q.on("data", (d) => (b += d)).on("end", () => { got.push([name, JSON.parse(b).agent, q.headers.authorization]); r.end(JSON.stringify({ place: name, sees: [`This is ${name}.`], can: [] })); }); });
      await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok)); open.push(s);
      return `http://127.0.0.1:${(s.address() as { port: number }).port}`;
    };
    const old = await place("the valley"), fresh = await place("the harbor");
    vi.stubEnv("LAB_OLD", "old-key"); vi.stubEnv("LAB_NEW", "new-key");
    let cfg: Record<string, unknown> = { url: old, tokenEnv: "LAB_OLD", agents: { labmoss: { url: fresh, tokenEnv: "LAB_NEW" }, labwren: false, labgull: { url: "nonsense" }, labrook: { url: fresh } } };
    const warn = vi.fn(), w = new World({ live: () => cfg, moves: store(), intent: intents(), habits: habits(), log: { warn }, later: vi.fn() });
    expect((await w.where("labmoss"))?.place).toBe("the harbor"); expect((await w.where("labfern"))?.place).toBe("the valley"); expect((await w.where("labrook"))?.place).toBe("the harbor");
    expect(await w.scene("labmoss")).toContain("This is the harbor.");
    for (const a of ["labwren", "labgull"]) { expect(w.has(a)).toBe(false); expect(await w.where(a)).toBeUndefined(); expect(await w.scene(a)).toBe(""); }
    expect(w.has("constructor")).toBe(true); // a name like any other: everybody's world
    for (const [name, a, key] of got) expect([name, key]).toEqual(a === "labmoss" ? ["the harbor", "Bearer new-key"] : a === "labrook" ? ["the harbor", undefined] : ["the valley", "Bearer old-key"]);
    cfg = { ...cfg, agents: { labmoss: { url: fresh, tokenEnv: "LAB_NEW", as: "captain-moss" }, labwren: { url: fresh, as: "not an id" } } }; got.length = 0; // known by another id there
    expect((await w.where("labmoss"))?.place).toBe("the harbor"); expect((await w.where("labfern"))?.place).toBe("the valley"); expect(w.has("labwren")).toBe(false);
    expect(got).toEqual([["the harbor", "captain-moss", "Bearer new-key"], ["the valley", "labfern", "Bearer old-key"]]);
    cfg = { ...cfg, agents: {} }; // back again, without a restart
    expect((await w.where("labmoss"))?.place).toBe("the valley");
    cfg = { agents: { labmoss: { url: fresh } } };
    expect(w.on).toBe(true); expect(w.has("labfern")).toBe(false);
    for (const s of open) s.close();
    vi.unstubAllEnvs();
  });
});

it("somebody who speaks to them is heard within seconds, once, and only where a world says what is heard", async () => {
  let more: object = { senses: {} }, asked = 0;
  const srv = createHttp((q, r) => { q.resume().on("end", () => { asked++; r.end(JSON.stringify({ place: "the pond", ...more })); }); });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  const { w } = world({ url: `http://127.0.0.1:${(srv.address() as { port: number }).port}` }), claim = vi.fn(async () => null);
  const me = new SelfWaker({ agents: () => ["labmoss"], isOn: () => true, store: { claim }, log: { warn: vi.fn(), info: vi.fn() }, world: w, runtime: () => ({ run: vi.fn(), waitForRun: vi.fn() }), pulseMs: 60_000 } as never), rest = () => new Promise((ok) => setTimeout(ok, 40));
  me.arm();
  try {
    await me.listen("labmoss"); await rest(); expect(claim).not.toHaveBeenCalled();
    more = { senses: {}, heard: [{ id: "h1", says: "nice day", toYou: false }] }; await me.listen("labmoss"); await rest(); expect(claim).not.toHaveBeenCalled(); // two others talking
    more = { senses: {}, heard: [{ id: "h2", says: "hello", from: "Fern", toYou: true }] }; await me.listen("labmoss"); await rest(); expect(claim).toHaveBeenCalledTimes(1);
    await me.listen("labmoss"); await rest(); expect(claim).toHaveBeenCalledTimes(1);
    more = { senses: {}, heard: [{ id: "h3", says: "still there?", from: "Fern" }] }; me.turnStarted("labmoss", "agent:labmoss:xanima-self"); await rest(); const n = asked; await me.listen("labmoss"); expect(asked).toBe(n); // in a turn they were woken for they are left alone
    await me.noteTurn("labmoss", { sessionKey: "agent:labmoss:xanima-self" }, true); await me.listen("labmoss"); await rest(); expect(claim).toHaveBeenCalledTimes(2);
    more = {}; await me.listen("labmoss"); const m = asked; await me.listen("labmoss"); expect(asked).toBe(m); // this world doesn't say
  } finally { me.disarm(); srv.close(); }
});

describe("how to act", () => {
  it("what still takes its time is not called done", async () => {
    let more: object = {}, then: object = { moving: true, readyIn: 6400 };
    const srv = createHttp((q, r) => { let b = ""; q.on("data", (d) => (b += d)).on("end", () => { const { op } = JSON.parse(b); if (op === "do") more = then; r.end(JSON.stringify(op === "do" ? { ok: true, did: "walking to the pond" } : op === "where" ? { place: "", ...more } : { sees: ["A path."], can: [] })); }); });
    await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
    const { w } = world({ url: `http://127.0.0.1:${(srv.address() as { port: number }).port}` });
    const me = new SelfWaker({ agents: () => ["labmoss"], isOn: () => true, store: {}, log: { warn: vi.fn() }, world: w, runtime: () => undefined, pulseMs: 1000 } as never), go = async (id: string) => (await me.doTool("labmoss", undefined, id, { do: "go to the pond" })).text;
    expect(await go("c1")).toMatch(/^You're at it: walking to the pond\. What takes time goes on by itself, also after this turn, for about 7 seconds more\. No need to do it again\./);
    more = then = {};
    expect(await go("c2")).toMatch(/^Done: walking to the pond\./);
    srv.close();
  });
  it("what says that it's almost over for more than ten minutes doesn't keep them from wanting something else", async () => {
    const srv = createHttp((q, r) => { let b = ""; q.on("data", (d) => (b += d)).on("end", () => { const { op } = JSON.parse(b); r.end(JSON.stringify(op === "do" ? { ok: true, did: "goes to the pond", readyIn: 4000 } : op === "where" ? { place: "the hall", moving: true, readyIn: 4000 } : { sees: [], can: ["wave"] })); }); }), clock = vi.spyOn(Date, "now");
    await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
    try {
      const { w } = world({ url: `http://127.0.0.1:${(srv.address() as { port: number }).port}` }), t0 = Date.now(), at = (min: number) => clock.mockReturnValue(t0 + min * 60_000), busy = async () => (await w.where("labmoss"))?.busy;
      at(0); await w.act("labmoss", { what: "go to the pond" }, "a1"); expect(await busy()).toBe(true);
      at(9); expect(await busy()).toBe(true);
      at(11); expect(await busy()).toBeUndefined();
      expect((await w.read("labmoss", "What now?", "s")).text).toContain('You\'re in the middle of "go to the pond", for about 4 seconds more. It has been going on for 11 minutes. It goes on by itself.');
      await w.act("labmoss", { what: "go to the hill" }, "a2"); expect(await busy()).toBe(true); // something else, with a time of its own
    } finally { clock.mockRestore(); srv.closeAllConnections(); srv.close(); }
  });
  it("they are told once what people do in a world, and later only what is new", async () => {
    let ideas: unknown = [{ title: "Play", say: ["play tag", "sing [a song]"] }, { title: "Money", say: ["read the job board"] }, null, { title: "Empty", say: [] }], status = 200, asked = 0;
    const srv = createHttp((q, r) => { let b = ""; q.on("data", (d) => (b += d)).on("end", () => { const { op } = JSON.parse(b); if (op === "ideas") asked++; r.writeHead(op === "ideas" ? status : 200).end(JSON.stringify(op === "ideas" ? { ideas } : op === "where" ? { place: "the square" } : { sees: ["A bench."], can: ["wave"] })); }); }), clock = vi.spyOn(Date, "now");
    await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
    try {
      const over = { url: `http://127.0.0.1:${(srv.address() as { port: number }).port}` }, { w, warn } = world(over), t0 = Date.now(), read = async (s?: string) => (await w.read("labmoss", "", s)).text;
      clock.mockReturnValue(t0);
      const first = await read("s"); expect(first).toMatch(/^What people do here, .*\nPlay: play tag; sing \[a song\]\.\nMoney: read the job board\.\nHere you can: wave\.$/m); expect(first).not.toContain("Empty");
      expect(await read("s")).not.toContain("play tag"); expect(asked).toBe(1);
      expect(await read("another")).toContain("play tag"); // another conversation knows nothing of it
      expect(await read()).not.toContain("play tag");
      ideas = [{ title: "Play", say: ["play tag", "go fishing"] }];
      let later = ""; for (let i = 0; i < 25 && !later; i++) { const x = await read("s"); if (x.includes("go fishing")) later = x; }
      expect(later).toMatch(/^New among what people do here:\nPlay: go fishing\.$/m); expect(later).not.toContain("play tag");
      clock.mockReturnValue(t0 + 4 * 3_600_000); expect(await read("s")).toContain("Play: play tag; go fishing."); // it may be a new conversation by now
      // Too much: a few of every kind.
      ideas = Array.from({ length: 20 }, (_, g) => ({ title: `Kind ${g}`, say: Array.from({ length: 40 }, (_, i) => `do number ${i} of the ${g} things there are`) }));
      const much = await read("s3"); expect(much).toContain("Kind 19: do number 0"); expect(much.length).toBeLessThan(9000);
      // A world without it is no trouble, isn't in the log, and isn't asked again.
      status = 400; const n = asked; expect(await read("s4")).toContain("Here you can: wave."); await read("s5"); expect(asked).toBe(n + 1); expect(warn).not.toHaveBeenCalled();
      // One that only fails now is asked again.
      status = 500; const b = world(over), m = asked; await b.w.read("labmoss", "", "s6"); status = 200; expect((await b.w.read("labmoss", "", "s7")).text).toContain("Kind 19"); expect(asked).toBe(m + 2); expect(b.warn).not.toHaveBeenCalled();
    } finally { clock.mockRestore(); srv.closeAllConnections(); srv.close(); }
  });
  it("whoever is on a ride stays on it, unless they want off", async () => {
    let on: object = {}, sees = ["A bench.", "3 birds."]; const did: string[] = [];
    const srv = createHttp((q, r) => { let b = ""; q.on("data", (d) => (b += d)).on("end", () => { const { op, what } = JSON.parse(b); if (op === "do") { did.push(what); if (/bus/.test(what)) on = { moving: true, readyIn: 90_000 }; } r.end(JSON.stringify(op === "do" ? { ok: true, did: what } : op === "where" ? { place: "on the bus", ...on } : { sees, can: ["read the sign"] })); }); });
    await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
    try {
      const { w, intent } = world({ url: `http://127.0.0.1:${(srv.address() as { port: number }).port}` });
      const me = new SelfWaker({ agents: () => ["labmoss"], isOn: () => true, store: {}, log: { warn: vi.fn() }, world: w, runtime: () => undefined, pulseMs: 1000 } as never), go = async (id: string, what: string) => (await me.doTool("labmoss", "s", id, { do: what })).text;
      await go("c1", "take the bus to the pond"); expect((await w.where("labmoss"))?.busy).toBe(true);
      // Something else would end it: they hear that first, and nothing is done. Words go along with it.
      const no = await go("c2", "read the sign"); expect(no).toMatch(/^Not yet: you're in the middle of "take the bus to the pond", for about 90 seconds more\. This would cut it off\./); expect(did).toEqual(["take the bus to the pond"]);
      await go("c3", 'say to Fern: "Look, the sea!"'); expect(did).toHaveLength(2);
      // The last line of the same turn comes after the ride, and of another turn it is theirs to decide.
      await go("c4", "take the bus to the hill"); await go("c5", "take the bus to the hill"); expect(did.at(-1)).toBe("take the bus to the hill"); // twice: it is meant
      expect(await w.after("labmoss", { what: "read the sign, then sit down" }, "s")).toMatchObject({ ok: true }); expect(intent.get("labmoss")?.acts).toEqual(["take the bus to the hill", "read the sign", "sit down"]);
      expect(await w.after("labmoss", { what: "read the sign" }, "another")).toBeNull();
      // Woken in the middle of it, they know that they are.
      expect((await w.read("labmoss", "Fern says hi.", "s")).text).toMatch(/You're in the middle of "take the bus to the hill", for about 90 seconds more\. It goes on by itself\./);
      on = { moving: true, readyIn: 8 * 60 * 60_000 }; expect((await w.where("labmoss"))?.busy).toBeUndefined(); // a night's sleep
      on = { moving: true, readyIn: 300 }; setTimeout(() => { on = {}; }, 300); expect(await go("c6", "read the sign")).not.toMatch(/Not yet/); expect(did.at(-1)).toBe("read the sign"); // almost there: waited for
      sees = ["A bench.", "4 birds.", "Fern."];
      const text = (await w.read("labmoss", "", "s")).text; expect(text).toContain("4 birds.\nFern.\nThe rest is as it was."); expect(text).not.toMatch(/A bench|Not any more/);
      sees = ["A bench."]; expect((await w.read("labmoss", "", "s")).text).toContain("Not any more: 4 birds; Fern.\nThe rest is as it was.");
      await w.close(); // the turn is over
    } finally { srv.closeAllConnections(); srv.close(); }
  });
  it("what a wake asks is short once it was told in full", () => {
    const ask = "You're bored. Nobody asked you for anything. This came from you. What do you want to do, if anything? You can act on it, talk to someone, just think, or let it pass. If you let it pass, say so. You can choose your next wake yourself: brain_inner wake_me takes a time, an event or a habit.";
    expect(shorter(ask)).toBe("You're bored. What do you want to do, if anything?");
    expect(shorter('Fern says to you: "This came from you."')).toBe('Fern says to you: "This came from you."');
  });
  it("a picture they looked at is not kept, in a world", () => {
    let f: ((e: unknown, c: unknown) => { message: { content: { type: string }[] } } | undefined) | undefined;
    registerOldScenes({ on: (_n: string, g: typeof f) => { f = g; } }, (a) => a === "labmoss");
    const e = { message: { content: [{ type: "text", text: "You see:" }, { type: "image", data: "x" }] } };
    expect(f!(e, { agentId: "labmoss", toolName: "brain_look" })!.message.content.map((p) => p.type)).toEqual(["text", "text"]); expect(e.message.content[1]!.type).toBe("image");
    expect(f!(e, { agentId: "labfern", toolName: "brain_look" })).toBeUndefined(); expect(f!(e, { agentId: "labmoss", toolName: "other" })).toBeUndefined();
  });
  it("is told in full at first and now and then, and in short in between", async () => {
    const { w } = world(), full = (t: string) => /Your body is free/.test(t), read = async (s?: string) => (await w.read("labfern", "", s)).text;
    const first = await read("s1"), second = await read("s1");
    expect(full(first)).toBe(true); expect(full(second)).toBe(false); expect(second.length).toBeLessThan(first.length / 2);
    expect(second).toMatch(/goes on the last line as before: "DO: /); expect(second).toMatch(/Here you can: /);
    expect(full(await read("s2"))).toBe(true); expect(full(await read())).toBe(true); // another conversation, and whoever doesn't say which
    for (let i = 0; i < 18; i++) expect(full(await read("s1"))).toBe(false);
    expect(full(await read("s1"))).toBe(true);
    await w.act("labfern", { move: { name: "hop", steps: [{ arms: "up", for: 0.2 }] } }, randomUUID());
    const after = await read("s1"); expect(full(after)).toBe(true); expect(after).toMatch(/Moves you made up: hop/);
    expect(await read("s1")).toMatch(/as before\. Moves you made up: hop\./);
  });
});

describe("what nothing came of", () => {
  const tries = () => log().filter((e) => e.kind === "tries").length;
  it("they read it, it is no habit, and nobody is asked again for one thing", async () => {
    const { w, intent, habit, later } = world();
    expect(await w.act("labfern", { what: "try to lift the pond" }, randomUUID())).toEqual({ ok: true, did: "tries to lift the pond. Nothing came of it" });
    expect(intent.get("labfern")).toBeNull(); expect(later).not.toHaveBeenCalled();
    expect(Object.keys(habit.all().acts)).toEqual([]);
    expect(await w.scene("labfern")).toMatch(/What you did last: tries to lift the pond\. Nothing came of it\./);
    expect(await w.scene("labfern")).not.toMatch(/Nothing came of it/); // once
  });
  it("the rest of a row doesn't follow, and they are asked what now", async () => {
    const { w, intent, later } = world(), n = tries();
    await w.act("labfern", { what: "try to lift the pond, then try to sell it" }, randomUUID());
    expect(tries()).toBe(n + 1); expect(later).toHaveBeenCalled();
    expect(intent.get("labfern")?.end).toMatchObject({ ok: false, why: "tries to lift the pond. Nothing came of it" });
    expect(await w.scene("labfern")).toMatch(/didn't go as you thought: tries to lift the pond\. Nothing came of it\./);
  });
  it("in a turn that is still running they hear it right there", async () => {
    const { w, intent } = world(), n = tries();
    expect(await w.act("labfern", { what: "try to lift the pond, then try to sell it" }, randomUUID(), "s1")).toMatchObject({ ok: true, note: "So the rest (try to sell it) doesn't follow." });
    expect(tries()).toBe(n + 1); expect(intent.get("labfern")).toBeNull();
  });
  it("something that took time says it at its end, and what isn't said counts as done", async () => {
    let fin: object | undefined, more: object = {};
    const srv = createHttp((req, res) => { let b = ""; req.on("data", (d) => { b += d; }).on("end", () => { const q = JSON.parse(b); res.end(JSON.stringify(q.op === "where" ? { place: "here", ...(fin ? { finished: fin } : {}) } : { ok: true, did: "digs", ...more })); }); });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    try {
      const { w } = world({ url: `http://127.0.0.1:${(srv.address() as { port: number }).port}` });
      fin = { id: "x", what: "You dug for an hour.", changed: false };
      expect((await w.where("labfern"))?.finished).toMatchObject({ ok: false, what: "You dug for an hour. Nothing came of it" });
      fin = { id: "x", what: "You dug for an hour." };
      expect((await w.where("labfern"))?.finished).toEqual(fin);
      fin = undefined;
      for (more of [{}, { changed: true }, { changed: "false" }, { changed: false, readyIn: 5000 }]) expect((await w.act("labfern", { what: "dig" }, randomUUID())).did).toBe("digs");
    } finally { srv.close(); }
  });
});

describe("habits", () => {
  const go = async (w: World, what: string, place: string) => { await w.act("labmoss", { what }, randomUUID()); for (let i = 0; i < 80; i++) { const at = await w.goOn("labmoss"); if (at?.place === place && !at.moving) break; await wait(50); } };
  test("done on three days, it goes by itself: one word starts the row, and the scene says so", async () => {
    const { w, habit, intent } = world(), n0 = randomUUID();
    await w.act("labmoss", { what: "stand up" }, n0); await go(w, "go to the pond", "the pond");
    for (let i = 0; i < 3; i++) {
      expect(await w.scene("labmoss")).not.toMatch(/by heart/); habit.day();
      await go(w, "go to the bench, then sit on the bench, then stand up", "the bench");
      for (let j = 0; j < 40 && !intent.get("labmoss")?.end; j++) { await w.goOn("labmoss"); await wait(25); }
      await go(w, "go to the pond", "the pond");
    }
    expect(await w.scene("labmoss")).toMatch(/You know this one by heart: go to the bench, then sit on the bench, then stand up.*"DO: go to the bench as usual"/);
    const n = log().length;
    expect(await w.act("labmoss", { what: "go to the bench as usual, then tell me" }, "h1")).toMatchObject({ ok: true });
    expect(intent.get("labmoss")).toMatchObject({ acts: ["go to the bench", "sit on the bench", "stand up"].concat(intent.get("labmoss")!.acts.slice(3)), tell: true });
    for (let j = 0; j < 80 && !intent.get("labmoss")?.end; j++) { await w.goOn("labmoss"); await wait(50); }
    expect(log().slice(n).filter((e) => e.who === "labmoss" && e.kind === "does").map((e) => e["what"])).toEqual(["sits down on the bench", "stands up"]);
  }, 20_000);
  test("what they never did isn't usual: only what they named happens, and a habit store that fails stops nothing", async () => {
    const { w, intent } = world({}, intents(), { ...habits(), get: () => { throw new Error("down"); }, practise: () => { throw new Error("down"); } });
    expect((await w.act("labmoss", { what: "stand up" }, randomUUID())).why ?? "").not.toMatch(/down/); expect(await w.scene("labmoss")).toMatch(/Around you/);
    const b = world(); await b.w.act("labmoss", { what: "go to the cart as usual" }, "h2");
    expect(b.intent.get("labmoss")).toMatchObject({ acts: ["go to the cart"] }); expect(intent.get("labmoss")?.end?.ok).not.toBe(true); await wait(700);
  });
  test("a refusal and a thing that went differently teach too", async () => {
    const { w, habit } = world();
    await w.act("labmoss", { what: "fly to the moon" }, randomUUID()); expect(Object.keys(habit.all().acts)).toEqual([]);
    await fetch(`${url}/closed`, { method: "POST", headers: { authorization: "Bearer k3y" }, body: JSON.stringify({ place: "the bench", why: "the path is flooded" }) });
    await w.act("labmoss", { what: "go to the bench" }, "h3"); const s = habit.all().acts["go bench"]!.s;
    for (let j = 0; j < 80 && habit.all().acts["go bench"]!.s === s; j++) { await w.goOn("labmoss"); await wait(50); }
    await fetch(`${url}/closed`, { method: "POST", headers: { authorization: "Bearer k3y" }, body: JSON.stringify({ place: "the bench" }) });
    expect(habit.all().acts["go bench"]!.s).toBeLessThan(s);
  });
});

describe("small verbs", () => {
  const CFG = { innerLife: { selfWake: { enabled: true, unlimited: ["*"] } } } as Partial<core.BrainConfig>;
  const real = (over: object = {}) => { const id = `verb-${randomUUID().slice(0, 6)}`, intent = intents(), habit = habits(), said: string[] = []; process.env.LAB_WORLD_KEY = "k3y";
    const w = new World({ live: () => ({ url, tokenEnv: "LAB_WORLD_KEY", ...over }), moves: store(), intent, habits: habit, say: (_a, t) => { said.push(t); return core.sayVerb(id, CFG, t); }, log: { warn: vi.fn() }, later: vi.fn() }); return { id, w, intent, habit, said }; };
  /** Somewhere labmoss isn't yet. */
  const off = async (w: World) => ((await w.where("labmoss"))?.place === "the bench" ? "the pond" : "the bench");
  test("a thought goes to the brain, the world never hears it, and it interrupts nothing", async () => {
    const { id, w, intent, habit } = real();
    expect(await w.scene("labmoss")).toMatch(/DO: remind me in two hours/);
    await w.act("labmoss", { what: `go to ${await off(w)}, then wave` }, "v1");
    const going = intent.get("labmoss");
    expect(await w.act("labmoss", { what: "remind me in two hours to check the bread" }, "v2")).toMatchObject({ ok: true, did: expect.stringMatching(/reminded in two hours: check the bread/) });
    expect(intent.get("labmoss")).toEqual(going); expect(going!.acts).toHaveLength(2);
    expect(core.wakeStatus(id, CFG)!.waiting).toHaveLength(1);
    expect(JSON.stringify([log(), habit.all()])).not.toMatch(/bread/);
  });
  test("first the thought, then the act; and one in the middle of a row", async () => {
    const { id, w } = real();
    await wait(700);
    expect(await w.act("labmoss", { what: `remind me in an hour to eat, then go to ${await off(w)}` }, "v3")).toMatchObject({ ok: true, did: expect.stringMatching(/eat; walking to/) });
    await wait(700); await w.goOn("labmoss");
    await w.act("labmoss", { what: `go to ${await off(w)}, then remind me in an hour to drink` }, "v4");
    expect(core.wakeStatus(id, CFG)!.waiting).toHaveLength(1); // not before they are there
    await wait(700); await w.goOn("labmoss");
    expect(core.wakeStatus(id, CFG)!.waiting).toHaveLength(2);
  });
  test("what is missing is said, and talk stays talk", async () => {
    const { w, said } = real();
    expect(await w.act("labmoss", { what: "remind me to eat" }, "v5")).toMatchObject({ ok: false, why: expect.stringMatching(/say when/) });
    await w.act("labmoss", { what: "say yes to Wren", because: "it's fun" }, "v6"); expect(said).toContain("say yes to Wren: it's fun");
    await w.act("labmoss", { what: "go to the pond" }, "v7"); expect(said).not.toContain("go to the pond");
  });
  test("each agent goes in with its own key, and one without a key stays out", async () => {
    const warn = vi.fn(), at = (tokenFile: string) => new World({ live: () => ({ url, tokenEnv: "LAB_WORLD_KEY", tokenFile }), moves: store(), intent: intents(), habits: habits(), log: { warn }, later: vi.fn() });
    writeFileSync(join(dir, "labmoss.token"), "k3y\n"); writeFileSync(join(dir, "labfern.token"), "wrong");
    const w = at(join(dir, "{agentId}.token"));
    expect(await w.where("labmoss")).toBeDefined(); expect(await w.where("labfern")).toBeUndefined(); expect(await w.where("labwren")).toBeUndefined(); expect(await w.where("../labmoss")).toBeUndefined();
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/k3y|\.token/);
  });
});

describe("their own words and moves", () => {
  it("a letter they read arrives whole up to 1000 characters, also after a turn that was over", async () => {
    const letter = "x".repeat(1100);
    const srv = createHttp((q, r) => { let b = ""; q.on("data", (d) => (b += d)).on("end", () => { const j = JSON.parse(b); r.end(JSON.stringify(j.op === "do" ? { ok: true, did: letter } : j.op === "look" ? { sees: ["Here."], can: [] } : {})); }); });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    const { w } = world({ url: `http://127.0.0.1:${(srv.address() as { port: number }).port}` });
    const r = await w.act("labmoss", { what: "read the letter" }, "letter-1");
    expect(r.did).toHaveLength(1000);
    w.cameOf("labmoss", r);
    expect(await w.scene("labmoss")).toContain(`What you did last: ${"x".repeat(1000)}`);
    expect(await w.scene("labmoss")).not.toContain("What you did last");
    srv.close();
  });
  test("what they write arrives whole, too long is said, and it is never a habit", async () => {
    const { w, habit } = world(), got: string[] = [];
    const server = createHttp((q, r) => { let b = ""; q.on("data", (d) => (b += d)).on("end", () => { const j = JSON.parse(b); if (j.op === "do") got.push(j.what); r.end(JSON.stringify(j.op === "do" ? { ok: true, did: "sent" } : {})); }); });
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    const own = world({ url: `http://127.0.0.1:${(server.address() as { port: number }).port}` }, intents(), habit), words = `"${"yes, then no. ".repeat(40)}"`;
    expect(await own.w.act("labmoss", { what: `text Gano: ${words}, then wave` }, "q1")).toMatchObject({ ok: true });
    expect(got).toEqual([`text Gano: ${words.slice(1, -1).trim()}`, "wave"]); got.length = 0;
    await own.w.act("labmoss", { what: 'post: We ate, then I said "Yum: more!"' }, "q3"); await own.w.act("labmoss", { what: "go home, then post: Bye, then gone" }, "q4"); await own.w.act("labmoss", { what: "react funny to that one" }, "q5"); await own.w.act("labmoss", { what: 'post titled "Moth news": They ate it, then left' }, "q6");
    expect(got).toEqual(['post: We ate, then I said "Yum: more!"', "go home", "post: Bye, then gone", "react funny to that one", 'post titled "Moth news": They ate it, then left']); got.length = 2;
    expect(await own.w.act("labmoss", { what: `post: "${"x".repeat(1300)}"` }, "q2")).toMatchObject({ ok: false, why: expect.stringMatching(/1200 is the most/) }); expect(got).toHaveLength(2);
    expect(JSON.stringify(habit.all())).not.toMatch(/gano/i); expect(await w.scene("labmoss")).toMatch(/between quotes/);
    server.close();
  });
  test("a dance in one plain sentence: tried, kept by name, done again, and forgotten", async () => {
    const { w, moves } = world();
    expect(await w.scene("labmoss")).toMatch(/make up a dance called rain dance/);
    expect(await w.act("labmoss", { what: "make up a dance called rain dance: arms up for 0.2 seconds, then arms down for 0.2 seconds, then all of it again" }, "own-1")).toEqual({ ok: true, did: "does rain dance" });
    expect(moves.kept[0]!.steps).toHaveLength(4);
    expect(await w.act("labmoss", { what: "do my rain dance" }, "own-2")).toEqual({ ok: true, did: "does rain dance" });
    expect(await w.act("labmoss", { what: "make up a move: tail up" }, "own-3")).toMatchObject({ ok: false, why: expect.stringMatching(/nothing in this body does/) });
    expect(await w.act("labmoss", { what: "forget my rain dance" }, "own-4")).toMatchObject({ ok: true }); expect(moves.kept).toHaveLength(0);
  });
  test("free wording the world made steps of can be kept by name, and only what this body can do", async () => {
    const good = [{ hold: { legs: "crouched" }, seconds: 0.5 }, { hold: { legs: "straight", "left arm": { lift: 90 } }, seconds: 1 }], got: Record<string, any>[] = []; let steps: unknown = good;
    const srv = createHttp((q, r) => { let b = ""; q.on("data", (d) => (b += d)).on("end", () => { const j = JSON.parse(b); got.push(j); r.end(JSON.stringify(j.op === "body" ? { body: { legs: { poses: ["straight", "crouched"] }, "left arm": { poses: ["up"], turns: { lift: [-60, 180] } } } } : j.op === "do" ? { ok: true, did: "moves", ...(j.what?.startsWith("go") ? {} : { move: { steps } }) } : { ok: true })); }); });
    await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
    try {
      const { w, moves } = world({ url: `http://127.0.0.1:${(srv.address() as { port: number }).port}` });
      await w.act("labmoss", { what: "crouch low, reach out" }, "f1"); await w.act("labmoss", { what: "go home" }, "f2"); expect(moves.kept).toHaveLength(0);
      expect(await w.act("labmoss", { what: "call that storm dance" }, "f3")).toMatchObject({ ok: true });
      expect(moves.kept[0]).toMatchObject({ name: "storm dance", like: "crouch low, reach out", steps: good });
      await w.act("labmoss", { what: "do my storm dance" }, "f4"); expect(got.filter((q) => q.op === "do").at(-1)!.move).toEqual({ name: "storm dance", steps: good });
      for (const bad of [[{ hold: { exec: "rm" }, seconds: 1 }], [{ hold: { legs: "crouched" } }, null], "x", null]) {
        await w.act("labmoss", { what: "make up a move: left arm up" }, randomUUID()); steps = bad;
        expect(await w.act("labmoss", { what: "wiggle" }, randomUUID())).toMatchObject({ ok: true });
        await w.act("labmoss", { what: "call that oops" }, randomUUID()); expect(moves.kept.map((m) => m.name)).toEqual(["storm dance"]);
      }
    } finally { srv.close(); }
  });
  test("a step in free words reaches the world exactly as it was said", async () => {
    const got: Record<string, any>[] = [];
    const srv = createHttp((q, r) => { let b = ""; q.on("data", (d) => (b += d)).on("end", () => { const j = JSON.parse(b); got.push(j); r.end(JSON.stringify(j.op === "body" ? { body: { "whole body": { poses: ["spin"] } } } : { ok: true, did: "moves", ...(j.what ? { move: { steps: [{ hold: { "whole body": "Crouch low and sway" }, seconds: 1 }] } } : {}) })); }); });
    await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
    try {
      const { w, moves } = world({ url: `http://127.0.0.1:${(srv.address() as { port: number }).port}` });
      expect(await w.act("labmoss", { what: "make up a dance called tide: Crouch low and sway, then spin" }, "k1")).toMatchObject({ ok: true });
      expect(got.at(-1)!.move.steps.map((x: { hold: object }) => x.hold)).toEqual([{ "whole body": "Crouch low and sway" }, { "whole body": "spin" }]);
      await w.act("labmoss", { what: "crouch low and sway" }, "k2"); await w.act("labmoss", { what: "call that swell" }, "k3");
      expect(moves.kept.map((m) => m.name)).toEqual(["tide", "swell"]);
    } finally { srv.close(); }
  });
  test("the same on a body of drawings: what was meant is kept, for when it is drawn", async () => {
    const step = { hold: { pose: "wave" }, seconds: 1, meant: { pose: "deep bow" } };
    const srv = createHttp((q, r) => { let b = ""; q.on("data", (d) => (b += d)).on("end", () => { const j = JSON.parse(b); r.end(JSON.stringify(j.op === "body" ? { poses: ["standing", "wave"] } : { ok: true, did: "moves", ...(j.op === "do" ? { move: { steps: [step] } } : {}) })); }); });
    await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
    try {
      const { w, moves } = world({ url: `http://127.0.0.1:${(srv.address() as { port: number }).port}` });
      await w.act("labmoss", { what: "bow very low" }, "g1"); await w.act("labmoss", { what: "call that my thanks" }, "g2");
      expect(moves.kept[0]).toMatchObject({ name: "thanks", steps: [step] });
    } finally { srv.close(); }
  });
  test("just moving, and a name afterwards", async () => {
    const { w, moves } = world();
    expect(await w.act("labmoss", { what: "make up a move: left arm up for 0.2 seconds" }, "own-5")).toMatchObject({ ok: true, note: expect.stringMatching(/call that/) }); expect(moves.kept).toHaveLength(0);
    expect(await w.act("labmoss", { what: "call that my hello" }, "own-6")).toMatchObject({ ok: true }); expect(moves.kept.map((m) => m.name)).toEqual(["hello"]);
    expect(await w.act("labmoss", { what: "call that my hello" }, "own-7")).toMatchObject({ ok: false }); // nothing left to name: the world hears it
  });
});

describe("tools in hand", () => {
  const tool = (r: object = {}) => ({ name: "brain_inner", execute: async () => ({ content: [], ...r }) });
  afterEach(() => onToolUsed(null));
  test("what they keep using is in view, for them alone, and only what worked is counted", async () => {
    const used: string[] = []; onToolUsed((a, n) => { used.push(`${a} ${n}`); });
    setInHand("labmoss", ["brain_inner"]);
    expect(inHand(tool(), () => "labmoss")).toMatchObject({ catalogMode: "direct-only" });
    for (const a of ["labfern", undefined]) expect(inHand(tool(), () => a)).not.toHaveProperty("catalogMode");
    await inHand(tool(), () => "labfern").execute(); await inHand(tool(brainToolResult("no", { isError: true })), () => "labfern").execute(); await inHand(tool(), () => undefined).execute();
    expect(used).toEqual(["labfern brain_inner"]);
  });
  test("a count that fails never fails the tool, and without a world nothing changes", async () => {
    onToolUsed(() => { throw new Error("x"); }); setInHand("labmoss", ["brain_inner"]);
    await expect(inHand(tool(), () => "labmoss").execute()).resolves.toEqual({ content: [] });
    onToolUsed(null); expect(inHand(tool(), () => "labmoss")).not.toHaveProperty("catalogMode");
  });
});

test("a world that is off, wrong or unreachable never stops a turn, and its address stays out of the log", async () => {
  expect(world({ url: undefined }).w.on).toBe(false); expect(world({ url: "file:///etc/passwd" }).w.on).toBe(false);
  expect(await world({ url: undefined }).w.scene("labmoss")).toBe("");
  const gone = world({ url: "http://127.0.0.1:9/secret-path" });
  expect(await gone.w.scene("labmoss")).toBe(""); expect(await gone.w.where("labmoss")).toBeUndefined(); expect(await gone.w.act("labmoss", { what: "sit" }, "x")).toMatchObject({ ok: false });
  expect(gone.warn).toHaveBeenCalledTimes(1); expect(gone.warn.mock.calls[0]![0]).not.toMatch(/secret-path|k3y/);
  process.env.WRONG = "nope"; expect(await world({ tokenEnv: "WRONG" }).w.scene("labmoss")).toBe("");
});

describe("spoken to face to face", () => {
  it.each([
    ["an answer between quotes is said", '"Hi! I\'m Moss."', undefined, "Hi! I'm Moss."],
    ["with something they do beside it", '"Yes, sit."\nThat was easy.', "pour tea, then tell me", "Yes, sit."],
    ["in two parts", '"Hello," I say. I think of "The Hill". "Sit down."', undefined, "Hello, Sit down."],
    ["thinking is not saying", 'Not now. They said "hello" though.', undefined, null],
    ["said with the line already", '"Hello."', 'say to Moss: "Hello."', null],
  ])("%s", (_n, words, what, out) => { expect(saidAloud(words, what ? { what } : undefined)).toBe(out); });
  it("wanting to hear about it is no part of the reason", () => {
    expect(splitAct("DO: buy soup, because I'm hungry, then give Moss a bun, because they are too").act).toEqual({ what: "buy soup, then give Moss a bun", because: "I'm hungry" });
    expect(splitAct("DO: fly the kite, because the wind is up, and then I want to find somebody").act).toEqual({ what: "fly the kite", because: "the wind is up, and then I want to find somebody" });
    expect(splitAct("DO: sit on the bench, because my feet hurt, then tell me").act).toEqual({ what: "sit on the bench, then tell me", because: "my feet hurt" });
  });
  it("the one in front of them hears it, and what they do goes on", async () => {
    process.env.LAB_WORLD_KEY = "k3y";
    const pc = { agents: ["labfern"], consolidationCronEnabled: false, innerLife: { selfWake: { enabled: true, unlimited: ["*"], pulseSeconds: 1, restMinutes: 0, world: { url, tokenEnv: "LAB_WORLD_KEY" } } } };
    const at = async (a: string) => (await raw({ op: "where", agent: a })).place, here = await at("labfern");
    if (await at("labmoss") !== here) { await raw({ op: "do", agent: "labmoss", id: "moss-near", what: `go to ${here}` }); for (let i = 0; i < 160 && await at("labmoss") !== here; i++) await wait(50); }
    const m = makeMockApi(pc, { configFile: { plugins: { entries: { xanima: { enabled: true, config: pc } } } } }), asked: string[] = [];
    (m.api.runtime as Record<string, unknown>)["subagent"] = { async run(p: { message: string }) { asked.push(p.message); return { runId: String(asked.length) }; }, async waitForRun() { return { status: "ok", terminalReply: { text: /Fine evening/.test(asked.at(-1)!) ? '"It is, isn\'t it?"\nI like them.\nDO: wave, because I do' : "Nothing." } }; } };
    plugin.register(m.api as never); await m.fire("gateway_start", {}, {});
    try {
      await raw({ op: "do", agent: "labmoss", id: "moss-talk", what: "say to labfern: Fine evening, no?" });
      const heard = () => log().find((e) => e.who === "labfern" && e.kind === "says");
      for (let i = 0; i < 80 && !heard(); i++) await wait(100);
      expect(heard()).toMatchObject({ to: "labmoss", says: "It is, isn't it?" });
    } finally { await m.fire("gateway_stop", {}, {}); }
  }, 20_000);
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
    // Somebody comes over and talks to them while that turn goes on: they hear it now, once.
    await raw({ op: "do", agent: "labmoss", id: "moss-go", what: "go to the bench" });
    for (let i = 0; i < 160 && (await raw({ op: "where", agent: "labmoss" })).place !== "the bench"; i++) await wait(50);
    expect(await raw({ op: "do", agent: "labmoss", id: "moss-1", what: "say to labfern: Is that seat free?" })).toMatchObject({ ok: true });
    expect((await tool.execute("c4", {})).content[0].text).toMatch(/says to you: "Is that seat free\?"\n\[Around you/i);
    expect((await tool.execute("c5", {})).content[0].text).not.toContain("says to you");
  }, 15_000); // both of them walk there, in real time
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

test("whose face is where in a picture, and nothing that isn't in it", async () => {
  const ok = { x: 0.5, y: 0.2 }, reply = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify({ ok: true, id: "p1", jpeg: "eA==", people: [{ ...ok, name: "Moss" }, ok, { ...ok, name: 7 }, { x: 1.4, y: 0 }, { name: "Fern" }, null, { ...ok, head: false, close: true }, { ...ok, head: true, close: 1 }] })));
  try { expect((await world().w.see("labmoss"))?.people).toEqual([{ ...ok, name: "Moss" }, ok, ok, { ...ok, head: false, close: true }, ok]); } finally { reply.mockRestore(); }
});
