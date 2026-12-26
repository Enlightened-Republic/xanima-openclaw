// Self-waking against a real brain service: the plugin's pulse asks brain_wake, starts the turn and reports back.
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
    svc = await startServer(undefined, { brain: { innerLife: { selfWake: { enabled: true, unlimited: ["labmoss"] } } } });
    for (const a of AGENTS) svc.writeTokenFile(a, svc.mint(a, ["read", "write"]));
  });
  afterAll(async () => { for (const s of stops) await s(); await svc.stop(); });

  test("off in the plugin: the service being on is not enough", async () => {
    await host({ enabled: true });
    await sleep(1500);
    expect(woke).toEqual([]);
  });

  test("on in both: the lonely one wakes, the content one sleeps, and the outcome is kept on the service", async () => {
    await host({ selfWake: { enabled: true, pulseSeconds: 1 } });
    await sleep(2200); // first pulses start both inner states
    expect(woke).toEqual([]);
    level("labmoss", "social", 0.05);
    for (let i = 0; i < 40 && !rows("labmoss").some((r) => r.status === "passed"); i++) await sleep(100);
    expect(woke.map((w) => w.sessionKey)).toEqual(["agent:labmoss:xanima-self"]);
    expect(woke[0]!.message).toContain("lonely");
    expect(rows("labmoss")).toEqual([{ reason: "lonely", status: "passed" }]);
    expect(rows("labfern")).toEqual([]);
  });
});
