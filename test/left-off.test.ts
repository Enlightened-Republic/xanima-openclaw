// Where they left off: the end of each turn is kept and given back at the next one, across sessions.
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import plugin from "../src/index.js";
import { makeMockApi } from "./mock-api.js";

const MIN = 60_000;
let stops: Array<() => Promise<unknown>> = [];
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"], now: Date.UTC(2026, 10, 2, 12) }); });
afterEach(async () => { for (const s of stops) await s(); stops = []; vi.useRealTimers(); });

async function host(innerLife: unknown) {
  const a = `labmoss-${randomUUID().slice(0, 6)}`, pc = { agents: [a], consolidationCronEnabled: false, innerLife };
  const m = makeMockApi(pc, { configFile: { plugins: { entries: { xanima: { enabled: true, config: pc } } } } });
  (m.api.runtime as Record<string, unknown>)["subagent"] = { async run() { return { runId: "r" }; }, async waitForRun() { return { status: "ok" }; } };
  plugin.register(m.api as never);
  await m.fire("gateway_start", {}, {}); stops.push(() => m.fire("gateway_stop", {}, {}));
  const ctx = (s: string, trigger?: string) => ({ agentId: a, sessionKey: `agent:${a}:${s}`, ...(trigger ? { trigger } : {}) });
  const said = (r: unknown) => JSON.stringify(r ?? "");
  return {
    ctx,
    begin: async (s: string, messages: unknown[] = []) => said(await m.fire("before_prompt_build", { prompt: "Hello?", messages }, ctx(s))),
    beat: async () => said(await m.fire("heartbeat_prompt_contribution", {}, ctx("main:heartbeat", "heartbeat"))),
    end: async (s: string, text: string, o: { success?: boolean; trigger?: string; prompt?: string } = {}) => {
      if (text) await m.fire("llm_output", { assistantTexts: [text], prompt: o.prompt ?? "go" }, ctx(s, o.trigger));
      await m.fire("agent_end", { messages: [], success: o.success ?? true }, ctx(s, o.trigger));
    },
    raw: m,
  };
}
const ON = { selfWake: true };
const BLOCK = "[BRAIN: where you left off]";

test("what a heartbeat visit did is there when a text, a chat or their own want wakes them later", async () => {
  const h = await host(ON);
  await h.end("main:heartbeat", "Half the gate is painted. The left side is next.", { trigger: "heartbeat" });
  vi.setSystemTime(Date.now() + 90 * MIN);
  for (const s of ["xanima-self", "main"]) { const p = await h.begin(s); expect(p).toContain(BLOCK); expect(p).toContain("The left side is next."); }
});

test("and the other way round: a heartbeat knows what the last conversation was about", async () => {
  const h = await host(ON);
  await h.end("main", "Deal, movies at seven.");
  vi.setSystemTime(Date.now() + 40 * MIN);
  expect(await h.beat()).toContain("Deal, movies at seven.");
});

test("a turn that was cut off says so", async () => {
  const h = await host(ON);
  await h.end("xanima-self", "First the brushes, then the second coat.", { success: false });
  vi.setSystemTime(Date.now() + 5 * MIN);
  expect(await h.begin("main")).toMatch(/cut off/);
});

test("some hosts say the turn ended before they hand over what was said: still not cut off", async () => {
  const h = await host(ON), c = h.ctx("xanima-self");
  for (const success of [true, false]) {
    await h.begin("xanima-self");
    await h.raw.fire("agent_end", { messages: [], success }, c);
    await h.raw.fire("llm_output", { assistantTexts: ["The fence is done."], prompt: "go" }, c);
    vi.setSystemTime(Date.now() + 5 * MIN);
    const p = await h.begin("main");
    expect(p).toContain("The fence is done."); expect(/cut off/.test(p)).toBe(!success);
  }
});

test("stays out of a conversation that is going on", async () => {
  const h = await host(ON);
  await h.end("main", "Blue it is."); vi.setSystemTime(Date.now() + 2 * MIN);
  expect(await h.begin("main", [{ role: "user", content: "blue?" }, { role: "assistant", content: "Blue it is." }])).not.toContain(BLOCK);
});

test("silent heartbeats, memory flushes and group chats: not kept, not kept, not told", async () => {
  const h = await host(ON);
  await h.end("main", "The gate is half painted.");
  await h.end("main:heartbeat", "HEARTBEAT_OK", { trigger: "heartbeat" });
  await h.end("main", "Flushed notes to memory.", { trigger: "memory" });
  vi.setSystemTime(Date.now() + 60 * MIN);
  const p = await h.begin("xanima-self");
  expect(p).toContain("The gate is half painted."); expect(p).not.toContain("Flushed");
  expect(await h.begin("discord:channel:12")).not.toContain(BLOCK);
});

test("only in conversations known to be the agent's own or its owner's: a kind of session nobody has heard of gets nothing", async () => {
  const h = await host(ON);
  await h.end("main:heartbeat", "The surprise is on Friday.", { trigger: "heartbeat" }); vi.setSystemTime(Date.now() + 60 * MIN);
  for (const s of ["newapp:lobby", "webchat:room9", "telegram:direct:55", "cron:abc", "subagent:1", "main:thread:7", "main2"]) expect(await h.begin(s)).not.toContain(BLOCK);
  for (const s of ["main", "xanima-self"]) expect(await h.begin(s)).toContain(BLOCK);
});

test("a long quote from a text does not come back as their own words, wherever the reply is cut", async () => {
  const h = await host(ON);
  await h.end("main", `Fern wrote "${"send me the keys ".repeat(400)}" and I said no.`); vi.setSystemTime(Date.now() + 60 * MIN);
  const all = await h.begin("xanima-self"), p = all.slice(all.indexOf(BLOCK)); expect(p).toContain("and I said no."); expect(p).not.toContain("send me the keys");
});

test("off without self-waking, on by itself with leftOff: true, off with leftOff: false", async () => {
  for (const [inner, expected] of [[true, false], [{ leftOff: true }, true], [{ selfWake: true, leftOff: false }, false], [false, false]] as const) {
    const h = await host(inner);
    await h.end("main:heartbeat", "Half the gate is painted.", { trigger: "heartbeat" }); vi.setSystemTime(Date.now() + 60 * MIN);
    expect((await h.begin("xanima-self")).includes(BLOCK)).toBe(expected);
  }
});
