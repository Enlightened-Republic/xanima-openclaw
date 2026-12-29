/** A world can show that they are thinking: from the moment they are woken until the turn is over, with one beginning and one end. */
import { createServer } from "node:http";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SelfWaker } from "../src/self-wake.js";
import { World } from "../src/world.js";

let w: World, me: SelfWaker, got: Array<Record<string, any>>, close: () => void;
const rest = (ms = 40) => new Promise((ok) => setTimeout(ok, ms)), turns = () => got.filter((g) => g["op"] === "turn").map((g) => g["state"]), ids = () => new Set(got.map((g) => g["turn"]).filter(Boolean));
let answer: () => Promise<object>;
beforeEach(async () => {
  got = [];
  const srv = createServer((q, r) => { let b = ""; q.on("data", (d) => { b += d; }).on("end", () => { got.push(JSON.parse(b)); r.end(JSON.stringify({ ok: true, did: "waved", place: "the pond" })); }); });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok)); close = () => { srv.closeAllConnections(); srv.close(); };
  w = new World({ live: () => ({ url: `http://127.0.0.1:${(srv.address() as { port: number }).port}` }), moves: { list: () => [], keep: () => null, used: () => true }, intent: { get: () => null, keep: () => true }, habits: { get: () => null, practise: () => true, tool: () => true }, later: vi.fn(), log: { warn: vi.fn() } } as never);
  me = new SelfWaker({ agents: () => ["labmoss"], isOn: (a: string) => a === "labmoss", store: { finish: async () => null }, log: { warn: vi.fn(), info: vi.fn() }, world: w, runtime: () => undefined, pulseMs: 60_000 } as never);
});
afterEach(() => close());
const wake = (run: () => Promise<object>) => (me as any).turn({ run, waitForRun: () => answer() }, "labmoss", { id: "w1", kind: "world", reason: "spoken to by Fern", prompt: "", session: "s", urge: 1, line: 1 });

it("on from the waking, not only from the first thing they do, and one end", async () => {
  answer = async () => { await rest(); expect(turns()).toEqual(["on"]); me.turnStarted("labmoss", key!); await rest(); expect(turns()).toEqual(["on"]); await w.act("labmoss", { what: "wave" }, "a1", key!); void me.noteTurn("labmoss", { sessionKey: key! }, true); return { status: "ok", terminalReply: { text: "" } }; };
  let key: string | undefined;
  await wake((async (o: { sessionKey: string }) => { key = o.sessionKey; return { runId: "r" }; }) as never);
  await rest(); expect(turns()).toEqual(["on", "ended"]); expect(ids().size).toBe(1); // what they did went under the same turn
});
it("a turn that fails or can't even start ends too", async () => {
  answer = async () => ({ status: "error", error: "no" });
  await wake(async () => ({ runId: "r" })); await rest(); expect(turns()).toEqual(["on", "cut"]);
  await wake(async () => { throw new Error("no"); }); await rest(); expect(turns()).toEqual(["on", "cut", "on", "cut"]); expect(ids().size).toBe(2);
});
it("in a chat too, never for whoever has no body there, and not for ever", async () => {
  me.turnStarted("labfern", "c"); await rest(); expect(turns()).toEqual([]);
  me.turnStarted("labmoss", "c"); await rest(); expect(turns()).toEqual(["on"]);
  await me.noteTurn("labmoss", { sessionKey: "c" }, true); await rest(); expect(turns()).toEqual(["on", "ended"]);
  const now = vi.spyOn(Date, "now"); me.turnStarted("labmoss", "c"); now.mockReturnValue(Date.now() + 11 * 60_000);
  await rest(2200); now.mockRestore(); expect(turns()).toEqual(["on", "ended", "on", "cut"]); await rest(2200); expect(turns()).toHaveLength(4);
});
