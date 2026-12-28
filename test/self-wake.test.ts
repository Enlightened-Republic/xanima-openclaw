// Self-waking, end to end through the plugin: real brains (xanima-core), a mock host whose
// subagent.run records what each citizen woke for, and a fast clock.
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import * as core from "xanima-core";
import plugin from "../src/index.js";
import { selfWakeSessionKey } from "../src/self-wake.js";
import { sharedIdentityTracker } from "../src/identity-provenance.js";
import { makeMockApi } from "./mock-api.js";

const MIN = 60_000, H = 60 * MIN;
type Woke = { agent: string; sessionKey: string; message: string; deliver?: boolean; atH: number };
type Reply = (p: { message: string }) => { status?: string; text?: string; error?: string } | Promise<never>;

let stops: Array<() => Promise<unknown>> = [];
beforeEach(() => { vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"], now: Date.UTC(2026, 10, 2, 12) }); });
afterEach(async () => { for (const s of stops) await s(); stops = []; vi.useRealTimers(); });

const id = (n: string) => `${n}-${randomUUID().slice(0, 6)}`;
async function host(agents: string[], innerLife: unknown, reply: Reply = () => ({ text: "I went and did it." }), over: { noRun?: boolean; names?: Record<string, string> } = {}) {
  const t0 = Date.now(), woke: Woke[] = [], commands = new Map<string, { handler: (c: object) => Promise<{ text: string }> }>(), warned: string[] = [];
  const pc: Record<string, unknown> = { agents, consolidationCronEnabled: false, ...(innerLife === undefined ? {} : { innerLife }) };
  const file = { agents: { entries: Object.fromEntries(agents.map((a) => [a, over.names?.[a] ? { name: over.names[a] } : {}])) }, plugins: { entries: { xanima: { enabled: true, config: pc } } } };
  const m = makeMockApi(pc, { configFile: file });
  const results = new Map<string, ReturnType<Reply>>();
  Object.assign(m.api, { registerCommand: (c: { name: string; handler: never }) => commands.set(c.name, c) });
  m.api.logger.warn = ((s: string) => { warned.push(s); }) as never;
  if (!over.noRun) (m.api.runtime as Record<string, unknown>)["subagent"] = {
    async run(p: { sessionKey: string; message: string; deliver?: boolean; idempotencyKey: string }) {
      woke.push({ agent: p.sessionKey.split(":")[1]!, sessionKey: p.sessionKey, message: p.message, deliver: p.deliver, atH: (Date.now() - t0) / H });
      results.set(p.idempotencyKey, reply(p));
      return { runId: p.idempotencyKey };
    },
    async waitForRun({ runId }: { runId: string }) { const r = await results.get(runId)!; return { status: r.status ?? "ok", error: r.error, terminalReply: { text: r.text } }; },
  };
  plugin.register(m.api as never);
  await m.fire("gateway_start", {}, {});
  stops.push(() => m.fire("gateway_stop", {}, {}));
  const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); await new Promise((r) => setImmediate(r)); };
  const pass = async (hours: number) => { for (let i = 0; i < hours * 6; i++) { vi.advanceTimersByTime(10 * MIN); await settle(); } };
  const say = (args: string, ctx: object = {}) => commands.get("selfwake")!.handler({ args, isAuthorizedSender: true, channel: "test", ...ctx }).then((r) => r.text);
  return { ...m, woke, pass, settle, say, commands, warned, file, live: pc };
}
const ON = (o: object = {}, inner: object = {}) => ({ selfWake: { enabled: true, ...o }, ...inner });

test("off by default: nothing wakes in three days, and nothing new is registered", async () => {
  for (const inner of [undefined, true, { traits: ["social"] }]) {
    const h = await host([id("labmoss")], inner);
    await h.pass(72);
    expect(h.woke).toEqual([]);
    expect(h.commands.size).toBe(0);
  }
  const h = await host([id("labmoss")], undefined);
  expect(h.rec.tools).toHaveLength(44);
});

