// Eyes, through the plugin: real brains, a mock host, a little world that draws what they see, and a pretend model that glances.
import { spawn, type ChildProcess } from "node:child_process";
import { readdirSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer as createHttp, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PNG } from "pngjs";
import jpeg from "jpeg-js";
import Database from "better-sqlite3";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import * as core from "xanima-core";
import * as zlib from "node:zlib";
import plugin from "../src/index.js";
import { Eyes, enlarge, greyOf, pictureType, sightsHere, type SightStore } from "../src/eyes.js";
import { plain, things } from "../src/glance-words.js";
import { bodyOf, eyesFor, makeWindow, nextOf, quietPack, spotFor, townFor, turnBy, whoIn } from "../worlds/ether-hollow-window.mjs";
import { remoteWakeStore } from "../src/self-wake.js";
import { makeMockApi } from "./mock-api.js";
process.env["OPENCLAW_STATE_DIR"] = mkdtempSync(join(tmpdir(), "xanima-state-")); // never the OpenClaw of whoever runs this

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (f: () => unknown, ms = 10_000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(50)) if (f()) return; throw new Error("it never happened"); };
let proc: ChildProcess, model: Server, url = "", glanceUrl = "", dir = "";
let answer: (n: number) => { status?: number; text: string } = () => ({ text: "{}" });
const glances: Array<{ key?: string; body: { model: string; reasoning?: unknown; messages: Array<{ content: Array<{ type: string; image_url?: { url: string }; text?: string }> }> } }> = [];
const log = () => readFileSync(join(dir, "world.log"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as Record<string, any>);
const seen = (stop: number, what = "A red cart under a lamp.") => ({ text: `Here you go: ${JSON.stringify({ see: what, things: [{ what: "Fern's cart", x: 500, y: 400 }], stop })}` });

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "xanima-eyes-"));
  writeFileSync(join(dir, "world.log"), "");
  model = createHttp((q, r) => { let raw = ""; q.on("data", (d) => { raw += d; }).on("end", () => { glances.push({ key: q.headers.authorization, body: JSON.parse(raw) }); const a = answer(glances.length); r.writeHead(a.status ?? 200, { "content-type": "application/json" }); r.end(JSON.stringify({ choices: [{ message: { content: a.text } }] })); }); });
  const free = createHttp();
  await new Promise<void>((ok) => free.listen(0, "127.0.0.1", ok)); const port = (free.address() as AddressInfo).port; await new Promise((ok) => free.close(ok));
  await new Promise<void>((ok) => model.listen(0, "127.0.0.1", ok));
  url = `http://127.0.0.1:${port}`; glanceUrl = `http://127.0.0.1:${(model.address() as AddressInfo).port}/v1/chat/completions`;
  proc = spawn(process.execPath, [resolve(__dirname, "../lab/pretend-world.mjs")], { env: { ...process.env, PORT: String(port), SIGHT: "1", LOG: join(dir, "world.log"), SPEED: "2000" } });
  for (let i = 0; i < 100 && !(await fetch(url, { method: "POST", body: "{}" }).then(() => true, () => false)); i++) await wait(50);
});
afterAll(() => { proc.kill(); model.close(); rmSync(dir, { recursive: true, force: true }); });

describe("pictures", () => {
  it("become 32 x 24 in grey", () => {
    const data = Buffer.alloc(64 * 48 * 4, 255); for (let i = 0; i < 64 * 24 * 4; i++) data[i] = 0;
    const g = greyOf(jpeg.encode({ data, width: 64, height: 48 }, 95).data);
    expect(g).toHaveLength(768); expect(g[0]).toBeLessThan(20); expect(g[767]).toBeGreaterThan(235);
  });
  it("small art is enlarged with hard edges, on light grey where it is see-through", () => {
    const p = new PNG({ width: 2, height: 1 }); p.data = Buffer.from([255, 0, 0, 255, 0, 0, 0, 0]);
    const e = enlarge(PNG.sync.write(p)), b = PNG.sync.read(e.data);
    expect(e).toMatchObject({ w: 2, h: 1, times: 384 }); expect(b.width).toBe(768);
    const px = (x: number) => [...b.data.subarray(x * 4, x * 4 + 4)];
    expect(px(383)).toEqual([255, 0, 0, 255]); expect(px(384)).toEqual([205, 205, 205, 255]);
  });
  it("are known by their bytes", () => { expect(pictureType(Buffer.from("GIF89a......"))).toBe("image/gif"); expect(pictureType(Buffer.from("<svg></svg>"))).toBeNull(); });
});

describe("someone who thinks is awake", () => {
  const eyes = (see: (o: { up?: boolean }) => Promise<unknown>) => {
    const asked: Array<{ up?: boolean }> = [], store = { see: () => ({ look: false }), inFront: () => ({ text: "In front of you: a lamp." }) };
    const world = { has: () => true, see: (_a: string, o: { up?: boolean } = {}) => { asked.push(o); return see(o); }, act: async () => ({ ok: false, why: "" }) };
    let now = 1e6; const id = `up-${Math.random()}`;
    return { asked, id, later: (ms: number) => { now += ms; }, e: new Eyes({ live: () => ({ glance: { url: "http://127.0.0.1:1", model: "m" } }), agents: () => [id], isOn: () => true, world, store, log: { warn() {}, info() {} }, nudge() {}, now: () => now } as never) };
  };
  it("a turn opens the eyes at once, for five minutes, also when the body lies in bed", async () => {
    const t = eyes(async () => null);
    await t.e.tick(t.id); expect(t.asked).toEqual([{}]); // asleep: closed for a while
    expect(await t.e.before(t.id)).toMatch(/a lamp/); expect(t.asked).toEqual([{}, { up: true }]);
    t.later(11_000); await t.e.tick(t.id); expect(t.asked.at(-1)).toEqual({ up: true });
    t.later(6 * 60_000); await t.e.tick(t.id); expect(t.asked.at(-1)).toEqual({});
  });
  it("a slow world does not hold the turn up", async () => {
    const t = eyes(() => new Promise(() => {})), at = Date.now();
    await t.e.before(t.id); expect(Date.now() - at).toBeLessThan(7000);
    const again = Date.now(); await t.e.before(t.id); expect(Date.now() - again).toBeLessThan(2500); // it gave nothing last time
  }, 12_000);
  it("a first picture that takes seconds is still what the turn starts with", async () => {
    answer = () => seen(1, "A gate stands open at the end of a lane."); let n = 0;
    const grey = Buffer.alloc(768, 90).toString("base64"), store = { see: () => ({ look: true, view: "v1" }), inFront: () => null, keep: async () => ({ id: "s1" }) };
    const world = { has: () => true, see: async () => { await wait(n++ ? 50 : 2800); return { id: `p${n}`, jpeg: "eA==", grey, moving: false, blocked: false }; } };
    const e = new Eyes({ live: () => ({ glance: { url: glanceUrl, model: "m" } }), agents: () => ["lane"], isOn: () => true, world, store, log: { warn() {}, info() {} }, nudge() {} } as never);
    void e.tick("lane"); await wait(200); // it was already being drawn when the turn came
    expect(await e.before("lane")).toMatch(/before your eyes right now[^]*A gate stands open/);
    glances.length = 0;
  });
});

