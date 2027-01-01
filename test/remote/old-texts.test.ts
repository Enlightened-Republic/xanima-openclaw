/** The whole way: seven texts at once, from the world through the plugin to the brain's claims. All of them reach them, the oldest first, with their age, and each once. */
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
async function told(call: Parameters<typeof remoteWakeStore>[0]): Promise<string[][]> {
  const texts = [1, 2, 3, 4, 5, 6, 7].map((i) => ({ id: `t${i}`, from: "Ann", visitor: true, says: `word ${i}`, ago: i < 7 ? (8 - i) * 86_400 : 30, answer: ["text Ann: ..."] }));
  const srv = createServer((q, r) => { q.resume().on("end", () => { for (const t of texts) t.ago++; r.end(JSON.stringify({ ok: true, place: "the pond", texts, senses: { near: [] } })); }); });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  const store = remoteWakeStore(call), waits = new Waits(), log = { warn: vi.fn(), info: vi.fn() }, out: string[][] = [];
  const w = new World({ live: () => ({ url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}` }), moves: store.moves, intent: store.intent, habits: store.habits, log, facing: (x: never) => facing(x, ME, waits), later: vi.fn() } as never);
  try {
    for (let i = 0; i < 4; i++) {
      const wake = (await store.claim(ME, [], { world: (await w.where(ME))! }))?.wake;
      if (wake) await store.finish(ME, wake.id, { ok: true, text: "Hm.", did: true });
      out.push((wake?.prompt.match(/word \d'?" \([^)]*\)/g) ?? []).map((x) => x.replace(/^word (\d)'?" /, "$1 ")));
    }
  } finally { await w.close(); srv.closeAllConnections(); srv.close(); }
  return out;
}
const ALL = [[7, 6, 5, 4, 3].map((d, i) => `${i + 1} (from afar, about ${d} days ago)`), ["6 (from afar, about 2 days ago)", "7 (from afar)"], [], []];

it("with a brain in this process", async () => {
  const id = `texts-${Math.random().toString(36).slice(2, 8)}`, cfg = { innerLife: { selfWake: { enabled: true, unlimited: ["*"] } } } as never;
  core.innerTick(id, cfg);
  expect(await told(async (_a, args) => core.dispatchWakeTool(id, cfg, args))).toEqual(ALL);
}, 60_000);
it.skipIf(!HAVE_SERVER)("with the separate brain service", async () => {
  const svc = await startServer(undefined, { brain: INNER }), c = new RemoteBrainClient({ url: svc.url, token: svc.mint(ME, ["read", "write"]), timeoutMs: 10_000, agentId: ME });
  try { expect(await told(async (_a, args) => c.callTool("brain_wake", args) as never)).toEqual(ALL); } finally { await c.close(); await svc.stop(); }
}, 60_000);