test("a lonely citizen wakes with no heartbeat and no message, in its own conversation, and nothing is delivered to a chat", async () => {
  const a = id("labmoss"), h = await host([a], ON());
  await h.pass(48);
  expect(h.woke.length).toBeGreaterThan(0);
  expect(h.woke[0]).toMatchObject({ agent: a, sessionKey: `agent:${a}:xanima-self`, deliver: false });
  expect(h.woke.some((w) => /lonely/.test(w.message))).toBe(true);
  expect(core.wakeStatus(a, h.live as never)!.recent.every((r) => r.status === "acted")).toBe(true);
});

test("two citizens with different traits wake at different times for different reasons, never in the same pulse", async () => {
  const a = id("labmoss"), b = id("labfern");
  const h = await host([a, b], ON({}, { traitsByAgent: { [a]: ["social", "warm"], [b]: ["curious", "restless"] } }));
  await h.pass(48);
  const first = (x: string) => h.woke.find((w) => w.agent === x)!;
  expect(first(a).atH).not.toBe(first(b).atH);
  expect(first(a).message).not.toBe(first(b).message);
  expect(new Set(h.woke.map((w) => w.atH)).size).toBe(h.woke.length);
});

test("let it pass is accepted and that want stays quiet for a while", async () => {
  const a = id("labmoss"), needRates = { fun: 0, inspiration: 0, autonomy: 0, competence: 0, relatedness: 0 };
  const h = await host([a], ON({}, { needRates }), () => ({ text: "I'll let it pass." }));
  await h.pass(60);
  expect(core.wakeStatus(a, h.live as never)!.recent[0]!.status).toBe("passed");
  expect(h.woke[1]!.atH - h.woke[0]!.atH).toBeGreaterThan(11.9);
});

test("/selfwake stop halts everyone at once, stop <agent> only that one, start brings them back; only the owner may", async () => {
  const a = id("labmoss"), b = id("labfern"), h = await host([a, b], ON());
  await h.pass(1); // both brains are up and content
  expect(await h.say("stop", { senderIsOwner: false })).toMatch(/only the owner/i);
  expect(await h.say("stop")).toMatch(/stopped/i);
  await h.pass(48);
  expect(h.woke).toEqual([]);
  await h.say(`start ${a}`);
  await h.pass(2);
  expect(new Set(h.woke.map((w) => w.agent))).toEqual(new Set([a]));
  expect(await h.say("status")).toMatch(new RegExp(`${b}.*stopped`));
  expect(await h.say("stop nobody")).toMatch(/not one of/i);
  expect(await h.say("dance")).toMatch(/status.*stop.*start/i);
});

test("turning the setting off in the config file takes effect on the next pulse, without a restart", async () => {
  const a = id("labmoss"), h = await host([a], ON());
  await h.pass(1);
  h.file.plugins.entries.xanima.config = { ...h.live, innerLife: ON({ enabled: false }) };
  await h.pass(48);
  expect(h.woke).toEqual([]);
  h.file.plugins.entries.xanima.config = { ...h.live, innerLife: ON() };
  await h.pass(2);
  expect(h.woke.length).toBeGreaterThan(0);
});

test("limits are for other agents: an unlimited one keeps going past the cap", async () => {
  const a = id("labmoss"), b = id("labfern");
  const h = await host([a, b], ON({ dailyMax: 2, unlimited: [a], restMinutes: 10, sameWantHours: 0.1, quietMinutes: 0 }));
  await h.pass(48);
  const count = (x: string) => h.woke.filter((w) => w.agent === x).length;
  expect(count(b)).toBeLessThanOrEqual(4); // two a day for two days
  expect(count(a)).toBeGreaterThan(10);
});

test("failed turns in a row pause that agent and say so in the log and in status; a host error never escapes", async () => {
  const a = id("labmoss"), h = await host([a], ON({ unlimited: [a], restMinutes: 10, sameWantHours: 0, quietMinutes: 0 }), () => ({ status: "error", error: "model unreachable" }));
  await h.pass(48);
  expect(h.woke).toHaveLength(3);
  expect(h.warned.join("\n")).toMatch(/self_wake\.paused.*model unreachable/);
  expect(await h.say("status")).toMatch(/stopped \(3 turns in a row failed: model unreachable\)/);
});