describe("in the plugin", () => {
  let stop: (() => Promise<unknown>) | null = null;
  afterEach(async () => { await stop?.(); stop = null; glances.length = 0; });
  const start = (agent: string, eyes: unknown) => {
    process.env.LAB_EYES_KEY = "ey3";
    const pc = { agents: [agent], consolidationCronEnabled: false, innerLife: { needRates: { social: 0, novelty: 0, competence: 0, autonomy: 0, rest: 0 }, selfWake: { enabled: true, unlimited: ["*"], pulseSeconds: 600, restMinutes: 0, world: { url }, eyes } } };
    const m = makeMockApi(pc, { configFile: { plugins: { entries: { xanima: { enabled: true, config: pc } } } } }), asked: string[] = [];
    (m.api.runtime as Record<string, unknown>)["subagent"] = { async run(p: { message: string }) { asked.push(p.message); return { runId: String(asked.length) }; }, async waitForRun() { return { status: "ok", terminalReply: { text: "Oh, look at that." } }; } };
    plugin.register(m.api as never);
    stop = () => m.fire("gateway_stop", {}, {});
    const ctx = { sessionKey: `agent:${agent}:main`, agentId: agent, workspaceDir: join(dir, "ws") };
    const tool = () => m.rec.tools.map((t) => (typeof t === "function" ? t(ctx) : t)).find((t) => t.name === "brain_look");
    return { m, asked, ctx, tool, front: async () => ((await m.fire("before_prompt_build", { prompt: "hi", messages: [] }, ctx)) as Array<{ prependContext?: string } | undefined>).map((r) => r?.prependContext ?? "").join("\n") };
  };

  it("they see by themselves, are woken by what a person would stop for, know it in every turn, and can look at it", async () => {
    answer = () => seen(9);
    const t = start("labmoss", { glance: { url: glanceUrl, model: "small-eyes", tokenEnv: "LAB_EYES_KEY", extra: { reasoning: { enabled: false } } } });
    const steered: Array<{ sessionKey: string; text: string }> = [];
    (t.m.api as unknown as { session: { workflow: Record<string, unknown> } }).session.workflow["steerActiveRun"] = async (p: { sessionKey: string; text: string }) => { steered.push(p); return new Promise(() => {}); }; // answers only when the step is over
    await t.m.fire("gateway_start", {}, {});
    await until(() => t.asked.length);
    expect(t.asked[0]).toMatch(/Something caught your eye: A red cart under a lamp\./);
    expect(glances[0]!.key).toBe("Bearer ey3"); expect(glances[0]!.body).toMatchObject({ model: "small-eyes", reasoning: { enabled: false } });
    expect(glances[0]!.body.messages[0]!.content[0]!.image_url!.url).toMatch(/^data:image\/jpeg;base64,\/9j/);
    expect(await t.front()).toMatch(/This is before your eyes right now[^]*In front of you: A red cart under a lamp/);
    const n = glances.length; await wait(2500); expect(glances.length).toBeLessThanOrEqual(n + 1); // nothing new to see, nothing to pay

    const step = () => t.m.fire("before_tool_call", { toolName: "exec", params: {} }, t.ctx);
    await step(); expect(steered).toHaveLength(0);
    const eye = (globalThis as unknown as Record<symbol, { of: Map<string, { inTurn: Map<string, { last: number }>; seen: Array<{ at: number; what: string; grey: number[]; who: string }> }> }>)[Symbol.for("xanima.eyes")]!.of.get("labmoss")!;
    await wait(5); eye.seen.push({ at: Date.now(), what: "Fern waves from the bridge.", grey: [], who: "" }); const at0 = Date.now(); await step(); await step();
    expect(steered).toHaveLength(1); expect(steered[0]).toMatchObject({ sessionKey: "agent:labmoss:main" }); expect(steered[0]!.text).toMatch(/Fern waves/); expect(Date.now() - at0).toBeLessThan(1500);

    // An OpenClaw that can't say it between two steps: the next answer of a tool of theirs brings it, once.
    (globalThis as unknown as Record<symbol, { steer: unknown }>)[Symbol.for("xanima.selfWakePulse")]!.steer = async () => ({ steered: false, reason: "not with this one" });
    eye.inTurn.get("agent:labmoss:main")!.last = 0; eye.seen.push({ at: Date.now() + 1, what: "Two geese march over the square.", grey: [], who: "" }); await wait(5); await step();
    const stats = t.m.rec.tools.map((x) => (typeof x === "function" ? x(t.ctx) : x)).find((x) => x?.name === "brain_stats");
    const told = await stats.execute("s1", {}); expect(told.content.at(-1).text).toMatch(/Two geese march/); expect(told.details.text).toMatch(/Two geese march/);
    expect((await stats.execute("s2", {})).content).toHaveLength(1);

    const now = await t.tool().execute("l1", {});
    expect(now.content.map((c: { type: string }) => c.type)).toEqual(["text", "image"]);
    expect(jpeg.decode(Buffer.from(now.content[1].data, "base64")).width).toBe(512); // the sharp one
    const at = await t.tool().execute("l2", { at: "Fern's cart" });
    expect(at.content[0].text).toMatch(/^You look at Fern's cart\./); expect(at.content[1].mimeType).toBe("image/jpeg");
    expect(log().find((e) => e.kind === "looks")).toMatchObject({ who: "labmoss", what: "look at Fern's cart", at: { x: 0.5, y: 0.4 } });
    const never = await t.tool().execute("l3", { at: "the lighthouse" });
    expect(never.details.error).toMatch(/^You can't turn to the lighthouse: /); expect(never.content).toHaveLength(1);
  }, 20_000);

  it("what they name they can turn to, also when they never saw it or that picture is too old", async () => {
    const acts: any[] = [], no: string[] = []; let f: any = null;
    const world = { has: () => true, see: async () => ({ id: "p", jpeg: "eA==", moving: false, blocked: false }), act: async (_a: string, a: any, id: string) => { acts.push([a, id]); const why = no.shift(); return why ? { ok: false, why } : { ok: true, did: "You turn to the console" }; } };
    const e = new Eyes({ live: () => true, agents: () => ["namer"], isOn: () => true, world, store: { find: async () => f }, log: { warn: vi.fn(), info: vi.fn() } } as never), look = (at: string) => e.lookTool("namer", "s", "c", { at }, undefined);
    expect(await look("the console")).toMatchObject({ text: "You turn to the console. This is what you see.", image: {} }); expect(acts).toEqual([[{ what: "look at the console", look: true }, "s:c:words"]]);
    no.push("There is no lighthouse here."); expect(await look("the lighthouse")).toEqual({ text: "You can't turn to the lighthouse: There is no lighthouse here.", isError: true });
    f = { what: "wall panel with controls", picture: "old", x: 0.5, y: 0.5, at: Date.now() - 20 * 3600_000 }; acts.length = 0;
    no.push("That was too long ago. Look again first."); expect((await look("wall panel")).image).toBeTruthy(); expect(acts.map(([a]) => a)).toEqual([{ what: "look at wall panel with controls", at: { picture: "old", x: 0.5, y: 0.5 } }, { what: "look at wall panel", look: true }]);
    no.push("That was too long ago. Look again first.", "That isn't here."); expect((await look("wall panel")).text).toBe("You can't turn to wall panel with controls: That isn't here. You last saw it about 20 hours ago.");
    acts.length = 0; no.push("the world did not answer"); expect((await look("wall panel")).text).toMatch(/did not answer\. You last/); expect(acts).toHaveLength(1);
  });
  it("whoever has no eyes is not offered the tools for them", () => {
    const pc = { agents: ["labmoss", "labfern"], consolidationCronEnabled: false, innerLife: { selfWake: { enabled: true, agents: ["labmoss"], world: { url }, eyes: true } } };
    const m = makeMockApi(pc, { configFile: { plugins: { entries: { xanima: { enabled: true, config: pc } } } } }); plugin.register(m.api as never);
    const has = (ctx?: object) => m.rec.tools.map((t) => (typeof t === "function" ? t(ctx) : t)?.name).filter((n) => n === "brain_look" || n === "brain_do").sort();
    expect(has({ agentId: "labmoss", sessionKey: "agent:labmoss:main" })).toEqual(["brain_do", "brain_look"]);
    expect(has({ agentId: "labfern", sessionKey: "agent:labfern:main" })).toEqual([]); expect(has()).toEqual(["brain_do", "brain_look"]);
  });

  it("something nice to see is kept, and wakes nobody", async () => {
    answer = () => seen(4, "A quiet pond.");
    const t = start("labfern", { glance: { url: glanceUrl, model: "small-eyes" } });
    await t.m.fire("gateway_start", {}, {});
    let front = ""; for (const end = Date.now() + 8000; !/pond/.test(front) && Date.now() < end; await wait(100)) front = await t.front();
    expect(front).toMatch(/A quiet pond/); expect(t.asked).toEqual([]);
  }, 20_000);

  it("they see a picture of their own, and nobody else's files", async () => {
    const ws = join(dir, "ws"); mkdirSync(join(ws, "art"), { recursive: true });
    const p = new PNG({ width: 16, height: 16 }); p.data.fill(200); writeFileSync(join(ws, "art/fox.png"), PNG.sync.write(p));
    writeFileSync(join(ws, "notes.png"), "not a picture"); writeFileSync(join(dir, "secret.png"), PNG.sync.write(p)); symlinkSync(join(dir, "secret.png"), join(ws, "link.png"));
    writeFileSync(join(ws, "broken.png"), PNG.sync.write(p).subarray(0, 40));
    const t = start("labart", true), look = async (picture: string) => t.tool().execute(picture, { picture });
    const fox = await look("art/fox.png");
    expect(fox.content[0].text).toMatch(/This is fox\.png\. It is 16 x 16, shown 48 times as big/); expect(PNG.sync.read(Buffer.from(fox.content[1].data, "base64")).width).toBe(768);
    expect(core.sightsOf("labart", { innerLife: { selfWake: true } }, {})[0]).toMatchObject({ what: "A picture of mine: fox.png", picture: "art/fox.png" });
    for (const f of ["../secret.png", join(dir, "secret.png"), "link.png", "gone.png"]) expect((await look(f)).details.error).toMatch(/isn't in your workspace/);
    expect((await look("notes.png")).details.error).toMatch(/isn't a picture/); expect((await look("broken.png")).details.error).toMatch(/broken/);
  });

  it("without eyes there is no brain_look", () => { expect(start("labmoss", undefined).tool()).toBeUndefined(); });
});

describe("what can go wrong", () => {
  const make = (over: object = {}, eyes: object = {}) => {
    let t = 1_000_000, n = 0;
    const store = { see: vi.fn(() => ({ look: true, why: "new", novelty: 1, change: 1, view: "v" }) as core.Glimpse), keep: vi.fn(() => ({ ok: true, id: `s${++n}` })), find: () => null, inFront: () => null } satisfies SightStore;
    const see = vi.fn(async () => ({ id: "p1", jpeg: Buffer.from("x").toString("base64"), grey: Buffer.alloc(768, 9).toString("base64"), moving: false, blocked: false }) as never), warn = vi.fn(), nudge = vi.fn();
    return { store, see, warn, nudge, on: (ms: number) => { t += ms; }, e: new Eyes({ live: () => ({ glance: { url: glanceUrl, model: "m" }, ...eyes }), agents: () => ["x"], isOn: () => true, world: { has: () => true, see, act: vi.fn() } as never, store, nudge, log: { info: vi.fn(), warn }, now: () => t, ...over }) };
  };
  const done = async (id: string, w: ReturnType<typeof make>, n: number) => { await w.e.tick(id); await until(() => glances.length >= n); await wait(60); };
  afterEach(() => { glances.length = 0; });

  it("no picture for a minute: the log says it once, the status too, and nobody is told that their eyes are open", async () => {
    let gone = false, sleeps = false; answer = () => seen(1, "Wren sits by the pond.");
    const info = vi.fn(), warn = vi.fn(), w = make({ log: { info, warn }, world: { has: () => true, act: vi.fn(), asleep: () => sleeps, see: async () => (gone ? null : { id: "p", jpeg: "eA==", grey: Buffer.alloc(768, 9).toString("base64"), moving: false, blocked: false }) } }), id = "dark";
    const wait10 = async (n: number) => { for (let i = 0; i < n; i++) { w.on(10_001); await w.e.tick(id); } };
    expect(w.e.status(id)).toBe("no picture yet");
    await w.e.before(id, "s"); w.on(3000); expect(w.e.status(id)).toBe("last picture 3 s ago");
    w.store.inFront = (() => ({ text: "In front of you, as you remember it from about 5 minutes ago: An empty bench." })) as never;
    gone = true; await wait10(2); expect(await w.e.before(id, "s")).toMatch(/^\[Your eyes are open/); // a moment without one is nothing
    await wait10(4); expect(warn).not.toHaveBeenCalled(); await wait10(6);
    expect(warn).toHaveBeenCalledTimes(1); expect(warn.mock.calls[0]![0]).toMatch(/"agentId":"dark","op":"self_wake.eyes","outcome":"no_pictures","forSeconds":\d+/);
    expect(w.e.status(id)).toMatch(/^SEES NOTHING, last picture \d+ (?:s|minutes) ago$/);
    const said = await w.e.before(id, "s"); expect(said).toMatch(/^\[You can't see anything right now\.[^\n]*\]\nYou remember this from about 5 minutes ago: An empty bench\.$/); expect(said).not.toMatch(/eyes are open|before your eyes/);
    w.store.inFront = (() => ({ text: "In front of you: A bench." })) as never; expect(await w.e.before(id, "s")).toMatch(/\]\nThe last you saw: A bench\./);
    gone = false; await wait10(1); expect(info.mock.calls.filter((c) => /"pictures_again","afterSeconds":\d+/.test(c[0]))).toHaveLength(1); expect(w.e.status(id)).toBe("last picture 0 s ago");
    expect(await w.e.before(id, "s")).toMatch(/right now/);
    gone = sleeps = true; await wait10(20); expect(warn).toHaveBeenCalledTimes(1); expect(w.e.status(id)).toMatch(/^eyes closed \(asleep\), last picture/); // asleep is no trouble
    await w.e["eye"](id).looking;
  }, 20_000);

  it("a glance limit an hour, and the eyes stay free after it", async () => {
    answer = () => seen(1);
    const w = make({}, { perHour: 2, everySeconds: 0 });
    await done("lim", w, 1); await done("lim", w, 2); await w.e.tick("lim"); await wait(60);
    expect(glances).toHaveLength(2); expect(w.store.see).toHaveBeenCalledTimes(3); expect(w.store.see.mock.calls[2]!.at(-1)).toEqual({ lookEvery: 1e9 });
    w.on(3600_001); await done("lim", w, 3); expect(glances).toHaveLength(3);
  });
  it("a store that breaks never breaks the start of a turn", async () => {
    const w = make(); w.store.inFront = () => { throw new Error("Could not locate the bindings file"); };
    expect(await w.e.before("broken")).toMatch(/In front of you: \S/); expect(glances).toHaveLength(1);
  });
  it("eyes that are closed are not said to be open", async () => {
    const w = make(); w.see.mockResolvedValue(null as never); expect(await w.e.before("dark")).toBe("");
  });
  it("a restart doesn't begin the day's glances anew, and a count that can't be read only starts at 0", async () => {
    answer = () => seen(1); const counts = join(mkdtempSync(join(tmpdir(), "xanima-count-")), "eyes"), of = (globalThis as unknown as Record<symbol, { of: Map<string, unknown> }>)[Symbol.for("xanima.eyes")]!.of;
    const eyes = { perDay: 1, everySeconds: 0 }, a = make({ counts }, eyes);
    await done("again", a, 1); of.delete("again");
    const b = make({ counts }, eyes); b.on(60_000); await b.e.tick("again"); await wait(60); expect(glances).toHaveLength(1); expect(b.warn).not.toHaveBeenCalled();
    b.on(24 * 3600_000); await done("again", b, 2); of.delete("again");
    writeFileSync(join(counts, "again.glances.json"), "{"); const c = make({ counts }, eyes); await done("again", c, 3); expect(c.warn).toHaveBeenCalledTimes(1);
  });
  it("a glance limit a day", async () => {
    answer = () => seen(1);
    const w = make({}, { perDay: 1, everySeconds: 0 });
    await done("day", w, 1); w.on(2 * 3600_000); await w.e.tick("day"); await wait(60); expect(glances).toHaveLength(1);
    w.on(23 * 3600_000); await done("day", w, 2); expect(glances).toHaveLength(2);
  });
  it("the day's glances last all day, first for what is new, with some kept for turns", async () => {
    answer = () => seen(1);
    const told = new Set<string>(); let view = "v0", who = ["Wren"];
    const w = make({}, { perDay: 300, everySeconds: 0 });
    w.see.mockImplementation(async () => ({ id: "p", jpeg: "eA==", grey: Buffer.alloc(768, 9).toString("base64"), who, names: ["Wren", "Moss"] }) as never);
    w.store.see.mockImplementation(() => ({ look: true, why: "changed", novelty: 0.5, change: 0.1, view }) as core.Glimpse);
    w.store.keep.mockImplementation(((_a: string, s: core.SightInput) => { told.add(s.view!); return { ok: true, id: "s" }; }) as never);
    w.store.inFront = (() => (told.has(view) ? { text: "In front of you: A lamp." } : null)) as never;
    const spent = async (f: () => Promise<unknown>) => { const n = glances.length; await f(); await until(() => w.e["eye"]("all").glancing === false); return glances.length - n; }, tick = () => spent(() => w.e.tick("all"));
    // A day on their feet: a turn of the head every 45 s, six views in each place, somewhere else every two hours, always something stirring.
    const hours: number[] = [];
    for (let h = 0; h < 24; h++) { let n = 0; for (let i = 0; i < 80; i++) { view = `${Math.floor(h / 2)}-${i % 6}`; n += await tick(); w.on(45_000); } hours.push(n); }
    expect(hours.reduce((a, b) => a + b)).toBeLessThanOrEqual(240); expect(Math.min(...hours)).toBeGreaterThanOrEqual(4); expect(Math.max(...hours)).toBeLessThanOrEqual(45);
    // Nothing but new things: that empties it, and a turn still has its own look, and starts with the words.
    for (let i = 0; i < 60; i++) { view = `new-${i}`; await tick(); w.on(1000); }
    view = "dark-corner"; expect(await tick()).toBe(0);
    let said = ""; expect(await spent(async () => { said = await w.e.before("all"); })).toBe(1); expect(said).toMatch(/right now[^]*In front of you: A red cart/);
    expect(await spent(async () => { await w.e.before("all"); await w.e.tick("all"); })).toBe(0); // just seen
    // Someone comes along where all is known: that is worth one.
    w.on(3600_000); view = "0-1"; await tick(); w.on(6000); expect(await tick()).toBe(0); who = ["Wren", "Moss"]; expect(await tick()).toBe(1); expect(await tick()).toBe(0);
  }, 30_000);
  it("a turn starts with what is there now: free while nothing is different, looked at anew when something is, and never older words as if they were now", async () => {
    let grey = 9, who = ["Wren"], what = "Wren sits by the pond."; answer = () => seen(1, what);
    const w = make({}, { everySeconds: 15 });
    w.see.mockImplementation(async () => ({ id: "p", jpeg: "eA==", grey: Buffer.from(Array.from({ length: 768 }, (_, i) => (i < 60 ? grey : 100))).toString("base64"), who, names: ["Wren", "Moss"] }) as never);
    w.store.see.mockReturnValue({ look: false, why: "familiar", novelty: 0, change: 0, view: "v" } as core.Glimpse);
    w.store.inFront = (() => ({ text: "In front of you, as you remember it from about 5 minutes ago: An empty bench." })) as never;
    expect(await w.e.before("now", "s")).toMatch(/right now[^]*\nIn front of you: Wren sits by the pond\.$/); expect(glances).toHaveLength(1);
    w.on(5 * 60_000); expect(await w.e.before("now", "s")).toMatch(/right now[^]*\nIn front of you: Wren sits by the pond\.$/); expect(glances).toHaveLength(1);
    what = "Moss waves from the bridge, with a lantern."; who = ["Wren", "Moss"]; w.on(60_000);
    const said = await w.e.before("now", "s"); expect(glances).toHaveLength(2);
    expect(said).toMatch(/In front of you: Moss waves[^]*$/); expect(said).not.toMatch(/Before that/); // that one was told
    expect(await w.e.before("now", "other")).toMatch(/In front of you: Moss waves[^\n]*\nBefore that you saw:\n- .*6 minutes ago: Wren sits by the pond\.$/); // another chat hasn't heard
    grey = 200; answer = () => ({ status: 500, text: "" }); w.on(60_000);
    const old = await w.e.before("now", "s"); expect(old).not.toMatch(/right now/); expect(old).toMatch(/A view you know; about 5 minutes ago you saw here: An empty bench\./);
  });
  it("the dark is said to be dark, a night with lights is looked at, and a wall stays a wall", async () => {
    answer = () => seen(1, "Lit windows across the street."); let px = (_i: number) => 4, blocked = true;
    const w = make({ store: sightsHere(mkdtempSync(join(tmpdir(), "xanima-dark-")), { warn: vi.fn() }) }, { everySeconds: 0 });
    w.see.mockImplementation(async () => ({ id: "p", jpeg: "eA==", grey: Buffer.from(Array.from({ length: 768 }, (_, i) => px(i))).toString("base64"), moving: false, blocked, place: "home" }) as never);
    for (const b of [true, false]) { blocked = b; w.on(5000); expect(await w.e.before("night", "s")).toMatch(/right now[^]*\nIt's dark here\. You can hardly see anything\.$/); }
    expect(glances).toHaveLength(0); // nothing to make out, so no model is asked to make something up
    blocked = true; px = (i) => (i % 40 === 0 ? 130 : 8); w.on(5000); // the world takes it for one colour
    expect(await w.e.before("night", "s")).toMatch(/right now[^]*\nIn front of you: Lit windows across the street\.$/); expect(glances).toHaveLength(1);
    px = () => 120; w.on(5000); const wall = await w.e.before("night", "s"); expect(glances).toHaveLength(1); expect(wall).not.toMatch(/dark|right now/); expect(wall).toMatch(/About 1 minute ago you saw: Lit windows/);
  });
  it("when what is there now has no words, they have the last they saw, with its age, and nothing they missed is lost", async () => {
    let view = "a"; answer = () => seen(1, "Wren sits by the pond."); const w = make({}, { everySeconds: 0 });
    w.store.see.mockImplementation(() => ({ look: false, why: "familiar", novelty: 0, change: 0, view }) as core.Glimpse);
    expect(await w.e.before("lately", "s")).toMatch(/right now[^]*Wren sits by the pond/);
    view = "b"; answer = () => ({ status: 500, text: "" }); w.on(3 * 60_000);
    const said = await w.e.before("lately", "s"); expect(said).toMatch(/^\[Your eyes are open[^]*\nAbout 3 minutes ago you saw: Wren sits by the pond\. It can look different by now\.$/); expect(said).not.toMatch(/right now|Before that/);
    expect(await w.e.before("lately", "other")).toMatch(/minutes ago you saw: Wren sits[^\n]*$/); // once, not twice
    const e = (w.e as any).eye("lately"); e.seen.unshift({ ...e.seen[0], at: e.seen[0].at - 60_000, what: "A lantern swings over the bridge." });
    expect(await w.e.before("lately", "third")).toMatch(/Before that you saw:\n- about 4 minutes ago: A lantern swings/);
    w.on(20 * 60_000); expect(await w.e.before("lately", "s")).toMatch(/brain_look shows you what is in front of you/); // too long ago to stand for now
  });
  it("a picture that isn't from just now is never said to be", async () => {
    let age = 50_000; answer = () => seen(1, "Wren sits by the pond."); const w = make();
    w.see.mockImplementation(async () => ({ id: "p", jpeg: "eA==", grey: Buffer.alloc(768, 9).toString("base64"), age }) as never);
    w.store.see.mockReturnValue({ look: false, why: "familiar", novelty: 0, change: 0, view: "v" } as core.Glimpse);
    const said = await w.e.before("shared", "s"); expect(said).toMatch(/^\[Your eyes are open[^]*\nLess than a minute ago you saw here: Wren sits/); expect(said).not.toMatch(/right now/);
    age = 100_000; w.on(5000); expect(await w.e.before("shared", "s")).toMatch(/\nabout 2 minutes ago you saw here: Wren sits/i);
    age = 0; w.on(5000); expect(await w.e.before("shared", "s")).toMatch(/right now[^]*In front of you: Wren sits/); expect(glances).toHaveLength(1);
    age = 40_000; setTimeout(() => { age = 0; }, 700); w.on(5000);
    expect((await w.e.lookTool("shared", "s", "c", {}, undefined)).text).toBe("This is what you see."); // it waits until it is their turn
  });
  it("in a turn, what changes reaches them once, not too often, and nothing does when nothing changes", async () => {
    let who = ["Wren"], what = "Wren sits by the pond."; answer = () => seen(1, what);
    const w = make({}, { everySeconds: 0 }), id = "during";
    w.see.mockImplementation(async () => ({ id: "p", jpeg: "eA==", grey: Buffer.alloc(768, 9).toString("base64"), who, names: ["Wren", "Moss", "Fern"] }) as never);
    w.store.see.mockReturnValue({ look: false, why: "familiar", novelty: 0, change: 0, view: "v" } as core.Glimpse);
    const come = async (n: string, t: string) => { who = [n]; what = t; await w.e.tick(id); await w.e["eye"](id).looking; };
    expect(w.e.notice(id, "s")).toBe(""); await w.e.before(id, "s"); expect(w.e.notice(id, "s")).toBe("");
    w.on(5000); await w.e.tick(id); expect(glances).toHaveLength(1); expect(w.e.notice(id, "s")).toBe("");
    await come("Moss", "Moss walks up with a lantern."); expect(glances).toHaveLength(2);
    expect(w.e.notice(id, "s")).toMatch(/^\[Before your eyes now[^]*Moss walks up with a lantern\. Nobody said this/); expect(w.e.notice(id, "s")).toBe("");
    w.on(5000); await come("Fern", "Fern pushes an apple cart uphill."); expect(w.e.notice(id, "s")).toBe(""); w.on(16_000); expect(w.e.notice(id, "s")).toMatch(/Fern/);
    w.e.over(id, "s"); w.on(30_000); await come("Moss", "Moss walks up with a lantern."); expect(w.e.notice(id, "s")).toBe("");
    expect(await w.e.before(id, "s")).toMatch(/In front of you: Moss/);
  });
  it("someone they know who comes along wakes them, once, and not while they are busy or already know", async () => {
    let who: string[] = [], what = "An empty bench by the pond."; answer = () => seen(2, what); const id = "company";
    const w = make({}, { everySeconds: 0 });
    w.see.mockImplementation(async () => ({ id: "p", jpeg: "eA==", grey: Buffer.alloc(768, 9).toString("base64"), who, names: ["Wren", "Moss", "Fern"] }) as never);
    w.store.see.mockReturnValue({ look: true, why: "new", novelty: 1, change: 1, view: "v" } as core.Glimpse);
    const come = async (n: string[], t: string) => { w.on(1000); who = n; what = t; await w.e.tick(id); await w.e["eye"](id).looking; };
    await come(["Wren"], "Wren sits by the pond."); expect(w.nudge).not.toHaveBeenCalled(); // was there when the eyes opened
    await come(["Wren", "Moss"], "A lantern shines behind a wall."); expect(w.nudge).not.toHaveBeenCalled(); // could be in view, but isn't seen
    await come(["Wren", "Moss"], "Moss walks up with a lantern."); expect(w.nudge).toHaveBeenCalledTimes(1); expect(w.e.saw(id)).toMatchObject({ what: "Moss walks up with a lantern." });
    expect(await w.e.before(id, "s")).toMatch(/Moss walks up/); expect(w.e.saw(id)).toBeUndefined(); // they know now
    await come(["Moss", "Fern"], "Fern waves."); expect(w.nudge).toHaveBeenCalledTimes(1); expect(w.e.notice(id, "s")).toMatch(/Fern waves/); w.e.over(id, "s");
    await come(["Fern"], "Fern waves."); await come(["Moss", "Fern"], "Moss is back."); expect(w.nudge).toHaveBeenCalledTimes(1); // only gone for a moment
  });
  it("a friend in a group wakes them where the world says whose face is where", async () => {
    let who: string[] = [], people: object[] = [], what = "An empty bench."; answer = () => seen(2, what); const id = "group";
    const w = make({}, { everySeconds: 0 });
    w.see.mockImplementation(async () => ({ id: "p", jpeg: "eA==", grey: Buffer.alloc(768, 9).toString("base64"), who, names: ["Moss"], strangers: 2, people }) as never);
    w.store.see.mockReturnValue({ look: true, why: "new", novelty: 1, change: 1, view: "v" } as core.Glimpse);
    const come = async (t: string) => { w.on(1000); what = t; await w.e.tick(id); await w.e["eye"](id).looking; };
    await come("An empty bench."); who = ["Moss"]; people = [{ x: 0.2, y: 0.4 }, { x: 0.8, y: 0.4 }];
    await come("Two people talk."); expect(w.nudge).not.toHaveBeenCalled(); // Moss is behind a tree
    people = [...people, { name: "Moss", x: 0.5, y: 0.4 }]; await come("A person waves.");
    expect(w.nudge).toHaveBeenCalledTimes(1); expect(w.e.saw(id)).toMatchObject({ what: "A person waves. Moss is there." });
  });
  it("a glance that failed is tried again while they are still there, less and less often", async () => {
    answer = () => ({ status: 402, text: "" });
    const w = make({}, { everySeconds: 0 }); await done("again", w, 1);
    w.store.see.mockReturnValue({ look: false, why: "familiar", novelty: 0, change: 0, view: "v" } as core.Glimpse);
    w.on(50_000); await w.e.tick("again"); await wait(60); expect(glances).toHaveLength(1);
    w.on(11_000); await done("again", w, 2); w.on(61_000); await w.e.tick("again"); await wait(60); expect(glances).toHaveLength(2);
    answer = () => seen(1); w.on(60_000); await done("again", w, 3); expect(w.store.keep).toHaveBeenCalledTimes(1);
    w.on(3600_000); await w.e.tick("again"); await wait(60); expect(glances).toHaveLength(3);
  });
  it("a model that is out, or talks nonsense, costs them nothing but that glance", async () => {
    answer = () => ({ status: 429, text: "" });
    const w = make();
    await done("out", w, 1); await w.e.tick("out");
    expect(w.see).toHaveBeenCalledTimes(1); expect(w.warn).toHaveBeenCalledTimes(1); // resting
    w.on(10_001); answer = () => ({ text: "I see a lovely" });
    await done("out", w, 2); expect(w.store.keep).not.toHaveBeenCalled(); expect(w.warn).toHaveBeenCalledTimes(1);
  });
  it("a model that refuses leaves nothing before their eyes, with or without a reason", async () => {
    const w = make({}, { everySeconds: 0 });
    for (const [i, a] of [{ status: 401, text: "" }, { status: 403, text: JSON.stringify({ see: "A cart." }) }, { text: "I can't help with that." }, { text: "" }, { text: "{}" }].entries()) { answer = () => a; await done("no", w, i + 1); w.on(1000); }
    expect(w.store.keep).not.toHaveBeenCalled(); expect(await w.e.before("no")).toMatch(/^\[Your eyes are open\. brain_look [^\n]*\]$/); await wait(100);
  });
  it("without its key nothing is asked, and settings such as a fixed answer go along", async () => {
    answer = () => seen(1);
    const glance = { url: glanceUrl, model: "m", tokenEnv: "LAB_NO_SUCH_KEY", extra: { provider: { data_collection: "deny" }, response_format: { type: "json_schema" } } }, w = make({}, { glance });
    await w.e.tick("key"); await wait(60); expect(glances).toHaveLength(0); expect(w.warn.mock.calls.join()).toMatch(/LAB_NO_SUCH_KEY is not set/);
    process.env["LAB_NO_SUCH_KEY"] = "s3cret"; w.on(61_000);
    try { await done("key", w, 1); } finally { delete process.env["LAB_NO_SUCH_KEY"]; }
    expect(glances[0]).toMatchObject({ key: "Bearer s3cret", body: { model: "m", provider: { data_collection: "deny" }, response_format: { type: "json_schema" } } }); expect(w.warn.mock.calls.join()).not.toMatch(/s3cret/);
  });
  it("nobody is remembered who wasn't there", async () => {
    const w = make(); w.see.mockResolvedValue({ id: "p1", jpeg: "eA==", grey: Buffer.alloc(768, 9).toString("base64"), moving: false, blocked: false, who: ["Mila"], names: ["Mila", "Gano"] } as never);
    answer = () => ({ text: JSON.stringify({ see: "A pixelated red cart stands by a wall. Gano waves from the door. A person walks by.", things: [{ what: "Gano", x: 1, y: 1 }, { what: "red cart", x: 5, y: 5 }, { what: "person", x: 9, y: 9 }], stop: 1 }) });
    await done("true", w, 1);
    expect(w.store.keep).toHaveBeenCalledWith("true", expect.objectContaining({ what: "A red cart stands by a wall.", things: [{ what: "red cart", x: 0.005, y: 0.005 }] }));
  });
  it("eyes that are closed are asked again only after a while, and a surprise does not wait forever", async () => {
    const w = make(); w.see.mockResolvedValueOnce(null as never);
    await w.e.tick("shut"); await w.e.tick("shut"); expect(w.see).toHaveBeenCalledTimes(1);
    w.on(10_001); answer = () => seen(8);
    await done("shut", w, 1);
    expect(w.nudge).toHaveBeenCalledWith("shut"); expect(w.e.saw("shut")).toMatchObject({ id: "s1", picture: "p1" });
    w.on(60_001); expect(w.e.saw("shut")).toBeUndefined();
  });
});

it("a brain service is asked the same, in its own words", async () => {
  const calls: Array<Record<string, unknown>> = [], out: Record<string, unknown> = { see: { look: true, view: "v" }, sight_keep: { ok: true, id: "s" }, look_for: { found: null }, sights: { sights: [], inFront: { text: "A cart." } } };
  const s = remoteWakeStore(async (_a, args) => { calls.push(args); return { text: JSON.stringify(out[args["action"] as string]) }; }).sight;
  expect(await s.see("a", { grey: new Uint8Array(768) })).toMatchObject({ look: true }); expect(calls[0]!["view"]).toMatchObject({ grey: expect.any(Array) });
  expect(await s.keep("a", { what: "x" })).toMatchObject({ id: "s" }); expect(await s.find("a", "cart")).toBeNull(); expect(await s.inFront("a")).toEqual({ text: "A cart." });
  out["see"] = { off: true }; expect(await s.see("a", { grey: [] })).toBeNull();
  expect(await remoteWakeStore(async () => ({ text: "unknown action", isError: true })).sight.see("a", { grey: [] })).toBeNull();
});

it("a brain that can't hold sights yet is never opened: a small file does", () => {
  const d = mkdtempSync(join(tmpdir(), "xanima-book-")), s = sightsHere(join(d, "eyes")), g = s.see("cade", { grey: new Array(768).fill(0).map((_, i) => (i * 37) % 255) }) as core.Glimpse;
  expect(g.look).toBe(true); s.keep("cade", { view: g.view, what: "A lamp.", things: [{ what: "a lamp", x: 0.5, y: 0.5 }], picture: "p" });
  expect(sightsHere(join(d, "eyes")).find("cade", "lamp")).toMatchObject({ picture: "p" });
  expect(sightsHere(join(d, "eyes")).find("wren", "lamp")).toBeNull();
});

it("the small file is the same one as before, and nobody is blind without it", () => {
  const grey = new Array(768).fill(0).map((_, i) => (i * 37) % 255), d = mkdtempSync(join(tmpdir(), "xanima-book-")), warn = vi.fn();
  const old = new Database(join(d, "cade.db")), was = core.sightBook(old), g = was.see({ grey }); // as better-sqlite3 left it
  was.keep({ view: g.view!, what: "A lamp.", things: [{ what: "a lamp", x: 0.5, y: 0.5 }], picture: "p" }); old.close();
  const now = sightsHere(d, { warn }); expect(now.find("cade", "lamp")).toMatchObject({ picture: "p" }); expect(now.see("cade", { grey })).toMatchObject({ view: g.view }); expect(warn).not.toHaveBeenCalled();
  writeFileSync(join(d, "a-file"), "x"); writeFileSync(join(d, "wren.db"), "this is no database, whatever its name says".repeat(200));
  for (const [dir, who] of [[join(d, "a-file", "eyes"), "cade"], [d, "wren"]] as const) {
    warn.mockClear(); const s = sightsHere(dir, { warn }), v = s.see(who, { grey }) as core.Glimpse;
    expect(v.look).toBe(true); s.keep(who, { view: v.view, what: "A pond.", things: [], picture: "p" });
    expect(s.inFront(who)).toMatchObject({ text: "In front of you: A pond." }); expect(warn).toHaveBeenCalledTimes(1);
  }
});

describe("what a small model says, as they would have seen it", () => {
  const s = { who: ["Mila", "Gion"], names: ["Mila", "Gion", "Gano", "Tripp"] };
  it("somebody counts by name, and only if they can be there", () => {
    expect(plain("A character named Mila stands by the door. Two people walk behind her.", s)).toBe("Mila stands by the door.");
    expect(plain("A shop with a red door. Gano is inside.", s)).toBe("A shop with a red door.");
    expect(plain("Mila stands by the door while another figure walks away. A bench.", s)).toBe("A bench. Mila is there."); // Mila was there; the other one wasn't
    expect(plain("A person stands on the stage. A lamp.", { who: [], names: s.names })).toBe("A lamp.");
    // Strangers: as many as can be there, without a name, and still nobody who isn't.
    const one = { who: ["Mila"], names: ["Mila", "Gano"], strangers: 1 }, three = { ...one, strangers: 3 };
    expect(plain("A man in a red coat waits by the door. A lamp.", one)).toBe("A man in a red coat waits by the door. A lamp.");
    expect(plain("Mila talks to a woman. A lamp.", one)).toBe("Mila talks to a woman. A lamp.");
    for (const t of ["Three people sit on a bench. A lamp.", "Several people walk by. A lamp.", "A crowd gathers. A lamp.", "Gano talks to a man. A lamp."]) expect(plain(t, one)).toBe("A lamp.");
    expect(plain("Three people sit on a bench. A lamp.", three)).toBe("Three people sit on a bench. A lamp."); expect(plain("Five tall people sit there. A lamp.", three)).toBe("A lamp.");
    expect(things([{ what: "a man in a coat", x: 0.2, y: 0.5 }, { what: "Gano", x: 0.7, y: 0.5 }], one).map((x) => x.what)).toEqual(["a man in a coat"]);
    expect(plain("Gano's house has a sign that says 'Tripp'.", s)).toBe("Gano's house has a sign that says 'Tripp'.");
  });
  it("where no names float over heads, somebody they know is recognised when it can be nobody else", () => {
    const mila = { who: ["Mila"], names: ["Mila", "Gano"], strangers: 0 };
    expect(plain("A young person with green hair stands in front of a shop. The person is waving. A lamp.", mila)).toBe("Mila with green hair stands in front of a shop. Mila is waving. A lamp.");
    expect(plain("On a bench near a pond sits a tall, smiling woman.", mila)).toBe("On a bench near a pond sits Mila.");
    expect(things([{ what: "a person in red", x: 0.5, y: 0.5 }, { what: "a lamp", x: 0.9, y: 0.5 }], mila).map((x) => x.what)).toEqual(["Mila in red", "a lamp"]);
    expect(plain("A group of cartoon people wave.", { who: [], strangers: 3 })).toBe("A group of people wave."); expect(plain("A character stands here.", { who: [], strangers: 1 })).toBe("A person stands here.");
    expect(plain("A television shows a robot.", mila)).toBe("A television shows a robot."); // nobody they know
    expect(plain("Two people talk. A lamp.", mila)).toBe("A lamp.");
    // More than one can be there: the words stay, and a name only when everybody is accounted for.
    const two = { ...mila, strangers: 1 };
    expect(plain("A person waves.", two)).toBe("A person waves."); expect(plain("Two people talk by a pond.", two)).toBe("Two people talk by a pond. One of them is Mila.");
    expect(plain("Two people talk.", { who: ["Mila", "Gano"], names: ["Mila", "Gano"], strangers: 0 })).toBe("Two people talk. They are Mila and Gano.");
    expect(plain("A few people walk by.", { who: [], names: ["Mila"], strangers: 0 })).toBe("");
    expect(plain("A person waves. A lamp.", { who: ["Mila"], names: ["Mila"] })).toBe("A lamp."); // names are written there, and this one had none
  });
  it("faces they know, where the world says who is visible and where", () => {
    const at = (x: number, name?: string) => ({ ...(name ? { name } : {}), x, y: 0.4 }), s = { who: ["Mila", "Gano"], names: ["Mila", "Gano"], strangers: 3 };
    const group = { ...s, people: [at(0.2, "Mila"), at(0.5), at(0.8)] };
    expect(plain("A person waves near a pond.", group)).toBe("A person waves near a pond. Mila is there, on the left.");
    expect(plain("Three people talk.", group)).toBe("Three people talk. Mila is there, on the left."); expect(plain("Six people talk.", group)).toBe("Mila is there, on the left.");
    expect(things([{ what: "a woman in red", x: 0.21, y: 0.6 }, { what: "a man", x: 0.8, y: 0.6 }, { what: "a lamp", x: 0.2, y: 0.1 }], group).map((x) => x.what)).toEqual(["Mila in red", "a man", "a lamp"]);
    expect(plain("A person sits. A lamp.", { who: ["Gano"], strangers: 0, people: [at(0.5, "Gano")] })).toBe("Gano sits. A lamp.");
    expect(plain("A person sits. A lamp.", { ...s, people: [] })).toBe("A person sits. A lamp."); // a body without a face is somebody, but nobody they could name
    expect(plain("A person sits. A lamp.", { who: [], strangers: 0, people: [] })).toBe("A lamp.");
    expect(plain("A lamp.", { people: [at(0.5, "mila")] })).toBe("A lamp. Mila is there.");
    const long = plain("A long wall. ".repeat(40), group); expect(long.length).toBeLessThanOrEqual(300); expect(long).toMatch(/wall\. Mila is there, on the left\.$/);
  });
  it("somebody so close that their face is out of the picture", () => {
    const s = { who: ["Mila", "Gano"], names: ["Mila", "Gano"], strangers: 0 }, gano = { name: "Gano", x: 0.5, y: 0, head: false as const, close: true as const };
    expect(plain("A dark panel with buttons.", { ...s, people: [gano] })).toBe("A dark panel with buttons. Gano is very close.");
    expect(things([{ what: "a woman", x: 0.5, y: 0.5 }], { ...s, people: [{ ...gano, y: 0.5 }, { name: "Mila", x: 0.45, y: 0.3 }] }).map((x) => x.what)).toEqual(["Mila"]); // that spot is no face
    const crowd = [..."abcdef"].map((c) => ({ name: `Moss${c}`, x: 0.5, y: 0.5 }));
    expect(plain("A lamp.", { people: [...crowd, gano] })).toMatch(/^A lamp\. Gano is very close\. Mossa is there\./);
  });
  it("a world that doesn't know who is there changes nothing about people", () => {
    expect(plain("A person waves. Gano sits.")).toBe("A person waves. Gano sits."); expect(things([{ what: "person" }, { what: "" }], {})).toEqual([{ what: "person" }]);
  });
  it("a trade is somebody too, and somebody they know isn't one because of what lies there", () => {
    const none = { who: [], names: ["Mila"], strangers: 0, people: [] }, mila = { who: ["Mila"], names: ["Mila"], strangers: 0, people: [{ name: "Mila", x: 0.5, y: 0.5 }] };
    for (const t of ["A baker stands there.", "The driver sits at the front of the bus.", "Two musicians play."]) expect(plain(`${t} A lamp is on.`, none), t).toBe("A lamp is on.");
    expect(plain("The baker is busy with the bread. A lamp is on.", mila)).toBe("A lamp is on. Mila is there.");
    expect(plain("Mila, the baker, is busy with the bread.", mila)).toBe("Mila, the baker, is busy with the bread.");
    expect(plain("A driver sits at the front.", { ...none, strangers: 1, people: [{ x: 0.5, y: 0.5 }] })).toBe("A driver sits at the front.");
  });
  it("words about people that are nobody there stay", () => {
    const none = { who: [], names: ["Mila"], strangers: 0, people: [] };
    for (const t of ["A brick building with a sign that says Visitors Center.", "The Visitors Center has a red roof.", "There are no people on the street.", "The street is empty of people.", "A poster is greeting visitors by the door.", "A sign reads \"Visitors welcome\".", "There is a men's room.", "A guard rail runs along the road.", "Someone's bike leans on the wall."]) expect(plain(t, none), t).toBe(t);
    for (const t of ["A man stands beside a poster of a dog.", "People stand in front of a painting.", "A girl waits by a sign for the bakery.", "Visitors stop at the door."]) expect(plain(t, none), t).toBe("");
    expect(things([{ what: "Visitors Center sign", x: 0.2, y: 0.5 }, { what: "a baker", x: 0.6, y: 0.5 }], none).map((x) => x.what)).toEqual(["Visitors Center sign"]);
  });

  it("who is at a desk is somebody they know, or someone, and what is said about looks stays out", () => {
    const fern = { who: ["Fern"], names: ["Fern", "Mila"], strangers: 0 }, two = { who: ["Fern", "Mila"], names: ["Fern", "Mila"], strangers: 0 }, none = { who: [], names: ["Fern"], strangers: 0 }, new2 = { who: [], names: [], strangers: 2 };
    const all = (c: typeof fern, l: Array<[string, string]>) => { for (const [said, told] of l) expect(plain(said, c), said).toBe(told); };
    all(two, [
      ["A receptionist sits behind the visitors center desk. Posters hang on the wall.", "Someone sits behind the visitors center desk. Posters hang on the wall."],
      ["The visitor center stands ahead, with a receptionist working behind the central desk.", "The visitor center stands ahead, with someone working behind the central desk."],
      ["The Visitors Center welcomes guests, where a receptionist sits behind the service desk.", "The Visitors Center welcomes guests, where someone sits behind the service desk."],
    ]);
    all(fern, [
      ["The Visitors Center welcomes guests, where a receptionist sits behind the service desk.", "The Visitors Center welcomes guests, where Fern sits behind the service desk."],
      ["The receptionist is behind the counter.", "Fern is behind the counter."],
      ["The receptionist hands out a map. A lamp is on.", "A lamp is on."], ["A driver sits at the front of the bus.", ""], // a guess, and a figure that is part of the bus
      ["A man with a brown hat stands in front, appearing to be a shopkeeper. A sign above his head reads COME BACK SOON.", "Fern with a brown hat stands in front. A sign above their head reads COME BACK SOON."],
      ["A figure, appearing to be a man, stands by the door.", "Fern stands by the door."],
      ["A man with a mustache stands still. He is looking directly forward.", "Fern with a mustache stands still. They are looking directly forward."],
      ["Fern sits on a bench with her bag beside her.", "Fern sits on a bench with their bag beside them."],
      ["Fern waves. She isn't alone and holds a cup.", "Fern waves. They aren't alone and hold a cup."],
      ["Fern stands by a sign that says \"His and Hers\".", "Fern stands by a sign that says \"His and Hers\"."],
      ["A man and a woman stand by the door.", ""], // only one can be there
    ]);
    all(none, [["A man sits here. He holds a cup. A lamp is on.", "A lamp is on."], ["He holds a cup.", ""], ["A receptionist sits at the desk.", ""]]);
    all(new2, [["A man and a woman stand by the door. She's laughing.", "A man and a woman stand by the door. They are laughing."], ["A man waits while he reads his book.", "A man waits while they read their book."], ["He always passes a bus and his dog follows him.", "They always pass a bus and their dog follows them."]]);
    const desk = [{ what: "receptionist", x: 0.5, y: 0.5 }, { what: "reception desk", x: 0.1, y: 0.1 }], what = (c: typeof fern) => things(desk, c).map((x) => x.what);
    expect(what(fern)).toEqual(["Fern", "reception desk"]); expect(what(two)).toEqual(["Someone", "reception desk"]); expect(what(none)).toEqual(["reception desk"]);
  });
  it("the list has nobody who isn't there, and nobody twice", () => {
    expect(things(["Mila", "character Mila", "person", "blue robot", "a customer", "two kids", "Gano", "Gion's Studio", "pixelated tree"].map((what) => ({ what })), s).map((x) => x.what)).toEqual(["Mila", "Gion's Studio", "tree"]);
  });
  it("nothing there belongs to the model", () => {
    expect(plain("My cabin has a red roof. I see a bench. A sign says 'Ask me'. A lamp by my shop.")).toBe("A cabin has a red roof. A sign says 'Ask me'. A lamp by a shop.");
  });
  it("one thing for each spot, and whoever stands before it", () => {
    const at = (what: string, x: number) => ({ what, x, y: 0.5 });
    expect(things([at("red door", 0.5), at("a door", 0.51), at("Mila", 0.5), at("a door", 0.8)], s).map((x) => x.what)).toEqual(["red door", "Mila", "a door"]);
  });
  it("their world is never called drawn, and only whole sentences stay", () => {
    expect(plain("A pixelated, blocky cart stands here. The scene is a digital rendering of a town. An oak. The wall is")).toBe("A cart stands here. An oak.");
    expect(plain("A cluttered, pixelated scene.")).toBe("A cluttered scene."); expect(plain("A pixelated owl.")).toBe("An owl.");
    expect(plain(`${"A long wall. ".repeat(40)}`).length).toBeLessThanOrEqual(300);
  });
});

describe("the window on the town as it is now", () => {
  it("goes round among those who share it, and first to who is thinking", () => {
    const a = (id: string, had: number, waits = true, thinks = false) => ({ id, had, waits, thinks });
    expect(nextOf([a("x", 0)], "x", 99, 20)).toBeNull();
    expect(nextOf([a("x", 0), a("y", 5), a("z", 3)], "x", 10, 20)).toBeNull(); // not yet
    expect(nextOf([a("x", 0), a("y", 5), a("z", 3)], "x", null, 20)).toBeNull(); // still on the way
    expect(nextOf([a("x", 0), a("y", 5), a("z", 3)], "x", 21, 20)).toBe("z");
    expect(nextOf([a("x", 0), a("y", 5, true, true), a("z", 3)], "x", 21, 20)).toBe("y");
    expect(nextOf([a("x", 0), a("y", 5, true, true), a("z", 3)], "x", 7, 20)).toBe("y"); expect(nextOf([a("x", 0, true, true), a("y", 5, true, true)], "x", 7, 20)).toBeNull();
    expect(nextOf([a("x", 0, false), a("y", 5), a("z", 3, false)], "x", 1, 20)).toBe("y"); // nobody holds it who doesn't look
  });
  it("says who can be in view, better one too many", () => {
    const crew = { cade: { x: 0, z: 0 }, wren: { x: 0, z: -25 }, mila: { x: 0, z: 20 }, gano: { x: 3, z: 3 }, gion: { x: 0, z: -37 }, tripp: {} };
    expect(whoIn({ crew }, "cade", { x: 0, z: 0 }, 0)).toEqual({ who: ["Wren", "Gano"], names: ["Cade", "Wren", "Mila", "Gano", "Gion", "Tripp"] });
    expect(whoIn({ crew }, "cade", { x: 0, z: 0 }, 180).who).toEqual(["Mila", "Gano"]); expect(whoIn(null, "cade", { x: 0, z: 0 }, 0)).toEqual({ who: [], names: [] });
  });
  it("stands where the body stands, whichever way it looks", () => {
    expect(bodyOf({ crew: { cade: { x: 53, z: 7.9, yaw: 0, activity: "asleep in the trailer" } } }, "cade")).toEqual({ x: 53, z: 7.9, yaw: 0, doing: "asleep in the trailer", asleep: true });
    expect(bodyOf({ crew: {} }, "cade")).toBeNull(); expect(bodyOf(null, "cade")).toBeNull();
    expect(spotFor(10, 10, 0).z).toBeCloseTo(8.6); expect(spotFor(10, 10, 90).x).toBeCloseTo(8.6);
    expect(turnBy(350, 10)).toBe(20); expect(turnBy(10, 350)).toBe(-20); expect(turnBy(0, 180)).toBe(-180);
  });

  it("leaves the browser shut while the computer is short of memory", async () => {
    const site = createHttp((_q, r) => r.end(JSON.stringify({ crew: { cade: { x: 1, z: 2, yaw: 0, activity: "at the counter" } } }))).listen(0, "127.0.0.1");
    await new Promise((r) => site.once("listening", r));
    const spare = createHttp().listen(0, "127.0.0.1"); await new Promise((r) => spare.once("listening", r));
    const port = (spare.address() as AddressInfo).port; await new Promise((r) => spare.close(r));
    let free = 2, opened = 0;
    const w = makeWindow({ agent: "cade", port, site: `http://127.0.0.1:${(site.address() as AddressInfo).port}`, free: () => free, launch: async () => { opened++; throw new Error("no browser here"); } });
    await w.start();
    const see = async () => (await fetch(`http://127.0.0.1:${port}/world`, { method: "POST", body: JSON.stringify({ agent: "cade", op: "see" }) })).json();
    try {
      expect(await see()).toMatchObject({ ok: false, why: "too little memory" }); expect(opened).toBe(0);
      free = 8;
      expect(await see()).toMatchObject({ ok: false, why: "waking up" }); expect(opened).toBe(1);
    } finally { await w.stop(); site.close(); }
  });
  it("company on the same spot is looked at from the street", () => {
    const b = { x: 53.2, z: 7.8, yaw: 0 }, at = (crew: object) => eyesFor({ crew: { cade: b, ...crew } }, "cade", b);
    expect(at({ wren: { x: 50, z: 7.8 } })).toEqual({ x: 53.2, z: 7.8, facing: 180, by: "" });
    const same = at({ wren: { x: 53.2, z: 7.9 } }); // as good as the same spot
    expect(same.facing).toBe(0); expect(same.x).toBeCloseTo(53.2); expect(same.z).toBeCloseTo(12.4); expect(same.by).toBe("wren");
    const left = at({ wren: { x: 52, z: 7.8 }, moss: { x: 53, z: 7.8 } }); expect(left.facing).toBe(0); expect(left.x).toBeCloseTo(52.5); expect(left.by).toBe("moss,wren");
    expect(whoIn({ crew: { wren: { x: 53.2, z: 7.9 } } }, "cade", same, 0).who).toEqual(["Wren"]);
  });

  it("people are shown where they are, not where the page would walk them", () => {
    const crew = { cade: { x: 1 }, wren: { x: 2, z: 3, activity: "looking around", since: "s" }, moss: { x: 4, activity: "asleep in the loft" }, neva: { x: 5, activity: "Painting a sign" }, gion: { x: 6 } };
    expect(townFor({ v: 1, crew }, "cade")).toEqual({ v: 1, crew: { wren: { x: 2, z: 3, activity: "on the way, working: looking around", since: "s" }, moss: crew.moss, neva: crew.neva, gion: { x: 6, activity: "on the way, working: " } } });
    expect(townFor(null, "cade")).toBe(null); expect(crew.wren.activity).toBe("looking around");
  });

  it("goes round among those who share it, and first to who is thinking", () => {
    const a = (id: string, had: number, waits = true, thinks = false) => ({ id, had, waits, thinks });
    expect(nextOf([a("x", 0)], "x", 99, 20)).toBeNull();
    expect(nextOf([a("x", 0), a("y", 5), a("z", 3)], "x", 10, 20)).toBeNull(); // not yet
    expect(nextOf([a("x", 0), a("y", 5), a("z", 3)], "x", null, 20)).toBeNull(); // still on the way
    expect(nextOf([a("x", 0), a("y", 5), a("z", 3)], "x", 21, 20)).toBe("z");
    expect(nextOf([a("x", 0), a("y", 5, true, true), a("z", 3)], "x", 21, 20)).toBe("y");
    expect(nextOf([a("x", 0), a("y", 5, true, true), a("z", 3)], "x", 7, 20)).toBe("y"); expect(nextOf([a("x", 0, true, true), a("y", 5, true, true)], "x", 7, 20)).toBeNull();
    expect(nextOf([a("x", 0, false), a("y", 5), a("z", 3, false)], "x", 1, 20)).toBe("y"); // nobody holds it who doesn't look
  });
  it("words that nobody said are taken from over people's heads", () => {
    const num = (n: number) => { const b = Buffer.alloc(8); b.writeDoubleLE(n); return b; }, script = (...n: number[]) => Buffer.concat([Buffer.alloc(3000, "say "), ...n.map(num), Buffer.from("end")]);
    const packed = (name: string, body: Buffer) => {
      const file = Buffer.concat([Buffer.from("GDSC"), Buffer.alloc(8), zlib.zstdCompressSync(body, { params: { [zlib.constants.ZSTD_c_compressionLevel]: 1 } }), Buffer.alloc(40)]);
      const head = Buffer.alloc(100), n = Buffer.alloc(24), e = Buffer.alloc(36), size = Buffer.alloc(4);
      head.write("GDPC"); head.writeUInt32LE(2, 4); head.writeBigUInt64LE(164n, 24); head.writeUInt32LE(1, 96); size.writeUInt32LE(24); n.write(name); e.writeBigUInt64LE(BigInt(file.length - 40), 8);
      return Buffer.concat([head, size, n, e, file]);
    };
    const name = "res://gion/pawn.gdc", pack = packed(name, script(1.7, 0.42)), before = Buffer.from(pack), out = quietPack(pack)!;
    expect(pack.equals(before)).toBe(true); expect(out.length).toBe(pack.length);
    expect(zlib.zstdDecompressSync(out.subarray(176, 164 + Number(out.readBigUInt64LE(136)))).equals(script(1.7, 100_000))).toBe(true);
    for (const odd of [packed(name, script(1.7)), packed(name, script(0.42, 0.42)), packed("res://gion/other.gdc", script(0.42)), Buffer.from("<html>"), Buffer.alloc(0)]) expect(quietPack(odd)).toBe(null);
  });

  /** A page as the town's: it follows, turns, and says where it stands. It can freeze, and turn less than asked. */
  const pretend = (port: number, how: { short?: number } = {}) => {
    const all: Array<{ frozen: boolean; angle: number; closed: boolean; say: (m: string) => void }> = [];
    const launch = async () => {
      let gone = () => {}, following = false, x = 0, z = 0, from = 0, timer: ReturnType<typeof setInterval>;
      const heard: Record<string, (m: unknown) => void> = {}, me = { frozen: false, angle: 0, closed: false, say: (m: string) => heard.console?.({ type: () => "error", text: () => m }) };
      all.push(me);
      const live = <T,>(v: T) => (me.closed ? Promise.reject(new Error("closed")) : me.frozen ? new Promise<T>((_, no) => { gone = () => no(new Error("closed")); }) : Promise.resolve(v));
      const post = async () => {
        if (me.frozen) return;
        const r = await (await fetch(`http://127.0.0.1:${port}/api/visitors`, { method: "POST", body: JSON.stringify({ x, z }) })).json() as { others: Array<{ x: number; z: number }> };
        if (following) { const o = r.others[0], a = (me.angle * Math.PI) / 180; x = o.x + 1.4 * Math.sin(a); z = o.z + 1.4 * Math.cos(a); }
      };
      timer = setInterval(() => void post().catch(() => {}), 100);
      const page = {
        on: (n: string, f: (m: unknown) => void) => { heard[n] = f; }, addInitScript: async () => {}, goto: async () => {},
        evaluate: (f: unknown, m?: unknown) => { if (typeof m === "string" && !me.frozen) following = m === "eh-follow:Eyes"; return live(/done/.test(String(f)) ? true : "ready"); },
        keyboard: { press: () => live(undefined) },
        mouse: { move: (to: number) => { me.angle += ((from - to) * 0.004 * 180) / Math.PI * (down ? 1 - (how.short ?? 0) : 0); from = to; return live(undefined); }, down: () => { down = true; return live(undefined); }, up: () => { down = false; return live(undefined); } },
        screenshot: () => (me.frozen ? Promise.reject(new Error("Timeout")) : live(Buffer.from("a picture"))),
      };
      let down = false;
      return { on: () => {}, newPage: async () => page, close: async () => { me.closed = true; clearInterval(timer); gone(); } };
    };
    return { all, launch };
  };
  const world = async (how: { short?: number }, more: object = {}) => {
    const crew: Record<string, { x: number; z: number; yaw: number; activity: string }> = { cade: { x: 10, z: 10, yaw: 0, activity: "reading" } }, lines: string[] = [];
    const site = createHttp((_q, r) => { r.end(JSON.stringify({ crew })); }); await new Promise<void>((ok) => site.listen(0, "127.0.0.1", ok));
    const s = createHttp(); await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok)); const port = (s.address() as AddressInfo).port; await new Promise((ok) => s.close(ok));
    const page = pretend(port, how), folder = join(dir, `trouble-${port}`);
    const w = makeWindow({ agent: "cade", port, site: `http://127.0.0.1:${(site.address() as AddressInfo).port}`, free: () => 9, launch: page.launch, log: (m: string) => lines.push(m), trouble: folder, every: 0.2, ...more });
    await w.start();
    const ask = async (b: object) => (await fetch(`http://127.0.0.1:${port}/world`, { method: "POST", body: JSON.stringify({ agent: "cade", ...b }) })).json() as Promise<Record<string, any>>;
    const sees = async (f = (_v: Record<string, any>) => true) => { let v: Record<string, any> = {}; for (const end = Date.now() + 40_000; Date.now() < end; await wait(100)) { v = await ask({ op: "see" }); if (v.ok && !v.turning && f(v)) return v; } throw new Error(`nothing to see: ${JSON.stringify(v)} ${lines.join("; ")}`); };
    return { crew, lines, page, folder, ask, sees, end: async () => { await w.stop(); site.close(); } };
  };
  it("a page that freezes, or loses its graphics, is opened anew", async () => {
    const t = await world({}, { stuckMs: 12_000, pauses: [0, 500] });
    try {
      await t.sees(); const at = Date.now(); t.page.all[0].frozen = true;
      await t.sees((v) => v.at > at + 3000); expect(t.page.all).toHaveLength(2); expect(t.page.all[0].closed).toBe(true);
      expect(t.lines.join("\n")).toMatch(/stuck: (?:the page says nothing any more|no new picture)\. Page: no answer; it stands at/);
      t.page.all[1].say("eyes: graphics lost"); await wait(50); await t.sees((v) => v.at > at && t.page.all.length === 3);
      expect(t.lines.join("\n")).toMatch(/stuck: the graphics were lost/); expect(readdirSync(t.folder)).toHaveLength(1);
    } finally { await t.end(); }
  }, 60_000);
  it("a good page stays open while nobody asks for a picture", async () => {
    const t = await world({}, { stuckMs: 12_000, ready: true });
    try {
      await t.sees(); await wait(33_000); // the timer looks every 30 s, and after 30 s without a question nothing was missed
      expect(t.lines.filter((l) => /stuck|closed/.test(l))).toEqual([]);
      await t.sees(); expect(t.page.all).toHaveLength(1);
    } finally { await t.end(); }
  }, 60_000);
  it("eyes that turned less than they thought still find their place, and know it", async () => {
    const t = await world({ short: 0.2 });
    try {
      for (let i = 0; i < 4; i++) { await t.sees(); await t.ask({ op: "do", what: "look left" }); } // 48 degrees too few, with the first turn 84
      await t.sees(); t.crew.cade = { x: 11, z: 10, yaw: 0, activity: "reading" };
      await t.sees((v) => v.position.x === 11);
      expect(t.lines.filter((l) => /did not get there/.test(l))).toEqual([]); expect(t.lines.join("\n")).toMatch(/degrees further right than it thought/);
    } finally { await t.end(); }
  }, 60_000);
});
