/** A text whose words they were given counts as read in the world once that turn went well, and only then. */
import { createServer } from "node:http";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { facing } from "../src/residents/town.js";
import { SelfWaker } from "../src/self-wake.js";
import { World } from "../src/world.js";

let w: World, me: SelfWaker, texts: object[], seen: unknown[][], left: unknown[], status: number, words: string, warn: ReturnType<typeof vi.fn>, close: () => void;
const rest = (ms = 60) => new Promise((ok) => setTimeout(ok, ms));
beforeEach(async () => {
  texts = [{ id: 7, from: "Fern", says: 'are you "up"?', answer: ["text Fern: ..."] }]; seen = []; left = []; status = 200; words = ""; warn = vi.fn();
  const srv = createServer((q, r) => { let b = ""; q.on("data", (d) => { b += d; }).on("end", () => {
    const j = JSON.parse(b);
    if (j.op === "seen") { seen.push(j.texts); r.statusCode = status; r.end(JSON.stringify({ ok: true, read: j.texts.filter((x: unknown) => !left.includes(x)), left })); return; }
    r.end(JSON.stringify({ ok: true, did: "waved", place: "the pond", texts }));
  }); });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok)); close = () => { srv.closeAllConnections(); srv.close(); };
  w = new World({ live: () => ({ url: `http://127.0.0.1:${(srv.address() as { port: number }).port}` }), moves: { list: () => [], keep: () => null, used: () => true }, intent: { get: () => null, keep: () => true }, habits: { get: () => null, practise: () => true, tool: () => true }, later: vi.fn(), log: { warn }, facing: (x: object) => facing(x as never, "Moss") } as never);
  me = new SelfWaker({ agents: () => ["labmoss"], isOn: () => true, store: { finish: async () => ({ outcome: "acted" }), hear: async () => words }, log: { warn: vi.fn(), info: vi.fn() }, world: w, runtime: () => undefined, pulseMs: 60_000 } as never);
});
afterEach(() => close());
const says = (from: string, t: string) => `${from} says to you: "(by text) ${t}" (from afar)`;
let n = 0;
const wake = async (prompt: string, o: { during?: (session: string) => Promise<unknown>; end?: object } = {}) => {
  await w.where("labmoss"); let session = "";
  await (me as any).turn({ run: async (r: { sessionKey: string }) => { session = r.sessionKey; return { runId: "r" }; }, waitForRun: async () => { await o.during?.(session); return o.end ?? { status: "ok", terminalReply: { text: "" } }; } }, "labmoss", { id: `w${n++}`, kind: "world", reason: "spoken to by Fern", prompt, session: "s", urge: 1, line: 1 });
  await rest();
};

it("the one they were woken for, by the id the world gave it, once", async () => {
  await wake(says("Fern", "are you 'up'?")); expect(seen).toEqual([[7]]);
  await wake("You feel like a walk."); expect(seen).toEqual([[7]]); // it only stands there as still open
});
it("not after a turn that was cut off or failed", async () => {
  for (const error of ["the gateway is restarting", "no"]) await wake(says("Fern", "are you 'up'?"), { end: { status: "error", error } });
  expect(seen).toEqual([]);
});
it("what came in during the turn only when its words were told", async () => {
  const during = async (session: string) => { texts = [...texts, { id: "t8", from: "Bo", says: "lunch?" }, { id: "t9", from: "Ann", says: "later" }]; words = says("Bo", "lunch?"); await me.doTool("labmoss", session, "c1", { do: "wave" }); expect(seen).toEqual([]); };
  await wake(says("Fern", "are you 'up'?"), { during }); expect(seen).toEqual([[7, "t8"]]);
});
it("two with the same words: only who is named", async () => {
  texts = [{ id: "a", from: "Fern", says: "ok" }, { id: "b", from: "Bo", says: "ok" }];
  await wake(says("Bo", "ok")); expect(seen).toEqual([["b"]]);
});
it("one that is held back is named again as long as it is new there", async () => {
  left = [7]; await wake(says("Fern", "are you 'up'?")); left = [];
  texts = [...texts, { id: "t8", from: "Bo", says: "lunch?" }]; await wake(says("Bo", "lunch?")); expect(seen.at(-1)).toEqual([7, "t8"]);
  texts = [{ id: "t9", from: "Bo", says: "well?" }]; await wake(says("Bo", "well?")); expect(seen.at(-1)).toEqual(["t9"]);
});
it("a world that doesn't know it is no trouble", async () => {
  status = 400; await wake(says("Fern", "are you 'up'?")); expect(seen).toEqual([[7]]); expect(warn).not.toHaveBeenCalled();
});
it("in a chat or a check-in too, when it ended well", async () => {
  words = says("Fern", "are you 'up'?");
  for (const well of [false, true]) { await w.where("labmoss"); me.turnStarted("labmoss", "c"); await me.doTool("labmoss", "c", "c1", { do: "wave" }); await me.noteTurn("labmoss", { sessionKey: "c" }, well); await rest(); expect(seen).toHaveLength(well ? 1 : 0); }
});
