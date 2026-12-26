// Self-waking against a real brain service: the plugin's pulse asks brain_wake, starts the turn and reports back.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import plugin, { __remoteRuntimeForTests } from "../../src/index.js";
import { makeMockApi } from "../mock-api.js";
import { HAVE_SERVER, startServer, type RunningServer } from "./server-harness.js";

const AGENTS = ["labmoss", "labfern"];
describe.skipIf(!HAVE_SERVER)("self-waking over the brain service", () => {
  let svc: RunningServer;
  const woke: Array<{ sessionKey: string; message: string }> = [], stops: Array<() => Promise<unknown>> = [];
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const level = (agent: string, need: string, v: number) => { const db = new Database(join(svc.root, "brains", agent, "brain.db")); db.prepare("UPDATE inner_needs SET level = ? WHERE need = ?").run(v, need); db.close(); };
  const rows = (agent: string) => { const db = new Database(join(svc.root, "brains", agent, "brain.db"), { readonly: true }); try { return db.prepare("SELECT reason, status FROM inner_wakes ORDER BY at").all() as Array<{ reason: string; status: string }>; } finally { db.close(); } };
  const host = async (innerLife: unknown) => {
    const config = { agents: AGENTS, brainMode: "remote", brainUrl: svc.url, brainTokenFile: join(svc.tokenDir, "{agentId}.token"), innerLife };
    const m = makeMockApi(config, { configFile: { plugins: { entries: { xanima: { config } } } } });
    (m.api.runtime as Record<string, unknown>)["subagent"] = {
      async run(p: { sessionKey: string; message: string }) { woke.push(p); return { runId: String(woke.length) }; },
      async waitForRun() { return { status: "ok", terminalReply: { text: "I'll let it pass." } }; },
    };
    plugin.register(m.api as never);
    await m.fire("gateway_start", {}, {});
    stops.push(() => m.fire("gateway_stop", {}, {}));
    await __remoteRuntimeForTests()!.startupCheck;
    return m;
  };
  beforeAll(async () => {
    svc = await startServer(undefined, { brain: { innerLife: { selfWake: { enabled: true, unlimited: ["labmoss"], contact: true } } } });
    for (const a of AGENTS) svc.writeTokenFile(a, svc.mint(a, ["read", "write"]));
  });
  afterAll(async () => { for (const s of stops) await s(); await svc.stop(); });

  test("off in the plugin: the service being on is not enough", async () => {
    await host({ enabled: true });
    await sleep(1500);
    expect(woke).toEqual([]);
  });

  test("a text reaches the right brain over the service, once", async () => {
    const f = join(svc.root, "phones.json");
    writeFileSync(f, JSON.stringify({ alerts: [{ to: "labfern", chat: "c1", kind: "text", from: "citizen", count: 2 }] }));
    const m = await host({ selfWake: { enabled: true, pulseSeconds: 1, contact: { enabled: true, alerts: [{ file: f }] } } });
    for (let i = 0; i < 50 && !rows("labfern").some((r) => r.status === "passed"); i++) await sleep(100);
    await sleep(2200);
    expect(woke.splice(0).map((w) => w.sessionKey)).toEqual(["agent:labfern:xanima-self"]);
    expect(rows("labfern")).toEqual([{ reason: "a new text", status: "passed" }]);
    await m.fire("gateway_stop", {}, {});
  });

  test("on in both: the lonely one wakes, the content one sleeps, and the outcome is kept on the service", async () => {
    await host({ selfWake: { enabled: true, pulseSeconds: 1 } });
    await sleep(2200); // first pulses start both inner states
    expect(woke).toEqual([]);
    level("labmoss", "social", 0.05);
    for (let i = 0; i < 40 && !rows("labmoss").some((r) => r.reason === "lonely" && r.status === "passed"); i++) await sleep(100);
    expect(woke.map((w) => w.sessionKey)).toEqual(["agent:labmoss:xanima-self"]);
    expect(woke[0]!.message).toContain("lonely");
    expect(rows("labmoss")).toEqual([{ reason: "lonely", status: "passed" }]);
    expect(rows("labfern")).toHaveLength(1); // the text from before, and nothing else
  });

  test("a letter, a trigger of their own, and where they left off, all kept on the service", async () => {
    const mail = join(svc.root, "mail"), f = join(svc.root, "events.json"); woke.length = 0;
    for (const a of AGENTS) mkdirSync(join(mail, a), { recursive: true });
    writeFileSync(f, JSON.stringify({ events: [] }));
    const db = new Database(join(svc.root, "brains", "labmoss", "brain.db"));
    db.prepare("INSERT INTO inner_wake_notes (id, what, on_event, created_at, every) VALUES ('n1', 'Bring the cake', 'Rowan gets home', ?, 'time')").run(Date.now()); db.close();
    const m = await host({ selfWake: { enabled: true, pulseSeconds: 1, contact: { enabled: true, alerts: [{ file: f }], mailboxes: [{ dir: join(mail, "{agent}") }] } } });
    writeFileSync(join(mail, "labfern", "l1.json"), "{}");
    writeFileSync(f, JSON.stringify({ events: [{ id: "e1", what: "Rowan is home", at: new Date().toISOString() }] }));
    for (let i = 0; i < 80 && woke.length < 2; i++) await sleep(100);
    await sleep(1500);
    const got = woke.splice(0);
    expect(got.map((w) => w.sessionKey).sort()).toEqual(["agent:labfern:xanima-self", "agent:labmoss:xanima-self"]);
    expect(got.map((w) => w.message).join()).toMatch(/new letter/); expect(got.map((w) => w.message).join()).toMatch(/Bring the cake/);

    const ctx = (s: string) => ({ agentId: "labfern", sessionKey: `agent:labfern:${s}` });
    await m.fire("llm_output", { assistantTexts: ["The gate is half painted."], prompt: "go" }, ctx("xanima-self"));
    await m.fire("agent_end", { messages: [], success: true }, ctx("xanima-self"));
    const next = JSON.stringify(await m.fire("before_prompt_build", { prompt: "Hello?", messages: [] }, ctx("main")));
    expect(next).toMatch(/where you left off/); expect(next).toMatch(/you said: .*half painted/);
    await m.fire("gateway_stop", {}, {});
  });

  test("a plan and a hangout between two brains on the service: carried over, turn by turn, until one leaves", async () => {
    woke.length = 0;
    const m = await host({ selfWake: { enabled: true, pulseSeconds: 1 } });
    const tool = (agent: string, args: object) => { const t = m.rec.tools.map((x: any) => (typeof x === "function" ? x({ agentId: agent, sessionKey: `agent:${agent}:main` }) : x)).flat().find((x: any) => x?.name === "brain_inner"); return t.execute("c1", args); };
    const said = JSON.stringify(await tool("labmoss", { action: "invite", who: "labfern", what: "Movies" }));
    const plan = /\[([0-9a-f]{8})\]/.exec(said)![1]!;
    const mine = (a: string) => woke.filter((w) => w.sessionKey.startsWith(`agent:${a}:`));
    for (let i = 0; i < 60 && !mine("labfern").length; i++) await sleep(100);
    expect(mine("labfern")[0]!.message).toMatch(/labmoss asks you along: "Movies"/);
    await tool("labfern", { action: "answer", plan_id: plan, yes: true });
    // The mock host always answers "I'll let it pass.", so both go quiet at once and it ends by itself.
    for (let i = 0; i < 80 && mine("labfern").length < 2; i++) await sleep(100);
    await sleep(2500);
    expect(mine("labmoss").at(-1)!.sessionKey).toBe(`agent:labmoss:xanima-together:${plan}`);
    expect(mine("labfern").at(-1)!.message).toMatch(/labmoss is here.*labmoss says nothing/s);
    const n = woke.length; await sleep(2000); expect(woke).toHaveLength(n);
  }, 20_000);
});