test("a turn the gateway shutdown cut off is not counted as a failure", async () => {
  const a = id("labmoss"), h = await host([a], ON(), () => new Promise<never>(() => {}));
  await h.pass(48);
  await h.fire("gateway_stop", {}, {});
  expect(core.wakeStatus(a, h.live as never)!.failures).toBe(0);
});

test("a gateway restart in the middle of a turn, or just as one starts, is written off at once and never trips the breaker", async () => {
  const closing = (m: string) => Object.assign(new Error(m), { code: "UNAVAILABLE", retryable: true });
  for (const [when, msg] of [["wait", "agent.wait unavailable during gateway restart"], ["run", "agent unavailable during gateway restart"], ["run", "Gateway request entry is closed"], ["run", "some later wording"], ["result", "agent run aborted for restart"], ["result", "Gateway is restarting. Please try again shortly."], ["result", "Gateway is temporarily unavailable. Please try again shortly."], ["result", "Model runtime replacement is in progress; admitted plugin work cannot wait for the reload. Retry after the plugin reload completes."]] as const) {
    const a = id("labmoss"), h = await host([a], ON({ restMinutes: 10, sameWantHours: 0, quietMinutes: 0 }), () => (when === "result" ? { status: "error", error: msg } : Promise.reject(closing(msg))));
    if (when === "run") (h.api.runtime as unknown as { subagent: { run: () => Promise<never> } }).subagent.run = () => Promise.reject(closing(msg));
    await h.pass(48);
    const s = core.wakeStatus(a, h.live as never)!;
    expect(s).toMatchObject({ paused: false, failures: 0 });
    expect(s.recent.length).toBeGreaterThan(3);
    expect(new Set(s.recent.map((w) => w.status))).toEqual(new Set(["lost"]));
  }
}, 20_000);

test("the owner pressing Stop in another chat ends the turn on 2026.11: no failure, and they are left alone for a minute", async () => {
  for (const error of ["aborted", "agent run aborted", "Input d32026d5-b2d1-4d1b-b06b-f224bf3806f1 was withdrawn before its turn started and was not delivered. Resend it when ready.", 'Session "agent:labmoss:xanima-self" changed while starting work. Retry. | SESSION_WORK_START_CHANGED']) {
    let n = 0; // Stop is pressed twice, and the third turn is let finish
    const [a, b] = [id("labmoss"), id("labfern")], h = await host([a, b], ON({ unlimited: ["*"], pulseSeconds: 1, restMinutes: 0, sameWantHours: 0, quietMinutes: 0 }), (p) => (p.sessionKey.includes(a) && ++n % 3 ? { status: "error", error } : { text: "I went and did it." }));
    await h.pass(48);
    const s = core.wakeStatus(a, h.live as never)!;
    expect(s).toMatchObject({ paused: false, failures: 0 });
    expect(new Set(s.recent.map((w) => w.status))).toEqual(new Set(["lost", "acted"]));
    for (const n0 = n; n === n0 || n % 3 !== 1;) { vi.advanceTimersByTime(1000); await h.settle(); } // a Stop just now
    const [mine, theirs] = [a, b].map((x) => h.woke.filter((w) => w.agent === x).length) as [number, number];
    for (let i = 0; i < 50; i++) { vi.advanceTimersByTime(1000); await h.settle(); }
    expect(h.woke.filter((w) => w.agent === a).length).toBe(mine);
    expect(h.woke.filter((w) => w.agent === b).length).toBeGreaterThan(theirs); // nobody else is held up
  }
}, 20_000);

test("a turn that is aborted every single time is broken and not stopped by anyone: the breaker still ends it", async () => {
  const a = id("labmoss"), h = await host([a], ON({ unlimited: ["*"], restMinutes: 0, sameWantHours: 0, quietMinutes: 0 }), () => ({ status: "error", error: "aborted" }));
  await h.pass(72);
  expect(core.wakeStatus(a, h.live as never)!).toMatchObject({ paused: true });
  expect(h.woke.length).toBeLessThanOrEqual(6);
});

