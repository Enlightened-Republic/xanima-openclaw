/** The whole way: what the world says, through the plugin's `where`, to the brain's claim. The owner never waits, somebody else does after a long talk. */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import * as core from "xanima-core";
import { expect, it, vi } from "vitest";
import { RemoteBrainClient } from "../../src/remote/client.js";
import { facing, Waits } from "../../src/residents/town.js";
import { remoteWakeStore } from "../../src/self-wake.js";
import { World } from "../../src/world.js";
import { HAVE_SERVER, startServer } from "./server-harness.js";

const ME = "labmoss", INNER = { innerLife: { selfWake: { enabled: true, unlimited: [ME] } } };
/** How many of 60 words in a row wake them at once. */
async function talk(call: Parameters<typeof remoteWakeStore>[0], who: object): Promise<number> {
  let heard: object[] = [];
  const srv = createServer((q, r) => { q.resume().on("end", () => r.end(JSON.stringify({ ok: true, place: "the pond", heard, senses: { near: [] } }))); });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  const store = remoteWakeStore(call), waits = new Waits(), log = { warn: vi.fn(), info: vi.fn() };
  const w = new World({ live: () => ({ url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}` }), moves: store.moves, intent: store.intent, habits: store.habits, log, facing: (x: never) => facing(x, ME, waits), later: vi.fn() } as never);
  let n = 0;
  try {
    for (let i = 0; i < 60; i++) {
      heard = [{ id: `s${i}`, says: `And then, ${i}?`, toYou: true, ...who }];
      const wake = (await store.claim(ME, [], { world: (await w.where(ME))! }))?.wake;
      if (wake?.prompt.includes(`And then, ${i}?`)) n++;
      if (wake) await store.finish(ME, wake.id, { ok: true, text: "Then this.", did: true });
    }
  } finally { await w.close(); srv.closeAllConnections(); srv.close(); }
  return n;
}
const ANN = { from: "Ann", owner: true }, FERN = { from: "Fern", fromId: "fern" }, SAYS_SO = { from: "Ann", fromId: "owner" };

it("with a brain in this process", async () => {
  for (const [who, n] of [[ANN, 60], [FERN, 40], [SAYS_SO, 40]] as const) {
    const id = `owner-${Math.random().toString(36).slice(2, 8)}`, cfg = { innerLife: { selfWake: { enabled: true, unlimited: ["*"] } } } as never;
    core.innerTick(id, cfg);
    expect(await talk(async (_a, args) => core.dispatchWakeTool(id, cfg, args), who)).toBe(n);
  }
}, 60_000);
it.skipIf(!HAVE_SERVER)("with the separate brain service", async () => {
  for (const [who, n] of [[ANN, 60], [FERN, 40]] as const) {
    const svc = await startServer(undefined, { brain: INNER }), c = new RemoteBrainClient({ url: svc.url, token: svc.mint(ME, ["read", "write"]), timeoutMs: 10_000, agentId: ME });
    try { expect(await talk(async (_a, args) => c.callTool("brain_wake", args) as never, who)).toBe(n); } finally { await c.close(); await svc.stop(); }
  }
}, 60_000);