const SIGNED_OUT = "All models failed (2): anthropic/claude-sonnet-5-5: Failed to authenticate: OAuth session expired and could not be refreshed (auth) | anthropic/claude-opus-5-5: Failed to authenticate: OAuth session expired and could not be refreshed (auth)";
test("a lost sign-in never switches self-waking off: they rest longer and longer, and wake again once it is back", async () => {
  let signedIn = false;
  const a = id("labmoss"), h = await host([a], ON({ unlimited: ["*"], restMinutes: 0, sameWantHours: 0, quietMinutes: 0 }), () => (signedIn ? { text: "I went and did it." } : { status: "error", error: SIGNED_OUT }));
  await h.pass(48);
  const tries = h.woke.length, s = core.wakeStatus(a, h.live as never)!;
  expect(s).toMatchObject({ paused: false, failures: 0 });
  expect(tries).toBeGreaterThan(3);
  expect(h.woke.at(-1)!.atH - h.woke.at(-2)!.atH).toBeGreaterThanOrEqual(2);
  expect(h.warned.filter((w) => /self_wake\.signed_out/.test(w))).toHaveLength(1);
  signedIn = true;
  await h.pass(3);
  expect(h.woke.length).toBeGreaterThan(tries);
  expect(core.wakeStatus(a, h.live as never)!.recent.at(-1)!.status).toBe("acted");
});

test("signed out does not hold up the others, and a turn that works ends the rest at once", async () => {
  let signedIn = false;
  const [a, b] = [id("labmoss"), id("labfern")], h = await host([a, b], ON({ unlimited: ["*"], restMinutes: 0, sameWantHours: 0, quietMinutes: 0 }), (p) => (p.sessionKey.includes(a) && !signedIn ? { status: "error", error: SIGNED_OUT } : { text: "I went and did it." }));
  await h.pass(48);
  const n = (x: string) => h.woke.filter((w) => w.agent === x).length;
  expect(n(b)).toBeGreaterThan(n(a) * 2);
  const tried = n(a);
  for (let i = 0; i < 12 && n(a) === tried; i++) await h.pass(0.5); // just tried, so a long rest begins
  signedIn = true;
  const before = n(a);
  await h.pass(0.5);
  expect(n(a)).toBe(before);
  await h.fire("agent_end", { success: true }, { agentId: a, sessionKey: `agent:${a}:main`, trigger: "user" });
  await h.pass(0.5);
  expect(n(a)).toBeGreaterThan(before);
});

test.each(["Not logged in · Please run /login", "OAuth token refresh failed for anthropic: 401. Please try again or re-authenticate."])("other words for signed out: %s", async (error) => {
  const a = id("labmoss"), h = await host([a], ON({ unlimited: ["*"], restMinutes: 0, sameWantHours: 0, quietMinutes: 0 }), () => ({ status: "error", error }));
  await h.pass(48);
  expect(core.wakeStatus(a, h.live as never)!).toMatchObject({ paused: false, failures: 0 });
});

test("a gateway that is closing down does not use up one want after another: the pulse waits a minute after a cut-off", async () => {
  const a = id("labmoss"), h = await host([a], ON({ unlimited: ["*"], pulseSeconds: 1, restMinutes: 0, sameWantHours: 0, quietMinutes: 0 }), () => ({ status: "error", error: "agent run aborted for restart" }));
  await h.pass(48);
  const tries = async (secs: number) => { const n = h.woke.length; for (let i = 0; i < secs; i++) { vi.advanceTimersByTime(1000); await h.settle(); } return h.woke.length - n; };
  await tries(120);
  expect(await tries(120)).toBeLessThanOrEqual(2);
  expect(await tries(120)).toBeGreaterThan(0);
});

test("a gateway that is only busy taking in new settings is asked again within seconds", async () => {
  const a = id("labmoss"), h = await host([a], ON({ unlimited: ["*"], pulseSeconds: 1, restMinutes: 0, sameWantHours: 0, quietMinutes: 0 }), () => ({ status: "error", error: "Gateway is temporarily unavailable. Please try again shortly." }));
  await h.pass(48);
  const n = h.woke.length;
  for (let i = 0; i < 60; i++) { vi.advanceTimersByTime(1000); await h.settle(); }
  expect(h.woke.length - n).toBeGreaterThanOrEqual(3); expect(h.woke.length - n).toBeLessThanOrEqual(7);
  expect(core.wakeStatus(a, h.live as never)!).toMatchObject({ paused: false, failures: 0 });
});

test("a host with no way to start a turn: one warning, no wakes used up", async () => {
  const a = id("labmoss"), h = await host([a], ON(), undefined, { noRun: true });
  await h.pass(48);
  expect(h.warned.filter((w) => /self_wake/.test(w))).toHaveLength(1);
  expect(core.wakeStatus(a, h.live as never)!.recent).toEqual([]);
});

test("a runtime restart keeps the pulse going, and starting twice does not double it", async () => {
  const a = id("labmoss"), h = await host([a], ON());
  await h.fire("gateway_start", {}, {});
  for (const l of h.rec.lifecycles) await l.cleanup({ reason: "restart" });
  await h.pass(48);
  expect(h.woke.length).toBeGreaterThan(0);
  expect(new Set(h.woke.map((w) => w.atH)).size).toBe(h.woke.length);
  const n = h.woke.length;
  for (const l of h.rec.lifecycles) await l.cleanup({ reason: "disable" });
  await h.pass(24);
  expect(h.woke.length).toBe(n);
});

test("wake me when Rowan's back: Rowan's first turn after being away wakes the one who asked", async () => {
  const a = id("labmoss"), r = id("labrowan");
  const h = await host([a, r], ON({ agents: [a], quietMinutes: 0 }, { needRates: { social: 0, fun: 0, inspiration: 0, autonomy: 0, competence: 0, relatedness: 0 } }), undefined, { names: { [r]: "Rowan" } });
  await h.fire("agent_end", {}, { agentId: r, sessionKey: `agent:${r}:main` });
  await h.settle();
  core.addWakeNote(a, h.live as never, { what: "Ask how the trip went", on: "Rowan's back" });
  await h.pass(1);
  await h.fire("agent_end", {}, { agentId: r, sessionKey: `agent:${r}:main`, trigger: "heartbeat" });
  await h.pass(1);
  expect(h.woke).toEqual([]); // a heartbeat is not coming back
  await h.fire("agent_end", {}, { agentId: r, sessionKey: `agent:${r}:main` });
  await h.pass(1);
  expect(h.woke).toHaveLength(1);
  expect(h.woke[0]!.message).toContain("Ask how the trip went");
});

test("a self-started turn is the agent's own reflection: it never counts as the owner speaking", async () => {
  const a = id("labmoss"), h = await host([a], ON());
  const origin = sharedIdentityTracker(() => false).attest(selfWakeSessionKey(a), "curious").origin;
  expect(origin).toBe("reflection");
  const tool = h.rec.tools.map((t: (c: object) => { name: string; execute: (i: string, p: object) => Promise<{ content: Array<{ text: string }> }> }) => t({ agentId: a, sessionKey: selfWakeSessionKey(a) })).find((t: { name: string }) => t.name === "brain_review")!;
  const r = await tool.execute("1", { action: "accept", id: "x" });
  expect(r.content[0]!.text).toMatch(/only the owner/);
});

test("the reply is kept as one of the agent's own turns", async () => {
  const a = id("labmoss"), h = await host([a], ON());
  await h.fire("llm_output", { assistantTexts: ["I walked over to Rowan's porch and we talked about paint for an hour."], prompt: "You're lonely." }, { agentId: a, sessionKey: selfWakeSessionKey(a), trigger: "user" });
  const eps = core.getDb(a).prepare("SELECT role, content FROM episodes WHERE role = 'assistant'").all() as Array<{ content: string }>;
  expect(eps.map((e) => e.content).join()).toContain("Rowan's porch");
});

test("brain_inner is offered to agents only when the inner life is on", async () => {
  const names = (h: Awaited<ReturnType<typeof host>>) => h.rec.tools.map((t: (c: object) => { name: string }) => t({ agentId: "x" }).name);
  expect(names(await host([id("a")], undefined))).not.toContain("brain_inner");
  expect(names(await host([id("a")], true))).toContain("brain_inner");
});
